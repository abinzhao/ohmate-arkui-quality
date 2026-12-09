import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const textQueries = ['LazyForEach', 'APPFREEZE', 'getUIContext', 'ArkUI'];
const issueQuery = '2300006';
const rssBudgetMiB = 80;

if (process.argv[2] === '--sample') {
  const { KnowledgeIndex } = await import(pathToFileURL(process.argv[3]).href);
  const before = process.memoryUsage.rss();
  const start = performance.now();
  const index = KnowledgeIndex.loadSync(process.argv[4]);
  const text = textQueries.map(query => index.search(query));
  const issues = index.issues(issueQuery);
  const coverage = index.coverage();
  const elapsedMs = performance.now() - start;
  assert.ok(text.every(result => result.length) && issues.length, 'Benchmark queries must return real corpus matches');
  const resultHash = createHash('sha256').update(JSON.stringify({ text, issues, coverage })).digest('hex');
  await setTimeout(1000);
  globalThis.gc();
  console.log(JSON.stringify({ elapsedMs, rssDeltaMiB: (process.memoryUsage.rss() - before) / 2 ** 20, resultHash }));
} else {
  const [candidate = 'build/node/knowledge.json.gz', baseline, extra] = process.argv.slice(2);
  if (extra) throw Error('用法：node scripts/benchmark-knowledge.mjs [当前知识包] [旧版知识包]');
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-knowledge-benchmark-'));
  try {
    const entry = path.join(stage, 'index.mjs');
    await build({ entryPoints: ['packages/core/src/knowledge.ts'], outfile: entry,
      bundle: true, format: 'esm', platform: 'node', target: 'node22' });
    const inputs = [candidate, ...(baseline ? [baseline] : [])];
    const samples = inputs.map(() => []);
    for (let round = 0; round < 5; round++) for (const [i, file] of inputs.entries()) {
      const result = spawnSync(process.execPath, ['--expose-gc', import.meta.filename, '--sample', entry, path.resolve(file)],
        { encoding: 'utf8', timeout: 30000 });
      if (result.error || result.status !== 0) throw result.error ?? Error(result.stderr);
      samples[i].push(JSON.parse(result.stdout));
    }
    const hashes = new Set(samples.flat().map(sample => sample.resultHash));
    const packs = await Promise.all(inputs.map(async (file, i) => ({
      file, bytes: (await fs.stat(file)).size, samples: samples[i],
      maxRssDeltaMiB: Math.max(...samples[i].map(sample => sample.rssDeltaMiB)),
      medianElapsedMs: samples[i].map(sample => sample.elapsedMs).sort((a, b) => a - b)[2],
    })));
    const passed = hashes.size === 1 && packs[0].maxRssDeltaMiB <= rssBudgetMiB &&
      (!baseline || packs[0].bytes <= packs[1].bytes);
    console.log(JSON.stringify({ passed, node: process.version, platform: process.platform, arch: process.arch,
      cpu: os.cpus()[0]?.model, textQueries, issueQuery, idleMs: 1000, rssBudgetMiB, sameResults: hashes.size === 1, packs }, null, 2));
    if (!passed) process.exitCode = 1;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
