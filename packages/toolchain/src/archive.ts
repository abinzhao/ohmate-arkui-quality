import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export function safeRelative(name: string): string {
  if (!name || name.includes('\\') || name.startsWith('/') || /[\u0000-\u001f:]/.test(name) ||
    name.split('/').some(p => !p || p === '.' || p === '..')) throw Error('ARCHIVE_PATH');
  return name;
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
