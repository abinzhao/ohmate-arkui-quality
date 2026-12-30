import type { CardMeta } from './store.js';
import type { LocaleKey } from './locale.js';

export function isRiskReport(meta: CardMeta): boolean {
  return ['scan', 'diagnose', 'check'].includes(meta.op);
}

export function previewCount(meta: CardMeta | undefined): number | undefined {
  if (!meta || !isRiskReport(meta) || meta.status !== 'completed' || meta.facts?.coverage !== 'complete' ||
    meta.gaps?.length) return undefined;
  return meta.facts.safeLocal;
}

export function nextStepKey(meta?: CardMeta): LocaleKey {
  if (!meta) return 'overview.suggestScan';
  if (meta.status === 'failed') return 'overview.suggestFailed';
  if (meta.status === 'cancelled') return 'overview.suggestCancelled';
  if (meta.status === 'requiresApproval') return 'card.headlinePending';
  if (!isRiskReport(meta)) return 'overview.suggestScan';
  if (meta.status === 'incomplete' || meta.facts?.coverage === 'partial' || meta.gaps?.length) return 'overview.suggestGaps';
  if (meta.status !== 'completed' || meta.facts?.coverage !== 'complete' || meta.facts.high === undefined)
    return 'overview.suggestUnknown';
  if (meta.facts.high > 0) return 'overview.suggestHigh';
  return (previewCount(meta) ?? 0) > 0 ? 'overview.suggestFix' : 'overview.suggestClean';
}

function comparable(meta: CardMeta): boolean {
  return meta.op === 'scan' && meta.status === 'completed' && !meta.gaps?.length && !!meta.project?.root &&
    !!meta.project.product && meta.facts?.coverage === 'complete' && Number.isSafeInteger(meta.facts.total) &&
    (meta.facts.total ?? -1) >= 0 && /^[a-f0-9]{64}$/u.test(meta.facts.comparisonKey ?? '');
}

function sameScope(a: CardMeta, b: CardMeta): boolean {
  return comparable(a) && comparable(b) && a.project!.root === b.project!.root &&
    a.project!.product === b.project!.product && a.facts!.comparisonKey === b.facts!.comparisonKey;
}

/** Stop at the first incompatible run; never draw a trend across a failure or scope change. */
export function comparableTrend(current: CardMeta, history: readonly CardMeta[]): number[] {
  if (!comparable(current)) return [];
  const totals = [current.facts!.total!];
  for (const prior of history.slice(0, 4)) {
    if (!sameScope(current, prior)) break;
    totals.push(prior.facts!.total!);
  }
  return totals;
}

export interface ResultDiff {
  findings: number;
  high?: number;
  medium?: number;
  low?: number;
  sample: { before: number; after: number; added: number; removed: number };
}

export function diffCards(previous: CardMeta | undefined, current: CardMeta): ResultDiff | undefined {
  if (!previous || !sameScope(previous, current)) return undefined;
  const before = previous.findings ?? [], after = current.findings ?? [];
  const key = (f: typeof before[number]) => JSON.stringify([f.ruleId, f.file, f.line, f.message]);
  const remaining = new Map<string, number>();
  for (const row of before) remaining.set(key(row), (remaining.get(key(row)) ?? 0) + 1);
  let matched = 0;
  for (const row of after) {
    const id = key(row), count = remaining.get(id) ?? 0;
    if (count > 0) { remaining.set(id, count - 1); matched++; }
  }
  const diff: ResultDiff = { findings: current.facts!.total! - previous.facts!.total!,
    sample: { before: before.length, after: after.length, added: after.length - matched, removed: before.length - matched } };
  for (const level of ['high', 'medium', 'low'] as const) {
    const a = previous.facts![level], b = current.facts![level];
    if (a !== undefined && b !== undefined) diff[level] = b - a;
  }
  return diff;
}
