import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { contentHash, stableHash } from '@quallens/contracts';
import { fileIdentity, type FileIdentity, type ToolchainSnapshot, ToolchainResolver } from '../discovery/resolver.js';
import type { ProcessCommand, ProcessResult } from '../process/runner.js';

export interface TestSelection {
  product: string;
  module: string;
  type: 'local' | 'instrument';
  coverage: boolean;
  scope?: string;
  asan?: boolean;
}
export interface TestPlan {
  schemaVersion: 1; projectRoot: string; selection: TestSelection; identity: string;
  inputs: FileIdentity[]; steps: (ProcessCommand & { label: string })[]; toolchain: ToolchainSnapshot;
  artifacts: { result: string; coverage: string; html: string };
  modulePath?: string; sourceFiles?: { file: string; hash: string }[];
  caseSources?: { suite: string; name: string; file: string }[];
  gaps: string[];
}
export interface TestCase { file?: string; suite?: string; name: string; status: 'passed' | 'failed' | 'skipped'; message?: string; }
export interface TestReport {
  schema: 'quallens.tests/1'; generatedAt: string;
  execution: { type: 'local' | 'instrument'; module: string; coverage: boolean; scope?: string; status: string; exitCode: number | null; startedAt: string; finishedAt: string };
  sourceHashes: Record<string, string>; cases: TestCase[]; coverage?: unknown;
  /** 覆盖率文件被修复后采用时的说明；未修复时缺省。 */
  coverageRecovery?: string;
  artifacts: { result?: string; coverage?: string; html?: string };
  gaps: string[];
}
const statusOf = (value: string): TestCase['status'] => {
  const text = value.toLowerCase();
  if (/(pass|ok|success|✓)/.test(text)) return 'passed';
  if (/(fail|✗)/.test(text)) return 'failed';
  if (/(skip|ignore|pending)/.test(text)) return 'skipped';
  return 'failed';
};

