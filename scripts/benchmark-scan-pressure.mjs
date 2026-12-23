import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { channel } from 'node:diagnostics_channel';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { largeFixtureSources } from './generate-large-fixture.mjs';
import { releaseConditions } from './release-performance.mjs';
import { productIdentity } from './acceptance-status.mjs';
import { validationHostLease } from './validation-evidence.mjs';
import { encodeStatementProof, pressureFixtureSha256 as fixtureSha256 } from './scan-pressure-statement-proof.mjs';

const root = path.resolve(import.meta.dirname, '..');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const runSchema = 'quallens.scan-pressure-run/1';
const p = rel => path.join(root, rel);

async function measure(bundle, diagnostics = false, compareTo) {
  const { scan, contentHash, stableHash } = await import(pathToFileURL(bundle).href);
  const files = [...largeFixtureSources(5000)].map(({ name, text }) =>
    ({ file: `entry/src/main/ets/perf/${name}`, text, contentHash: contentHash(text), revision: 'performance-fixture' }));
  assert.equal(stableHash(files.map(file => [file.file, file.contentHash])), fixtureSha256);
  const projectRoot = p('packages/QualLensDebugKit');
  for (const name of ['AGENTS.md', 'build-profile.json5', 'AppScope/app.json5', 'entry/src/main/module.json5',
    'largefixture/src/main/module.json5']) assert.ok((await fs.stat(path.join(projectRoot, name))).isFile(), name);
  const input = { projectRoot, files, scanScope: 'project', selectedModules: ['largefixture'], targetApi: 26 };
  const samples = [];
  const gc = [];
  const memorySamples = [];
  const memoryPhases = [];
  let activeRound = -1;
  let analysisFiles = 0;
  const memory = () => ({round: activeRound, atMs: performance.now(), ...process.memoryUsage()});
  const phaseChannel = channel('quallens.scan.memory');
  const onPhase = detail => {
    if (detail.stage === 'source-analysis-end' && ++analysisFiles % 100 !== 0 && analysisFiles !== 1) return;
    memoryPhases.push({ ...detail, ...memory(), peakRssBytes: process.resourceUsage().maxRSS * 1024 });
  };
  if (diagnostics) phaseChannel.subscribe(onPhase);
  const memoryTimer = diagnostics ? setInterval(() => memorySamples.push(memory()), 10) : undefined;
  const observer = diagnostics ? new PerformanceObserver(list => {
    for (const entry of list.getEntries()) gc.push({ atMs: entry.startTime, durationMs: entry.duration, kind: entry.detail.kind });
  }) : undefined;
  observer?.observe({ entryTypes: ['gc'] });
  let run, fixedInput;
  const peak = () => process.resourceUsage().maxRSS * 1024;
  const coverage = result => ({
    status: result.status,
    scopeCount: files.every((file, i) => result.scope[i] === file.file) ? files.length : 0,
    findingLimitReached: result.findings.length === 2000 &&
      result.missing.includes('风险数量达到 2000 上限，结果未全量输出')
  });
  try {
  for (let round = 0; round <= 30; round++) {
    activeRound = round;
    analysisFiles = 0;
    const cpu = diagnostics ? process.cpuUsage() : undefined;
    const beforeMemory = diagnostics ? memory() : undefined;
    const started = performance.now();
    run = await scan(input);
    const finished = performance.now();
    const sample = { elapsedMs: finished - started, peakRssBytes: peak() };
    if (cpu) {
      const { user, system } = process.cpuUsage(cpu);
      Object.assign(sample, { startedMs: started, finishedMs: finished, cpuMs: (user + system) / 1000,
        beforeMemory, afterMemory: memory(), phasesMs: run.data.timings });
    }
    assert.deepEqual(coverage(run), { status: 'incomplete', scopeCount: 5000, findingLimitReached: true });
    assert.deepEqual(run.errors, []);
    const observedInput = [run.inputHash, run.environment.sdkDeclarationsHash, run.environment.parserVersion];
    if (!round) fixedInput = observedInput;
    else assert.deepEqual(observedInput, fixedInput, '计分期间扫描输入或 SDK 发生变化');
    if (round) samples.push(sample);
  }
  await setTimeout(120);
  } finally {
    clearInterval(memoryTimer);
    observer?.disconnect();
    if (diagnostics) phaseChannel.unsubscribe(onPhase);
  }
  const idleRssBytes = process.memoryUsage.rss();
  const reportSha256 = stableHash({ inputHash: run.inputHash, scope: run.scope, status: run.status, missing: run.missing,
    errors: run.errors, findings: run.findings, evidence: run.evidence.map(({ id, source, sourceVersion, contentHash, result, missing }) =>
      ({ id, source, sourceVersion, contentHash, result, missing })), dimensions: run.data.qualityDimensions, excluded: run.data.excluded });
  // 0.8.0 新增规则版本与平台补丁进入 SDK 哈希后，内部 inputHash 随版本变化；
  // 同条件对照改用原始请求身份、SDK 声明文件指纹与实际结果语义分别核对。
  const requestSha256 = stableHash({ fixtureSha256, scanScope: 'project', selectedModules: ['largefixture'], targetApi: 26 });
  const sdkFilesSha256 = stableHash(run.evidence.filter(entry => typeof entry.source === 'string' && entry.source.startsWith('SDK/'))
    .map(entry => [entry.source, entry.contentHash, entry.result ?? null, [...(entry.missing ?? [])].sort()])
    .sort((a, b) => a[0].localeCompare(b[0])));
  const result = { status: run.status, scope: run.scope, missing: run.missing, errors: run.errors,
    findings: run.findings, dimensions: run.data.qualityDimensions, excluded: run.data.excluded };
  const resultSha256 = stableHash(result);
  const { sdkDeclarationsHash, parserVersion } = run.environment;
  assert.match(sdkDeclarationsHash, /^[a-f0-9]{64}$/);
  assert.ok(parserVersion);
  const validationSha256 = sha256(Buffer.concat(await Promise.all([import.meta.filename,
    p('scripts/generate-large-fixture.mjs'), p('scripts/scan-pressure-statement-proof.mjs')].map(file => fs.readFile(file)))));
  const machineSha256 = sha256(JSON.stringify([process.version, process.platform, process.arch, os.hostname(),
    os.release(), os.cpus()[0]?.model, os.cpus().length, os.totalmem(), process.execArgv]));
  return { schemaVersion: runSchema, mode: diagnostics ? 'diagnostic' : 'production', bundleSha256: sha256(await fs.readFile(bundle)),
    releaseConditions: releaseConditions(),
    warmup: 1, fileCount: files.length, conditions: { fixtureSha256, inputSha256: run.inputHash, sdkSha256: sdkDeclarationsHash,
      validationSha256, machineSha256 }, parserVersion, coverage: coverage(run), reportSha256, requestSha256, sdkFilesSha256,
    resultSha256, idleRssBytes, samples,
    ...(compareTo && resultSha256 !== compareTo ? {statementPlanProof: encodeStatementProof(result)} : {}),
    ...(diagnostics ? { gc, memorySamples, memoryPhases } : {}) };
}

