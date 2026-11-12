import { stableHash } from '@quallens/contracts';

export interface MemoryQuery { prompt?: string; files?: string[]; contextTokens?: number }
export interface ContextMatch { score: number; terms: string[] }
const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'how', 'what',
  '工程', '项目', '检查', '问题', '如何', '什么', '需要', '使用', '可以', '进行', '相关', '说明', '一下']);

/** 无模型、无索引服务：英文标识符与中文双字词相交，显式文件身份具有更高权重。 */
function terms(text: string): Set<string> {
  const result = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z][a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? []) {
    const items = /\p{Script=Han}/u.test(word)
      ? Array.from({ length: Math.max(0, word.length - 1) }, (_, i) => word.slice(i, i + 2)) : [word];
    for (const item of items) if (!STOP.has(item)) result.add(item);
  }
  return result;
}
export function matchContext(query: MemoryQuery | undefined, text: string, files: string[] = []): ContextMatch {
  if (!query) return { score: 1, terms: [] };
  const requested = terms((query.prompt ?? '').slice(0, 16000)), available = terms(text.slice(0, 16000));
  const matched = [...requested].filter(term => available.has(term)).sort().slice(0, 24);
  const bound = (query.files ?? []).filter(file => files.includes(file)).slice(0, 64);
  return { score: matched.length + bound.length * 12, terms: [...bound.map(file => `file:${file}`), ...matched] };
}
export function queryIdentity(query: MemoryQuery | undefined): string {
  return stableHash({ prompt: query?.prompt ?? '', files: [...new Set(query?.files ?? [])].sort() });
}
/** 精确 UTF-8 预算，截断点回退到完整字符边界，保留仍可容纳的原文。 */
export function clipContext(text: string, limit: number): string {
  if (limit <= 0) return '';
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return text;
  let end = limit;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString('utf8').trimEnd();
}
