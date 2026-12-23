import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { redactSecretsValue, renderCrashComparisonMarkdown } from '@quallens/agent-runtime';
import { sarif, htmlReport, markdownReport, qualityJunit, type QualityGatePolicy } from '@quallens/core';
import { CRASH_COMPARE_SCHEMA, CRASH_REVIEW_REPORT_SCHEMA, type CrashComparisonReport, type QualityRun } from '@quallens/contracts';
import { outcome, type CliResult } from './io.js';
import { findDiagnosis, findRun } from './report.js';

const FILE_LIMIT = 16 * 1024 * 1024;
const STDOUT_LIMIT = 8 * 1024 * 1024;

export async function reportPath(root: string, output: string, directory: boolean): Promise<string> {
  const target = path.resolve(root, output);
  const relative = path.relative(root, target);
  const fail = (message: string): never => { throw Error(`${directory ? 'CLI_ARGUMENT' : 'REPORT_OUTPUT'}: ${message}`); };
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    fail('--output 必须位于工程内且不能是工程根目录');
  const segments = relative.split(path.sep);
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const info = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') fail('无法检查输出路径');
    });
    if (!info) break;
    if (info.isSymbolicLink()) fail('输出路径不能包含符号链接');
    if (index === segments.length - 1 && !directory) fail('输出文件已存在；请选择新文件');
    if (!info.isDirectory()) fail('输出路径的父级必须是目录');
  }
  return target;
}

export async function writeReportFile(target: string, text: string, replace = false): Promise<void> {
  const folder = path.dirname(target);
  await fs.mkdir(folder, { recursive: true });
  const temporary = path.join(folder, `.quallens-report-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
    if (replace) await fs.rename(temporary, target);
    else await fs.link(temporary, target); // 同目录发布，不覆盖并发创建的目标。
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

export function reportDocument(source: unknown, format = 'json', policy?: QualityGatePolicy): string {
  const safe = redactSecretsValue(source);
  if (format === 'junit') return qualityJunit(safe as QualityRun, policy) + '\n';
  if (format === 'markdown' || format === 'md') return markdownReport(safe as QualityRun);
  if (format === 'html') return htmlReport(safe as QualityRun);
  return JSON.stringify(format === 'sarif' ? sarif(safe as QualityRun, []) : safe, null, 2) + '\n';
}

export async function exportReport(result: CliResult, output: string, format: string, target?: string,
  ciRun?: QualityRun, gate?: QualityGatePolicy): Promise<{ result: CliResult; document?: string }> {
  if (result.status === 'cancelled') return { result };
  const candidate = result.data as Partial<CrashComparisonReport> | null;
  const comparison = (candidate?.schemaVersion === CRASH_COMPARE_SCHEMA || candidate?.schemaVersion === CRASH_REVIEW_REPORT_SCHEMA) && Array.isArray(candidate.cases)
    ? candidate as CrashComparisonReport : undefined;
  const run = ciRun ?? findRun(result.data);
  const tool = result.data as { data?: unknown } | null;
  const source = comparison ?? run ?? findDiagnosis(result.data) ?? (format === 'json' ? tool?.data : undefined);
  if (source == null) return { result: outcome({ taskStatus: result.status, taskCode: result.code },
    result.status === 'completed' ? 'failed' : result.status, 'REPORT_OUTPUT', [...result.missing, '本次没有可导出的报告']) };
  try {
    const document = comparison && (format === 'markdown' || format === 'md')
      ? renderCrashComparisonMarkdown(comparison) : reportDocument(source, format, gate);
    if (Buffer.byteLength(document) > (target ? FILE_LIMIT : STDOUT_LIMIT))
      throw Error('报告超过导出大小上限；请缩小输入范围');
    if (!target) return { result, document };
    await writeReportFile(target, document);
    return { result: outcome({ output, reportFormat: format, ...(comparison ? { reportId: comparison.reportId } : { runId: run?.runId ?? null }) },
      result.status, result.code, result.missing) };
  } catch {
    return { result: outcome({ output, taskStatus: result.status, taskCode: result.code }, 'failed', 'REPORT_OUTPUT',
      [...result.missing, '报告写入失败或超过大小上限；检查路径、权限及报告范围']) };
  }
}