export async function benchmarkScanPressure(args) {
  const options = new Map();
  const diagnostics = args.includes('--diagnostics');
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--pressure' || key === '--diagnostics') continue;
    if (key.startsWith('--source=')) {
      if (options.has('--source') || !path.isAbsolute(key.slice(9))) throw Error('BENCHMARK_SOURCE_ROOT');
      options.set('--source', key.slice(9));
      continue;
    }
    if (!['--output', '--baseline', '--bundle', '--retain-bundle', '--source'].includes(key) || options.has(key) || !args[i + 1] || args[i + 1].startsWith('--'))
      throw Error('BENCHMARK_PRESSURE_ARGUMENTS');
    options.set(key, path.resolve(root, args[++i]));
  }
  if (options.has('--source') && options.has('--bundle')) throw Error('BENCHMARK_SOURCE_BUNDLE_CONFLICT');
  let sourceRoot = root;
  if (options.has('--source')) {
    const checkout = spawnSync('git', ['rev-parse', '--show-toplevel'], {cwd: options.get('--source'), encoding: 'utf8'});
    if (checkout.status !== 0 || !checkout.stdout?.trim() ||
        await fs.realpath(checkout.stdout.trim()) !== await fs.realpath(options.get('--source')))
      throw Error('BENCHMARK_SOURCE_ROOT');
    sourceRoot = await fs.realpath(options.get('--source'));
  }
  const output = options.get('--output') ?? p('build/performance-scan-pressure.json');
  const temp = await fs.realpath(os.tmpdir());
  const insideTemp = async file => {
    const dir = await fs.realpath(path.dirname(file));
    return dir === temp || dir.startsWith(temp + path.sep);
  };
  if ((!output.startsWith(p('build') + path.sep) && !await insideTemp(output)) ||
      [...options].some(([key, value]) => key !== '--output' && output === value))
    throw Error('BENCHMARK_OUTPUT');
  const bundleInput = options.get('--bundle'), baselineFile = options.get('--baseline'), retainBundle = options.get('--retain-bundle');
  if (retainBundle && (bundleInput || !await insideTemp(retainBundle))) throw Error('BENCHMARK_RETAIN_BUNDLE');
  if (baselineFile && diagnostics) throw Error('BENCHMARK_DIAGNOSTICS_NOT_COMPARABLE');
  const baseline = baselineFile ? JSON.parse(await fs.readFile(baselineFile, 'utf8')) : undefined;
  if (baseline && baseline.schemaVersion !== runSchema) throw Error('BENCHMARK_BASELINE_SCHEMA');
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-pressure-'));
  let releaseFixture;
  try {
    releaseFixture = await validationHostLease(root);
    const bundle = bundleInput ?? path.join(stage, 'scan.mjs');
    const source = !bundleInput && productIdentity(sourceRoot);
    const alias = Object.fromEntries(['contracts', 'core', 'agent-runtime', 'toolchain'].map(name =>
      [`@quallens/${name}`, path.join(sourceRoot, 'packages', name, 'src/index.ts')]));
    if (!bundleInput) await build({
      stdin: { contents: `export { scan } from ${JSON.stringify(path.join(sourceRoot, 'packages/core/src/scan.ts'))};
        export { contentHash, stableHash } from ${JSON.stringify(path.join(sourceRoot, 'packages/contracts/src/index.ts'))};`,
        resolveDir: sourceRoot, sourcefile: 'benchmark-scan-pressure.ts', loader: 'ts' },
      absWorkingDir: sourceRoot, alias, nodePaths: [path.join(root, 'node_modules'),
        ...['core', 'contracts'].map(name => path.join(root, 'packages', name, 'node_modules'))],
      outfile: bundle, bundle: true, format: 'esm', platform: 'node', target: 'node22',
      banner: { js: "import { createRequire as quallensRequire } from 'node:module'; const require = quallensRequire(import.meta.url);" }
    });
    const env = { ...process.env, NODE_OPTIONS: '', QUALLENS_MEMORY_EXTRACTION: 'off' };
    const sampled = spawnSync(process.execPath, [import.meta.filename, '--sample', bundle, ...(diagnostics ? ['--diagnostics'] : []),
      ...(baseline?.resultSha256 ? ['--compare-result', baseline.resultSha256] : [])],
      { cwd: root, env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    if (sampled.error || sampled.status !== 0) throw sampled.error ?? Error(sampled.stderr);
    const { statementPlanProof, ...candidate } = JSON.parse(sampled.stdout);
    candidate.exclusiveFixture = true;
    if (source) {
      assert.equal(productIdentity(sourceRoot).sha256, source.sha256, '压力采样期间产品源码发生变化');
      candidate.sourceProductSha256 = source.sha256;
    }
    if (retainBundle) await fs.copyFile(bundle, retainBundle, constants.COPYFILE_EXCL);
    const shared = JSON.stringify(baseline?.releaseConditions) === JSON.stringify(candidate.releaseConditions) ?
      candidate.releaseConditions : undefined;
    const report = baseline ? { schemaVersion: 'quallens.scan-pressure-performance/1', releaseConditions: shared, baseline, candidate,
      ...(statementPlanProof ? {statementPlanProof} : {}) } : candidate;
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(`压力扫描 30 轮：${path.relative(root, output)}`);
    if (!baseline) return 0;
    return spawnSync(process.execPath, [p('scripts/performance-gate.mjs'), '--scan-pressure', output],
      { cwd: root, stdio: 'inherit' }).status ?? 1;
  } finally {
    try { if (releaseFixture) await releaseFixture(); }
    finally { await fs.rm(stage, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename && process.argv[2] === '--sample')
  console.log(JSON.stringify(await measure(process.argv[3], process.argv[4] === '--diagnostics',
    process.argv[4] === '--compare-result' ? process.argv[5] : undefined)));
else if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename)
  process.exitCode = await benchmarkScanPressure(process.argv.slice(2));
