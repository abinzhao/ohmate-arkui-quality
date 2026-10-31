import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stableHash } from '@ohmate/contracts';
import { readZipEntries } from '../../core/src/crash-import.js';
import { discoverParser } from '../../core/src/parser.js';
import type { KitBuildState, KitModuleState } from './kit-policy.js';

const signatures = ['@ohmate/debug-kit', 'OHMATE_DEBUG_KIT_RUNTIME', 'OHMATE_DEBUG_KIT_RESOURCE',
  'ohmate-issue-package', 'ohmate_debug_session', 'ohmate_vconsole'];
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const behaviorChecks = ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'];
export interface ArtifactFacts { contentHash: string; uncompressedBytes: number; policyIdentity: string }
export function inspectReleaseEntries(entries: { name: string; data: Buffer }[]): string[] {
  const errors: string[] = [];
  const module = entries.find(e => e.name === 'module.json');
  if (!module || JSON.parse(module.data.toString('utf8')).app?.debug !== false) errors.push('产物debug字段不是false');
  if (!entries.some(e => e.name.endsWith('.abc'))) errors.push('缺少字节码');
  for (const entry of entries)
    if (/ohmate[-_]runtime|ohmate[-_]vconsole/i.test(entry.name) ||
      signatures.some(s => entry.data.includes(Buffer.from(s)))) errors.push(`Kit残留: ${entry.name}`);
  return errors;
}
export function validateReleaseEvidence(facts: ArtifactFacts, value: any): string[] {
  if (!value) return ['behavior', 'size'];
  if (value.schemaVersion !== '1.0' || value.contentHash !== facts.contentHash || value.policyIdentity !== facts.policyIdentity)
    throw Error('EVIDENCE_IDENTITY: 必须绑定当次产物内容及策略');
  const missing: string[] = [];
  if (!value.behavior) missing.push('behavior');
  else if (value.behavior.status !== 'passed' || !Array.isArray(value.behavior.checks) ||
    behaviorChecks.some(check => !value.behavior.checks.includes(check)) ||
    !Array.isArray(value.behavior.evidenceFiles) || !value.behavior.evidenceFiles.length ||
    !Number.isFinite(Date.parse(value.behavior.measuredAt))) throw Error('EVIDENCE_BEHAVIOR: 行为检查未完成');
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
async function disassemble(abc: Buffer, output: string): Promise<string> {
  const home = process.env.DEVECO_SDK_HOME;
  const studio = process.env.DEVECO_HOME ?? (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : undefined);
  const candidates = [process.env.OHMATE_ARK_DISASM,
    home ? path.join(home, 'default/openharmony/toolchains/ark_disasm') : undefined,
    studio ? path.join(studio, 'sdk/default/openharmony/toolchains/ark_disasm') : undefined];
  const tool = (await Promise.all(candidates.map(async p => p && await fs.stat(p).then(s => s.isFile(), () => false) ? p : undefined))).find(Boolean);
  if (!tool) throw Error('GUARD_DISASSEMBLER: 未发现当前SDK的ark_disasm');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-disasm-'));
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
              statement.moduleSpecifier?.text === '@ohmate/debug-kit')
              throw Error(`GUARD_STATIC_IMPORT: ${path.relative(module.root, file)}，只允许受控动态加载`);
        }
      }
    }
  }
}
export async function verifyRelease(root: string, state: KitBuildState, module: KitModuleState, target: string, outputDir: string) {
  if (!state.policy?.production) return;
  const reportDir = path.join(root, '.ohmate/reports');
  await fs.mkdir(reportDir, { recursive: true });
  const report: any = { schemaVersion: '1.0', status: 'incomplete', policy: state.policy, module: module.name, target,
    layers: { dependencies: 'missing', sourceResources: 'missing', artifact: 'missing', behavior: 'missing', size: 'missing' },
    errors: [], missing: [] };
  try {
    const graph = module.context.getAllDependencyInfo();
    if (Object.entries(graph).some(([key, value]) => key.includes('@ohmate/debug-kit') ||
      value.name === '@ohmate/debug-kit' || Object.keys(value.dependencies ?? {}).includes('@ohmate/debug-kit')))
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
    const evidenceRoot = path.join(root, '.ohmate/release-evidence');
    const evidenceText = await checkedFile(evidenceRoot, `${facts.contentHash}.json`, 1024 * 1024).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    const evidence = evidenceText ? JSON.parse(evidenceText.toString('utf8')) : undefined;
    report.missing = validateReleaseEvidence(facts, evidence);
    if (evidence) {
      for (const name of [...(evidence.behavior?.evidenceFiles ?? []), ...(evidence.size?.evidenceFiles ?? [])]) {
        if (typeof name !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.files?.[name])) throw Error('EVIDENCE_FILE: 缺少hash');
        if (hash(await checkedFile(evidenceRoot, name, 16 * 1024 * 1024)) !== evidence.files[name]) throw Error('EVIDENCE_HASH');
      }
      if (!report.missing.includes('behavior')) report.layers.behavior = 'passed';
      if (!report.missing.includes('size')) report.layers.size = 'passed';
    }
    if (!report.missing.length) report.status = 'completed';
  } catch (error) { report.errors.push(error instanceof Error ? error.message : String(error)); report.status = 'failed'; }
  await fs.writeFile(path.join(reportDir, `release-${module.name}-${target}.json`), JSON.stringify(report, null, 2));
  if (report.status !== 'completed') throw Error(`RELEASE_GUARD: ${report.status}; ${[...report.errors, ...report.missing].join('; ')}`);
}
