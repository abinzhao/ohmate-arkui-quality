import { createHash } from 'node:crypto';

export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** 文本身份保留换行与 UTF-16 编辑语义，不规范化用户原文。 */
export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
function orderedEntries(value: object): [string, unknown][] {
  return Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(orderedEntries(value).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export function stableHash(value: unknown): string {
  return contentHash(JSON.stringify(canonical(value)));
}

/** 在扫描快照的顶层数组分批保留规范化结果，避免同时物化完整 JSON 和其 UTF-8 字节。 */
export function stableHashWithArrayChunks(value: Record<string, unknown>): string {
  const customJson = (item: unknown): boolean => !!item && typeof item === 'object' &&
    typeof (item as { toJSON?: unknown }).toJSON === 'function';
  const root = Object.fromEntries(orderedEntries(value));
  if (typeof root.toJSON === 'function') return stableHash(value);
  const hash = createHash('sha256').update('{');
  let delimiter = '';
  for (const [key, item] of Object.entries(root)) {
    const array = Array.isArray(item);
    // 自定义序列化仍走原算法，保留 JSON.stringify 传给 toJSON 的属性名。
    if (customJson(item)) return stableHash(value);
    const json = array ? undefined : JSON.stringify(canonical(item));
    if (!array && json === undefined) continue;
    hash.update(`${delimiter}${JSON.stringify(key)}:`);
    delimiter = ',';
    if (!array) { hash.update(json!); continue; }
    hash.update('[');
    for (let offset = 0; offset < item.length; offset += 64) {
      const chunk = item.slice(offset, offset + 64).map(canonical);
      if (chunk.some(customJson)) return stableHash(value);
      const group = JSON.stringify(chunk);
      hash.update((offset ? ',' : '') + group.slice(1, -1));
    }
    hash.update(']');
  }
  return hash.update('}').digest('hex');
}
export function canTransition(from: string, to: string): boolean {
  if (from === 'queued') return ['running', 'failed', 'cancelled'].includes(to);
  if (from === 'running') return ['completed', 'incomplete', 'failed', 'cancelled'].includes(to);
  return false;
}
