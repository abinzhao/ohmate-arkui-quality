/**
 * What changed between two results of the same operation.
 *
 * The panel records every result the conversation produced, so the previous one
 * for an operation is still in memory; comparing them is the difference between
 * "there are 916 findings" and "the fix removed 12 and added 3". Only the
 * recorded counts and finding identities are compared — never a claim the tools
 * did not make.
 */
import type { CardMeta } from './store.js';

/** One operation's change since its previous result. */
export interface ResultDiff {
  /** Findings now minus findings before. */
  findings: number;
  high: number;
  medium: number;
  low: number;
  /** Findings present now but not before. */
  added: number;
  /** Findings present before but not now. */
  removed: number;
  /** Status before, when it differed from the current one. */
  statusChanged?: { from: string; to: string };
}

/** Identity of one finding across runs: rule, file and line. */
function findingKey(finding: NonNullable<CardMeta['findings']>[number]): string {
  return `${finding.ruleId}|${finding.file}|${finding.line ?? 0}`;
}

/**
 * Compare one result with the result it replaced.
 * @param previous - the card that was in the store before.
 * @param current - the card now recorded.
 * @returns the deltas, or `undefined` when there is nothing to compare.
 */
export function diffCards(previous: CardMeta | undefined, current: CardMeta): ResultDiff | undefined {
  if (!previous || previous.op !== current.op) return undefined;
  const before = previous.counts ?? {};
  const after = current.counts ?? {};
  const delta = (key: string): number => Number(after[key] ?? 0) - Number(before[key] ?? 0);
  const beforeKeys = new Set((previous.findings ?? []).map(findingKey));
  const afterKeys = new Set((current.findings ?? []).map(findingKey));
  let added = 0;
  let removed = 0;
  for (const key of afterKeys) if (!beforeKeys.has(key)) added += 1;
  for (const key of beforeKeys) if (!afterKeys.has(key)) removed += 1;
  return {
    findings: delta('findings'),
    high: delta('high'),
    medium: delta('medium'),
    low: delta('low'),
    added,
    removed,
    ...(previous.status !== current.status ? { statusChanged: { from: previous.status, to: current.status } } : {}),
  };
}
