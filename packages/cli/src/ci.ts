import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun, ToolResult } from '@quallens/contracts';
import { escapeHtml, markdownReport, sarif } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { outcome, type CliIO, type CliResult } from './io.js';

const DEFAULT_OUTPUT = '.quallens/ci';
function qualityRun(result: ToolResult): QualityRun | undefined {
  const data = result.data as Partial<QualityRun> | undefined;
  return data && typeof data === 'object' && typeof data.runId === 'string' && typeof data.status === 'string' &&
    Array.isArray(data.findings) && Array.isArray(data.missing) && Array.isArray(data.errors)
    ? data as QualityRun : undefined;
}
/** 报告只落在工程内；最近已存在祖先的真实路径也不得越出工程。 */
async function outputDirectory(root: string, output: string): Promise<string> {
  const resolved = path.resolve(root, output), relative = path.relative(root, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
    throw Error('CLI_ARGUMENT: --output 必须位于工程内且不能是工程根目录');
  let ancestor = resolved;
  while (!(await fs.lstat(ancestor).then(() => true, () => false))) ancestor = path.dirname(ancestor);
  const real = path.relative(await fs.realpath(root), await fs.realpath(ancestor));
  if (real.startsWith('..') || path.isAbsolute(real)) throw Error('CLI_ARGUMENT: --output 解析后超出工程目录');
  return resolved;
}
/** 与 Hvigor 门禁同一策略：执行错误或存在 high 发现即失败；仅缺证/触达上限保持不完整。 */
function gateFailures(run: QualityRun): string[] {
  return [...run.errors, ...run.findings.filter(finding => finding.severity === 'high').map(finding => finding.message)];
}
function junit(run: QualityRun, failures: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="QualLens ${run.taskType}" tests="1" failures="${failures.length ? 1 : 0}">` +
    `<testcase name="${escapeHtml(run.taskType)}" classname="QualLens">${failures.length ?
      `<failure message="Quality gate">${escapeHtml(failures.join('\n'))}</failure>` : ''}</testcase></testsuite>`;
}
/** CI 复用工程扫描用例，只新增报告落盘与门禁退出码，不复制规则。 */
export async function ciCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const output = await outputDirectory(host.root, command.options.output === undefined
    ? DEFAULT_OUTPUT : String(command.options.output));
  const result = await host.call('quality.projectScan', {}, io.signal);
  const run = qualityRun(result);
  if (!run) return outcome({ output: null, written: [] }, 'incomplete', 'CI_PROJECT',
    [...result.missing, ...(result.error ? [result.error.code] : [])].length
      ? [...result.missing, ...(result.error ? [result.error.code] : [])]
      : ['quality.projectScan 未返回 QualityRun：工程缺少 build-profile.json5/oh-package.json5/hvigorfile.ts/AppScope/app.json5 或模块声明']);
  const failures = gateFailures(run), gate = failures.length === 0;
  const incomplete = run.status !== 'completed' || run.missing.length > 0;
  await fs.mkdir(output, { recursive: true });
  const files = ['scan.json', 'scan.md', 'scan.sarif', 'quallens.junit.xml'];
  await fs.writeFile(path.join(output, 'scan.json'), JSON.stringify(run, null, 2));
  await fs.writeFile(path.join(output, 'scan.md'), markdownReport(run));
  await fs.writeFile(path.join(output, 'scan.sarif'), JSON.stringify(sarif(run, []), null, 2));
  await fs.writeFile(path.join(output, 'quallens.junit.xml'), junit(run, failures));
  return outcome({ output, files, gate, scanStatus: run.status, runId: run.runId, inputHash: run.inputHash,
    findings: run.findings.length, high: run.findings.filter(finding => finding.severity === 'high').length },
  gate ? (incomplete ? 'incomplete' : 'completed') : 'failed',
  gate ? (incomplete ? 'QUALITY_INCOMPLETE' : 'OK') : 'QUALITY_GATE', run.missing);
}