/** Parse official class/test/result records as well as JSON and PASS/FAIL lines. */
export function parseTestCases(text: string): { cases: TestCase[]; parsed: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { cases: [], parsed: false };
  if (/^class=/m.test(trimmed)) {
    const cases: TestCase[] = [];
    let suite = '', name = '', message = '', incomplete = false;
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('class=')) {
        if (name) incomplete = true;
        suite = line.slice(6).trim(); name = ''; message = '';
      } else if (line.startsWith('test=')) {
        if (name) incomplete = true;
        name = line.slice(5).trim(); message = '';
      } else if (name && line.startsWith(`Error in ${name},`)) {
        message = line.slice(0, 1200);
      } else if (line.startsWith('result=')) {
        const result = line.slice(7).trim();
        if (!suite || !name || !/^(Success|Pass(?:ed)?|Fail(?:ed|ure)?|Error|Ignore(?:d)?|Skip(?:ped)?)$/i.test(result)) {
          incomplete = true; continue;
        }
        cases.push({ suite, name, status: statusOf(result), ...(message ? { message } : {}) }); name = '';
      }
    }
    const summary = /Tests run:\s*(\d+),\s*Failure:\s*(\d+),\s*Error:\s*(\d+),\s*Pass:\s*(\d+),\s*Ignore:\s*(\d+)/.exec(trimmed);
    if (name || !summary || cases.length !== Number(summary[1]) ||
      cases.filter(item => item.status === 'passed').length !== Number(summary[4]) ||
      cases.filter(item => item.status === 'failed').length !== Number(summary[2]) + Number(summary[3]) ||
      cases.filter(item => item.status === 'skipped').length !== Number(summary[5])) incomplete = true;
    return { cases, parsed: cases.length > 0 && !incomplete };
  }
  try {
    const value = JSON.parse(trimmed);
    const rows = Array.isArray(value) ? value : Array.isArray(value?.cases) ? value.cases : Array.isArray(value?.tests) ? value.tests : undefined;
    if (rows) return { cases: rows.flatMap((raw: unknown) => {
      if (!raw || typeof raw !== 'object') return [];
      const item = raw as Record<string, unknown>;
      const name = typeof item.name === 'string' ? item.name : typeof item.testName === 'string' ? item.testName : typeof item.title === 'string' ? item.title : '';
      if (!name) return [];
      const rawStatus = typeof item.status === 'string' ? item.status : typeof item.result === 'string' ? item.result : '';
      return [{ name, status: statusOf(rawStatus), ...(typeof item.file === 'string' ? { file: item.file } : {}),
        ...(typeof item.message === 'string' ? { message: item.message } : {}) }];
    }), parsed: true };
  } catch { /* fall through to text */ }
  const cases: TestCase[] = [];
  for (const line of text.split('\n')) {
    const match = /^\s*(?:\[(PASS|FAIL|ERROR|SKIP|IGNORED?)\]|(PASS|FAIL|ERROR|SKIP(?:PED)?|✓|✗))\s*[:\-]?\s*(.+?)\s*$/i.exec(line);
    if (!match) continue;
    const name = match[3].replace(/^['"]|['"]$/g, '').trim();
    if (!name) continue;
    cases.push({ name, status: statusOf(match[1] ?? match[2]) });
  }
  return { cases, parsed: cases.length > 0 };
}

async function testSources(root: string, module: string): Promise<{ file: string; hash: string }[]> {
  const result: { file: string; hash: string }[] = [];
  const walk = async (relative: string) => {
    if (result.length >= 500) return;
    const base = await fs.realpath(root), absolute = path.resolve(base, relative);
    if (!absolute.startsWith(base + path.sep)) throw Error('TEST_PATH');
    let current = base;
    for (const part of path.relative(base, absolute).split(path.sep)) {
      current = path.join(current, part); const stat = await fs.lstat(current).catch(e => { if (e.code === 'ENOENT') return undefined; throw e; });
      if (stat?.isSymbolicLink()) throw Error('TEST_PATH');
    }
    let entries;
    try { entries = await fs.readdir(absolute, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (result.length >= 500) break;
      if (entry.isSymbolicLink()) continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else if (/\.(ets|ts)$/.test(entry.name)) {
        const file = path.join(root, child);
        const stat = await fs.lstat(file);
        if (stat.isFile() && stat.size <= 1024 * 1024) result.push({ file: child, hash: contentHash(await fs.readFile(file, 'utf8')) });
      }
    }
  };
  await walk(path.posix.join(module, 'src/test'));
  await walk(path.posix.join(module, 'src/ohosTest'));
  return result;
}

export const TEST_SCOPE_PATTERN = '^[A-Za-z0-9_.-]+(?:#[A-Za-z0-9_.-]+)?(?:,[A-Za-z0-9_.-]+(?:#[A-Za-z0-9_.-]+)?){0,31}$';
const testScope = new RegExp(TEST_SCOPE_PATTERN);
/** Official suite or suite#method list; fixed argument array, no shell fragments. */
export function validTestScope(value: string): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && testScope.test(value);
}
export async function prepareTest(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  selection: TestSelection): Promise<TestPlan> {
  if (!['local', 'instrument'].includes(selection.type) || typeof selection.coverage !== 'boolean' ||
    !selection.module || !/^[A-Za-z0-9_.-]{1,128}$/.test(selection.module) ||
    selection.scope && !validTestScope(selection.scope) ||
    selection.asan && selection.type !== 'instrument') throw Error('TEST_ARGUMENT');
  if (!snapshot.tools.node || !snapshot.tools.hvigor || !snapshot.tools.java || !snapshot.sdk)
    throw Error('TOOLCHAIN_INCOMPLETE');
  const projectRoot = await fs.realpath(root), inputs: FileIdentity[] = [];
  const read = async (relative: string) => {
    const file = path.resolve(projectRoot, relative);
    if (!file.startsWith(projectRoot + path.sep)) throw Error('TEST_PATH');
    let ancestor = projectRoot;
    for (const part of path.relative(projectRoot, file).split(path.sep)) { ancestor = path.join(ancestor, part); if ((await fs.lstat(ancestor)).isSymbolicLink()) throw Error('TEST_PATH'); }
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('PROJECT_FILE');
    const identity = await fileIdentity(file);
    if (!identity.realPath.startsWith(projectRoot + path.sep)) throw Error('PROJECT_PATH');
    inputs.push(identity);
    return fs.readFile(file, 'utf8');
  };
  const profile = JSON5.parse(await read('build-profile.json5'));
  await read('oh-package.json5'); await read('hvigorfile.ts'); await read('AppScope/app.json5');
  const modules = Array.isArray(profile.modules) ? profile.modules : [];
  const module = modules.find((item: { name?: string; srcPath?: string }) => item.name === selection.module ||
    item.srcPath === selection.module || item.srcPath === `./${selection.module}`);
  if (!module || typeof module.srcPath !== 'string' || !profile.app?.products?.some((item: { name?: string }) => item.name === selection.product))
    throw Error('TEST_SELECTION');
  for (const file of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'src/main/module.json5'])
    await read(path.relative(projectRoot, path.resolve(projectRoot, module.srcPath, file)));
  const modulePath = path.relative(projectRoot, path.resolve(projectRoot, module.srcPath)).split(path.sep).join('/');
  const sourceFiles = await testSources(projectRoot, modulePath);
  for (const source of sourceFiles) await read(source.file);
  const gaps: string[] = [];
  const testDir = selection.type === 'local' ? `${module.srcPath}/src/test` : `${module.srcPath}/src/ohosTest`;
  if (!await fs.stat(path.join(projectRoot, testDir)).then(stat => stat.isDirectory(), () => false))
    gaps.push(`${testDir} 不存在；${selection.type === 'local' ? 'Local Test' : 'Instrument Test'} 可能没有用例`);
  const task = selection.type === 'local' ? 'test' : 'onDeviceTest';
  // The official test entry tasks are resolved without `--mode project`; adding it
  // makes hvigor reject `test`/`onDeviceTest` as unknown tasks.
  const args = ['-p', `product=${selection.product}`, '-p', `module=${selection.module}`,
    '-p', `coverage=${selection.coverage}`, ...(selection.scope ? ['-p', `scope=${selection.scope}`] : []),
    ...(selection.type === 'instrument' && selection.asan ? ['-p', 'ohos-debug-asan=true'] : []), '--no-daemon'];
  const env = resolver.environment(snapshot);
  const step = { label: `执行${selection.type === 'local' ? 'Local Test' : 'Instrument Test'}`, executable: snapshot.tools.node.realPath,
    args: [snapshot.tools.hvigor.realPath, task, ...args], cwd: projectRoot, env, timeoutMs: 600000, outputLimit: 512 * 1024 };
  const base = selection.type === 'local' ? `${module.srcPath}/.test/default` : `${module.srcPath}/.test/default`;
  const artifacts = {
    result: `${base}/intermediates/${selection.type === 'local' ? 'test' : 'ohosTest'}/coverage_data/test_result.txt`,
    coverage: `${base}/outputs/${selection.type === 'local' ? 'test' : 'ohosTest'}/reports/coverageReport.json`,
    html: `${base}/outputs/${selection.type === 'local' ? 'test' : 'ohosTest'}/reports/index.html`
  };
  return { schemaVersion: 1, projectRoot, selection: structuredClone(selection), inputs, steps: [step], toolchain: snapshot,
    artifacts, gaps, modulePath, sourceFiles, identity: stableHash({ projectRoot, selection, inputs, steps: [step], toolchain: snapshot.identity }) };
}

