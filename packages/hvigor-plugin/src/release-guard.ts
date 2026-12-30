import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stableHash } from '@quallens/contracts';
import { readZipEntries, discoverParser, firstStudioRoot, executableSuffix } from '@quallens/core';
import type { KitBuildState, KitModuleState } from './kit-policy.js';

const signatures = ['@quallens/debug-kit', 'QUALLENS_DEBUG_KIT_RUNTIME', 'QUALLENS_DEBUG_KIT_RESOURCE',
  'quallens-issue-package', 'quallens_debug_session', 'quallens_vconsole'];
const demoSignatures = ['FaultLab', 'DemoSession', 'FaultLogReceiver', 'FaultCases',
  'http://127.0.0.1:18765', 'http://127.0.0.1:18766', 'https://example.com'];
const validationBundle = 'io.quallens.quality.validation';
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const behaviorChecks = ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'];
export interface ArtifactFacts { contentHash: string; uncompressedBytes: number; policyIdentity: string }
const observationPhases = ['cold', 'background', 'resume', 'event'] as const;
const observationCounters = ['listener', 'preferencesOpen', 'preferencesRead', 'collection'] as const;
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 一轮的四个完整时段必须来自同一次启动；没有起止标记的空轨迹不等于观察到了零次调用。 */
function matchesTrace(trace: unknown, observation: Record<string, unknown>, group: Record<string, unknown>,
  round: Record<string, unknown>, positive: boolean): boolean {
  if (!object(trace) || trace.schemaVersion !== 'quallens.process-trace/1' ||
    ['api','deviceKind','deviceHash','systemBuild','observer','procedureHash'].some(k => trace[k] !== observation[k]) ||
    trace.launchId !== round.launchId || trace.contentHash !== group.contentHash || trace.policyIdentity !== group.policyIdentity ||
    trace.subject !== (positive ? 'debug' : 'release') || trace.kitEnabled !== positive ||
    !Array.isArray(trace.events) || trace.events.length < 8 || trace.events.length > 100_000) return false;
  const events: readonly unknown[] = trace.events;
  let index = 0;
  for (const phase of observationPhases) {
    const start = events[index++];
    if (!object(start) || start.phase !== phase || start.kind !== 'begin') return false;
    const totals = { listener:0, preferencesOpen:0, preferencesRead:0, collection:0 };
    let ended = false;
    while (index < events.length) {
      const event: unknown = events[index++];
      if (!object(event) || event.phase !== phase) return false;
      if (event.kind === 'end') { ended = true; break; }
      const counter = observationCounters.find(value => value === event.kind);
      if (!counter) return false;
      totals[counter]++;
    }
    const declared = round[phase];
    if (!ended || !object(declared) || observationCounters.some(k => totals[k] !== declared[k])) return false;
  }
  return index === events.length;
}
/** 只判定本包、本策略和同设备正对照；跨 API、跨策略矩阵另行汇总。 */
export function validProcessObservation(raw: unknown, facts: ArtifactFacts, verifiedTraces: ReadonlyMap<string, unknown>): boolean {
  const obj = object;
  const label = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 256;
  const digest = (v: unknown): boolean => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  if (!(verifiedTraces instanceof Map) || !obj(raw) || raw.schemaVersion !== 'quallens.process-observation/1' || raw.deviceKind !== 'physical' ||
    !Number.isSafeInteger(raw.api) || Number(raw.api) < 20 || !digest(raw.deviceHash) || !digest(raw.procedureHash) ||
    !label(raw.systemBuild) || !label(raw.observer) || !obj(raw.positive) || !obj(raw.release) ||
    raw.positive.contentHash === raw.release.contentHash || !digest(raw.positive.contentHash) || !digest(raw.positive.policyIdentity) ||
    raw.release.policyIdentity === raw.positive.policyIdentity || raw.release.contentHash !== facts.contentHash ||
    raw.release.policyIdentity !== facts.policyIdentity) return false;
  const ids = new Set<string>(), files = new Set<string>();
  const counts = observationCounters;
  for (const [i, group] of [raw.positive,raw.release].entries()) {
    if (!Array.isArray(group.rounds) || group.rounds.length < 2 || group.rounds.length > 128) return false;
    for (const record of group.rounds) {
      if (!obj(record) || !label(record.launchId) || ids.has(record.launchId) || !label(record.traceFile) ||
        files.has(record.traceFile) || !matchesTrace(verifiedTraces.get(record.traceFile), raw, group, record, i === 0)) return false;
      ids.add(record.launchId); files.add(record.traceFile);
      const observed = new Set<string>();
      for (const name of observationPhases) {
        const phase = record[name];
        if (!obj(phase)) return false;
        for (const key of counts) {
          const n = phase[key];
          if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || (i === 1 && n !== 0)) return false;
          if (n > 0) observed.add(key);
        }
      }
      if (i === 0 && observed.size !== counts.length) return false;
    }
  }
  return true;
}
export function inspectReleaseEntries(entries: { name: string; data: Buffer }[]): string[] {
  const errors: string[] = [];
  const module = entries.find(e => e.name === 'module.json');
  const app = module && JSON.parse(module.data.toString('utf8')).app;
  if (app?.debug !== false) errors.push('产物debug字段不是false');
  if (!entries.some(e => e.name.endsWith('.abc'))) errors.push('缺少字节码');
  for (const entry of entries) {
    if (/quallens[-_]runtime|quallens[-_]vconsole/i.test(entry.name) ||
      signatures.some(s => entry.data.includes(Buffer.from(s)))) errors.push(`Kit残留: ${entry.name}`);
    if (app?.bundleName === validationBundle && demoSignatures.some(s => entry.data.includes(Buffer.from(s))))
      errors.push(`验证工程故障或 Mock 夹具残留: ${entry.name}`);
    // 唯一 Demo 的扫描样本用这对导出属性与 N-API 调用；消费方同名库不受限制。
    if (app?.bundleName === validationBundle && entry.data.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) &&
      entry.data.includes(Buffer.from('saveJSObject\0')) && entry.data.includes(Buffer.from('napi_create_reference\0')))
      errors.push(`验证工程 Native 扫描夹具残留: ${entry.name}`);
  }
  return errors;
}
export function validateReleaseEvidence(facts: ArtifactFacts, value: any, behaviorReceipt?: any): string[] {
  if (!value) return ['behavior', 'size'];
  if (value.schemaVersion !== '1.0' || value.contentHash !== facts.contentHash || value.policyIdentity !== facts.policyIdentity)
    throw Error('EVIDENCE_IDENTITY: 必须绑定当次产物内容及策略');
  const missing: string[] = [];
  if (!value.behavior) missing.push('behavior');
  else if (value.behavior.status !== 'passed' || !Array.isArray(value.behavior.checks) ||
    behaviorChecks.some(check => !value.behavior.checks.includes(check)) ||
    !Array.isArray(value.behavior.evidenceFiles) || !value.behavior.evidenceFiles.length ||
    !value.behavior.evidenceFiles.includes(value.behavior.receiptFile) ||
    typeof value.behavior.receiptFile !== 'string' ||
    !Number.isFinite(Date.parse(value.behavior.measuredAt)) ||
    !['quallens.release-behavior/1.0','quallens.release-behavior/2.0'].includes(behaviorReceipt?.schemaVersion) ||
    behaviorReceipt.method !== 'device-runtime' || behaviorReceipt.deviceRun !== true ||
    behaviorReceipt.candidateContentHash !== facts.contentHash || behaviorReceipt.policyIdentity !== facts.policyIdentity ||
    behaviorReceipt.measuredAt !== value.behavior.measuredAt ||
    behaviorChecks.some(check => behaviorReceipt.checks?.[check] !== true))
    throw Error('EVIDENCE_BEHAVIOR: 需要与本次 Release 内容及策略一致的设备行为回执');
  if (!value.size) missing.push('size');
  else if (value.size.status !== 'passed' || !/^[a-f0-9]{64}$/.test(value.size.baselineContentHash) ||
    !Number.isSafeInteger(value.size.baselineBytes) || value.size.baselineBytes < 1 ||
    value.size.candidateBytes !== facts.uncompressedBytes ||
    !Number.isSafeInteger(value.size.maximumIncreaseBytes) || value.size.maximumIncreaseBytes < 0 ||
    facts.uncompressedBytes - value.size.baselineBytes > value.size.maximumIncreaseBytes ||
    !Array.isArray(value.size.evidenceFiles) || !value.size.evidenceFiles.length) throw Error('EVIDENCE_SIZE: 同配置基线对比失败');
  return missing;
}
async function checkedFile(root: string, relative: string, limit: number): Promise<Buffer> {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).some(p => p === '..' || p === '.') || relative.includes('\0'))
    throw Error('GUARD_PATH');
  let file = root;
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    if ((await fs.lstat(file)).isSymbolicLink()) throw Error('GUARD_SYMLINK');
  }
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > limit) throw Error('GUARD_SIZE');
  return fs.readFile(file);
}
export function policyEvidenceName(facts: Pick<ArtifactFacts,'contentHash'|'policyIdentity'>): string {
  if (![facts.contentHash, facts.policyIdentity].every(s => /^[a-f0-9]{64}$/.test(s))) throw Error('EVIDENCE_IDENTITY');
  return facts.contentHash + '.' + facts.policyIdentity + '.json';
}
export async function readPolicyEvidence(root: string, facts: ArtifactFacts) {
  for (const [i, name] of [policyEvidenceName(facts), facts.contentHash + '.json'].entries()) {
    let bytes: Buffer;
    try { bytes = await checkedFile(root, name, 1024 * 1024); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    const value = JSON.parse(bytes.toString('utf8'));
    if (i === 1 && value?.policyIdentity !== facts.policyIdentity) continue;
    return { name, value };
  }
  return undefined;
}
async function disassemble(abc: Buffer, output: string): Promise<string> {
  const home = process.env.DEVECO_SDK_HOME;
  const studio = (process.env.DEVECO_HOME ?? firstStudioRoot()) || undefined;
  const candidates = [process.env.QUALLENS_ARK_DISASM,
    home ? path.join(home, `default/openharmony/toolchains/ark_disasm${executableSuffix()}`) : undefined,
    studio ? path.join(studio, `sdk/default/openharmony/toolchains/ark_disasm${executableSuffix()}`) : undefined];
  const tool = (await Promise.all(candidates.map(async p => p && await fs.stat(p).then(s => s.isFile(), () => false) ? p : undefined))).find(Boolean);
  if (!tool) throw Error('GUARD_DISASSEMBLER: 未发现当前SDK的ark_disasm');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-disasm-'));
  try {
    const input = path.join(temp, 'input.abc'), target = path.join(temp, 'output.pa');
    await fs.writeFile(input, abc);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(tool, [input, target], { stdio: ['ignore', 'pipe', 'pipe'] });
      let diagnostic = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); }, 30000);
      for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => {
        if (diagnostic.length < 8192) diagnostic += String(bytes).slice(0, 8192 - diagnostic.length);
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error(`GUARD_DISASM: ${code} ${diagnostic}`)); });
    });
    const text = (await checkedFile(temp, 'output.pa', 256 * 1024 * 1024)).toString('utf8');
    await fs.writeFile(output, text);
    return text;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
