import { createHash } from 'node:crypto';

export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** 文本身份保留换行与 UTF-16 编辑语义，不规范化用户原文。 */
export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
export function stableHash(value: unknown): string {
  function stable(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') return Object.fromEntries(
      Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, item]) => [k, stable(item)]));
    return v;
  }
  return contentHash(JSON.stringify(stable(value)));
}
export function canTransition(from: string, to: string): boolean {
  if (from === 'queued') return ['running', 'failed', 'cancelled'].includes(to);
  if (from === 'running') return ['completed', 'incomplete', 'failed', 'cancelled'].includes(to);
  return false;
}