export async function verifyTest(resolver: ToolchainResolver, plan: TestPlan): Promise<void> {
  await resolver.verify(plan.toolchain);
  for (const file of plan.inputs) {
    const current = await fileIdentity(file.path);
    if (current.hash !== file.hash || current.realPath !== file.realPath) throw Error('TEST_INPUT_CHANGED');
  }
}

/**
 * 从文本中取出顶层完整 JSON 值，忽略尾部多余内容。
 * 官方初始化报告曾出现“有效对象 + 多余尾部”，整体解析失败但首个对象可用。
 */
function balancedValues(text: string, limit = 64): string[] {
  const values: string[] = [];
  let start = -1, depth = 0, inString = false, escaped = false;
  for (let i = 0; i < text.length && values.length < limit; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{' || ch === '[') { if (depth === 0) start = i; depth += 1; continue; }
    if ((ch === '}' || ch === ']') && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) { values.push(text.slice(start, i + 1)); start = -1; }
    }
  }
  return values;
}

/**
 * 官方覆盖率 JSON 偶尔带 BOM、注释行、尾随逗号或尾部多余内容。
 * 依次尝试原样、最小清洗、按顶层对象切分；只接受真正可解析且（优先）Istanbul 结构的值。
 */
function parseCoverageJson(text: string): { value: unknown; recovery?: string } {
  const trimmed = text.replace(/^\uFEFF/, '');
  try { return { value: JSON.parse(trimmed) }; } catch { /* 继续尝试清洗 */ }
  const cleaned = trimmed
    .split('\n')
    .filter(line => !/^\s*\/\//.test(line))
    .join('\n')
    .replace(/,\s*([}\]])/g, '$1');
  try { return { value: JSON.parse(cleaned), recovery: '已忽略 BOM、注释行或尾随逗号后解析' }; } catch { /* 继续尝试切分 */ }
  const parsed: unknown[] = [];
  for (const candidate of [...balancedValues(cleaned), ...balancedValues(trimmed)]) {
    try { parsed.push(JSON.parse(candidate)); } catch { /* 单个片段不合法时继续 */ }
  }
  if (!parsed.length) throw Error('COVERAGE_JSON');
  const istanbul = parsed.find(item => isIstanbulCoverage(item));
  return { value: istanbul ?? parsed[0], recovery: '已忽略尾部多余内容后解析首个完整 JSON' };
}

