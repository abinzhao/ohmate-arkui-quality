import { createHash } from 'node:crypto';
import type { CliEnvelope, CoverageView, QuallensStatus } from './normalize.js';
import type { ReportExecution, ReportFacts, VerificationStatus } from './report-facts.js';

type Fields = Record<string, unknown>;
const record = (v: unknown): Fields =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {};
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const taskSchema = 'quallens.task-report/1.0';
const enumValue = <T extends string>(v: unknown, options: readonly T[]): T | undefined => options.find(item => item === v);
const verificationValues = ['verified', 'not-run', 'partial', 'stale', 'unknown'] as const;
type Reading = Pick<ReportFacts, 'scope' | 'execution' | 'verification'> & { coverage?: ReportFacts['coverage'] };

/** CLI decorates the outer envelope. Never borrow that receipt from another task or report version. */
export function taskReportOf(envelope: CliEnvelope, run: Fields, kind: 'scan' | 'diagnosis'): Fields | undefined {
  const inner = run.report && typeof run.report === 'object' ? record(run.report) : undefined;
  const nested = inner && ((inner.kind !== undefined && inner.kind !== kind) ||
    [run.runId, envelope.task].some(id => id !== undefined && inner.taskId !== undefined && id !== inner.taskId))
    ? undefined : inner;
  const top = envelope.report;
  if (!top || top.schemaVersion !== taskSchema || top.kind !== kind || typeof top.taskId !== 'string' || !top.taskId ||
    [run.runId, nested?.taskId, envelope.task].some(id => id !== undefined && id !== top.taskId) ||
    (nested?.schemaVersion !== undefined && nested.schemaVersion !== taskSchema) ||
    (nested?.kind !== undefined && nested.kind !== kind)) return nested;
  if (!nested) return top;
  const a = readingOf(nested), b = readingOf(top);
  const flags = [record(nested.execution), record(top.execution)];
  const scope = a.scope && b.scope && a.scope !== b.scope ? 'unknown' : b.scope ?? a.scope;
  const verification = b.verification === 'verified' ? a.verification ?? b.verification : b.verification ?? a.verification;
  const levels = [a.coverage, b.coverage];
  // The decorated and nested copies may have been clipped independently. A more
  // optimistic copy must not undo an execution marker or an explicit unknown.
  return { ...top, ...nested,
    status: executionOf([top.status, nested.status, a.execution, b.execution]),
    gaps: [...(Array.isArray(top.gaps) ? top.gaps : []), ...(Array.isArray(nested.gaps) ? nested.gaps : [])],
    execution: { ...record(nested.execution), cancelled: flags.some(e => e.cancelled === true),
      truncated: flags.some(e => e.truncated === true) },
    reading: { scope, verification,
      execution: b.execution ?? a.execution,
      coverage: levels.includes('partial') ? 'partial' : levels.includes('unknown') ? 'unknown' : b.coverage ?? a.coverage },
  };
}

function readingOf(report?: Fields): Reading {
  const raw = report?.schemaVersion === taskSchema ? record(report.reading) : {};
  return {
    scope: enumValue(raw.scope, ['current-file', 'project', 'changed', 'unknown'] as const),
    execution: enumValue(raw.execution, ['completed', 'queued', 'running', 'cancelled', 'failed', 'incomplete'] as const),
    coverage: enumValue(raw.coverage, ['complete', 'partial', 'unknown'] as const),
    verification: enumValue(raw.verification, verificationValues),
  };
}

function executionOf(states: unknown[]): ReportExecution | 'requiresApproval' {
  if (states.includes('cancelled')) return 'cancelled';
  for (const status of ['failed', 'requiresApproval', 'incomplete'] as const) if (states.includes(status)) return status;
  for (const status of ['queued', 'running'] as const) if (states.includes(status)) return status;
  return states.every(state => state === undefined || state === 'completed') ? 'completed' : 'failed';
}

export function reportExecution(envelope: CliEnvelope, data: Fields, report?: Fields): ReportExecution | 'requiresApproval' {
  if (envelope.status === 'failed' || envelope.status === 'cancelled') return envelope.status;
  return executionOf([envelope.status, record(envelope.data).status, data.status, report?.status,
    readingOf(report).execution, record(report?.execution).cancelled === true ? 'cancelled' : undefined]);
}

export function settledStatus(state: ReportExecution | 'requiresApproval'): QuallensStatus {
  return state === 'queued' || state === 'running' ? 'incomplete' : state;
}

export function reportStatus(envelope: CliEnvelope, data: Fields, report?: Fields): QuallensStatus {
  return settledStatus(reportExecution(envelope, data, report));
}

export function reportVerification(report?: Fields, incomplete = false): VerificationStatus | undefined {
  const legacy = enumValue(record(report?.verification).status, verificationValues);
  const recorded = readingOf(report).verification ?? legacy;
  if (recorded !== 'verified') return recorded;
  if (legacy && legacy !== 'verified') return legacy;
  return incomplete ? 'unknown' : recorded;
}

