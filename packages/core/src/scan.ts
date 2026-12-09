import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { contentHash, LineIndex, positionAt, stableHash, SCHEMA_VERSION, CORE_VERSION, type TextSnapshot, type QualityRun, type Finding } from '@quallens/contracts';
import { discoverParser, type ArkParser, type AstNode } from './parser.js';
import { isTestPath } from './test-files.js';
import { qualityExcludeMatch, qualityExcludeSummary, readQualityExclude, type QualityExcludeMatch } from './quality-exclude.js';
import { QualityAnalysis, type ScanQualityData } from './quality-analysis.js';
import { qualityRuleConfidence, qualityRuleSeverity } from './quality-rule-severity.js';
import { MAX_QUALITY_FINDINGS } from './quality-analysis.js';
import { checkCancelled, qualityLimits, validateSnapshots, type QualityOptions } from './quality-inputs.js';
import { qualitySdk, qualitySdkRoot, sdkDeclarationFingerprint, sourceNames } from './quality-sdk.js';
import { analyzeQualityAst } from './quality-ast.js';
import { analyzeDeprecatedApi, importSummaries, loadApiDeprecationsForImports, sdkEtsRoot,
  type ImportSummary } from './quality-deprecated.js';
import { analyzeQualityProject, readQualityProject } from './quality-project.js';
import { ScanCache, type CachedFileAnalysis } from './scan-cache.js';
import type { ModuleScope } from './module-scope.js';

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
}
const components = new Set(['Column', 'Row', 'Stack', 'Flex', 'Text', 'Button', 'Image', 'List', 'ListItem',
  'Grid', 'GridItem', 'Scroll', 'Swiper', 'Tabs', 'TabContent', 'Navigation', 'NavDestination',
  'TextInput', 'TextArea', 'Toggle', 'Checkbox', 'Progress', 'LoadingProgress', 'Blank', 'Divider', 'Select', 'Slider']);