/** Istanbul 结构可能整体包裹一层模块名；下探一层仍要求同时存在 statementMap 与命中计数。 */
function isIstanbulCoverage(value: unknown): boolean {
  const candidate = (item: unknown): boolean => !!item && typeof item === 'object' && !Array.isArray(item) &&
    'statementMap' in (item as Record<string, unknown>) && 's' in (item as Record<string, unknown>);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).some(item => candidate(item) ||
    (!!item && typeof item === 'object' && !Array.isArray(item) &&
      Object.values(item as Record<string, unknown>).some(candidate)));
}

export async function parseTestArtifacts(plan: TestPlan, status: string, exitCode: number | null,
  startedAt: string, finishedAt: string, freshAfter?: string): Promise<TestReport> {
  const gaps = [...plan.gaps];
  const read = async (relative: string, limit = 4 * 1024 * 1024) => {
    try {
      const file = path.join(plan.projectRoot, relative), stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) return;
      if (freshAfter && stat.mtimeMs + 1 < Date.parse(freshAfter)) {
        gaps.push(`本次执行未更新结果，旧报告未采用：${relative}`); return;
      }
      return fs.readFile(file, 'utf8');
    } catch { return; }
  };
  const result = await read(plan.artifacts.result);
  const coverage = await read(plan.artifacts.coverage, 8 * 1024 * 1024);
  const parsed = result ? parseTestCases(result) : { cases: [], parsed: false };
  if (!result) gaps.push(`未找到测试结果文件 ${plan.artifacts.result}`);
  else if (!parsed.parsed) gaps.push(`测试结果格式未识别：${plan.artifacts.result}`);
  let coverageValue: unknown, coverageRecovery: string | undefined;
  if (coverage) {
    try {
      const parsedCoverage = parseCoverageJson(coverage);
      if (isIstanbulCoverage(parsedCoverage.value)) {
        coverageValue = parsedCoverage.value; coverageRecovery = parsedCoverage.recovery;
      } else gaps.push(`覆盖率报告不是 Istanbul 结构，未写入 quallens.tests/1：${plan.artifacts.coverage}`);
    } catch { gaps.push(`覆盖率 JSON 无法解析：${plan.artifacts.coverage}`); }
  } else if (plan.selection.coverage) gaps.push(`未找到覆盖率报告 ${plan.artifacts.coverage}`);
  const sources = plan.sourceFiles ?? await testSources(plan.projectRoot, plan.modulePath ?? plan.selection.module);
  for (const source of sources) if (contentHash(await fs.readFile(path.join(plan.projectRoot, source.file), 'utf8')) !== source.hash) gaps.push(`${source.file}：测试源码在执行期间变化，身份未绑定`);
  const fallback = sources.length === 1 ? sources[0].file : undefined;
  const cases = parsed.cases.map(item => {
    if (item.file) return item;
    const bindings = (plan.caseSources ?? []).filter(c => c.suite === item.suite && c.name === item.name && sources.some(s => s.file === c.file));
    const file = bindings.length === 1 ? bindings[0].file : fallback;
    return file ? { ...item, file } : item;
  });
  if (cases.some(item => !item.file) && sources.length > 1)
    gaps.push('测试结果未包含文件路径，且模块存在多个测试文件；用例无法唯一绑定源码身份');
  return {
    schema: 'quallens.tests/1', generatedAt: new Date().toISOString(),
    execution: { type: plan.selection.type, module: plan.selection.module, coverage: plan.selection.coverage,
      ...(plan.selection.scope ? { scope: plan.selection.scope } : {}), status, exitCode, startedAt, finishedAt },
    sourceHashes: Object.fromEntries(sources.map(item => [item.file, item.hash])), cases,
    ...(coverageValue !== undefined ? { coverage: coverageValue } : {}),
    ...(coverageRecovery ? { coverageRecovery } : {}),
    artifacts: { ...(result ? { result: plan.artifacts.result } : {}), ...(coverage ? { coverage: plan.artifacts.coverage } : {}),
      ...(await fs.stat(path.join(plan.projectRoot, plan.artifacts.html)).then(() => ({ html: plan.artifacts.html }), () => ({}))) },
    gaps
  };
}

