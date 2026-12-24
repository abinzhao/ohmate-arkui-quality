import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { constants } from 'node:fs';
import { contentHash } from '@quallens/contracts';
import { decodeIssue, type IssueContext } from './issue-import.js';

export const MAX_LOG_BYTES = 2 * 1024 * 1024;
export const MAX_CRASH_ARCHIVE_BYTES = 16 * 1024 * 1024;
interface ZipLimits {
  count: number; entryBytes: number; totalBytes: number; ratio: number; dataOnly: boolean;
  zipBytes?: number; strictIssue?: boolean;
}
const ISSUE_LIMITS: ZipLimits = {
  count: 32, zipBytes: MAX_CRASH_ARCHIVE_BYTES, entryBytes: 8 * 1024 * 1024,
  totalBytes: 32 * 1024 * 1024, ratio: Infinity, dataOnly: false, strictIssue: true
};
function directory(buffer: Buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--)
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  if (end < 0) throw Error('ZIP: 缺少完整结束记录');
  const count = buffer.readUInt16LE(end + 10), offset = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || count !== buffer.readUInt16LE(end + 8) ||
    offset + buffer.readUInt32LE(end + 12) !== end) throw Error('ZIP: 多卷/ZIP64/异常目录不支持');
  return { count, offset, end };
}
/** Inspect only bounded central-directory names before choosing a format's inflation limits. */
function hasIssueManifest(buffer: Buffer): boolean {
  const { count, offset, end } = directory(buffer);
  if (count < 1 || count > 64) throw Error('ZIP: 条目数量超限');
  let cursor = offset, found = false;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) throw Error('ZIP: 目录损坏');
    const length = buffer.readUInt16LE(cursor + 28);
    const next = cursor + 46 + length + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
    if (next > end) throw Error('ZIP: 目录损坏');
    if (buffer.subarray(cursor + 46, cursor + 46 + length).equals(Buffer.from('manifest.json'))) found = true;
    cursor = next;
  }
  if (cursor !== end) throw Error('ZIP: 目录长度不符');
  return found;
}
function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** 白名单 ZIP 数据阅读，不写磁盘、不调用系统解压或包中脚本。 */
export function readZipEntries(buffer: Buffer, limits: ZipLimits = {
  count: 64, entryBytes: MAX_LOG_BYTES, totalBytes: 8 * 1024 * 1024, ratio: 100, dataOnly: true
}): { name: string; data: Buffer }[] {
  if (buffer.length < 22 || buffer.length > (limits.zipBytes ?? limits.totalBytes)) throw Error('ZIP: 文件大小超限');
  const { count, offset, end } = directory(buffer);
  if (count < 1 || count > limits.count) throw Error('ZIP: 条目数量超限');
  if (limits.strictIssue && (count < 2 || end !== buffer.length - 22)) throw Error('ZIP: 问题包目录格式不支持');
  let cursor = offset, total = 0, localEnd = 0;
  const names = new Set<string>(), intervals: [number, number][] = [], result: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) throw Error('ZIP: 目录损坏');
    const flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10),
      crc = buffer.readUInt32LE(cursor + 16), compressed = buffer.readUInt32LE(cursor + 20),
      uncompressed = buffer.readUInt32LE(cursor + 24), nameLength = buffer.readUInt16LE(cursor + 28),
      extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32),
      external = buffer.readUInt32LE(cursor + 38), local = buffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLength + extraLength + commentLength > end || buffer.readUInt16LE(cursor + 34) ||
      flags & ~0x808 || ![0, 8].includes(method)) throw Error('ZIP: 加密/编码/压缩方法不支持');
    const nameBytes = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    if (limits.strictIssue && (flags !== 0x800 || method !== 8 || extraLength || commentLength ||
      local !== localEnd || !/^[a-zA-Z][a-zA-Z0-9_-]{0,80}\.(json|txt|har|heapsnapshot)$/.test(name)))
      throw Error('ZIP: 问题包仅支持规范ZIP32及数据叶子文件');
    if (!name || name.includes('\0') || name.includes('\\') || path.posix.isAbsolute(name) ||
      name.split('/').some(p => p === '..' || p === '.') || /^[A-Za-z]:/.test(name) ||
      (external >>> 16 & 0xf000) === 0xa000 || names.has(name)) throw Error('ZIP: 非法路径/符号链接/重复条目');
    names.add(name); total += uncompressed;
    if (uncompressed > limits.entryBytes || total > limits.totalBytes ||
      uncompressed > Math.max(1, compressed) * limits.ratio) throw Error('ZIP: 解压大小或压缩率超限');
    if (local + 30 > offset || buffer.readUInt32LE(local) !== 0x04034b50 ||
      buffer.readUInt16LE(local + 6) !== flags || buffer.readUInt16LE(local + 8) !== method)
      throw Error('ZIP: 本地头不一致');
    const localNameLength = buffer.readUInt16LE(local + 26), localExtra = buffer.readUInt16LE(local + 28);
    if (limits.strictIssue && localExtra) throw Error('ZIP: 问题包不支持扩展本地头');
    if (!buffer.subarray(local + 30, local + 30 + localNameLength).equals(nameBytes)) throw Error('ZIP: 条目名称不一致');
    const start = local + 30 + localNameLength + localExtra, stop = start + compressed;
    if (stop > offset || intervals.some(([a, b]) => local < b && stop > a)) throw Error('ZIP: 条目越界或重叠');
    intervals.push([local, stop]);
    localEnd = stop;
    if (!(flags & 8) && (buffer.readUInt32LE(local + 14) !== crc || buffer.readUInt32LE(local + 18) !== compressed ||
      buffer.readUInt32LE(local + 22) !== uncompressed)) throw Error('ZIP: 本地长度不一致');
    const packed = buffer.subarray(start, stop);
    const data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: limits.entryBytes });
    if (data.length !== uncompressed || crc32(data) !== crc) throw Error('ZIP: 长度或 CRC 校验失败');
    if (!name.endsWith('/')) {
      if (limits.dataOnly && !/\.(log|txt|json)$/i.test(name)) throw Error('ZIP: 仅支持数据条目 log/txt/json');
      result.push({ name, data });
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end || limits.strictIssue && localEnd !== offset) throw Error('ZIP: 目录长度不符');
  return result;
}
export interface CrashImport {
  text: string; name: string; contentHash: string; sessionId?: string; timeline: { at: string; event: string }[];
  issue?: IssueContext; missing?: string[];
}
function decode(data: Buffer, name: string): CrashImport {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (name.endsWith('.json')) {
    const formatError = 'CRASH_CASE: 需要带原文和有效 SHA-256 的 QualLens Crash Case JSON；也可提供原始 faultlog 文本或 QualLens 问题包 ZIP。';
    let value;
    try { value = JSON.parse(text); } catch { throw Error(formatError); }
    if (!value || value.schemaVersion !== '1.0' || value.kind !== 'quallens-crash-case' ||
      Object.keys(value).some(k => !['schemaVersion', 'kind', 'log', 'sessionId', 'timeline'].includes(k)) ||
      !value.log || Object.keys(value.log).some(k => !['text', 'contentHash'].includes(k)) ||
      typeof value.log.text !== 'string' || Buffer.byteLength(value.log.text) > MAX_LOG_BYTES ||
      value.log.contentHash !== contentHash(value.log.text)) throw Error(formatError);
    if (value.sessionId !== undefined && (typeof value.sessionId !== 'string' || !/^[\w-]{1,128}$/.test(value.sessionId)))
      throw Error('CRASH_CASE: sessionId');
    if (value.timeline !== undefined && (!Array.isArray(value.timeline) || value.timeline.length > 200 ||
      value.timeline.some((e: any) => !e || Object.keys(e).some(k => !['at', 'event'].includes(k)) ||
        typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at)) || typeof e.event !== 'string' || e.event.length > 2000)))
      throw Error('CRASH_CASE: timeline');
    return { text: value.log.text, contentHash: value.log.contentHash, name, sessionId: value.sessionId, timeline: value.timeline ?? [] };
  }
  return { text, contentHash: contentHash(text), name, timeline: [] };
}
/** 供受控文件读取器消费已校验的同一份字节，不再通过路径重开原件。 */
export function decodeCrashBytes(buffer: Buffer, name: string): CrashImport {
  const leaf = path.basename(name);
  const archive = leaf.endsWith('.zip');
  if (buffer.length > (archive ? MAX_CRASH_ARCHIVE_BYTES : MAX_LOG_BYTES)) throw Error('IMPORT: 文件大小超限');
  if (!archive) return decode(buffer, leaf);
  if (hasIssueManifest(buffer)) return decodeIssue(readZipEntries(buffer, ISSUE_LIMITS), buffer, leaf);
  const entries = readZipEntries(buffer);
  const cases = entries.filter(e => e.name.endsWith('.json'));
  if (cases.length === 1) return decode(cases[0].data, cases[0].name);
  if (cases.length || entries.length !== 1) throw Error('ZIP: 必须有一个 Crash Case 或一份独立日志，歧义不自动选取');
  return decode(entries[0].data, entries[0].name);
}

export async function importCrash(file: string): Promise<CrashImport> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > (file.endsWith('.zip') ? ISSUE_LIMITS.zipBytes! : MAX_LOG_BYTES))
    throw Error('IMPORT: 必须是大小受限的普通文件');
  // Windows does not expose O_NOFOLLOW; the lstat check above remains the symlink gate.
  const handle = await fs.open(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  try {
    const current = await handle.stat();
    if (current.ino !== stat.ino || current.dev !== stat.dev || current.size !== stat.size) throw Error('IMPORT: 文件已变化');
    const buffer = await handle.readFile();
    if (buffer.length !== stat.size) throw Error('IMPORT: 文件已变化');
    return decodeCrashBytes(buffer, file);
  } finally { await handle.close(); }
}