/** HarmonyOS 7 / API 26 新增容器；旧编译目标没有对应声明。 */
const api26Containers = new Set(['LazyColumnLayout', 'LazyVWaterFlowLayout']);
/** API 26 新增生命周期装饰器。 */
const api26Decorators = new Set(['ComponentActive', 'ComponentInactive']);
const reactive = new Set(['State', 'Local', 'Param', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume']);
/** Attributes whose literal argument can be repeated without changing the effective value. */
const duplicateLiteralAttributes = new Set(['width', 'height', 'opacity', 'padding', 'margin', 'borderRadius',
  'fontSize', 'fontColor', 'backgroundColor', 'visibility', 'align', 'layoutWeight', 'aspectRatio', 'zIndex']);
export const RULE_VERSION = '0.11.0';

const englishRules: Record<string, [string, string]> = {
  'ARKUI-NESTING-DEPTH': ['Component nesting exceeds the configured review depth.',
    'Review layout responsibilities and reusable boundaries; static nesting does not prove runtime jank.'],
  'ARKUI-BUILD-COMPLEXITY': ['The build method exceeds the configured component-constructor review budget.',
    'Review build responsibilities and reusable boundaries; the static count is not a frame-rate measurement.'],
  'ARKUI-API-VERSION': ['This material API requires compile SDK API 26.0.0 or later.',
    'Upgrade the compile SDK or use a supported API. A runtime guard cannot supply missing compile declarations. Source: SDK common.d.ts / select.d.ts @since 26.0.0.'],
  'ARKUI-MATERIAL-TABCONTENT': ['TabContent does not support directly applying immersive material.',
    'Apply material to a supported bottom tab bar; review barOverlap, orientation and BarPosition.End. Source: immersive material component adaptation guide.'],
  'ARKUI-API26-CONTAINER': ['This lazy container requires compile SDK API 26.0.0 or later.',
    'Raise the compile/target SDK to API 26 or use List/WaterFlow with lazy data sources. Source: SDK ets/component/common.d.ts and ArkUI API 26 container declarations.'],
  'ARKUI-API26-DECORATOR': ['@ComponentActive/@ComponentInactive require compile SDK API 26.0.0 or later.',
    'Raise the compile SDK to API 26 or remove the lifecycle decorator; a runtime version check cannot supply missing declarations. Source: ArkUI API 26 lifecycle decorator declarations.'],
  'ARKUI-SYSTEM-MATERIAL-CONFLICT': ['systemMaterial already drives background color, border and shadow; the same component also sets one of those attributes.',
    'Keep one source of truth: use systemMaterial alone, or remove the duplicated backgroundColor/borderColor/borderWidth/shadow. Source: SDK common.d.ts systemMaterial note and immersive material best practice.'],
  'ARKUI-DUPLICATE-ATTRIBUTE': ['The same literal attribute is set twice consecutively.',
    'Remove the second redundant literal assignment while preserving the effective value.'],
  'ARKUI-STATE-SELF-ASSIGN': ['Reactive state is assigned to itself; the update may be redundant.',
    'Review the update intent and avoid ineffective notifications. State migration is not automatic.'],
  'ARKUI-STATE-COPY-ONLY': ['Consumed reactive state is replaced only by a shallow copy; update scope may expand.',
    'Review object identity and iteration effects before replacing the whole value; member updates are not substituted automatically.']
};

/** 扫描只消费原始快照并返回结果/编辑计划，不写用户源码。 */
export async function scan(input: ScanInput): Promise<QualityRun> {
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
  let inputHash = stableHash({ files: input.files, configurationHash: input.configurationHash,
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
    run.finishedAt = new Date().toISOString(); return run; };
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
  const parseOne = async (snapshot: TextSnapshot) => {
    await new Promise<void>(resolve => setImmediate(resolve));
    checkCancelled(input.signal);
    const file = parser.parse(snapshot.file, snapshot.text);
    parsed.set(snapshot.file, file);
    return file;
  };
  for (const snapshot of input.files) if (!reusable.has(snapshot.file)) await parseOne(snapshot);
  timings.parseMs = performance.now() - phase; phase = performance.now();
  // Cached entries carry only serializable metadata (names/imports), so SDK and
  // deprecation identity can be rebuilt without caching ASTs or trusting stale results.
  const usedNames = () => {
    const names = new Set<string>();
    for (const entry of reusable.values()) for (const name of entry.names) names.add(name);
    for (const file of parsed.values()) if (!file.parseDiagnostics.length)
      for (const name of sourceNames(parser, file).used) names.add(name);
    return names;
  };
  const importList = (): ImportSummary[] => {
    const imports: ImportSummary[] = [];
    for (const entry of reusable.values()) imports.push(...entry.imports);
    imports.push(...importSummaries(parser, [...parsed.values()]));
    return imports;
  };
  // Subset-independent identity: a batched run must share one cache generation
  // with the single-run scan even though each batch loads different declarations.
  const sdkIdentity = cache ? await sdkDeclarationFingerprint(input.sdkDeclarationsPath, sdkEtsRoot()) : '';
  const identityFor = (sdk: { version: string | null; api: string | null }) => stableHash({
    schema: 'quallens.scan-cache/1', rules: RULE_VERSION,
    parser: { version: parser.version, sdkVersion: parser.sdkVersion },
    sdk: { version: sdk.version, api: sdk.api, fingerprint: sdkIdentity, root: qualitySdkRoot(input.sdkDeclarationsPath) },
    options: { maxDepth: input.maxDepth ?? 5, maxBuildComponents: input.maxBuildComponents ?? 80,
      targetApi: input.targetApi === undefined ? 20 : input.targetApi, maxStateConsumers: limits.maxStateConsumers },
    scanScope: input.scanScope ?? 'current-file', configurationHash: input.configurationHash ?? null,
    moduleScope: input.moduleScope?.inputHash ?? null, selectedModules: input.selectedModules ?? null,
    exclusion: exclusion?.hash ?? null, sourceMode: input.sourceMode ?? 'file',
    parserPath: input.parserPath ?? null, sdkDeclarationsPath: input.sdkDeclarationsPath ?? null });
  let sdkStarted = performance.now();
  let sdk = await qualitySdk(parser, usedNames(), input.sdkDeclarationsPath, input.signal);
  let deprecationsStarted = performance.now();
  let deprecations = await loadApiDeprecationsForImports(parser, importList(), input.signal);
  timings.sdkMs = deprecationsStarted - sdkStarted;
  timings.deprecationsMs = performance.now() - deprecationsStarted;
  let cacheIdentity = cache ? identityFor(sdk) : undefined;
  let cacheInvalidated = false;
  if (cache && cacheLoad?.status === 'loaded' && cacheLoad.identity !== cacheIdentity) {
    // Rules, SDK, options, scope or exclusion changed: discard every entry and
    // re-analyze from source rather than mixing generations in one report.
    reusable.clear();
    parsed.clear();
    const reparsedAt = performance.now();
    for (const snapshot of input.files) await parseOne(snapshot);
    timings.parseMs += performance.now() - reparsedAt;
    sdkStarted = performance.now();
    sdk = await qualitySdk(parser, usedNames(), input.sdkDeclarationsPath, input.signal);
    timings.sdkMs += performance.now() - sdkStarted;
    deprecationsStarted = performance.now();
    deprecations = await loadApiDeprecationsForImports(parser, importList(), input.signal);
    timings.deprecationsMs += performance.now() - deprecationsStarted;
    cacheIdentity = identityFor(sdk);
    cacheInvalidated = true;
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
  const k = parser.SyntaxKind;
  const fresh = new Map<string, CachedFileAnalysis>();
  for (const snapshot of input.files) {
    const evidenceId = `source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`;
    const lines = new LineIndex(snapshot.text);
    const cached = reusable.get(snapshot.file);
    if (cached) {
      // Reuse is bound to the same content hash and revision, and the whole cache
      // was validated against one analysis identity before this loop.
      // Position is derived data: recompute so a cache written before line/column existed still annotates.
      for (const finding of cached.findings)
        run.findings.push({ ...structuredClone(finding), ...lines.at(finding.range.start) });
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
    // 长工程按文件交出控制权；Bridge 中单文件解析放在可终止 worker 内。
    await new Promise<void>(resolve => setImmediate(resolve));
    checkCancelled(input.signal);
    const file = parsed.get(snapshot.file)!;
    const findingStart = run.findings.length;
    const checkedBefore = new Map(quality.data.qualityDimensions.map(dimension => [dimension.id, dimension.checkedFiles.length]));
    const missingBefore = new Map(quality.data.qualityDimensions.map(dimension => [dimension.id, dimension.missing.length]));
    const membershipBefore = new Map(quality.data.qualityDimensions.map(dimension => [dimension.id, dimension.findingIds.length]));
    if (file.parseDiagnostics.length) {
      run.status = 'incomplete';
      for (const id of ['arkts-contract', 'nesting', 'state-granularity', 'common-attributes', 'page-performance', 'leak-lifecycle', 'component-spec', 'concurrency', 'api-deprecation'] as const)
        quality.missing(id, `${snapshot.file}: 语法无效，未完成 AST 分析`, `${snapshot.file}: Invalid syntax prevented AST analysis`);
      for (const diagnostic of file.parseDiagnostics) run.errors.push(`${snapshot.file}:${diagnostic.start}: ${typeof diagnostic.messageText === 'string' ? diagnostic.messageText : JSON.stringify(diagnostic.messageText)}`);
    } else {
      analyzeQualityAst(quality, parser, file, snapshot, sdk, limits, input.targetApi === undefined ? 20 : input.targetApi);
      analyzeDeprecatedApi(quality, parser, file, snapshot, deprecations, sdk.version, input.targetApi === undefined ? 20 : input.targetApi);
      const text = (n: AstNode) => n?.getText(file) ?? '';
      const decorators = (n: AstNode): string[] => (n.modifiers ?? n.decorators ?? [])
        .filter((m: AstNode) => m.kind === k.Decorator)
        .map((m: AstNode) => text(m.expression).split('(')[0]);
      const enclosingStruct = (n: AstNode): AstNode => {
        for (let p = n.parent; p; p = p.parent) {
          if ([k.FunctionExpression, k.FunctionDeclaration, k.ClassDeclaration].includes(p.kind)) return undefined;
          if (p.kind === k.StructDeclaration) return p;
        }
      };
      const renderScope = (n: AstNode): boolean => {
        for (let p = n.parent; p; p = p.parent)
          if (p.kind === k.MethodDeclaration || p.kind === k.FunctionDeclaration)
            return text(p.name) === 'build' && !!enclosingStruct(p) || decorators(p).some(d => ['Builder', 'LocalBuilder'].includes(d));
        return false;
      };
      const rootCall = (n: AstNode): AstNode => {
        if (n?.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression) return rootCall(n.expression.expression);
        return n;
      };
      const uiRoot = (n: AstNode): boolean => {
        const root = rootCall(n);
        return root && [k.EtsComponentExpression, k.CallExpression].includes(root.kind) &&
          root.expression?.kind === k.Identifier && components.has(text(root.expression)) && renderScope(n);
      };
      const consumed = (struct: AstNode, property: string): boolean => {
        let found = false;
        function inspect(n: AstNode) {
          if (n.kind === k.PropertyAccessExpression && n.expression?.kind === k.ThisKeyword &&
            text(n.name) === property && renderScope(n)) found = true;
          parser.forEachChild(n, inspect);
        }
        if (struct) inspect(struct);
        return found;
      };
      function finding(ruleId: string, category: Finding['category'], n: AstNode, message: string, suggestion: string,
        start = n.getStart(file), end = n.getEnd()): Finding | undefined {
        if (!quality.capacity(category === 'state' ? 'state-granularity' : category === 'attribute' ? 'common-attributes' : 'nesting')) return;
        const f: Finding = { id: stableHash([ruleId, snapshot.file, start, end]).slice(0, 24), ruleId, category,
          severity: qualityRuleSeverity(ruleId), confidence: qualityRuleConfidence(ruleId), file: snapshot.file,
          range: { start, end }, ...lines.at(start), message, messageEn: englishRules[ruleId]?.[0], evidence: [evidenceId],
          applicableVersions: category === 'state' ? 'ArkUI V1/V2; static state update risk' : 'ArkUI ETS AST; internal static review policy',
          suggestion, suggestionEn: englishRules[ruleId]?.[1], fixCapability: 'manual', status: 'open' };
        if (ruleId === 'ARKUI-API-VERSION') f.applicableVersions = 'SDK ets/component/common.d.ts / select.d.ts @since 26.0.0';
        run.findings.push(f);
        return f;
      }
      // systemMaterial 已接管背景色、边框与阴影；同节点再设置这些属性属于 API 26 行为变更下的重复来源。
      const materialConflict = (root: AstNode) => {
        let upper = root;
        const attributes = new Map<string, AstNode>();
        while (upper.parent?.kind === k.PropertyAccessExpression && upper.parent.expression === upper &&
          upper.parent.parent?.kind === k.CallExpression) {
          upper = upper.parent.parent;
          const name = text(upper.expression?.name);
          if (name) attributes.set(name, upper.expression?.name ?? upper);
        }
        const material = attributes.get('systemMaterial');
        if (!material) return;
        const conflicts = ['backgroundColor', 'borderColor', 'borderWidth', 'shadow'].filter(name => attributes.has(name));
        if (conflicts.length)
          finding('ARKUI-SYSTEM-MATERIAL-CONFLICT', 'attribute', material,
            `systemMaterial 已接管背景、边框与阴影，同一组件仍设置 ${conflicts.join('、')}`,
            '保留单一来源：只使用 systemMaterial，或移除重复的 backgroundColor/borderColor/borderWidth/shadow。来源：SDK common.d.ts systemMaterial 说明与沉浸光感最佳实践。');
      };
      const visit = (n: AstNode, depth: number): number => {
        const component = n.kind === k.EtsComponentExpression && renderScope(n);
        const nextDepth = component ? depth + 1 : depth;
        if (component && api26Containers.has(text(n.expression)) && input.targetApi !== null && (input.targetApi ?? 20) < 26)
          finding('ARKUI-API26-CONTAINER', 'structure', n.expression,
            `${text(n.expression)} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
            '升级编译/目标 SDK 到 API 26，或改用 List/WaterFlow 配合懒加载数据源；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：SDK ets/component API 26 容器声明。');
        if (n.kind === k.StructDeclaration && input.targetApi !== null && (input.targetApi ?? 20) < 26)
          for (const modifier of (n.modifiers ?? n.decorators ?? []) as AstNode[]) {
            if (modifier.kind !== k.Decorator) continue;
            const name = text(modifier.expression).split('(')[0];
            if (api26Decorators.has(name))
              finding('ARKUI-API26-DECORATOR', 'structure', modifier,
                `@${name} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
                '升级编译 SDK 到 API 26，或移除该生命周期装饰器；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：ArkUI API 26 生命周期装饰器声明。');
          }
        if (component || n.kind === k.CallExpression && rootCall(n) === n && uiRoot(n)) materialConflict(n);
        if (n.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression && uiRoot(n)) {
          const property = text(n.expression.name);
          const componentName = text(rootCall(n).expression);
          if (['systemMaterial', 'menuSystemMaterial'].includes(property)) {
            if (input.targetApi !== null && (input.targetApi ?? 20) < 26)
              finding('ARKUI-API-VERSION', 'attribute', n.expression.name,
                `${property} 需要编译目标 API 26.0.0+，当前 API ${input.targetApi ?? 20}`,
                '升级目标 SDK 或采用当前 SDK 支持的接口；运行时版本判断不能提供旧编译 SDK 缺少的声明。来源：SDK ets/component/common.d.ts 与 select.d.ts @since 26.0.0。');
            else if (input.targetApi !== null && componentName === 'TabContent' && property === 'systemMaterial')
              finding('ARKUI-MATERIAL-TABCONTENT', 'attribute', n.expression.name,
                'TabContent 不支持直接设置沉浸光感',
                '将材质配置放在符合条件的 Tabs 底部 TabBar；检查 barOverlap、方向与 BarPosition.End。来源：官方沉浸光感组件适配指南。');
          }
          const previous = n.expression.expression;
          if (duplicateLiteralAttributes.has(property) && previous?.kind === k.CallExpression &&
            previous.expression?.kind === k.PropertyAccessExpression && text(previous.expression.name) === property &&
            n.arguments?.length === 1 && previous.arguments?.length === 1 &&
            [k.StringLiteral, k.NumericLiteral, k.TrueKeyword, k.FalseKeyword].includes(n.arguments[0].kind) &&
            text(n.arguments[0]) === text(previous.arguments[0])) {
            const start = previous.getEnd();
            const end = n.getEnd();
            // 包含注释时不自动删，避免删掉用户说明。
            if (!/\/[/*]/.test(snapshot.text.slice(start, end))) {
              finding('ARKUI-DUPLICATE-ATTRIBUTE', 'attribute', n,
                `连续重复设置相同 ${property} 属性`, '移除后一处重复字面量设置，保留有效值。', n.expression.name.getStart(file) - 1, end);
            }
          }
        }
        if (n.kind === k.MethodDeclaration && text(n.name) === 'build' && enclosingStruct(n)) {
          let count = 0;
          function countComponents(child: AstNode) {
            if (child.kind === k.EtsComponentExpression || child.kind === k.CallExpression && uiRoot(child) &&
              child.expression?.kind === k.Identifier) count++;
            parser.forEachChild(child, countComponents);
          }
          countComponents(n);
          if (count > (input.maxBuildComponents ?? 80))
            finding('ARKUI-BUILD-COMPLEXITY', 'structure', n.name, `build 包含 ${count} 个组件构造，超过配置 ${input.maxBuildComponents ?? 80}`,
              '检查 build 职责与可复用组件边界；该静态计数用于审查，不直接证明帧率或运行性能。');
        }
        if (n.kind === k.BinaryExpression && n.operatorToken?.kind === k.EqualsToken &&
          n.left?.kind === k.PropertyAccessExpression && n.left.expression?.kind === k.ThisKeyword) {
          const struct = enclosingStruct(n);
          const property = struct?.members?.find((m: AstNode) => m.kind === k.PropertyDeclaration && text(m.name) === text(n.left.name));
          if (property && decorators(property).some(d => reactive.has(d))) {
            if (text(n.left) === text(n.right))
              finding('ARKUI-STATE-SELF-ASSIGN', 'state', n, '响应式状态被赋回自身，可能产生无效更新', '核对更新意图，避免无效通知；不自动进行状态管理迁移。');
            const elements = n.right?.kind === k.ArrayLiteralExpression ? n.right.elements :
              n.right?.kind === k.ObjectLiteralExpression ? n.right.properties : [];
            if (elements?.length === 1 && [k.SpreadElement, k.SpreadAssignment].includes(elements[0].kind) &&
              text(elements[0].expression) === text(n.left) && consumed(struct, text(n.left.name))) {
              const f = finding('ARKUI-STATE-COPY-ONLY', 'state', n, '已消费的响应式状态仅整体浅复制，可能扩大更新范围',
                '核对是否需要新的对象身份或迭代副作用；没有实际值变化时审查整体替换的必要性，不自动改为成员更新。');
              if (f) f.confidence = 0.85;
            }
          }
        }
        let deepest = nextDepth;
        parser.forEachChild(n, child => { deepest = Math.max(deepest, visit(child, nextDepth)); });
        const maxDepth = input.maxDepth ?? 5;
        if (component && nextDepth === maxDepth + 1) {
          const f = finding('ARKUI-NESTING-DEPTH', 'structure', n.expression,
            `此分支组件嵌套最深 ${deepest} 层，超过配置 ${maxDepth} 层`, '检查布局职责与可复用组件边界；此项是静态结构线索，不代表已发生卡顿。');
          if (f) {
            f.messageEn = `This branch reaches ${deepest} component levels, above the configured review threshold of ${maxDepth}.`;
            if (deepest === nextDepth) f.severity = 'low';
          }
        }
        return deepest;
      };
      visit(file, 0);
    }
    run.evidence.push({ id: evidenceId, source: snapshot.file, sourceVersion: snapshot.revision,
      inputHash, contentHash: snapshot.contentHash, createdAt: startedAt, environment: run.environment,
      result: file.parseDiagnostics.length ? 'incomplete' : 'parsed', missing: [] });
    if (!file.parseDiagnostics.length) fresh.set(snapshot.file, {
      contentHash: snapshot.contentHash, revision: snapshot.revision,
      names: [...sourceNames(parser, file).used].sort(),
      imports: importSummaries(parser, [file]),
      // Captured before fix plans are attached; the post-loop planner re-derives them.
      findings: structuredClone(run.findings.slice(findingStart)),
      checked: quality.data.qualityDimensions.filter(dimension =>
        dimension.checkedFiles.length > (checkedBefore.get(dimension.id) ?? 0)).map(dimension => dimension.id),
      missing: quality.data.qualityDimensions.flatMap(dimension => {
        const before = missingBefore.get(dimension.id) ?? 0;
        return dimension.missing.slice(before).map((zh, index) => ({
          id: dimension.id, zh, en: dimension.missingEn[before + index] ?? zh }));
      }),
      dimensions: quality.data.qualityDimensions.map(dimension => ({
        id: dimension.id, findingIds: dimension.findingIds.slice(membershipBefore.get(dimension.id) ?? 0) }))
        .filter(item => item.findingIds.length > 0),
      maxStateConsumers: Number(quality.dimension('state-granularity').metrics.maxObservedConsumers ?? 0)
    });
  }
  timings.analysisMs = performance.now() - phase; phase = performance.now();
  run.findings = [...new Map(run.findings.map(f => [f.id, f])).values()];
  // Quick Fix 只生成可预览的局部编辑，不写文件；其它规则保持人工处置。
  for (const finding of run.findings) {
    const snapshot = input.files.find(file => file.file === finding.file);
    if (!snapshot) continue;
    const before = snapshot.text.slice(finding.range.start, finding.range.end);
    if (finding.ruleId === 'ARKUI-STATE-SELF-ASSIGN' && before.trim()) {
      finding.fixCapability = 'safe-local';
      finding.fixPlan = { file: finding.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
        edits: [{ start: finding.range.start, end: finding.range.end, expectedText: before, newText: '' }] };
      finding.suggestion += ' 预览：删除该无效赋值，不修改其它语句。';
    } else if (finding.ruleId === 'ARKUI-IMAGE-DECODE-SIZE' && before.trim()) {
      finding.fixCapability = 'safe-local';
      finding.fixPlan = { file: finding.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
        edits: [{ start: finding.range.end, end: finding.range.end, expectedText: '', newText: '.autoResize(true)' }] };
      finding.suggestion += ' 预览：在图片调用后追加 .autoResize(true)。';
    } else if (finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE' && before.trim()) {
      // 规则生成范围已排除注释，且两处字面量相同；删除后一处是确定性局部编辑。
      finding.fixCapability = 'safe-local';
      finding.fixPlan = { file: finding.file, revision: snapshot.revision, contentHash: snapshot.contentHash,
        edits: [{ start: finding.range.start, end: finding.range.end, expectedText: before, newText: '' }] };
      finding.suggestion += ' 预览：删除后一处重复设置，保留第一次赋值。';
    }
  }
  for (const finding of run.findings) if (finding.applicableVersions.startsWith('SDK')) finding.evidence.push(
    ...run.evidence.filter(evidence => evidence.source === 'SDK/ets/oh-uni-package.json' ||
      finding.ruleId === 'ARKUI-API-VERSION' && ['SDK/ets/component/common.d.ts', 'SDK/ets/component/select.d.ts'].includes(evidence.source)).map(evidence => evidence.id));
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
      const entries = new Map(cacheLoad?.entries ?? []);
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