export async function executeTest(resolver: ToolchainResolver, plan: TestPlan, signal: AbortSignal,
  onStep?: (label: string) => void): Promise<{ status: 'completed' | 'incomplete' | 'failed' | 'cancelled'; exitCode: number | null;
    truncated: boolean; planIdentity: string; steps: (ProcessResult & { label: string })[]; report: TestReport; reportPath: string }> {
  const startedAt = new Date().toISOString(), results: (ProcessResult & { label: string })[] = [];
  let status: 'completed' | 'incomplete' | 'failed' | 'cancelled' = 'completed';
  for (const step of plan.steps) {
    signal.throwIfAborted();
    await verifyTest(resolver, plan); onStep?.(step.label);
    const result = await resolver.runner.run(step, signal);
    results.push({ ...result, label: step.label });
    if (result.status !== 'completed') { status = result.status === 'cancelled' ? 'cancelled' : 'failed'; break; }
  }
  const failed = results.find(result => result.status !== 'completed');
  const report = await parseTestArtifacts(plan, status, results.at(-1)?.exitCode ?? null, startedAt, new Date().toISOString(), startedAt);
  const clean = results.map(result => result.stderr + '\n' + result.stdout).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
  const errorCode = clean.match(/ErrorCode:\s*(\d+)/)?.[0];
  const description = clean.match(/(?:Description|Error Message):[^\n]+/)?.[0];
  if (errorCode || description) report.gaps.unshift([errorCode, description].filter(Boolean).join(' · ').slice(0, 600));
  if (failed) {
    if (!errorCode && !description) report.gaps.unshift(`测试进程${failed.status}，退出码 ${failed.exitCode ?? 'unknown'}`);
  }
  if (report.cases.some(item => item.status === 'failed')) status = 'failed';
  if (status === 'completed' && report.gaps.length) status = 'incomplete';
  report.execution.status = status;
  const reportDir = path.join(plan.projectRoot, '.quallens/reports/tests');
  await fs.mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  return { status, exitCode: results.at(-1)?.exitCode ?? null, truncated: results.some(result => result.truncated),
    planIdentity: plan.identity, steps: results, report, reportPath: path.relative(plan.projectRoot, reportPath) };
}
