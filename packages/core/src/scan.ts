import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import path from 'node:path';
import { contentHash, LineIndex, positionAt, stableHash, stableHashWithArrayChunks, SCHEMA_VERSION, CORE_VERSION, type TextSnapshot, type QualityRun } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import { isTestPath } from './test-files.js';
import { qualityExcludeMatch, qualityExcludeSummary, readQualityExclude, type QualityExcludeMatch, type QualityExcludeLoad } from './quality-exclude.js';
import { QualityAnalysis, type ScanQualityData } from './quality-analysis.js';
import { analyzeScanArkUi } from './scan-arkui-rules.js';
import { analyzeCrossFile, crossFileFacts, type CrossFileFacts } from './cross-file.js';
import { analyzeRenderPaths, collectRenderFacts } from './render-paths.js';
import { MAX_QUALITY_FINDINGS } from './quality-analysis.js';
import { checkCancelled, qualityLimits, validateSnapshots, type QualityOptions, type QualityLimits } from './quality-inputs.js';
import { qualitySdk, qualitySdkRoot, sdkDeclarationFingerprint, sourceNames, type QualitySdk } from './quality-sdk.js';
import { analyzeQualityAst } from './quality-ast.js';
import { analyzeDeprecatedApi, importSummaries, loadApiDeprecationsForImports, sdkEtsRoot,
  type ImportSummary, type ApiDeprecationCatalog } from './quality-deprecated.js';
import { analyzeQualityProject, readQualityProject } from './quality-project.js';
import { ScanCache, type CachedFileAnalysis } from './scan-cache.js';
import type { ModuleScope } from './module-scope.js';
import { scanExclusionIdentity, type ScanBuildInputs } from './quality-build-cache.js';

export type { ScanQualityData, QualityOptions };

export interface ScanInput {
  projectRoot: string; files: TextSnapshot[]; maxDepth?: number; maxBuildComponents?: number; targetApi?: number | null;
  parserPath?: string; configurationHash?: string;
  scanScope?: 'current-file' | 'project'; qualityFiles?: TextSnapshot[]; qualityOptions?: QualityOptions;
  sdkDeclarationsPath?: string; signal?: AbortSignal;
  sourceMode?: 'file' | 'arkui-body';
  moduleScope?: ModuleScope; selectedModules?: string[];
  /** Opt-in directory for the file-level incremental cache; absent means a cold scan. */
  cacheDirectory?: string;
  /** 分批扫描内部使用：只传递本批开头仍在跨文件预算内的源码摘要。 */
  batchFactCount?: number;
}
export const RULE_VERSION = '0.14.0';
export const SCAN_AST_SEMANTICS = 7;
const MAX_RETAINED_SOURCE_ASTS = 512;
const MAX_RETAINED_SOURCE_BYTES = 4 * 1024 * 1024;
const memoryPhases = channel('quallens.scan.memory');

