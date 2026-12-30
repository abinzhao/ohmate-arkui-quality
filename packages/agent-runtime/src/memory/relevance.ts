import { stableHash } from '@quallens/contracts';

export interface MemoryQuery { prompt?: string; files?: string[]; contextTokens?: number }
export interface ContextMatch { score: number; terms: string[] }
const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'how', 'what',
  '工程', '项目', '检查', '问题', '如何', '什么', '需要', '使用', '可以', '进行', '相关', '说明', '一下']);

/** 无模型、无索引服务：英文标识符与中文双字词相交，显式文件身份具有更高权重。 */
function terms(text: string): Set<string> {
  const result = new Set<string>();
  const normalized = text.toLowerCase().replace(/\b(api|openharmony|harmonyos)\s*(\d+(?:\.\d+)*)\b/g, (_, system, version) => {
    result.add(system + ':' + version); return system === 'api' ? ' ' : system + ' ';
  });
  for (const word of normalized.match(/[a-z][a-z0-9_-]+|\d+(?:\.\d+)*|[\p{Script=Han}]+/gu) ?? []) {
    const items = /\p{Script=Han}/u.test(word)
      ? Array.from({ length: Math.max(0, word.length - 1) }, (_, i) => word.slice(i, i + 2)) : [word];
    for (const item of items) if (!STOP.has(item)) result.add(item);
  }
  return result;
}
export function matchContext(query: MemoryQuery | undefined, text: string, files: string[] = [], requireApplicable = false): ContextMatch {
  if (!query) return { score: requireApplicable ? 0 : 1, terms: [] };
  const prompt = (query.prompt ?? '').slice(0, 16000), rule = text.slice(0, 16000);
  const codes = (s: string) => [...s.matchAll(/(?:错误码|error\s*code)\s*[:：=#]?\s*(-?\d+)\b/gi)].map(m => m[1]);
  const requestedCodes = codes(prompt), ruleCodes = codes(rule);
  if (requestedCodes.length && ruleCodes.length && !requestedCodes.some(code => ruleCodes.includes(code)))
    return { score: 0, terms: [] };
  const ranges = (s: string) => [...s.matchAll(/\bapi\s*(\d+)(?:(\s*\+)|\s*[-–至]\s*(?:api\s*)?(\d+))?/gi)]
    .map(m => ({ min: Number(m[1]), max: m[2] ? Infinity : Number(m[3] ?? m[1]) }));
  const api = ranges(prompt), limits = ranges(rule);
  const apiMatch = api.some(a => limits.some(b => a.min <= b.max && b.min <= a.max));
  const requested = terms(prompt), available = terms(rule);
  const matched = [...requested].filter(term => available.has(term)).sort().slice(0, 24);
  const bound = (query.files ?? []).filter(file => files.includes(file)).slice(0, 64);
  const agrees = (prefix: string) => {
    const a = [...requested].filter(t => t.startsWith(prefix)), b = [...available].filter(t => t.startsWith(prefix));
    return !b.length || (!requireApplicable && !a.length) || a.some(t => b.includes(t));
  };
  const systemMismatch = requested.has('harmonyos') && !requested.has('openharmony') && available.has('openharmony') && !available.has('harmonyos') ||
    requested.has('openharmony') && !requested.has('harmonyos') && available.has('harmonyos') && !available.has('openharmony');
  const systems = ['harmonyos', 'openharmony'].filter(name => available.has(name));
  const systemKnown = !requireApplicable || !systems.length || systems.some(name => requested.has(name));
  const compatible = systemKnown && !systemMismatch && (!limits.length || !api.length && !requireApplicable || apiMatch) &&
    ['harmonyos:', 'openharmony:'].every(agrees);
  if (requireApplicable && !compatible) return { score: 0, terms: [] };
  if (apiMatch && !matched.some(term => term.startsWith('api:'))) matched.push('api:range');
  const relevant = compatible ? matched : [];
  const exactApi = compatible && api.some(a => a.min === a.max && limits.some(b => b.min === a.min && b.max === a.max));
  return { score: relevant.length + (exactApi ? 1 : 0) + bound.length * 12, terms: [...bound.map(file => `file:${file}`), ...relevant] };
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
