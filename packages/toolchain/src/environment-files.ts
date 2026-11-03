import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
export async function directory(base: string, parts: string[], create = false): Promise<string> {
  let current = await fs.realpath(base);
  for (const part of parts) {
    current = path.join(current, part);
    if (create) await fs.mkdir(current, { mode: 0o700 }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await fs.lstat(current)).isDirectory() || await fs.realpath(current) !== current) throw Error('ENVIRONMENT_PATH');
  }
  return current;
}
export async function readFile(file: string, limit = 8 * 1024 * 1024): Promise<Buffer> {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > limit) throw Error('ENVIRONMENT_FILE');
  const handle = await fs.open(file, 'r');
  try {
    const actual = await handle.stat();
    if (actual.ino !== stat.ino || actual.dev !== stat.dev) throw Error('ENVIRONMENT_FILE_CHANGED');
    const bytes = await handle.readFile();
    if (bytes.length > limit) throw Error('ENVIRONMENT_FILE');
    return bytes;
  } finally { await handle.close(); }
}
export async function hashFile(file: string): Promise<string> {
  if (!(await fs.lstat(file)).isFile()) throw Error('ENVIRONMENT_FILE');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function verifyFiles(root: string, files: Record<string, string>, signal?: AbortSignal): Promise<void> {
  const pending = [''], seen = new Set<string>();
  while (pending.length) {
    signal?.throwIfAborted();
    const folder = pending.pop()!;
    for (const entry of await fs.readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) pending.push(name);
      else {
        if (name === 'receipt.json' && entry.isFile()) continue;
        if (!entry.isFile() || !Object.hasOwn(files, name) || seen.size >= 50000 ||
          await hashFile(path.join(root, name)) !== files[name]) throw Error('ENVIRONMENT_CORRUPT');
        seen.add(name);
      }
    }
  }
  if (seen.size !== Object.keys(files).length) throw Error('ENVIRONMENT_CORRUPT');
}
export async function atomic(file: string, bytes: string): Promise<void> {
  const temp = `${file}.${randomUUID()}.pending`;
  const handle = await fs.open(temp, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
  try { await fs.rename(temp, file); } finally { await fs.rm(temp, { force: true }); }
}
/** A dead local process can be reclaimed; live/malformed owners cannot. The guard serializes reclaimers. */
export async function lease(folder: string): Promise<() => Promise<void>> {
  const file = path.join(folder, 'install.lock'), text = JSON.stringify({ pid: process.pid, token: randomUUID() });
  let handle;
  try { handle = await fs.open(file, 'wx', 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const guard = await fs.open(file + '.reclaim', 'wx', 0o600).catch(() => { throw Error('ENVIRONMENT_BUSY'); });
    try {
      const before = await readFile(file, 4096), owner = JSON.parse(before.toString());
      if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !/^[a-f0-9-]{36}$/.test(owner.token)) throw Error('ENVIRONMENT_BUSY');
      let dead = false;
      try { process.kill(owner.pid, 0); } catch (e) { dead = (e as NodeJS.ErrnoException).code === 'ESRCH'; }
      if (!dead || !(await readFile(file, 4096)).equals(before)) throw Error('ENVIRONMENT_BUSY');
      await fs.unlink(file);
      handle = await fs.open(file, 'wx', 0o600);
    } finally { await guard.close(); await fs.unlink(file + '.reclaim'); }
  }
  try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  return async () => {
    if ((await readFile(file, 4096)).toString() !== text) throw Error('ENVIRONMENT_LOCK_CHANGED');
    await fs.unlink(file);
  };
}
