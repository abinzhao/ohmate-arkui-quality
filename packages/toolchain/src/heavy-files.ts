import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { safeRelative, sha256 } from './archive.js';
import { readFile } from './environment-files.js';

export interface HeavyFile { path: string; sha256: string; bytes: number; executable: boolean; body: string }
export interface HeavyBundle { schemaVersion: 1; upstreamRevision: string; sourceFiles: number; files: HeavyFile[] }
export interface HeavyInput { path: string; sha256: string; bytes: number }
export async function readHeavyBundle(resources: string): Promise<{ bundle: HeavyBundle; identity: string }> {
  const data = await readFile(path.join(resources, 'heavy-tools.json.gz'), 8 * 1024 * 1024);
  const manifest = JSON.parse((await readFile(path.join(resources, 'manifest.json'), 65536)).toString());
  if (manifest.files?.['heavy-tools.json.gz'] !== sha256(data)) throw Error('HEAVY_BUNDLE_HASH');
  const bundle: HeavyBundle = JSON.parse(gunzipSync(data, { maxOutputLength: 64 * 1024 * 1024 }).toString());
  if (bundle.schemaVersion !== 1 || bundle.sourceFiles !== 27 ||
      bundle.upstreamRevision !== '6d88e37ccf2c7c546c5baff7c9c54c0aa88b8d20' ||
      !Array.isArray(bundle.files) || bundle.files.length > 64) throw Error('HEAVY_BUNDLE_SCHEMA');
  const seen = new Set();
  for (const item of bundle.files) {
    safeRelative(item.path);
    const bytes = Buffer.from(item.body, 'base64');
    if (seen.has(item.path) || bytes.length !== item.bytes || sha256(bytes) !== item.sha256) throw Error('HEAVY_FILE_HASH');
    seen.add(item.path);
  }
  return { bundle, identity: sha256(data) };
}
export async function extractHeavy(bundle: HeavyBundle, target: string, signal: AbortSignal): Promise<void> {
  for (const item of bundle.files) {
    signal.throwIfAborted();
    const file = path.join(target, item.path);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, Buffer.from(item.body, 'base64'), { flag: 'wx', mode: item.executable ? 0o700 : 0o600 });
  }
}
/** Inputs must be explicitly staged in this project; neither directories nor links can escape its root. */
export async function heavyInputPath(root: string, relative: string): Promise<string> {
  if (typeof relative !== 'string' || !relative || relative.length > 4096 || path.isAbsolute(relative) ||
      relative.includes('\\') || /[\u0000-\u001f]/.test(relative) ||
      relative.split('/').some(p => !p || p === '.' || p === '..' ||
        /^(?:\.git|\.idea|\.quallens|node_modules|oh_modules|\.env.*)$/i.test(p)) ||
      /(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|signing|keystore|auth)(?:[/_.-]|$)/i.test(relative) ||
      /\.(?:pem|key|p12|pfx|cer)$/i.test(relative)) throw Error('HEAVY_INPUT_PATH');
  let file = await fs.realpath(root);
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    if ((await fs.lstat(file)).isSymbolicLink()) throw Error('HEAVY_INPUT_SYMLINK');
  }
  return file;
}
export async function copyHeavyInput(root: string, relative: string, target: string, inputs: HeavyInput[],
  accept: RegExp, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const source = await heavyInputPath(root, relative), stat = await fs.lstat(source);
  await fs.mkdir(target, { recursive: true, mode: 0o700 });
  if (stat.isDirectory()) {
    const entries = await fs.readdir(source, { withFileTypes: true });
    if (entries.length > 128) throw Error('HEAVY_INPUT_COUNT');
    let count = 0;
    for (const entry of entries) {
      if (!accept.test(entry.name)) continue;
      if (!entry.isFile()) throw Error('HEAVY_INPUT_TYPE');
      await copyHeavyInput(root, `${relative}/${entry.name}`, target, inputs, accept, signal); count++;
    }
    if (!count) throw Error('HEAVY_INPUT_EMPTY');
    return target;
  }
  if (!stat.isFile() || !accept.test(path.basename(source)) || !stat.size || stat.size > 256 * 1024 * 1024 ||
      inputs.length >= 32 || inputs.reduce((sum, f) => sum + f.bytes, stat.size) > 512 * 1024 * 1024)
    throw Error('HEAVY_INPUT_TYPE_OR_LIMIT');
  const bytes = await readFile(source, 256 * 1024 * 1024);
  signal.throwIfAborted();
  const file = path.join(target, path.basename(source));
  await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
  inputs.push({ path: relative, sha256: sha256(bytes), bytes: bytes.length });
  return file;
}
export async function verifyHeavyInputs(root: string, inputs: HeavyInput[], signal: AbortSignal): Promise<void> {
  for (const input of inputs) {
    signal.throwIfAborted();
    if (sha256(await readFile(await heavyInputPath(root, input.path), 256 * 1024 * 1024)) !== input.sha256)
      throw Error('HEAVY_INPUT_CHANGED');
  }
}
/** Periodic disk guard, plus a final check before reading generated files. Not an OS quota. */
export async function checkHeavyOutput(folder: string): Promise<void> {
  let count = 0, total = 0;
  const visit = async (parent: string, depth: number): Promise<void> => {
    if (depth > 8) throw Error('HEAVY_OUTPUT_DEPTH');
    for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
      if (++count > 160) throw Error('HEAVY_OUTPUT_COUNT');
      const file = path.join(parent, entry.name);
      if (entry.isDirectory()) await visit(file, depth + 1);
      else {
        if (!entry.isFile()) throw Error('HEAVY_OUTPUT_TYPE');
        const stat = await fs.lstat(file).catch(error => {
          if (error.code === 'ENOENT') return null; // upstream atomically replaces its owned temporary files
          throw error;
        });
        if (!stat) continue;
        if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw Error('HEAVY_OUTPUT_LIMIT');
        total += stat.size;
        if (total > 256 * 1024 * 1024) throw Error('HEAVY_OUTPUT_LIMIT');
      }
    }
  };
  await visit(folder, 0);
}