export function reportFacts(status: QuallensStatus, rows: unknown, omitted: unknown, coverage: CoverageView[],
  gaps: string[], report?: Fields, truncated = false, execution: ReportExecution | 'requiresApproval' = status): ReportFacts {
  const reading = readingOf(report);
  const summary = record(report?.coverageSummary);
  const scopeGap = status === 'incomplete' || truncated || gaps.length > 0 || record(report?.execution).truncated === true ||
    (count(summary.missing) && summary.missing > 0) || (count(summary.checked) && count(summary.total) && summary.checked < summary.total) ||
    coverage.some(row => row.status === 'failed' || row.status === 'cancelled');
  // 同版 scan 的 reading 评估请求的静态输入。维度内的真机、包体等补证项仍独立展示；
  // 旧报告以及聚合诊断没有这层约定，继续逐维度保守判定。
  const scopedScan = report?.kind === 'scan' && typeof report.taskId === 'string' && !!report.taskId && reading.coverage !== undefined;
  const partial = scopeGap || (!scopedScan &&
    coverage.some(row => !['completed', 'checked'].includes(row.status) || (row.missing ?? 0) > 0));
  const checked = coverage.some(row => ['completed', 'checked'].includes(row.status) && row.total !== 0 &&
    (row.id !== 'coverage' || (row.checked !== undefined && row.checked > 0 && row.checked === row.total && row.missing === 0)));
  const verifiedCoverage = execution === 'failed' || execution === 'cancelled' || execution === 'requiresApproval' ||
    execution === 'running' || execution === 'queued' ? 'unknown' :
    partial ? 'partial' : reading.coverage ?? (checked ? 'complete' : 'unknown');
  const verification = reportVerification(report, status !== 'completed' || scopeGap) ?? 'unknown';
  const facts: ReportFacts = { coverage: verifiedCoverage, ...(reading.scope ? { scope: reading.scope } : {}),
    ...(execution !== 'requiresApproval' ? { execution } : {}),
    verification };
  if (!['completed', 'incomplete'].includes(status) || !Array.isArray(rows) || !count(omitted)) return facts;
  const total = rows.length + omitted;
  if (!Number.isSafeInteger(total)) return facts;
  facts.total = total;
  if (omitted > 0) return facts;
  let high = 0, medium = 0, low = 0, safeLocal = 0, manual = 0, plannedCrossFile = 0, none = 0;
  for (const row of rows) {
    const item = record(row);
    if (item.severity === 'high') high++;
    if (item.severity === 'medium') medium++;
    if (item.severity === 'low') low++;
    if (item.fixCapability === 'safe-local') safeLocal++;
    if (item.fixCapability === 'manual') manual++;
    if (item.fixCapability === 'planned-cross-file') plannedCrossFile++;
    if (item.fixCapability === 'none') none++;
  }
  if (high + medium + low === total) Object.assign(facts, { high, medium, low });
  if (safeLocal + manual + plannedCrossFile + none === total) Object.assign(facts, { safeLocal, manual, plannedCrossFile, none });
  return facts;
}

/** Use the producer's totals only. The compact CLI receipt intentionally omits groups. */
export function bindScanActions(facts: ReportFacts, value: unknown, findings: unknown, truncated: boolean): void {
  if ((facts.execution !== 'completed' && facts.execution !== 'incomplete') || !Array.isArray(findings)) return;
  const { rawFindingCount, actionCount } = record(value);
  if (!count(rawFindingCount) || (truncated ? rawFindingCount < findings.length : rawFindingCount !== findings.length)) return;
  facts.total = rawFindingCount;
  if (count(actionCount) && actionCount <= rawFindingCount && (rawFindingCount === 0 || actionCount > 0))
    facts.actionCount = actionCount;
}

/** Without an archive identity, compare only identical inputs with explicit scope and configuration. */
export function bindScanScope(facts: ReportFacts, run: Fields, requested?: 'file' | 'project'): void {
  const data = record(run.data), env = record(run.environment);
  const mode = data.scanScope;
  if (mode !== 'current-file' && mode !== 'project') return;
  if (facts.scope !== undefined && facts.scope !== mode) return;
  facts.scope = mode;
  if (facts.coverage !== 'complete' || facts.total === undefined || run.taskType !== 'scan' ||
    run.status !== 'completed' || data.baseline || !digest(run.projectId) || !digest(run.inputHash) ||
    !digest(env.contextHash) || !digest(env.sdkDeclarationsHash ?? env.sdkHash) || !count(env.targetApi) || !env.targetApi ||
    ![env.product, env.rulesVersion, run.producer].every(s => typeof s === 'string' && s.trim().length > 0) ||
    !Array.isArray(run.missing) || run.missing.length || !Array.isArray(run.errors) || run.errors.length ||
    !Array.isArray(run.scope) || !run.scope.length || !run.scope.every(s => typeof s === 'string' && s.length > 0) ||
    (requested && mode !== (requested === 'file' ? 'current-file' : 'project'))) return;
  facts.comparisonKey = createHash('sha256').update(JSON.stringify([run.projectId, env.product, mode,
    [...run.scope].sort(), run.inputHash, env.contextHash, env.moduleScopeHash, env.rulesVersion, run.producer,
    env.targetApi, env.sdkDeclarationsHash ?? env.sdkHash, data.excluded])).digest('hex');
}
