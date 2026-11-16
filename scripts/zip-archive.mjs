import fs from 'node:fs/promises';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP32 writer used by the distribution scripts; UTF-8 names and deflate only. */
export function zipBuffer(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), data = Buffer.from(entry.data), packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed); centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export async function writeZip(file, entries) {
  await fs.writeFile(file, zipBuffer(entries), { flag: 'wx' });
}

/** Bounded ZIP32 reader for verifying generated packages and reading plugin JAR/ZIP files. */
export function readZipEntries(buffer, limits = { entries: 50000, bytes: 512 * 1024 * 1024 }) {
  if (buffer.length < 22 || buffer.length > limits.bytes) throw Error('ZIP_SIZE');
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--)
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  if (end < 0) throw Error('ZIP_DIRECTORY');
  const count = buffer.readUInt16LE(end + 10), offset = buffer.readUInt32LE(end + 16);
  if (count > limits.entries || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) ||
    count !== buffer.readUInt16LE(end + 8) || offset + buffer.readUInt32LE(end + 12) !== end) throw Error('ZIP_DIRECTORY');
  const entries = [];
  let cursor = offset, total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) throw Error('ZIP_DIRECTORY');
    const flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10),
      crc = buffer.readUInt32LE(cursor + 16), compressed = buffer.readUInt32LE(cursor + 20),
      uncompressed = buffer.readUInt32LE(cursor + 24), nameLength = buffer.readUInt16LE(cursor + 28),
      extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32),
      local = buffer.readUInt32LE(cursor + 42);
    if (flags & ~0x808 || ![0, 8].includes(method)) throw Error('ZIP_METHOD');
    const name = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(cursor + 46, cursor + 46 + nameLength));
    if (!name || name.includes('\0') || name.includes('\\') || name.startsWith('/') ||
      name.split('/').some(part => part === '..' || part === '.') || /^[A-Za-z]:/.test(name)) throw Error('ZIP_PATH');
    total += uncompressed;
    if (uncompressed > limits.bytes || total > limits.bytes) throw Error('ZIP_SIZE');
    if (local + 30 > offset || buffer.readUInt32LE(local) !== 0x04034b50) throw Error('ZIP_LOCAL');
    const localNameLength = buffer.readUInt16LE(local + 26), localExtra = buffer.readUInt16LE(local + 28);
    if (!buffer.subarray(local + 30, local + 30 + localNameLength).equals(buffer.subarray(cursor + 46, cursor + 46 + nameLength)))
      throw Error('ZIP_NAME');
    const start = local + 30 + localNameLength + localExtra, stop = start + compressed;
    if (stop > offset) throw Error('ZIP_BOUNDS');
    const packed = buffer.subarray(start, stop);
    const data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: limits.bytes });
    if (data.length !== uncompressed || crc32(data) !== crc) throw Error('ZIP_CRC');
    entries.push({ name, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end) throw Error('ZIP_DIRECTORY');
  return entries;
}
