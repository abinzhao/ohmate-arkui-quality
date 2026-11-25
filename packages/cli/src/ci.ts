import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun, ToolResult } from '@quallens/contracts';
import { applyBaseline, archiveScan, markdownReport, readBaseline, qualityGate, type QualityGatePolicy } from '@quallens/core';
import { redactSecretsValue } from '@quallens/agent-runtime';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { outcome, type CliIO, type CliResult } from './io.js';
import { reportDocument, reportPath, writeReportFile } from './export-report.js';

const DEFAULT_OUTPUT = '.quallens/ci';
function qualityRun(result: ToolResult): QualityRun | undefined {
  const data = result.data as Partial<QualityRun> | undefined;
  return data && typeof data === 'object' && typeof data.runId === 'string' && typeof data.status === 'string' &&
    Array.isArray(data.findings) && Array.isArray(data.missing) && Array.isArray(data.errors)
    ? data as QualityRun : undefined;
}
/** CI 复用工程扫描用例，只新增报告落盘与门禁退出码，不复制规则。 */
export async function ciCommand(command: Command, host: CliHost, io: CliIO,
  capture?: (run: QualityRun, policy: QualityGatePolicy) => void): Promise<CliResult> {
  const output = command.options.output === '-' ? null : await reportPath(host.root, command.options.output === undefined
    ? DEFAULT_OUTPUT : String(command.options.output), true);
  const result = await host.call('quality.projectScan', {}, io.signal);
  let run = qualityRun(result);
  if (!run) return outcome({ output: null, written: [] }, 'incomplete', 'CI_PROJECT',
    [...result.missing, ...(result.error ? [result.error.code] : [])].length
      ? [...result.missing, ...(result.error ? [result.error.code] : [])]
      : ['quality.projectScan 未返回 QualityRun：工程缺少 build-profile.json5/oh-package.json5/hvigorfile.ts/AppScope/app.json5 或模块声明']);
  const raw = run;
  // 基线在门禁之前生效：被确认的存量问题不阻断，新增问题仍按原策略失败。
  const requested = typeof command.options['baseline-file'] === 'string' ? String(command.options['baseline-file']) : undefined;
  if (command.options.baseline === true || requested !== undefined) {
    const loaded = await readBaseline(host.root, requested, { required: true });
    run = applyBaseline(run, loaded.file, loaded.relative).run;
  }
  const baseline = (run.data as { baseline?: unknown } | undefined)?.baseline ?? null;
  const policy: QualityGatePolicy = command.options.gate === undefined ? 'high' : String(command.options.gate) as QualityGatePolicy;
  const decision = qualityGate(run, policy), gate = decision.status === 'passed';
  capture?.(run, policy);
  const files: string[] = [];
  if (output) {
    const candidates = ['scan.json', 'scan.md', 'scan.sarif', 'quallens.junit.xml'];
    const documents = [reportDocument(run), markdownReport(redactSecretsValue(run) as QualityRun),
      reportDocument(run, 'sarif'), reportDocument(run, 'junit', policy)];
    try {
      for (const name of candidates) {
        const info = await fs.lstat(path.join(output, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (info && !info.isFile()) throw Error('REPORT_OUTPUT');
      }
      for (const [index, name] of candidates.entries()) {
        io.signal.throwIfAborted();
        await writeReportFile(path.join(output, name), documents[index], true);
        files.push(name);
      }
    } catch (error) {
      if (io.signal.aborted) throw error;
      return outcome({ output, files, scanStatus: run.status, runId: run.runId }, 'failed', 'REPORT_OUTPUT',
        [...run.missing, '无法保存完整的 CI 报告；检查目标文件及目录权限']);
    }
  }
  if (command.options.archive === true) {
    try { await archiveScan(host.root, redactSecretsValue(raw) as QualityRun); }
    catch { return outcome({ output, files, scanStatus: run.status, gateStatus: decision.status, runId: run.runId },
      'failed', 'REPORT_ARCHIVE_WRITE', [...run.missing, '归档无法完成；请检查归档目录']); }
  }
  return outcome({ output, files, gate, gatePolicy: policy, baseline, scanStatus: run.status, runId: run.runId, inputHash: run.inputHash,
    findings: run.findings.length, high: run.findings.filter(finding => finding.severity === 'high').length,
    failures: decision.failures.slice(0, 20) },
  decision.status === 'passed' ? 'completed' : decision.status,
  decision.status === 'passed' ? 'OK' : decision.status === 'incomplete' ? 'QUALITY_INCOMPLETE' : 'QUALITY_GATE', run.missing);
}
