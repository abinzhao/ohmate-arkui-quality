export type VerificationStatus = 'not-run' | 'verified' | 'stale' | 'partial' | 'unknown';
export type ReportExecution = 'queued' | 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled';

/** Exact counts for the reported scope, before either DSH sample limit. Absent means unknown. */
export interface ReportFacts {
  coverage: 'complete' | 'partial' | 'unknown';
  /** 各能力仍缺少的证据，不等于本次静态输入不完整。 */
  evidenceGaps?: string[];
  verification?: VerificationStatus;
  scope?: 'current-file' | 'project' | 'changed' | 'unknown';
  execution?: ReportExecution;
  comparisonKey?: string;
  total?: number;
  actionCount?: number;
  high?: number;
  medium?: number;
  low?: number;
  safeLocal?: number;
  manual?: number;
  plannedCrossFile?: number;
  none?: number;
}

const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Results on disk, in old transcripts and in the workspace cache are not typed. */
export function readReportFacts(value: unknown): ReportFacts | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>, coverage = raw.coverage;
  const facts: ReportFacts = { coverage: coverage === 'complete' || coverage === 'partial' ? coverage : 'unknown' };
  if (Array.isArray(raw.evidenceGaps)) {
    const notes = raw.evidenceGaps.slice(0, 8).filter((note): note is string => typeof note === 'string' && !!note.trim());
    if (notes.length) facts.evidenceGaps = notes.map(note => note.slice(0, 500));
  }
  const verification = raw.verification;
  if (verification === 'verified' || verification === 'not-run' || verification === 'partial' || verification === 'stale' || verification === 'unknown')
    facts.verification = verification;
  if (raw.scope === 'current-file' || raw.scope === 'project' || raw.scope === 'changed' || raw.scope === 'unknown') facts.scope = raw.scope;
  if (raw.execution === 'queued' || raw.execution === 'running' || raw.execution === 'completed' ||
    raw.execution === 'incomplete' || raw.execution === 'failed' || raw.execution === 'cancelled') facts.execution = raw.execution;
  if (!integer(raw.total)) return facts;
  facts.total = raw.total;
  if (integer(raw.actionCount) && raw.actionCount <= facts.total && (facts.total === 0 || raw.actionCount > 0))
    facts.actionCount = raw.actionCount;
  for (const keys of [['high', 'medium', 'low'], ['safeLocal', 'manual', 'plannedCrossFile', 'none']] as const) {
    const values = keys.map(k => raw[k]);
    if (values.every(integer) && values.reduce((sum, n) => sum + n, 0) === facts.total)
      for (const key of keys) facts[key] = raw[key] as number;
  }
  if ((facts.scope === 'project' || facts.scope === 'current-file') && facts.coverage === 'complete' && typeof raw.comparisonKey === 'string' &&
    /^[a-f0-9]{64}$/u.test(raw.comparisonKey)) facts.comparisonKey = raw.comparisonKey;
  return facts;
}