export async function scan(input: ScanInput, captureBuildInputs?: (inputs: ScanBuildInputs) => void): Promise<QualityRun> {
  if (input.sourceMode !== undefined && !['file', 'arkui-body'].includes(input.sourceMode)) throw Error('INPUT: sourceMode');
  if (input.sourceMode === 'arkui-body') return scanBody(input);
  const startedAt = new Date().toISOString(), began = performance.now();
  const timings: Record<string, number> = {};
  let phase = began;
  if (input.scanScope !== undefined && !['current-file', 'project'].includes(input.scanScope)) throw Error('INPUT: scanScope');
  const limits = qualityLimits(input.qualityOptions);
  input = { ...input, files: validateSnapshots(input.files), qualityFiles: validateSnapshots(input.qualityFiles ?? []) };
  if (input.qualityFiles!.length && input.scanScope !== 'project') throw Error('INPUT: qualityFiles 只用于 project 扫描');
  const exclusion = input.scanScope === 'project' ? await readQualityExclude(path.resolve(input.projectRoot)) : undefined;
  for (const option of ['maxDepth', 'maxBuildComponents'] as const)
    if (input[option] !== undefined && (!Number.isInteger(input[option]) || input[option]! < 1 || input[option]! > 10000)) throw Error(`LIMIT: ${option}`);
  let inputHash = stableHashWithArrayChunks({ files: input.files, configurationHash: input.configurationHash,
    maxDepth: input.maxDepth ?? 5, maxBuildComponents: input.maxBuildComponents ?? 80,
    targetApi: input.targetApi === undefined ? 20 : input.targetApi, rules: RULE_VERSION,
    scanScope: input.scanScope ?? 'current-file', qualityFiles: input.qualityFiles, limits,
    exclusion: exclusion ? { present: exclusion.present, hash: exclusion.hash ?? null, gap: exclusion.gap ?? null } : null,
    moduleScope: input.moduleScope?.inputHash, selectedModules: input.selectedModules,
    parserPath: input.parserPath, sdkDeclarationsPath: input.sdkDeclarationsPath });
  const run: QualityRun = {
    schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'scan', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(path.resolve(input.projectRoot)), scope: input.files.map(f => f.file), inputHash,
    environment: { coreVersion: CORE_VERSION, rulesVersion: RULE_VERSION, node: process.version, targetApi: input.targetApi === undefined ? 20 : input.targetApi },
    status: 'completed', startedAt, finishedAt: '', findings: [], evidence: [], missing: [], errors: []
  };
  const quality = new QualityAnalysis(run, input.scanScope ?? 'current-file');
  if (input.moduleScope) quality.data.moduleScope = input.moduleScope;
  if (exclusion?.gap) run.missing.push(exclusion.gap);
  const finish = () => { quality.finish(); timings.totalMs = performance.now() - began;
    const measured = Object.entries(timings).filter(([key]) => key !== 'totalMs').reduce((n, [, value]) => n + value, 0);
    timings.otherMs = Math.max(0, timings.totalMs - measured); quality.data.timings = timings;
    run.finishedAt = new Date().toISOString();
    if (memoryPhases.hasSubscribers) memoryPhases.publish({ stage: 'report-ready', runId: run.runId });
    return run; };
  if (input.signal?.aborted) { run.status = 'cancelled'; return finish(); }
  if (!input.files.length) { run.status = 'incomplete'; run.missing.push('没有待检查输入'); }
  let parser: ArkParser;
  try { parser = discoverParser(input.parserPath); }
  catch (e) {
    run.status = 'incomplete'; run.missing.push(String(e));
    for (const id of ['arkts-contract', 'nesting', 'state-granularity', 'common-attributes', 'page-performance', 'component-spec', 'concurrency', 'api-deprecation'] as const)
      quality.missing(id, 'ETS 解析器不可用', 'ETS parser is unavailable');
    return finish();
  }
  timings.inputAndParserMs = performance.now() - phase; phase = performance.now();
  run.environment.parserVersion = parser.sdkVersion;
  run.environment.parserLanguageVersion = parser.version;
  run.missing.push(...parser.configWarnings);
  try {
  const cache = input.cacheDirectory ? new ScanCache(input.cacheDirectory) : undefined;
  const cacheLoad = cache ? await cache.load() : undefined;
  const reusable = new Map<string, CachedFileAnalysis>();
  if (cacheLoad) for (const snapshot of input.files) {
    const entry = cacheLoad.entries.get(snapshot.file);
    if (entry && entry.contentHash === snapshot.contentHash && entry.revision === snapshot.revision)
      reusable.set(snapshot.file, entry);
  }
  const parsed = new Map<string, AstNode>();
  let yieldAfter = 0;
  // 短文件共享同一时间片；仍在文件之间检查取消，避免大量空调度吞掉扫描预算。
  const yieldToEvents = (): Promise<void> | undefined => {
    if (performance.now() < yieldAfter) {
      checkCancelled(input.signal);
      return;
    }
    return new Promise<void>(resolve => setImmediate(resolve)).then(() => {
      yieldAfter = performance.now() + 8;
      checkCancelled(input.signal);
    });
  };
  const canRetain = (files: TextSnapshot[]) => files.length <= MAX_RETAINED_SOURCE_ASTS &&
    files.reduce((bytes, snapshot) => bytes + Buffer.byteLength(snapshot.text), 0) <= MAX_RETAINED_SOURCE_BYTES;
  const collectSources = async (files: TextSnapshot[], retain: boolean,
    summary: { names: Set<string>; imports: ImportSummary[] }) => {
    // 先按全部快照确定声明范围。大工程只保留摘要，等 SDK 就绪后逐文件解析分析。
    // 摘要不需要父节点；诊断不完整的源码仍保留能识别的导入，与单次解析一致。
    for (const snapshot of files) {
      const pause = yieldToEvents();
      if (pause) await pause;
      const file = parser.parse(snapshot.file, snapshot.text, retain);
      if (retain) parsed.set(snapshot.file, file);
      if (!file.parseDiagnostics.length)
        for (const name of sourceNames(parser, file).used) summary.names.add(name);
      summary.imports.push(...importSummaries(parser, [file]));
    }
    return summary;
  };
  const uncached = input.files.filter(snapshot => !reusable.has(snapshot.file));
  const fromSource = await collectSources(uncached, canRetain(uncached), { names: new Set(), imports: [] });
  let sources = reusable.size ? { names: new Set(fromSource.names), imports: [...fromSource.imports] } : fromSource;
  for (const entry of reusable.values()) {
    for (const name of entry.names) sources.names.add(name);
    sources.imports.push(...entry.imports);
  }
  if (memoryPhases.hasSubscribers) memoryPhases.publish({ stage: 'source-summaries-ready', runId: run.runId, retainedAsts: parsed.size });
  timings.parseMs = performance.now() - phase; phase = performance.now();
  // Subset-independent identity: a batched run must share one cache generation
  // with the single-run scan even though each batch loads different declarations.
  const sdkIdentity = cache ? await sdkDeclarationFingerprint(input.sdkDeclarationsPath, sdkEtsRoot()) : '';
  const identityFor = (sdk: { version: string | null; api: string | null; platformVersion: string | null }) => stableHash({
    schema: 'quallens.scan-cache/1', rules: RULE_VERSION, astSemantics: SCAN_AST_SEMANTICS,
    parser: { version: parser.version, sdkVersion: parser.sdkVersion },
    sdk: { version: sdk.version, api: sdk.api, platformVersion: sdk.platformVersion, fingerprint: sdkIdentity, root: qualitySdkRoot(input.sdkDeclarationsPath) },
    options: { maxDepth: input.maxDepth ?? 5, maxBuildComponents: input.maxBuildComponents ?? 80,
      targetApi: input.targetApi === undefined ? 20 : input.targetApi, maxStateConsumers: limits.maxStateConsumers },
    scanScope: input.scanScope ?? 'current-file', configurationHash: input.configurationHash ?? null,
    moduleScope: input.moduleScope?.inputHash ?? null, selectedModules: input.selectedModules ?? null,
    exclusion: exclusion?.hash ?? null, sourceMode: input.sourceMode ?? 'file',
    parserPath: input.parserPath ?? null, sdkDeclarationsPath: input.sdkDeclarationsPath ?? null });
  const observed: Partial<ScanBuildInputs['sdk']> | undefined = captureBuildInputs ? {} : undefined;
  let sdkStarted = performance.now();
  let sdk = await qualitySdk(parser, sources.names, input.sdkDeclarationsPath, input.signal, observed);
  if (memoryPhases.hasSubscribers) memoryPhases.publish({ stage: 'sdk-ready', runId: run.runId, sdkFiles: sdk.files.length });
  let deprecationsStarted = performance.now();
  let deprecations = await loadApiDeprecationsForImports(parser, sources.imports, input.signal, observed);
  timings.sdkMs = deprecationsStarted - sdkStarted;
  timings.deprecationsMs = performance.now() - deprecationsStarted;
  let cacheIdentity = cache ? identityFor(sdk) : undefined;
  const cacheInvalidated = cacheLoad?.status === 'loaded' && cacheLoad.identity !== cacheIdentity;
  if (cacheInvalidated && reusable.size) {
    // 失效的是旧缓存摘要；本次已从源码解析出的摘要仍可复用。
    const stale = input.files.filter(snapshot => reusable.has(snapshot.file));
    reusable.clear();
    const reparsedAt = performance.now();
    sources = await collectSources(stale, canRetain(input.files), fromSource);
    timings.parseMs += performance.now() - reparsedAt;
    sdkStarted = performance.now();
    sdk = await qualitySdk(parser, sources.names, input.sdkDeclarationsPath, input.signal, observed);
    timings.sdkMs += performance.now() - sdkStarted;
    deprecationsStarted = performance.now();
    deprecations = await loadApiDeprecationsForImports(parser, sources.imports, input.signal, observed);
    timings.deprecationsMs += performance.now() - deprecationsStarted;
    cacheIdentity = identityFor(sdk);
  }
  phase = performance.now();
  for (const message of deprecations.missing) quality.missing('api-deprecation', message, message);
  quality.dimension('api-deprecation').metrics.unresolvedKitModules = deprecations.unresolved.length;
  run.environment.sdkDeclarationsVersion = sdk.version;
  run.environment.sdkDeclarationsApi = sdk.api;
  run.environment.sdkDeclarationsHash = sdk.hash;
  for (let i = 0; i < sdk.missing.length; i++) quality.missing('common-attributes', sdk.missing[i], sdk.missingEn[i]);
  if (sdk.missing.length) run.missing.push(...sdk.missing.map(message => `SDK: ${message}`));
  if (input.scanScope === 'project') {
    const project = await readQualityProject(path.resolve(input.projectRoot), limits, input.qualityFiles!, input.signal,
      true, false, input.selectedModules ?? input.moduleScope?.selectedModules.map(module => module.path),
      input.moduleScope?.nativeDeclarations);
    analyzeQualityProject(quality, project.reader, project.modules, limits, project.archiveOwners, project.forms, project.bundleType,
      project.verifiedNative);
    if (captureBuildInputs && observed?.components && observed.metadata && observed.api)
      captureBuildInputs({ project: stableHash(quality.data.qualityInputs), exclusion: scanExclusionIdentity(exclusion),
        sdk: { components: observed.components, metadata: observed.metadata, api: observed.api } });
    run.missing.push(...project.reader.missing);
    for (const id of ['nesting', 'state-granularity', 'component-spec'] as const)
      quality.missing(id, 'AST 范围仅为调用者提供的源码快照，未证明工程源码全量覆盖',
        'AST coverage is limited to caller-supplied source snapshots; full project source coverage was not established');
  } else for (const id of ['dependencies', 'ohpm-size', 'localization'] as const)
    quality.missing(id, 'current-file 不读取工程资源与依赖；请执行 project 扫描',
      'current-file does not read project resources or dependencies; request a project scan');
  if (input.scanScope !== 'project') quality.missing('color-modes', 'current-file 仅检查源码颜色；工程深浅色资源未读取',
    'current-file checks source colors only; project color-mode resources were not read');
  inputHash = stableHash({ request: inputHash, parser: { version: parser.version, sdkVersion: parser.sdkVersion },
    sdkHash: sdk.hash, qualityInputs: quality.data.qualityInputs });
  run.inputHash = inputHash;
  run.scope = [...new Set([...run.scope, ...quality.data.qualityInputs.files.map(f => f.file)])];
  for (const file of [...quality.data.qualityInputs.files, ...sdk.files.map(f => ({
    ...f, file: `SDK/ets/${f.file.endsWith('.d.ts') ? 'component/' : ''}${f.file}` }))])
    run.evidence.push({ id: `source:${file.file}:${file.contentHash.slice(0, 12)}`, source: file.file,
      sourceVersion: file.revision, contentHash: file.contentHash, inputHash, createdAt: startedAt,
      environment: run.environment, result: 'read', missing: [] });
  if (run.missing.length) run.status = 'incomplete';
  timings.projectAndIdentityMs = performance.now() - phase; phase = performance.now();
  const { fresh, facts, reparseMs } = await analyzeSources(input, quality, parser, sdk, deprecations, limits,
    parsed, reusable, cache !== undefined, yieldToEvents);
  timings.analysisMs = performance.now() - phase - reparseMs; phase = performance.now();
  timings.parseMs += reparseMs;
  if (input.scanScope === 'project' && input.files.length > 1 && [...facts.values()].some(f => f.calls.length))
    analyzeCrossFile(quality, input.files, undefined, facts);
  analyzeRenderPaths(quality, input.files, facts, input.scanScope === 'project' && input.batchFactCount === undefined,
    undefined, input.signal);
  if (facts && input.batchFactCount) {
    const prefix = input.files.slice(0, input.batchFactCount);
    Object.assign(quality.data, { batchCrossFileFacts: prefix.flatMap(({ file }) =>
      facts.has(file) ? [[file, facts.get(file)!]] : []) });
  }
  completeSourceReport(input, quality, exclusion);
  if (cache && cacheIdentity) {
    const hits = reusable.size, misses = input.files.length - hits;
    const status: NonNullable<ScanQualityData['incremental']>['status'] = cacheInvalidated ? 'invalidated' :
      cacheLoad?.status === 'corrupt' ? 'corrupt' : cacheLoad?.status === 'schema' ? 'schema' :
      hits === input.files.length && hits > 0 ? 'hit' : hits > 0 ? 'partial' : 'miss';
    const incremental: NonNullable<ScanQualityData['incremental']> = { enabled: true, status,
      files: input.files.length, hits, misses, entries: fresh.size, saved: 0, bytes: 0, truncated: false };
    // Never cache a truncated analysis: the finding limit suppresses later files.
    if (run.status !== 'cancelled' && run.findings.length < MAX_QUALITY_FINDINGS) {
      // Keep entries for files outside this scan (other batches) and replace or
      // drop the ones this scan observed, so a batch never evicts the rest.
      const entries = new Map(cacheInvalidated ? [] : cacheLoad?.entries);
      for (const snapshot of input.files) {
        const entry = fresh.get(snapshot.file) ?? reusable.get(snapshot.file);
        if (entry) entries.set(snapshot.file, entry); else entries.delete(snapshot.file);
      }
      const saved = await cache.save(cacheIdentity, entries);
      incremental.saved = saved.saved; incremental.bytes = saved.bytes; incremental.truncated = saved.truncated;
    }
    quality.data.incremental = incremental;
    run.environment.scanCache = { status, hits, misses, saved: incremental.saved };
  }
  checkCancelled(input.signal);
  return finish();
  } catch (e) {
    if (input.signal?.aborted || e instanceof Error && e.message === 'CANCELLED') { run.status = 'cancelled'; return finish(); }
    throw e;
  }
}

