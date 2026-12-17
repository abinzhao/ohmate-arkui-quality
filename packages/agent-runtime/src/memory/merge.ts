import type { MemoryEntry } from './types.js';

function terms(text: string): Set<string> {
  const result = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z][a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(word)) {
      for (let i = 0; i < Math.max(0, word.length - 1); i++) result.add(word.slice(i, i + 2));
    } else result.add(word);
  }
  return result;
}

function similarity(left: string, right: string): number {
  const a = terms(left), b = terms(right);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / (a.size + b.size - shared);
}

function normalized(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/[，。；：、,.!?！？;:]/g, '').trim().toLowerCase();
}

/** Deterministic, local-only merge: exact duplicates update metadata, similar entries keep the longer text. */
export function mergeEntries(existing: MemoryEntry[], incoming: MemoryEntry[]): MemoryEntry[] {
  const result = existing.map(entry => structuredClone(entry));
  for (const candidate of incoming) {
    const exact = result.find(entry => entry.id === candidate.id ||
      normalized(entry.text) === normalized(candidate.text) && entry.kind === candidate.kind);
    if (exact) {
      exact.updatedAt = candidate.updatedAt;
      exact.confidence = Math.max(exact.confidence, candidate.confidence);
      if (exact.origin === 'auto' && candidate.origin === 'user') {
        exact.origin = 'user'; exact.status = candidate.status;
      }
      if (candidate.trigger && !exact.trigger) exact.trigger = candidate.trigger;
      continue;
    }
    const similar = result.find(entry => entry.kind === candidate.kind && entry.status !== 'rejected' &&
      similarity(entry.text, candidate.text) >= 0.82);
    if (similar) {
      // 静默提取不得改写用户手写正文；仅同为用户来源或原条目来自自动提取时才允许替换。
      const mayReplace = candidate.origin === 'user' || similar.origin !== 'user';
      if (mayReplace && candidate.text.length > similar.text.length) {
        similar.text = candidate.text;
        similar.updatedAt = candidate.updatedAt;
        if (candidate.origin === 'user') similar.origin = 'user';
      }
      similar.confidence = Math.max(similar.confidence, candidate.confidence);
      if (candidate.trigger && !similar.trigger) similar.trigger = candidate.trigger;
      continue;
    }
    if (candidate.supersedes) {
      const old = result.find(entry => entry.id === candidate.supersedes);
      if (old) old.status = 'stale';
    }
    result.push(structuredClone(candidate));
  }
  return result;
}
