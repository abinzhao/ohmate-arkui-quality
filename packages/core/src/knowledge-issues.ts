import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import type { KnowledgeSource } from './knowledge.js';

export interface KnowledgeIssue {
  id: string; source: string; sourceHash: string; module: string; heading: string;
  startLine: number; endLine: number; pointer?: string; code?: string; codes: string[];
  excerpt: string; cause?: string; versions: string[];
  url?: string; acquiredAt?: string; versionScope?: string;
  detection: 'error-code-candidate' | 'syntax-rule-candidate' | 'context-review';
  confidence: 'candidate'; requiredEvidence: string[]; exclusions: string[];
}
const ISSUE_GROUP_SIZE = 128;
const ISSUE_GROUP_BYTES = 8 * 1024 * 1024;
const ISSUE_LIMIT = 80000;
export const ISSUE_CATALOG_BYTES = 64 * 1024 * 1024;
export interface PackedKnowledgeIssues {
  encoding: 'brotli-groups-v1';
  groups: string[];
  codes: Record<string, number[]>;
  count: number;
  contextualReview: number;
}

export function packKnowledgeIssues(records: readonly KnowledgeIssue[]): PackedKnowledgeIssues {
  if (records.length > ISSUE_LIMIT) throw Error('KNOWLEDGE_ISSUE_LIMIT');
  const groups: string[] = [], codes: Record<string, number[]> = Object.create(null);
  let contextualReview = 0, bytes = 0;
  for (let start = 0; start < records.length; start += ISSUE_GROUP_SIZE) {
    const rows = records.slice(start, start + ISSUE_GROUP_SIZE);
    const raw = Buffer.from(JSON.stringify(rows));
    bytes += raw.length;
    if (raw.length > ISSUE_GROUP_BYTES || bytes > ISSUE_CATALOG_BYTES) throw Error('KNOWLEDGE_ISSUE_LIMIT');
    for (const code of new Set(rows.flatMap(row => row.codes))) (codes[code] ??= []).push(groups.length);
    contextualReview += rows.filter(row => row.detection === 'context-review').length;
    groups.push(brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }).toString('base64'));
  }
  return { encoding: 'brotli-groups-v1', groups, codes, count: records.length, contextualReview };
}

export function validateIssueDirectory(pack: PackedKnowledgeIssues): void {
  if (!pack || pack.encoding !== 'brotli-groups-v1' || !Number.isInteger(pack.count) ||
    pack.count < 0 || pack.count > ISSUE_LIMIT || !Number.isInteger(pack.contextualReview) ||
    pack.contextualReview < 0 || pack.contextualReview > pack.count ||
    !Array.isArray(pack.groups) || pack.groups.length !== Math.ceil(pack.count / ISSUE_GROUP_SIZE) ||
    pack.groups.some(group => typeof group !== 'string' || !group || group.length > Math.ceil(ISSUE_GROUP_BYTES * 4 / 3) + 64) ||
    !pack.codes || typeof pack.codes !== 'object' || Array.isArray(pack.codes)) throw Error('KNOWLEDGE_ISSUE_DIRECTORY');
  for (const refs of Object.values(pack.codes))
    if (!Array.isArray(refs) || !refs.length ||
      refs.some((id, i) => !Number.isInteger(id) || id < 0 || id >= pack.groups.length || i > 0 && id <= refs[i - 1]))
      throw Error('KNOWLEDGE_ISSUE_DIRECTORY');
}

export function readIssueGroup(pack: PackedKnowledgeIssues, id: number, sourceHashes: ReadonlySet<string>, remainingBytes: number) {
  let rows: KnowledgeIssue[];
  let bytes: number;
  if (remainingBytes <= 0) throw Error('KNOWLEDGE_ISSUE_LIMIT');
  try {
    const raw = brotliDecompressSync(Buffer.from(pack.groups[id], 'base64'),
      { maxOutputLength: Math.min(remainingBytes, ISSUE_GROUP_BYTES) });
    bytes = raw.length;
    rows = JSON.parse(raw.toString('utf8'));
  } catch { throw Error('KNOWLEDGE_ISSUE_GROUP'); }
  if (!Array.isArray(rows) || rows.length !== Math.min(ISSUE_GROUP_SIZE, pack.count - id * ISSUE_GROUP_SIZE) ||
    rows.some(row => !row || !sourceHashes.has(row.sourceHash) || typeof row.id !== 'string' ||
      !Array.isArray(row.codes) || row.codes.some(code => typeof code !== 'string')))
    throw Error('KNOWLEDGE_ISSUE_GROUP');
  return { rows, bytes };
}
const requiredEvidence = ['核对调用 API、模块与实际 SDK 版本', '核对完整错误消息、源码位置和触发顺序',
  '用复现、调用栈或 Trace 排除其它原因；文档匹配不证明应用根因'];