// 将第二遍文件循环和报告收尾从入口独立，缩小重复优化时的异步帧与编译状态。
async function analyzeSources(input: ScanInput, quality: QualityAnalysis, parser: ArkParser, sdk: QualitySdk,
  deprecations: ApiDeprecationCatalog, limits: QualityLimits, parsed: Map<string, AstNode>,
  reusable: Map<string, CachedFileAnalysis>, cacheEnabled: boolean, yieldToEvents: () => Promise<void> | undefined) {
  const run = quality.run, inputHash = run.inputHash, startedAt = run.startedAt;
  const fresh = new Map<string, CachedFileAnalysis>();
  const facts = new Map<string, CrossFileFacts>();
  let reparseMs = 0;
  for (const snapshot of input.files) {
    // Bridge 中单个大文件的解析仍由可终止的 worker 兜底。
    const pause = yieldToEvents();
    if (pause) await pause;
    const evidenceId = `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`;
    const cached = reusable.get(snapshot.file);
    if (cached) {
      if (cached.crossFile) facts.set(snapshot.file, cached.crossFile);
      // Reuse is bound to the same content hash and revision, and the whole cache
      // was validated against one analysis identity before this loop.
      // Position is derived data: recompute so a cache written before line/column existed still annotates.
      if (cached.findings.length) {
        const lines = new LineIndex(snapshot.text);
        for (const finding of cached.findings)
          run.findings.push({ ...structuredClone(finding), ...lines.at(finding.range.start) });
      }
      for (const id of cached.checked) quality.checked(id, snapshot.file);
      for (const item of cached.missing) quality.missing(item.id, item.zh, item.en);
      for (const item of cached.dimensions) quality.dimension(item.id).findingIds.push(...item.findingIds);
      const dimension = quality.dimension('state-granularity');
      dimension.metrics.maxObservedConsumers = Math.max(Number(dimension.metrics.maxObservedConsumers ?? 0), cached.maxStateConsumers);
      run.evidence.push({ id: evidenceId, source: snapshot.file, sourceVersion: snapshot.revision,
        inputHash, contentHash: snapshot.contentHash, createdAt: startedAt,
        environment: { ...run.environment, analysisCache: 'reused-content-hash-bound' }, result: 'parsed', missing: [] });
      continue;
    }
    let file = parsed.get(snapshot.file);
    parsed.delete(snapshot.file);
    let linkParents = false;
    if (!file) {
      const started = performance.now();
      // JSDoc 含额外的父节点遍历，仍交给 SDK；普通源码在规则访问准备时一次建立。
      linkParents = !snapshot.text.includes('/**');
      file = parser.parse(snapshot.file, snapshot.text, !linkParents);
      reparseMs += performance.now() - started;
    }
    const findingStart = run.findings.length;
    const before = cacheEnabled ? quality.data.qualityDimensions.map(d => ({
      checked: d.checkedFiles.length, missing: d.missing.length, findings: d.findingIds.length
    })) : undefined;
    if (file.parseDiagnostics.length) {
      run.status = 'incomplete';
      for (const id of ['arkts-contract', 'nesting', 'state-granularity', 'common-attributes', 'page-performance', 'leak-lifecycle', 'component-spec', 'concurrency', 'api-deprecation'] as const)
        quality.missing(id, `${snapshot.file}: 语法无效，未完成 AST 分析`, `${snapshot.file}: Invalid syntax prevented AST analysis`);
      for (const diagnostic of file.parseDiagnostics) run.errors.push(`${snapshot.file}:${diagnostic.start}: ${typeof diagnostic.messageText === 'string' ? diagnostic.messageText : JSON.stringify(diagnostic.messageText)}`);
    } else {
      const { local, preorder, componentCandidates } = analyzeQualityAst(quality, parser, file, snapshot, sdk, limits,
        input.targetApi === undefined ? 20 : input.targetApi, linkParents);
      analyzeDeprecatedApi(quality, parser, file, snapshot, deprecations, sdk.version, input.targetApi === undefined ? 20 : input.targetApi);
      analyzeScanArkUi(quality, parser, file, snapshot, evidenceId, input, sdk, componentCandidates);
      const summary = input.scanScope === 'project' ? crossFileFacts(parser, file, snapshot.file) : undefined;
      const render = collectRenderFacts(parser, file, sdk, input.targetApi === undefined ? 20 : input.targetApi, local, preorder);
      if (summary || render) facts.set(snapshot.file, { ...(summary ?? { exports: [], bindings: [], calls: [] }),
        ...(render ? { render } : {}) });
    }
    run.evidence.push({ id: evidenceId, source: snapshot.file, sourceVersion: snapshot.revision,
      inputHash, contentHash: snapshot.contentHash, createdAt: startedAt, environment: run.environment,
      result: file.parseDiagnostics.length ? 'incomplete' : 'parsed', missing: [] });
    if (before && !file.parseDiagnostics.length) fresh.set(snapshot.file, {
      contentHash: snapshot.contentHash, revision: snapshot.revision,
      names: [...sourceNames(parser, file).used].sort(),
      imports: importSummaries(parser, [file]),
      crossFile: facts.get(snapshot.file),
      // Keep AST-derived edits with the finding; other plans are derived after the loop.
      findings: structuredClone(run.findings.slice(findingStart)),
      checked: quality.data.qualityDimensions.filter((d, index) =>
        d.checkedFiles.length > before[index].checked).map(d => d.id),
      missing: quality.data.qualityDimensions.flatMap((d, index) => {
        const start = before[index].missing;
        return d.missing.slice(start).map((zh, offset) => ({
          id: d.id, zh, en: d.missingEn[start + offset] ?? zh }));
      }),
      dimensions: quality.data.qualityDimensions.map((d, index) => ({
        id: d.id, findingIds: d.findingIds.slice(before[index].findings) }))
        .filter(item => item.findingIds.length > 0),
      maxStateConsumers: Number(quality.dimension('state-granularity').metrics.maxObservedConsumers ?? 0)
    });
    if (memoryPhases.hasSubscribers) memoryPhases.publish({ stage: 'source-analysis-end', runId: run.runId, file: snapshot.file });
  }
  return { fresh, facts, reparseMs };
}

