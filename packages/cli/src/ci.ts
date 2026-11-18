import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun, ToolResult } from '@quallens/contracts';
import { applyBaseline, markdownReport, readBaseline, sarif, qualityGate, qualityJunit, type QualityGatePolicy } from '@quallens/core';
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
/** CI 复用工程扫描用例，只新增报告落盘与门禁退出码，不复制规则。 */
export async function ciCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const output = await outputDirectory(host.root, command.options.output === undefined
    ? DEFAULT_OUTPUT : String(command.options.output));
  const result = await host.call('quality.projectScan', {}, io.signal);
  let run = qualityRun(result);
  if (!run) return outcome({ output: null, written: [] }, 'incomplete', 'CI_PROJECT',
    [...result.missing, ...(result.error ? [result.error.code] : [])].length
      ? [...result.missing, ...(result.error ? [result.error.code] : [])]
      : ['quality.projectScan 未返回 QualityRun：工程缺少 build-profile.json5/oh-package.json5/hvigorfile.ts/AppScope/app.json5 或模块声明']);
  // 基线在门禁之前生效：被确认的存量问题不阻断，新增问题仍按原策略失败。
  const requested = typeof command.options['baseline-file'] === 'string' ? String(command.options['baseline-file']) : undefined;
  if (command.options.baseline === true || requested !== undefined) {
    const loaded = await readBaseline(host.root, requested, { required: true });
    run = applyBaseline(run, loaded.file, loaded.relative).run;
  }
  const baseline = (run.data as { baseline?: unknown } | undefined)?.baseline ?? null;
  const policy: QualityGatePolicy = command.options.gate === undefined ? 'high' : String(command.options.gate) as QualityGatePolicy;
  const decision = qualityGate(run, policy), gate = decision.status === 'passed';
  await fs.mkdir(output, { recursive: true });
  const files = ['scan.json', 'scan.md', 'scan.sarif', 'quallens.junit.xml'];
  await fs.writeFile(path.join(output, 'scan.json'), JSON.stringify(run, null, 2));
  await fs.writeFile(path.join(output, 'scan.md'), markdownReport(run));
  await fs.writeFile(path.join(output, 'scan.sarif'), JSON.stringify(sarif(run, []), null, 2));
  await fs.writeFile(path.join(output, 'quallens.junit.xml'), qualityJunit(run, policy));
  return outcome({ output, files, gate, gatePolicy: policy, baseline, scanStatus: run.status, runId: run.runId, inputHash: run.inputHash,
    findings: run.findings.length, high: run.findings.filter(finding => finding.severity === 'high').length,
    failures: decision.failures.slice(0, 20) },
  decision.status === 'passed' ? 'completed' : decision.status,
  decision.status === 'passed' ? 'OK' : decision.status === 'incomplete' ? 'QUALITY_INCOMPLETE' : 'QUALITY_GATE', run.missing);
}
