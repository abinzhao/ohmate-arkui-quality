import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readBounded } from '../storage/files.js';
import { exact } from './bundle.js';

export const runtimeFiles = ['bridge.mjs', 'ohmate.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'restore.mjs',
  'LICENSE', 'NOTICE', 'skills.json', 'knowledge.json.gz', 'heavy-tools.json.gz', 'ohmate-debug-kit.har'];
export const runtimeHash = /^[a-f0-9]{64}$/;
export const runtimeDigest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
export const runtimeVersion = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/;
export const runtimeLimit = (name: string): number =>
  name === 'manifest.json' ? 65535 : (name === 'knowledge.json.gz' ? 24 : name === 'heavy-tools.json.gz' ? 8 : 4) * 1024 * 1024;
export interface RuntimeSource { source: string; version: string; manifestHash: string }
export interface RuntimeReceipt {
  version: string; source: string; files: Record<string, { sha256: string; bytes: number }>;
}
/** 包来源必须是普通目录；不把符号链接展开后当作已经验证的发行目录。 */
export async function ordinaryDirectory(directory: string): Promise<string> {
  const absolute = path.resolve(directory);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw Error('STORAGE_SYMLINK');
    if (!stat.isDirectory()) throw Error('RUNTIME_DIRECTORY');
  }
  return current;
}
export function validateRuntimeReceipt(raw: RuntimeReceipt): void {
  exact(raw, ['version', 'source', 'files']);
  if (!runtimeVersion.test(raw.version) || typeof raw.source !== 'string' || !path.isAbsolute(raw.source) ||
    raw.source.includes('\0')) throw Error('RUNTIME_RECEIPT');
  exact(raw.files, [...runtimeFiles, 'manifest.json']);
  if (Object.keys(raw.files).length !== runtimeFiles.length + 1) throw Error('RUNTIME_FILES');
  let total = 0;
  for (const [name, entry] of Object.entries(raw.files)) {
    exact(entry, ['sha256', 'bytes']);
    if (!runtimeHash.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 1 || entry.bytes > runtimeLimit(name)) throw Error('RUNTIME_SIZE');
    total += entry.bytes;
  }
  if (total > 48 * 1024 * 1024) throw Error('RUNTIME_SIZE');
}
/** 校验只能证明输入与明确指定的hash一致，不能把本地自制manifest当作官方签名。 */
export async function inspectRuntime(input: RuntimeSource): Promise<RuntimeReceipt> {
  exact(input, ['source', 'version', 'manifestHash']);
  if (!runtimeVersion.test(input.version)) throw Error('RUNTIME_VERSION');
  if (!runtimeHash.test(input.manifestHash)) throw Error('RUNTIME_HASH');
  const source = await ordinaryDirectory(input.source), entries = await fs.readdir(source, { withFileTypes: true });
  if (entries.some(e => !e.isFile()) ||
    entries.map(e => e.name).sort().join() !== [...runtimeFiles, 'manifest.json'].sort().join()) throw Error('RUNTIME_FILES');
  const bytes = await readBounded(path.join(source, 'manifest.json'), runtimeLimit('manifest.json'));
  if (runtimeDigest(bytes) !== input.manifestHash) throw Error('RUNTIME_HASH');
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  exact(manifest, ['schemaVersion', 'version', 'kit', 'files']);
  if (manifest.schemaVersion !== '1.0' || manifest.version !== input.version) throw Error('RUNTIME_VERSION');
  exact(manifest.kit, ['available', 'name', 'minimumApi', 'byteCodeHar']);
  if (manifest.kit.available !== true || manifest.kit.name !== '@ohmate/debug-kit' ||
    manifest.kit.minimumApi !== 20 || manifest.kit.byteCodeHar !== true) throw Error('RUNTIME_KIT');
  exact(manifest.files, runtimeFiles);
  if (Object.keys(manifest.files).length !== runtimeFiles.length) throw Error('RUNTIME_FILES');
  const files: RuntimeReceipt['files'] = { 'manifest.json': { sha256: input.manifestHash, bytes: bytes.length } };
  for (const name of runtimeFiles) {
    const data = await readBounded(path.join(source, name), runtimeLimit(name));
    if (runtimeDigest(data) !== manifest.files[name]) throw Error(`RUNTIME_HASH: ${name}`);
    files[name] = { sha256: runtimeDigest(data), bytes: data.length };
  }
  const receipt = { source, version: input.version, files };
  validateRuntimeReceipt(receipt); return receipt;
}
