import type { CliResult } from './io.js';
import { projectCoverageReport, projectTaskReport } from '@quallens/core';
import type { QualityRun, TaskReport } from '@quallens/contracts';

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function find(value: unknown, predicate: (item: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
  const item = record(value);
  if (!item) return undefined;
  if (predicate(item)) return item;
  for (const key of ['data', 'result', 'toolResult', 'report']) {
    const found = find(item[key], predicate);
    if (found) return found;
  }
  return undefined;
}
export function findRun(value: unknown): QualityRun | undefined {
  const item = find(value, candidate => typeof candidate.runId === 'string' &&
    typeof candidate.taskType === 'string' && Array.isArray(candidate.findings));
  return item as QualityRun | undefined;
}
export function findDiagnosis(value: unknown): Record<string, unknown> | undefined {
  return find(value, candidate => candidate.schemaVersion === 'quallens.diagnosis/1' &&
    Array.isArray(candidate.coverage) && Array.isArray(candidate.findings));
}

/** 将核心运行或聚合诊断投影为 CLI 顶层摘要；旧字段保持不变。 */
export function decorate(result: CliResult): CliResult {
  if (result.report) return result;
  const run = findRun(result.data);
  if (run) {
    const report = run.report ?? projectTaskReport(run);
    return { ...result, task: run.runId, report, spec: run.spec, specHash: run.specHash,
      coverage: report.coverageSummary, findings: report.findings,
      verified: report.verification.status === 'verified', summary: report.summary };
  }
  const diagnosis = findDiagnosis(result.data);
  if (diagnosis) {
    const coverage = (diagnosis.coverage as { id: string; title: string; status: string; findings?: number;
      evidence?: number; missing?: string[] }[]).map(item => ({
      id: item.id, title: item.title, status: item.status, findings: item.findings, evidence: item.evidence, missing: item.missing
    }));
    const report: TaskReport = (diagnosis.report as TaskReport | undefined) ?? projectCoverageReport({
      taskId: String(diagnosis.inputHash ?? 'diagnosis').slice(0, 16),
      kind: 'diagnosis',
      status: diagnosis.status as TaskReport['status'],
      startedAt: String(diagnosis.startedAt ?? ''), finishedAt: String(diagnosis.finishedAt ?? ''),
      scope: (diagnosis.scope as string[] | undefined) ?? [],
      findings: diagnosis.findings as TaskReport['findings'],
      evidence: diagnosis.evidence as TaskReport['evidence'],
      missing: (diagnosis.missing as string[] | undefined) ?? [],
      errors: (diagnosis.errors as string[] | undefined) ?? [],
      coverage, summary: `聚合诊断 · ${String(diagnosis.status)}`
    });
    return { ...result, task: report.taskId, report, coverage: report.coverageSummary,
      findings: report.findings, verified: false, summary: report.summary };
  }
  return result;
}