function completeSourceReport(input: ScanInput, quality: QualityAnalysis, exclusion: QualityExcludeLoad | undefined): void {
  const run = quality.run;
  run.findings = [...new Map(run.findings.map(f => [f.id, f])).values()];
  const snapshotsByPath = new Map(input.files.map(file => [file.file, file]));
  // Quick Fix 只生成可预览的局部编辑，不写文件；其它规则保持人工处置。
  for (const finding of run.findings) {
    const snapshot = snapshotsByPath.get(finding.file);
    if (!snapshot) continue;
    const before = snapshot.text.slice(finding.range.start, finding.range.end);
    if (finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE' && before.trim()) {
      // 规则生成范围已排除注释，且两处字面量相同；删除后一处是确定性局部编辑。
      finding.fixCapability = 'safe-local';
      finding.fixPlan = { file: finding.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
        edits: [{ start: finding.range.start, end: finding.range.end, expectedText: before, newText: '' }] };
      finding.suggestion += ' 预览：删除后一处重复设置，保留第一次赋值。';
    }
  }
  const metadataEvidence = run.evidence.filter(e => e.source === 'SDK/ets/oh-uni-package.json');
  const materialEvidence = run.evidence.filter(e => ['SDK/ets/oh-uni-package.json',
    'SDK/ets/component/common.d.ts', 'SDK/ets/component/select.d.ts'].includes(e.source));
  const declarationEvidence = run.evidence.filter(e => e.source === 'SDK/ets/oh-uni-package.json' ||
    e.source.startsWith('SDK/ets/component/'));
  for (const finding of run.findings) if (finding.applicableVersions.startsWith('SDK')) finding.evidence.push(
    ...(finding.ruleId === 'ARKUI-API-VERSION' ? materialEvidence :
      finding.ruleId === 'ARKUI-SDK-DECLARATION-VERSION' ? declarationEvidence : metadataEvidence).map(e => e.id));
  // A product scan reports product code: test sources, mocks and generated
  // fixtures stay out, and the count is stated rather than dropped silently.
  // The user's exclusion file is a separate, later filter so test semantics
  // cannot be weakened by a configuration change. Apply it after every rule
  // has run, otherwise AST findings added later would leak back in.
  if (input.scanScope === 'project') {
    const configuredMatches: QualityExcludeMatch[] = [];
    let testRemoved = 0;
    const kept = run.findings.filter(finding => {
      if (isTestPath(finding.file)) { testRemoved += 1; return false; }
      const match = qualityExcludeMatch(finding.file, exclusion?.config);
      if (match) { configuredMatches.push(match); return false; }
      return true;
    });
    const summary = qualityExcludeSummary(configuredMatches, testRemoved);
    quality.data.excluded = summary;
    run.findings = kept;
    // 排除计数是“已陈述的信息项”，不是缺证：写入 data.excluded 供报告展示，
    // 不进入 missing，否则质量门禁会把含测试文件的工程恒判为 incomplete。
  }
  run.missing = [...new Set(run.missing)];
}

