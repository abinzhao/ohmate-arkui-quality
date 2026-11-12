import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzip, inflateRawSync } from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export function safeRelative(name: string): string {
  if (!name || name.includes('\\') || name.startsWith('/') || /[\u0000-\u001f:]/.test(name) ||
    name.split('/').some(p => !p || p === '.' || p === '..')) throw Error('ARCHIVE_PATH');
  return name;
}
function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zipDirectory(buffer: Buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--)
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  if (end < 0) throw Error('ARCHIVE_ZIP_DIRECTORY');
  const count = buffer.readUInt16LE(end + 10), offset = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || count !== buffer.readUInt16LE(end + 8) ||
    offset + buffer.readUInt32LE(end + 12) !== end) throw Error('ARCHIVE_ZIP_DIRECTORY');
  return { count, offset, end };
}
/** Bounded ZIP32 extraction for the official Windows Node archive; never follows links or runs scripts. */
export async function extractZip(archive: Buffer, destination: string, prefix: string, signal: AbortSignal,
  limit = 512 * 1024 * 1024, select?: string[]): Promise<Record<string, string>> {
  if (archive.length < 22 || archive.length > limit) throw Error('ARCHIVE_ZIP_SIZE');
  const { count, offset, end } = zipDirectory(archive);
  if (count < 1 || count > 50000) throw Error('ARCHIVE_ZIP_COUNT');
  let cursor = offset, total = 0;
  const names = new Set<string>(), entries: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted();
    if (cursor + 46 > end || archive.readUInt32LE(cursor) !== 0x02014b50) throw Error('ARCHIVE_ZIP_DIRECTORY');
    const flags = archive.readUInt16LE(cursor + 8), method = archive.readUInt16LE(cursor + 10),
      crc = archive.readUInt32LE(cursor + 16), compressed = archive.readUInt32LE(cursor + 20),
      uncompressed = archive.readUInt32LE(cursor + 24), nameLength = archive.readUInt16LE(cursor + 28),
      extraLength = archive.readUInt16LE(cursor + 30), commentLength = archive.readUInt16LE(cursor + 32),
      external = archive.readUInt32LE(cursor + 38), local = archive.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLength + extraLength + commentLength > end || archive.readUInt16LE(cursor + 34) ||
      flags & ~0x808 || ![0, 8].includes(method)) throw Error('ARCHIVE_ZIP_METHOD');
    const nameBytes = archive.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    if (!name || name.includes('\0') || name.includes('\\') || path.posix.isAbsolute(name) ||
      name.split('/').some(part => part === '..' || part === '.') || /^[A-Za-z]:/.test(name) ||
      (external >>> 16 & 0xf000) === 0xa000 || names.has(name)) throw Error('ARCHIVE_ZIP_PATH');
    names.add(name); total += uncompressed;
    if (uncompressed > limit || total > limit) throw Error('ARCHIVE_ZIP_SIZE');
    if (local + 30 > offset || archive.readUInt32LE(local) !== 0x04034b50 ||
      archive.readUInt16LE(local + 6) !== flags || archive.readUInt16LE(local + 8) !== method)
      throw Error('ARCHIVE_ZIP_LOCAL');
    const localNameLength = archive.readUInt16LE(local + 26), localExtra = archive.readUInt16LE(local + 28);
    if (!archive.subarray(local + 30, local + 30 + localNameLength).equals(nameBytes)) throw Error('ARCHIVE_ZIP_NAME');
    const start = local + 30 + localNameLength + localExtra, stop = start + compressed;
    if (stop > offset) throw Error('ARCHIVE_ZIP_BOUNDS');
    const packed = archive.subarray(start, stop);
    const data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: limit });
    if (data.length !== uncompressed || crc32(data) !== crc) throw Error('ARCHIVE_ZIP_CRC');
    if (name.endsWith('/')) { cursor += 46 + nameLength + extraLength + commentLength; continue; }
    if (prefix && !name.startsWith(prefix + '/')) throw Error('ARCHIVE_ZIP_PREFIX');
    const relative = safeRelative(prefix ? name.slice(prefix.length + 1) : name);
    if (!select || select.includes(relative)) entries.push({ name: relative, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end || select?.some(name => !entries.some(entry => entry.name === name))) throw Error('ARCHIVE_ZIP_INCOMPLETE');
  const files: Record<string, string> = {};
  for (const entry of entries) {
    const target = path.join(destination, entry.name);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(target, entry.data, { flag: 'wx', mode: 0o600 });
    files[entry.name] = sha256(entry.data);
  }
  return files;
}
/** Only fresh, owned directories may be passed here. Links and executable install hooks are never followed. */
export async function extractPackage(archive: Buffer, destination: string, prefix: string, signal: AbortSignal,
  limit = 512 * 1024 * 1024, select?: string[]): Promise<Record<string, string>> {
  const bytes = await promisify(gunzip)(archive, { maxOutputLength: limit }).catch(() => { throw Error('ARCHIVE_SIZE_OR_GZIP'); });
  const entries: { name: string; start: number; size: number; mode: number }[] = [], names = new Set<string>();
  let extended: string | undefined, ended = false;
  for (let offset = 0; offset + 512 <= bytes.length;) {
    signal.throwIfAborted();
    const h = bytes.subarray(offset, offset + 512);
    if (h.every(b => b === 0)) { ended = true; break; }
    const text = (start: number, length: number) => h.subarray(start, start + length).toString('utf8').split('\0')[0];
    const octal = (start: number, length: number) => {
      const value = text(start, length).trim();
      if (!/^[0-7]+$/.test(value)) throw Error('ARCHIVE_HEADER');
      return parseInt(value, 8);
    };
    const checksum = [...h].reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);
    if (octal(148, 8) !== checksum) throw Error('ARCHIVE_CHECKSUM');
    const size = octal(124, 12), start = offset + 512, type = text(156, 1);
    offset = start + Math.ceil(size / 512) * 512;
    if (offset > bytes.length || size > limit) throw Error('ARCHIVE_SIZE');
    let name = text(0, 100);
    const folder = text(345, 155);
    if (folder) name = `${folder}/${name}`;
    if (type === 'x') {
      // PAX record lengths are byte lengths; only path affects extraction.
      const data = bytes.subarray(start, start + size);
      for (let i = 0; i < data.length;) {
        const space = data.indexOf(32, i), n = Number(data.subarray(i, space).toString());
        if (space < i || !Number.isSafeInteger(n) || n <= space - i + 1 || i + n > data.length) throw Error('ARCHIVE_PAX');
        const record = data.subarray(space + 1, i + n - 1).toString('utf8');
        if (record.startsWith('path=')) extended = record.slice(5);
        if (/^(linkpath|size)=/.test(record)) throw Error('ARCHIVE_PAX');
        i += n;
      }
      continue;
    }
    name = (extended ?? name).replace(/\/$/, ''); extended = undefined;
    safeRelative(name);
    if (name === prefix && type === '5') continue;
    if (!name.startsWith(prefix + '/')) throw Error('ARCHIVE_PREFIX');
    const relative = safeRelative(name.slice(prefix.length + 1));
    if (select && !select.includes(relative)) continue;
    if (type === '5') continue;
    if (type !== '0' && type !== '') throw Error('ARCHIVE_LINK_OR_TYPE');
    if (names.has(relative) || names.size >= 50000) throw Error('ARCHIVE_DUPLICATE_OR_LIMIT');
    names.add(relative);
    entries.push({ name: relative, start, size, mode: octal(100, 8) & 0o111 ? 0o700 : 0o600 });
  }
  if (!ended || extended || select?.some(name => !names.has(name))) throw Error('ARCHIVE_INCOMPLETE');
  const files: Record<string, string> = {};
  for (const entry of entries) {
    signal.throwIfAborted();
    const target = path.join(destination, entry.name), data = bytes.subarray(entry.start, entry.start + entry.size);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.writeFile(target, data, { flag: 'wx', mode: entry.mode });
    files[entry.name] = sha256(data);
  }
  return files;
}
