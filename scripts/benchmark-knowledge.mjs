import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { releaseConditions } from './release-performance.mjs';

const textQueries = ['LazyForEach', 'APPFREEZE', 'getUIContext', 'ArkUI'];
const issueQuery = '2300006';
const rssBudgetMiB = 60;
const idleMs = 1000;
const mixedRounds = 6;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const workload = { textQueries, issueQuery, mode: 'search+issues+coverage+source-readback', idleMs, mixedRounds };

if (process.argv[2] === '--sample') {
  const { KnowledgeIndex } = await import(pathToFileURL(process.argv[3]).href);
  const before = process.memoryUsage.rss();
  const start = performance.now();
  const index = KnowledgeIndex.loadSync(process.argv[4]);
  const coldLoadMs = performance.now() - start;
  function mixedQuery() {
    const text = textQueries.map(query => index.search(query));
    const issues = index.issues(issueQuery), coverage = index.coverage();
    assert.ok(text.every(result => result.length) && issues.length, '基准查询必须在真实语料命中');
    const hit = text[0][0];
    const excerpt = index.read(hit.id, hit.sourceHash, hit.startLine, hit.endLine);
    assert.equal(excerpt.sourceHash, hit.sourceHash);
    return { text, issues, coverage, excerpt };
  }
  const firstAt = performance.now(), proof = mixedQuery(), firstMixedMs = performance.now() - firstAt;
  const mixedMs = [];
  for (let i = 0; i < mixedRounds; i++) {
    const started = performance.now();
    mixedQuery();
    mixedMs.push(performance.now() - started);
  }
  const resultHash = sha256(JSON.stringify(proof));
  const activeRss = process.memoryUsage.rss();
  await setTimeout(idleMs);
  globalThis.gc();
  const rssDeltaBytes = Math.max(0, process.memoryUsage.rss() - before);
  console.log(JSON.stringify({ coldLoadMs, firstMixedMs, mixedMs, rssDeltaBytes, beforeRssBytes: before, activeRssBytes: activeRss,
    resultHash, packSha256: index.identity }));
} else {
  const [candidate = 'build/node/knowledge.json.gz', baseline, extra] = process.argv.slice(2);
  if (extra) throw Error('用法：node scripts/benchmark-knowledge.mjs [当前知识包] [旧版知识包]');
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-knowledge-benchmark-'));
  const conditions = releaseConditions();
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
      samples[i].push({ process: round + 1, ...JSON.parse(result.stdout) });
    }
    const hashes = new Set(samples.flat().map(sample => sample.resultHash));
    const packs = await Promise.all(inputs.map(async (file, i) => {
      const packSha256 = sha256(await fs.readFile(file));
      assert.ok(samples[i].every(sample => sample.packSha256 === packSha256), '采样期间知识包发生变化');
      const mixed = samples[i].flatMap(sample => sample.mixedMs).sort((a, b) => a - b);
      return { packSha256, bytes: (await fs.stat(file)).size, samples: samples[i],
        maxRssDeltaMiB: Math.max(...samples[i].map(sample => sample.rssDeltaBytes)) / 2 ** 20,
        coldLoadMaxMs: Math.max(...samples[i].map(sample => sample.coldLoadMs)), mixedP95Ms: mixed[Math.ceil(mixed.length * .95) - 1] };
    }));
    const [current, old] = packs;
    assert.deepEqual(releaseConditions(), conditions, '采样期间 SDK 身份变化');
    const passed = hashes.size === 1 && current.maxRssDeltaMiB <= rssBudgetMiB && current.coldLoadMaxMs <= 800 && current.mixedP95Ms <= 120;
    console.log(JSON.stringify({ schemaVersion: 'quallens.knowledge-performance/1', passed,
      machineSha256: sha256(JSON.stringify([process.version, process.platform, process.arch, os.release(), os.cpus()[0]?.model, os.cpus().length, os.totalmem()])),
      workloadSha256: sha256(JSON.stringify(workload)), loaderSha256: sha256(await fs.readFile(entry)), workload, rssBudgetMiB,
      sameResults: hashes.size === 1, releaseConditions: conditions, candidate: current, baseline: old }, null, 2));
    if (!passed) process.exitCode = 1;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