/** An explicit parse context for pasted build bodies. It never changes a source file or supplies missing symbols. */
async function scanBody(input: ScanInput): Promise<QualityRun> {
  const snapshots = validateSnapshots(input.files);
  if (snapshots.length !== 1 || !snapshots[0].file.endsWith('.ets') || input.scanScope === 'project' || input.qualityFiles?.length)
    throw Error('INPUT: arkui-body requires one ETS snippet without project scope');
  const snapshot = snapshots[0], prefix = '@ComponentV2 struct __QualLensSnippet { build() {\n';
  const text = `${prefix}${snapshot.text}\n} }`;
  // A synthetic build-body wrapper is not a project file; never seed the incremental cache with it.
  const run = await scan({ ...input, cacheDirectory: undefined, sourceMode: 'file',
    files: [{ ...snapshot, text, contentHash: contentHash(text) }] });
  // Closing the supplied context and injecting declarations must not manufacture a valid snippet.
  if (!run.errors.length && run.status !== 'cancelled' && run.environment.parserVersion) {
    const parser = discoverParser(input.parserPath), file = parser.parse(snapshot.file, text), k = parser.SyntaxKind;
    const component = file.statements[0];
    const members = component?.members?.filter((m: AstNode) => m.kind !== k.Constructor);
    if (file.statements.length !== 1 || component.kind !== k.StructDeclaration || members?.length !== 1 ||
      members[0].name?.getText(file) !== 'build') {
      run.status = 'incomplete'; run.errors.push(`${snapshot.file}:0: 片段必须位于单一 build 内部`);
    }
  }
  const oldEvidence = `source:${snapshot.file}:${contentHash(text).slice(0, 12)}`;
  const originalEvidence = `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`;
  run.inputHash = stableHash({ mode: 'arkui-body', original: snapshot, analysis: run.inputHash });
  run.environment.sourceMode = 'arkui-body';
  run.environment.parseContext = 'explicit-build-body-v1';
  const remappedIds = new Map<string, string>();
  run.findings = run.errors.length ? [] : run.findings.filter(f =>
    f.range.start >= prefix.length && f.range.end <= prefix.length + snapshot.text.length).map(f => {
      const { fixPlan, ...finding } = f;
      const range = { start: f.range.start - prefix.length, end: f.range.end - prefix.length };
      const position = positionAt(snapshot.text, range.start);
      const id = stableHash([f.ruleId, snapshot.file, range, 'arkui-body']).slice(0, 24);
      remappedIds.set(f.id, id);
      const edits = fixPlan?.edits.map(edit => ({ ...edit, start: edit.start - prefix.length, end: edit.end - prefix.length }));
      return { ...finding, id, range, ...position, ...(edits?.length ? {
        fixPlan: { ...fixPlan, file: snapshot.file, revision: snapshot.revision, contentHash: snapshot.contentHash, edits } } : {}),
        evidence: f.evidence.map(e => e === oldEvidence ? originalEvidence : e),
        fixCapability: edits?.length ? 'safe-local' as const : 'manual' as const };
    });
  run.evidence = run.evidence.map(e => ({ ...e, inputHash: run.inputHash,
    ...(e.id === oldEvidence ? { id: originalEvidence, contentHash: snapshot.contentHash,
      result: run.errors.length ? 'incomplete' : 'parsed-build-body' } : {}) }));
  run.errors = run.errors.map(error => error.replace(
    /^(.+):(\d+):/, (_match, file, offset) => `${file}:${Math.max(0, Number(offset) - prefix.length)}:`));
  const data = run.data as ScanQualityData;
  for (const dimension of data.qualityDimensions) {
    // IDs include original offsets; re-project membership after dropping virtual wrapper findings.
    dimension.findingIds = dimension.findingIds.flatMap(id => remappedIds.has(id) ? [remappedIds.get(id)!] : []);
    if (dimension.checkedFiles.length) {
      dimension.missing.push('显式 build 片段分析；未提供的字段、组件定义和外围生命周期未补造或验证');
      dimension.missingEn.push('Explicit build-body analysis; missing fields, components and lifecycle context were not supplied or verified');
      dimension.status = 'partial';
    }
  }
  return run;
}