export async function verifyKitSources(state: KitBuildState): Promise<void> {
  let count = 0;
  const parser = discoverParser(), k = parser.SyntaxKind;
  for (const module of state.modules) {
    const stack = [path.join(module.root, 'src')];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (++count > 10000) throw Error('GUARD_SOURCE_LIMIT');
        if (entry.isSymbolicLink()) throw Error('GUARD_SOURCE_SYMLINK');
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(file);
        else if (/\.(ets|ts)$/.test(entry.name)) {
          const stat = await fs.stat(file);
          if (stat.size > 4 * 1024 * 1024) throw Error('GUARD_SOURCE_SIZE');
          const text = await fs.readFile(file, 'utf8'), ast = parser.parse(file, text);
          if (ast.parseDiagnostics.length) throw Error(`GUARD_SOURCE_PARSE: ${path.relative(module.root, file)}`);
          for (const statement of ast.statements)
            if ([k.ImportDeclaration, k.ExportDeclaration].includes(statement.kind) &&
              statement.moduleSpecifier?.text === '@quallens/debug-kit')
              throw Error(`GUARD_STATIC_IMPORT: ${path.relative(module.root, file)}，只允许受控动态加载`);
        }
      }
    }
  }
}
export async function verifyRelease(root: string, state: KitBuildState, module: KitModuleState, target: string, outputDir: string) {
  if (!state.policy?.production) return;
  const reportDir = path.join(root, '.quallens/reports');
  await fs.mkdir(reportDir, { recursive: true });
  const report: any = { schemaVersion: '1.0', status: 'incomplete', policy: state.policy, module: module.name, target,
    layers: { dependencies: 'missing', sourceResources: 'missing', artifact: 'missing', behavior: 'missing', size: 'missing' },
    errors: [], missing: [] };
  try {
    const graph = module.context.getAllDependencyInfo();
    if (Object.entries(graph).some(([key, value]) => key.includes('@quallens/debug-kit') ||
      value.name === '@quallens/debug-kit' || Object.keys(value.dependencies ?? {}).includes('@quallens/debug-kit')))
      throw Error('GUARD_DEPENDENCY: 有效依赖图仍包含Kit');
    report.layers.dependencies = 'passed';
    const names = (await fs.readdir(outputDir)).filter(n => /\.(hap|hsp)$/.test(n) && !n.includes('-signed.'));
    if (names.length !== 1) throw Error('GUARD_ARTIFACT: 需要当前target唯一未签名产物');
    const data = await checkedFile(outputDir, names[0], 256 * 1024 * 1024);
    const entries = readZipEntries(data, { count: 20000, entryBytes: 128 * 1024 * 1024,
      totalBytes: 256 * 1024 * 1024, ratio: 1000, dataOnly: false });
    const errors = inspectReleaseEntries(entries);
    if (errors.length) throw Error(errors.join('\n'));
    const facts: ArtifactFacts = { policyIdentity: state.policy.identity,
      contentHash: stableHash(entries.map(e => [e.name, hash(e.data)]).sort((a, b) => a[0].localeCompare(b[0]))),
      uncompressedBytes: entries.reduce((sum, entry) => sum + entry.data.length, 0) };
    report.artifact = { ...facts, sha256: hash(data), file: path.relative(root, path.join(outputDir, names[0])) };
    for (const [index, entry] of entries.filter(e => e.name.endsWith('.abc')).entries()) {
      const assembly = await disassemble(entry.data, path.join(reportDir, `${module.name}-${target}-${index}.pa`));
      if (signatures.some(signature => assembly.includes(signature))) throw Error('GUARD_BYTECODE: 反汇编含Kit加载或运行时');
    }
    report.layers.sourceResources = 'passed'; report.layers.artifact = 'passed';
    const evidenceRoot = path.join(root, '.quallens/release-evidence');
    const evidence = (await readPolicyEvidence(evidenceRoot, facts))?.value;
    let behaviorReceipt: { schemaVersion?: string; observationFile?: string } | undefined;
    const verified = new Set<string>();
    if (evidence) {
      for (const name of [...(evidence.behavior?.evidenceFiles ?? []), ...(evidence.size?.evidenceFiles ?? [])]) {
        if (typeof name !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.files?.[name])) throw Error('EVIDENCE_FILE: 缺少hash');
        const bytes = await checkedFile(evidenceRoot, name, 16 * 1024 * 1024);
        if (hash(bytes) !== evidence.files[name]) throw Error('EVIDENCE_HASH');
        if (bytes.length) verified.add(name);
        if (name === evidence.behavior?.receiptFile) behaviorReceipt = JSON.parse(bytes.toString('utf8'));
      }
    }
    report.missing = validateReleaseEvidence(facts, evidence, behaviorReceipt);
    // 历史形状可离线回放；新生产构建不能用只有五个布尔值的回执签收。
    if (evidence?.behavior) {
      const name = behaviorReceipt?.observationFile;
      const listed: string[] = evidence.behavior.evidenceFiles;
      const bytes = name && listed.includes(name) && verified.has(name) ? await checkedFile(evidenceRoot, name, 1024 * 1024) : undefined;
      const traces = new Map<string, unknown>();
      let traceBytes = 0;
      const observation: unknown = bytes && JSON.parse(bytes.toString('utf8'));
      if (object(observation)) for (const group of [observation.positive, observation.release]) {
        if (!object(group) || !Array.isArray(group.rounds) || group.rounds.length > 128) throw Error('EVIDENCE_BEHAVIOR');
        for (const round of group.rounds) {
          const f = object(round) ? round.traceFile : null;
          if (typeof f !== 'string' || f === name || f === evidence.behavior.receiptFile || traces.has(f) ||
            !listed.includes(f) || !verified.has(f)) throw Error('EVIDENCE_BEHAVIOR');
          const original = await checkedFile(evidenceRoot, f, 16 * 1024 * 1024);
          traceBytes += original.length;
          if (traceBytes > 32 * 1024 * 1024) throw Error('EVIDENCE_BEHAVIOR: 原始观察超过总读取上限');
          if (hash(original) !== evidence.files[f]) throw Error('EVIDENCE_HASH');
          traces.set(f, JSON.parse(original.toString('utf8')));
        }
      }
      if (behaviorReceipt?.schemaVersion !== 'quallens.release-behavior/2.0' || !bytes ||
        hash(bytes) !== evidence.files[name!] ||
        !validProcessObservation(observation, facts, traces))
        throw Error('EVIDENCE_BEHAVIOR: 缺少与本包匹配的进程内观测或可检出的 Debug 正对照');
    }
    if (evidence) {
      if (!report.missing.includes('behavior')) report.layers.behavior = 'passed';
      if (!report.missing.includes('size')) report.layers.size = 'passed';
    }
    if (!report.missing.length) report.status = 'completed';
  } catch (error) { report.errors.push(error instanceof Error ? error.message : String(error)); report.status = 'failed'; }
  await fs.writeFile(path.join(reportDir, `release-${module.name}-${target}.json`), JSON.stringify(report, null, 2));
  if (report.status !== 'completed') throw Error(`RELEASE_GUARD: ${report.status}; ${[...report.errors, ...report.missing].join('; ')}`);
}
