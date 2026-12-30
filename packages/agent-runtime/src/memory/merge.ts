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

// 同时约束精确归一化与近似词匹配，避免 1.2 → 12、!= → = 或正负阈值被吞掉。
function decisionTerms(text: string): string {
  return (text.toLowerCase().match(/[+−-]?\d+(?:[.,]\d+)*(?:[%‰])?|[!<>=≥≤≠]+|开启|关闭|打开|禁用|启用|允许|禁止|不|无|仅|至少|至多|最多|最少|大于|小于|以上|以下|\b(?:not|never|off|on|true|false|enabled?|disabled?)\b/g) ?? []).join('|');
}

/** 显式替换优先；只有同一决定的近似陈述才可以合并。 */
export function mergeEntries(existing: MemoryEntry[], incoming: MemoryEntry[]): MemoryEntry[] {
  const result = existing.map(entry => structuredClone(entry));
  for (const candidate of incoming) {
    if (candidate.supersedes) {
      const prior = result.find(e => e.id === candidate.supersedes);
      if (!prior || prior.id === candidate.id || prior.scope !== candidate.scope) throw Error('MEMORY_SUPERSEDES');
      let entry = result.find(e => e.id === candidate.id);
      if (!entry) { entry = structuredClone(candidate); result.push(entry); }
      else {
        if (entry.scope !== candidate.scope || entry.kind !== candidate.kind || entry.text !== candidate.text ||
          entry.trigger !== candidate.trigger || entry.supersedes && entry.supersedes !== prior.id) throw Error('MEMORY_SUPERSEDES');
        if (entry.status === 'pending' && candidate.origin === 'user' && candidate.status === 'active') {
          entry.status = 'active'; entry.origin = 'user'; entry.updatedAt = candidate.updatedAt;
          entry.supersedes = prior.id;
        }
      }
      if (candidate.status === 'active' && entry.status === 'active' && prior.status === 'active') prior.status = 'stale';
      continue;
    }
    const decision = decisionTerms(candidate.text);
    const exact = result.find(entry => entry.id === candidate.id ||
      normalized(entry.text) === normalized(candidate.text) && decisionTerms(entry.text) === decision &&
      entry.kind === candidate.kind && entry.trigger === candidate.trigger);
    if (exact) {
      exact.updatedAt = candidate.updatedAt;
      exact.confidence = Math.max(exact.confidence, candidate.confidence);
      if (exact.status !== 'rejected' && exact.status !== 'stale' && candidate.origin === 'user' &&
        (exact.origin === 'auto' || exact.status === 'pending')) {
        exact.origin = 'user'; exact.status = candidate.status;
      }
      if (candidate.trigger && !exact.trigger) exact.trigger = candidate.trigger;
      continue;
    }
    // 否定、开关、阈值和版本即使只差一个字也可能改变决策，不能按较长正文覆盖。
    const sameDecision = (entry: MemoryEntry) => entry.kind === candidate.kind && entry.trigger === candidate.trigger &&
      decisionTerms(entry.text) === decision && similarity(entry.text, candidate.text) >= 0.82;
    // 自动改述不能把未批准的决定换个 ID 重新启用。
    if (candidate.origin === 'auto' && result.some(entry => entry.status !== 'active' && sameDecision(entry))) continue;
    const similar = candidate.status === 'active' && result.find(entry => entry.status === 'active' && sameDecision(entry));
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
    result.push(structuredClone(candidate));
  }
  return result;
}
