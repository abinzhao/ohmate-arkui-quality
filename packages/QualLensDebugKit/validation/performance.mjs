import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { scan, discoverFiles, projectContext } from '../../core/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
const index = process.argv.indexOf('--iterations');
if (index < 0) throw Error('PERFORMANCE_ITERATIONS_REQUIRED');
const iterations = Number(process.argv[index + 1]);
if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 100) throw Error('PERFORMANCE_ITERATIONS');
const outputIndex = process.argv.indexOf('--output');
if (outputIndex < 0 || !process.argv[outputIndex + 1]) throw Error('PERFORMANCE_OUTPUT_REQUIRED');
const output = path.resolve(process.argv[outputIndex + 1]);
if (!output.startsWith(path.resolve('build') + path.sep)) throw Error('PERFORMANCE_PRIVATE_OUTPUT');
// An optional previous report sets a +10% envelope; without one, absolute
// defaults keep the gate meaningful on a fresh machine.
const baselineIndex = process.argv.indexOf('--baseline');
let baseline;
if (baselineIndex >= 0) {
  const file = process.argv[baselineIndex + 1];
  if (!file) throw Error('PERFORMANCE_BASELINE_REQUIRED');
  baseline = JSON.parse(await fs.readFile(path.resolve(file), 'utf8'));
  if (!Number.isFinite(baseline.p50Ms) || !Number.isFinite(baseline.maxRssMb)) throw Error('PERFORMANCE_BASELINE');
}
const projectRoot = path.resolve('packages/QualLensDebugKit'), root = 'largefixture/src/main/ets/generated';
const readStarted = performance.now();
const found = await discoverFiles(projectRoot, { roots: [root], maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
const files = [];
for (const f of found.files) { const text = await fs.readFile(path.join(projectRoot, f.file), 'utf8'); files.push({ file: f.file, text, revision: 'performance-fixture', contentHash: contentHash(text) }); }
const readMs = performance.now() - readStarted, context = await projectContext(projectRoot), runs = [];
if (!files.length) throw Error('PERFORMANCE_EMPTY');
const withCache = process.argv.includes('--with-cache');
const cacheDirectory = withCache ? await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-performance-cache-')) : undefined;
try {
  for (let i = 0; i < iterations; i++) {
    const began = performance.now();
    const result = await scan({ projectRoot, files, scanScope: 'project', selectedModules: ['largefixture'],
      targetApi: context.products[0]?.targetApi ?? null, configurationHash: context.inputHash, cacheDirectory });
    if (!['completed','incomplete'].includes(result.status) || result.errors.length) throw Error('PERFORMANCE_SCAN_FAILED');
    runs.push({ iteration: i+1, mode: i === 0 ? 'cold-process' : 'same-process-warm', durationMs: performance.now()-began,
      rssMb: Math.round(process.memoryUsage().rss/1048576), status: result.status, findings: result.findings.length,
      phases: result.data.timings, incremental: result.data.incremental, missing: result.missing });
    console.log(`scan ${i+1}/${iterations}: ${files.length} actual fixture files, ${Math.round(runs.at(-1).durationMs)}ms`);
  }
} finally { if (cacheDirectory) await fs.rm(cacheDirectory, { recursive: true, force: true }); }
for (const f of files) if (contentHash(await fs.readFile(path.join(projectRoot, f.file), 'utf8')) !== f.contentHash) throw Error('PERFORMANCE_SOURCE_CHANGED');
const percentile = (values, p) => values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const warm = runs.slice(1), times = (warm.length ? warm : runs).map(r=>r.durationMs);
const budgets = baseline
  ? { p50Ms: Math.ceil(baseline.p50Ms * 1.1), maxRssMb: Math.ceil(baseline.maxRssMb * 1.1),
      source: `baseline:${baseline.generatedAt ?? 'unknown'}` }
  : { p50Ms: 120000, maxRssMb: 2048, source: 'default' };
const violations = [];
if (percentile(times,.5) > budgets.p50Ms) violations.push(`p50 ${Math.round(percentile(times,.5))}ms > ${budgets.p50Ms}ms`);
if (Math.max(...runs.map(r=>r.rssMb)) > budgets.maxRssMb) violations.push(`rss ${Math.max(...runs.map(r=>r.rssMb))}MB > ${budgets.maxRssMb}MB`);
const report = { schemaVersion:'quallens.performance-phases/1', generatedAt:new Date().toISOString(),
  files: files.length, sourceHash: stableHash(files.map(f=>[f.file,f.contentHash])), cache: withCache ? 'isolated' : 'off', readMs, iterations, runs,
  p50Ms:percentile(times,.5), p95Ms:percentile(times,.95), maxRssMb:Math.max(...runs.map(r=>r.rssMb)),
  phaseP50: Object.fromEntries(Object.keys(runs[0].phases).map(key=>[key,percentile(runs.map(r=>r.phases[key]),.5)])),
  budgets, violations, budgetStatus: violations.length ? 'failed' : 'passed',
  status: violations.length ? 'failed' : runs.some(run=>run.status==='incomplete') ? 'incomplete' : 'passed',
  boundary:'Actual registered largefixture source files, explicitly selected rather than product scan that excludes fixtures. Source read time and in-process cold/warm scan phases are separate. Incomplete/truncation is retained; this is not real-user or 2-hour IDE acceptance.' };
await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
if (violations.length) { console.error(`PERFORMANCE_BUDGET: ${violations.join('; ')}`); process.exitCode = 1; }
