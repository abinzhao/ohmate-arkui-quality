import { build } from 'esbuild';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Pure logic runs against product sources; no second HarmonyOS project is created.
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-validation-'));
try {
  const entry = process.argv[2] ?? 'regression.mjs';
  if (!['regression.mjs', 'repair.mjs', 'evaluate.mjs', 'knowledge.mjs'].includes(entry)) throw Error('VALIDATION_ENTRY');
  const output = path.join(temp, 'run.mjs');
  await build({ entryPoints: [path.join(import.meta.dirname, entry)], outfile: output,
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    loader: { '.ets': 'ts' }, resolveExtensions: ['.ts', '.ets', '.mjs', '.js', '.json'],
    banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
  const result = spawnSync(process.execPath, [output, ...process.argv.slice(3)], { stdio: 'inherit',
    cwd: path.resolve(import.meta.dirname, '../../..'), timeout: 120000 });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { await fs.rm(temp, { recursive: true, force: true }); }
