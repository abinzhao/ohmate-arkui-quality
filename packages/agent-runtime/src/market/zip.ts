import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
const MAX_ENTRIES = 512, MAX_ENTRY = 2 * 1024 * 1024, MAX_TOTAL = 64 * 1024 * 1024;
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();
export function crc32(buffer: Buffer): number {
  let value = 0xffffffff;
  for (const byte of buffer) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
function directoryName(value: string): string {
  if (!value || value.length > 512 || value.startsWith('/') || value.includes('\\') || /^[A-Za-z]:/.test(value) ||
    value.split('/').some(part => !part || part === '.' || part === '..')) throw Error('MARKET_ARCHIVE_PATH');
  return value;
}
/** Minimal ZIP reader: stored/deflate entries only, no symlinks, bounded by declared sizes. */
export function readArchive(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22) throw Error('MARKET_ARCHIVE');
  const start = Math.max(0, buffer.length - 65557);
  let eocd = -1;
  for (let offset = buffer.length - 22; offset >= start; offset--)
    if (buffer.readUInt32LE(offset) === EOCD) { eocd = offset; break; }
  if (eocd < 0) throw Error('MARKET_ARCHIVE');
  const count = buffer.readUInt16LE(eocd + 10), size = buffer.readUInt32LE(eocd + 12), location = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || size === 0xffffffff || location === 0xffffffff || count > MAX_ENTRIES ||
    location + size > buffer.length) throw Error('MARKET_ARCHIVE');
  const files = new Map<string, Buffer>();
  let offset = location, total = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL) throw Error('MARKET_ARCHIVE');
    const flags = buffer.readUInt16LE(offset + 8), method = buffer.readUInt16LE(offset + 10);
    const crc = buffer.readUInt32LE(offset + 16), compressed = buffer.readUInt32LE(offset + 20);
    const plain = buffer.readUInt32LE(offset + 24), nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    if (flags & 1 || method !== 0 && method !== 8 || plain > MAX_ENTRY) throw Error('MARKET_ARCHIVE');
    const name = directoryName(new TextDecoder('utf-8', { fatal: true }).decode(
      buffer.subarray(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extraLength + commentLength;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL) throw Error('MARKET_ARCHIVE');
    const data = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    if (data + compressed > buffer.length) throw Error('MARKET_ARCHIVE');
    if (name.endsWith('/')) continue;
    if (files.has(name)) throw Error('MARKET_ARCHIVE');
    const raw = buffer.subarray(data, data + compressed);
    const content = method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: MAX_ENTRY });
    if (content.length !== plain || crc32(content) !== crc) throw Error('MARKET_ARCHIVE');
    total += content.length;
    if (total > MAX_TOTAL) throw Error('MARKET_ARCHIVE_SIZE');
    files.set(name, content);
  }
  return files;
}
