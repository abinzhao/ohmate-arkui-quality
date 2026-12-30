export const POSTER_CHECKS = ['dimensions', 'shotFormat', 'textLength', 'layout', 'contrast'] as const;
type PosterCheck = typeof POSTER_CHECKS[number];
type CheckState = 'passed' | 'failed' | 'not-run' | 'unknown';
export interface PosterReceipt {
  status: CheckState | 'partial';
  checks: Record<PosterCheck, CheckState>;
  missing: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Accept both raw CLI validation and persisted cards. Legacy aggregate success has no item evidence. */
export function posterValidation(value: unknown, execution: string, gaps: readonly string[] = []): PosterReceipt {
  const raw = record(value), fields = raw.checks === undefined ? raw : record(raw.checks);
  const checks = {} as PosterReceipt['checks'];
  for (const key of POSTER_CHECKS) {
    const item = fields[key];
    checks[key] = item === 'passed' || item === 'failed' || item === 'not-run' ? item : 'unknown';
  }
  const states = Object.values(checks);
  const missing = [...new Set([...gaps, ...(Array.isArray(raw.missing) ? raw.missing : [])]
    .filter((item): item is string => typeof item === 'string' && !!item.trim()))].slice(0, 10);
  let status: PosterReceipt['status'];
  if (states.includes('failed') || raw.status === 'failed') status = 'failed';
  else if (raw.status === 'partial') status = 'partial';
  else if (raw.status === 'not-run' || states.every(state => state === 'not-run')) status = 'not-run';
  else if (states.every(state => state === 'unknown')) status = raw.status === undefined ? 'not-run' : 'unknown';
  else if (execution === 'completed' && !missing.length && states.every(state => state === 'passed') &&
    (raw.status === undefined || raw.status === 'passed') && raw.variants !== 0) status = 'passed';
  else status = 'partial';
  return { status, checks, missing };
}
