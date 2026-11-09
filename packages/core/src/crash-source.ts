import path from 'node:path';
import { contentHash, type TextSnapshot } from '@quallens/contracts';

export interface CrashSourceInput { frameIndex: number; line: number; snapshot: TextSnapshot }
export interface CrashSourceContext {
  frameIndex: number; line: number; file: string; revision: string | number; contentHash: string;
  startLine: number; endLine: number; excerpt: string; linkage: 'user-selected-unverified';
}
/** 用户显式配对当前源码与日志帧；不推导 SourceMap 或故障构建对应关系。 */
export function crashSourceContext(value: unknown, frameCount: number, redact: (text: string) => string): CrashSourceContext[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 8) throw Error('CRASH_SOURCE_LIMIT');
  let bytes = 0;
  const seen = new Set<number>();
  const files = new Map<string, string>();
  return value.map((entry: CrashSourceInput) => {
    const source = entry?.snapshot;
    if (!entry || Object.keys(entry).some(key => !['frameIndex', 'line', 'snapshot'].includes(key)) ||
      !Number.isInteger(entry.frameIndex) || entry.frameIndex < 0 || entry.frameIndex >= frameCount || seen.has(entry.frameIndex) ||
      !source || typeof source.text !== 'string' || typeof source.file !== 'string' ||
      Object.keys(source).some(key => !['file', 'text', 'revision', 'contentHash'].includes(key)) ||
      !(typeof source.revision === 'number' && Number.isSafeInteger(source.revision) ||
        typeof source.revision === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(source.revision)) ||
      contentHash(source.text) !== source.contentHash || source.text.includes('\0')) throw Error('CRASH_SOURCE_IDENTITY');
    seen.add(entry.frameIndex);
    const version = `${source.revision}:${source.contentHash}`;
    if (files.has(source.file) && files.get(source.file) !== version) throw Error('CRASH_SOURCE_IDENTITY');
    files.set(source.file, version);
    bytes += Buffer.byteLength(source.text);
    if (Buffer.byteLength(source.text) > 512 * 1024 || bytes > 1024 * 1024) throw Error('CRASH_SOURCE_LIMIT');
    if (source.file.length > 1024 || path.isAbsolute(source.file) || /[\\\x00-\x1f]/.test(source.file) ||
      !/\.(ets|ts)$/.test(source.file) ||
      source.file.split('/').some(part => !part || part.startsWith('.') || ['build', 'node_modules', 'oh_modules'].includes(part)) ||
      /(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|signing|keystore|auth)(?:[/_.-]|$)/i.test(source.file))
      throw Error('CRASH_SOURCE_PATH');
    const lines = source.text.split(/\r?\n/);
    if (!Number.isInteger(entry.line) || entry.line < 1 || entry.line > lines.length) throw Error('CRASH_SOURCE_LINE');
    const startLine = Math.max(1, entry.line - 10), endLine = Math.min(lines.length, entry.line + 10);
    // 截断前先脱敏，避免多行凭据的边界被裁掉。
    const safe = redact(source.text).split(/\r?\n/);
    const excerpt = safe.length === lines.length
      ? safe.slice(startLine - 1, endLine).map((line, i) => `${startLine + i}: ${line.slice(0, 500)}`).join('\n').slice(0, 8000)
      : '[源码含多行敏感内容；仅保留身份，不提供错位片段]';
    return { frameIndex: entry.frameIndex, line: entry.line, file: source.file, revision: source.revision,
      contentHash: source.contentHash, startLine, endLine, excerpt, linkage: 'user-selected-unverified' };
  });
}
