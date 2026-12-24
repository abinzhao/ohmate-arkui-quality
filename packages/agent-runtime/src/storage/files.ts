import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
export function storageId(value: string): string {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(value) || value === '.' || value === '..') throw Error('STORAGE_ID');
  return value;
}
/** Only a product-owned relative path is accepted; each existing directory must be a real directory. */
export async function managedDirectory(root: string, segments: string[], create = false): Promise<string> {
  let folder = await fs.realpath(root);
  for (const segment of segments) {
    storageId(segment);
    folder = path.join(folder, segment);
    if (create) await fs.mkdir(folder, { mode: 0o700 }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    const stat = await fs.lstat(folder);
    if (stat.isSymbolicLink()) throw Error('STORAGE_SYMLINK');
    if (!stat.isDirectory()) throw Error('STORAGE_DIRECTORY');
  }
  return folder;
}
export async function readBounded(file: string, maxBytes: number): Promise<Buffer> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink()) throw Error('STORAGE_SYMLINK');
  if (!stat.isFile() || stat.size > maxBytes) throw Error('STORAGE_SIZE');
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > maxBytes) throw Error('STORAGE_SIZE');
    // Bounded read also protects against a file growing after stat.
    const buffer = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) throw Error('STORAGE_SIZE');
    return buffer.subarray(0, offset);
  } finally { await handle.close(); }
}
export async function atomicText(file: string, text: string, syncDirectory = true): Promise<void> {
  const temp = path.join(path.dirname(file), `write-${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temp, file);
    if (syncDirectory) {
      const folder = await fs.open(path.dirname(file), 'r');
      try { await folder.sync(); } finally { await folder.close(); }
    }
  } finally { await fs.rm(temp, { force: true }); }
}