const exclusions = ['成功返回或仅在代码/文档中提及不算故障', '错误码复用、版本不符或日志截断时不得断言唯一根因'];
const issueHeading = /错误|问题|失败|异常|崩溃|泄漏|卡顿|阻塞|超时|不支持|禁止|限制|约束|注意事项|反例|风险|避让|迁移|error|exception|crash|leak|troubleshoot|arkts-/i;
// Protocol labels such as API02 and long error codes are not SDK levels.
export const versionTokens = (text: string) => [...new Set(text.match(
  /\b(?:API[ \t]*[1-9]\d?(?:\.\d+){0,3}|HarmonyOS[ \t]*\d+(?:\.\d+){1,3})(?![\dA-Za-z_]|\.\d)/gi) ?? [])];
export const issueModule = (file: string) => file.match(/\/knowledge\/([^/]+)\//)?.[1] ?? file.split('/')[0];

/** Short numbers are meaningful only when explicitly labelled, not PID, line, frame or timing values. */
export function diagnosticCodes(text: string): string[] {
  const values = [...text.matchAll(/\barkts-[a-z][a-z-]+\b/gi)].map(m => m[0].toLowerCase());
  values.push(...(text.match(/\b[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_?)+\b/g) ?? []));
  for (const m of text.matchAll(/(?:\b(?:error\s*code|errCode|errno|code|BusinessError)\b|错误码)\s*["']?\s*[:=：]?\s*["']?\s*(-?\d{1,10})\b/gi))
    values.push(m[1]);
  if (/^-?\d{1,10}$/.test(text.trim())) values.push(text.trim());
  return [...new Set(values)].slice(0, 50);
}
export function parseKnowledgeJson(text: string, file: string, warnings: string[]): unknown {
  const raw = text.replace(/^\uFEFF/, '');
  try { return JSON.parse(raw); } catch { /* Only literal control characters inside strings may be normalized. */ }
  let quoted = false, escaped = false, normalized = '';
  for (const char of raw) {
    if (quoted && char.charCodeAt(0) < 32) { normalized += JSON.stringify(char).slice(1, -1); continue; }
    normalized += char;
    if (escaped) { escaped = false; continue; }
    if (quoted && char === '\\') { escaped = true; continue; }
    if (char === '"') quoted = !quoted;
  }
  const value = JSON.parse(normalized);
  warnings.push(`${file}: JSON 字符串含未转义控制字符，读取时显式转义；原文与哈希未修改`);
  return value;
}
function headingCodes(heading: string): string[] {
  return [...new Set([
    ...(heading.match(/\barkts-[a-z][a-z-]+\b/gi) ?? []).map(code => code.toLowerCase()),
    ...(heading.match(/(?:^|\s|`)(-?\d{3,10})(?=\s|`|$)/g) ?? []).map(code => code.trim().replaceAll('`', ''))
  ])];
}

/** Extract references, never executable rules. All assertions retain a source hash and line range or JSON pointer. */
/** api_chain.json 里的 API 名用于错误码匹配加权；构建期计算，运行时不解析正文。 */
export function apiTermsFromJson(value: unknown): string[] {
  const api = new Set<string>();
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 16) return;
    for (const [key, child] of Object.entries(node)) {
      if (['api_name', 'napi_func', 'impl_func'].includes(key) && typeof child === 'string')
        for (const token of child.toLowerCase().match(/[a-z_][a-z0-9_]{3,}/g) ?? []) api.add(token);
      else if (typeof child === 'object') walk(child, depth + 1);
    }
  };
  walk(value, 0);
  return [...api].sort();
}

export function extractIssues(source: Omit<KnowledgeSource, 'text' | 'body'>, text: string, warnings: string[]): KnowledgeIssue[] {
  const file = source.paths[0], lines = text.split('\n'), result: KnowledgeIssue[] = [];
  const add = (heading: string, start: number, end: number, codes: string[], extra: Partial<KnowledgeIssue> = {}) => {
    const excerpt = lines.slice(start, end).join('\n');
    result.push({ id: `issue-${source.hash.slice(0, 12)}-${extra.pointer?.replaceAll('/', '_') ?? start + 1}`,
      source: file, sourceHash: source.hash, module: issueModule(file), heading,
      startLine: start + 1, endLine: end, codes, excerpt, versions: versionTokens(excerpt),
      ...(source.url ? { url: source.url, acquiredAt: source.acquiredAt, versionScope: source.versionScope } : {}),
      detection: codes.some(c => c.startsWith('arkts-')) ? 'syntax-rule-candidate' : codes.length ? 'error-code-candidate' : 'context-review',
      confidence: 'candidate', requiredEvidence, exclusions, ...extra });
  };
  if (file.endsWith('/error_codes.json')) {
    let data: unknown;
    try { data = parseKnowledgeJson(text, file, warnings); }
    catch { warnings.push(`${file}: JSON 无法解析，保留原文检索，未生成错误码映射`); return result; }
    const walk = (value: unknown, pointer: string, depth: number) => {
      if (!value || typeof value !== 'object' || depth > 16) return;
      const row = value as Record<string, unknown>;
      if ('code' in row && (typeof row.code === 'string' || typeof row.code === 'number')) {
        const code = String(row.code);
        const codes = [...new Set([
          ...(/^-?\d{1,10}(?:\s*\(internal\))?$/.test(code) ? [code.split(' ')[0]] : []),
          ...[row.code, row.name, row.internal_code, row.error_class].flatMap(value =>
            typeof value === 'string' && /^[A-Z][A-Z0-9_]{2,}$/.test(value) ? [value] : []),
          ...(typeof row.value === 'number' && Number.isSafeInteger(row.value) ? [String(row.value)] : [])
        ])];
        const message = typeof row.message === 'string' ? row.message : '';
        if (code === '0' && /success|成功|\bok\b/i.test(message)) return;
        add(`${code} ${message}`, 0, lines.length, codes, { pointer, code,
          cause: typeof row.description === 'string' ? row.description : undefined,
          excerpt: JSON.stringify(row, null, 2), versions: versionTokens(JSON.stringify(row)) });
      } else for (const [key, child] of Object.entries(value))
        walk(child, `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, depth + 1);
    };
    walk(data, '', 0);
    return result;
  }
  if (!file.endsWith('.md')) return result;
  let fence = '', tableHeader = '', plainTable = false;
  const headings: { line: number; level: number; title: string }[] = [];
  lines.forEach((line, i) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) { fence = fence ? '' : marker[1][0]; tableHeader = ''; plainTable = false; return; }
    if (fence) return;
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (heading) headings.push({ line: i, level: heading[1].length, title: heading[2] });
    // Official text captures also use tabular text and unmarked error-code chapters.
    // Require an error header/field so ordinary IDs and numbered examples are not errors.
    const plainHeading = line.match(/^(-?\d{3,10})[ \t]+(.+)$/);
    const nextField = lines.slice(i + 1, i + 4).find(next => next.trim())?.trim();
    if (plainHeading && /^(?:错误信息|错误描述|Error message|Error description)[:：]?$/i.test(nextField ?? ''))
      headings.push({ line: i, level: 7, title: line.trim() });
    if (/^\s*(?:错误码(?:ID)?|Error\s*code(?:\s*ID)?)\t/i.test(line)) plainTable = true;
    else {
      const code = line.match(/^\s*(-?\d{3,10})\t+\S/)?.[1];
      if (plainTable && code) add(code, i, i + 1, [code]);
      else if (line.trim()) plainTable = false;
    }
    if (/^\s*\|/.test(line)) {
      if (/错误码|error.?code/i.test(line)) tableHeader = line;
      const code = line.match(/^\s*\|\s*`?(-?\d{3,10}|arkts-[a-z-]+)`?\s*\|/i)?.[1];
      if (tableHeader && code) add(code, i, i + 1, [code.toLowerCase()]);
    } else if (line.trim()) tableHeader = '';
  });
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i], codes = headingCodes(h.title);
    if (!issueHeading.test(h.title) && !codes.length) continue;
    const end = headings.slice(i + 1).find(next => next.level <= h.level)?.line ?? lines.length;
    add(h.title, h.line, end, codes);
  }
  return result;
}
