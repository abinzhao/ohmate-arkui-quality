import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { contentHash, stableHash } from '@ohmate/contracts';
import { isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { relativePath, type ExtensionTarget } from './bundle.js';

export async function targetPath(target: ExtensionTarget, createParent = false): Promise<string> {
  const parts = relativePath(target.directory), leaf = parts.pop()!;
  try { return path.join(await managedDirectory(target.root, parts, createParent), leaf); }
  catch (error) {
    if (isMissing(error) && !createParent) return path.join(await fs.realpath(target.root), target.directory);
    throw error;
  }
}
export function filesHash(files: Record<string, string>): string {
  const directories = new Set<string>(), hashes: Record<string, string> = {};
  for (const [file, text] of Object.entries(files)) {
    hashes[file] = contentHash(text);
    const parts = file.split('/'); parts.pop();
    while (parts.length) { directories.add(parts.join('/')); parts.pop(); }
  }
  return stableHash({ files: hashes, directories: [...directories].sort() });
}
/** Includes empty directories and rejects links, so user-added content cannot disappear on uninstall. */
export async function treeHash(root: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(root);
    if (stat.isSymbolicLink()) throw Error('EXTENSION_SYMLINK');
    if (!stat.isDirectory()) throw Error('EXTENSION_CONFLICT');
  } catch (error) { if (isMissing(error)) return null; throw error; }
  const files: Record<string, string> = {}, directories: string[] = [];
  let bytes = 0, count = 0;
  const walk = async (folder: string) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (++count > 512) throw Error('EXTENSION_TREE_LIMIT');
      if (entry.isSymbolicLink()) throw Error('EXTENSION_SYMLINK');
      const file = path.join(folder, entry.name), relative = path.relative(root, file).replaceAll(path.sep, '/');
      if (entry.isDirectory()) { directories.push(relative); await walk(file); }
      else if (entry.isFile()) {
        const text = await readBounded(file, 32768);
        bytes += text.length; if (bytes > 4 * 1024 * 1024) throw Error('EXTENSION_TREE_LIMIT');
        files[relative] = createHash('sha256').update(text).digest('hex');
      } else throw Error('EXTENSION_FILE');
    }
  };
  await walk(root);
  return stableHash({ files, directories: directories.sort() });
}
export async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  await fs.mkdir(root, { mode: 0o700 });
  const directories = new Set([root]);
  for (const [relative, text] of Object.entries(files)) {
    const parts = relative.split('/'), name = parts.pop()!;
    const folder = await managedDirectory(root, parts, true);
    let current = folder;
    while (current !== root) { directories.add(current); current = path.dirname(current); }
    const handle = await fs.open(path.join(folder, name), 'wx', 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
  }
  for (const folder of [...directories].sort((a, b) => b.length - a.length)) {
    const handle = await fs.open(folder, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  }
  await syncParent(root);
}
export async function removeTree(root: string, expected: string | null): Promise<void> {
  const actual = await treeHash(root);
  if (actual === null) return;
  if (expected === null || actual !== expected) throw Error('EXTENSION_RECOVERY_CONFLICT');
  await fs.rm(root, { recursive: true });
  await syncParent(root);
}
/** A failed write may leave only a prefix; cleanup is limited to files/bytes in the staged manifest. */
export async function removeStage(root: string, expected: Record<string, string>): Promise<void> {
  if (await treeHash(root) === null) return;
  const walk = async (folder: string) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name), relative = path.relative(root, file).replaceAll(path.sep, '/');
      if (entry.isSymbolicLink()) throw Error('EXTENSION_RECOVERY_CONFLICT');
      if (entry.isDirectory()) {
        if (!Object.keys(expected).some(key => key.startsWith(relative + '/'))) throw Error('EXTENSION_RECOVERY_CONFLICT');
        await walk(file);
      } else {
        if (!Object.hasOwn(expected, relative)) throw Error('EXTENSION_RECOVERY_CONFLICT');
        const actual = await readBounded(file, 32768), intended = Buffer.from(expected[relative]);
        if (!intended.subarray(0, actual.length).equals(actual)) throw Error('EXTENSION_RECOVERY_CONFLICT');
      }
    }
  };
  await walk(root);
  await fs.rm(root, { recursive: true }); await syncParent(root);
}
export async function syncParent(file: string): Promise<void> {
  const handle = await fs.open(path.dirname(file), 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
