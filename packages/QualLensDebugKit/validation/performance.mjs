import fs from 'node:fs/promises';
import path from 'node:path';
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
const projectRoot = path.resolve('packages/QualLensDebugKit'), root = 'largefixture/src/main/ets/generated';
const readStarted = performance.now();
const found = await discoverFiles(projectRoot, { roots: [root], maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
const files = [];
for (const f of found.files) { const text = await fs.readFile(path.join(projectRoot, f.file), 'utf8'); files.push({ file: f.file, text, revision: 'performance-fixture', contentHash: contentHash(text) }); }
const readMs = performance.now() - readStarted, context = await projectContext(projectRoot), runs = [];
if (!files.length) throw Error('PERFORMANCE_EMPTY');
for (let i = 0; i < iterations; i++) {
  const began = performance.now();
  const result = await scan({ projectRoot, files, scanScope: 'project', selectedModules: ['largefixture'],
    targetApi: context.products[0]?.targetApi ?? null, configurationHash: context.inputHash });
  if (!['completed','incomplete'].includes(result.status) || result.errors.length) throw Error('PERFORMANCE_SCAN_FAILED');
  runs.push({ iteration: i+1, mode: i === 0 ? 'cold-process' : 'same-process-warm', durationMs: performance.now()-began,
    rssMb: Math.round(process.memoryUsage().rss/1048576), status: result.status, findings: result.findings.length,
    phases: result.data.timings, missing: result.missing });
  console.log(`scan ${i+1}/${iterations}: ${files.length} actual fixture files, ${Math.round(runs.at(-1).durationMs)}ms`);
}
for (const f of files) if (contentHash(await fs.readFile(path.join(projectRoot, f.file), 'utf8')) !== f.contentHash) throw Error('PERFORMANCE_SOURCE_CHANGED');
const percentile = (values, p) => values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const warm = runs.slice(1), times = (warm.length ? warm : runs).map(r=>r.durationMs);
const report = { schemaVersion:'quallens.performance-phases/1', generatedAt:new Date().toISOString(),
  files: files.length, sourceHash: stableHash(files.map(f=>[f.file,f.contentHash])), readMs, iterations, runs,
  p50Ms:percentile(times,.5), p95Ms:percentile(times,.95), maxRssMb:Math.max(...runs.map(r=>r.rssMb)),
  phaseP50: Object.fromEntries(Object.keys(runs[0].phases).map(key=>[key,percentile(runs.map(r=>r.phases[key]),.5)])),
  status:runs.some(run=>run.status==='incomplete')?'incomplete':'passed',
  boundary:'Actual registered largefixture source files, explicitly selected rather than product scan that excludes fixtures. Source read time and in-process cold/warm scan phases are separate. Incomplete/truncation is retained; this is not real-user or 2-hour IDE acceptance.' };
await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
