#!/usr/bin/env node
// 性能门禁：读取预算报告，专项模式从同条件原始样本重算。
// 退出码：0 全部完成且在预算内；1 超预算或失败；2 缺少报告或仍有缺口。
import fs from 'node:fs';
import path from 'node:path';
import { evaluateHostSoak } from './host-soak-budget.mjs';
import { relativeTimeLimitMs, releasePerformance } from './release-performance.mjs';
import { compareStatementProof } from './scan-pressure-statement-proof.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
if (args[0] === '--release') {
  const requireBothOrders = args.length === 3 && args[2] === '--require-both-orders';
  if ((!requireBothOrders && args.length !== 2) || !args[1] || args[1].startsWith('--')) {
    console.error('REL01_INPUT: --release <发行清单> [--require-both-orders]');
    process.exit(2);
  }
  process.exit(releasePerformance(path.resolve(args[1]), import.meta.filename, undefined, process.stdout, { requireBothOrders }));
}
const startup = args.includes('--startup');
const knowledge = args.includes('--knowledge');
const scanPressure = args.includes('--scan-pressure');
const hostSoak = args.includes('--host-soak');
const modes = [startup, knowledge, scanPressure, hostSoak].filter(Boolean).length;
const strict = modes !== 0 || args.includes('--require-complete');
const explicit = args.filter(arg => !arg.startsWith('--'));
if (modes > 1 || modes === 1 && explicit.length !== 1 ||
    args.some(arg => arg.startsWith('--') && !['--startup', '--knowledge', '--scan-pressure', '--host-soak', '--require-complete'].includes(arg))) {
  console.error('PERFORMANCE_GATE_MISSING: 专项模式各要求一份同条件对照报告');
  process.exit(2);
}
const files = (explicit.length ? explicit : ['build/performance-large.json', 'build/performance-cli-soak.json'])
  .map(file => path.resolve(root, file));

const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const conditionHashes = ['fixtureSha256', 'sdkSha256', 'machineSha256', 'validationSha256'];
const measurements = [
  ['first-screen-p95', 'firstScreenNs', .95, 600, 16],
  ['bridge-cold-max', 'bridgeColdNs', 1, 8000, 150],
  ['bridge-warm-p50', 'bridgeWarmNs', .50, 1500, 0],
  ['bridge-warm-p95', 'bridgeWarmNs', .95, 3000, 75]
];
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const positiveTime = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
function startupBudget(report) {
  const baseline = report?.baseline, candidate = report?.candidate;
  const valid = run => validHash(run?.pluginSha256) && typeof run.conditions?.hostBuild === 'string' &&
    run.conditions.hostBuild.trim() !== '' && conditionHashes.every(key => validHash(run.conditions[key])) &&
    Array.isArray(run.samples) && run.samples.length >= 30 && run.samples.every(sample =>
      positiveInt(sample?.attachedPages) && measurements.every(([, key]) => positiveInt(sample[key])));
  if (report?.schemaVersion !== 'quallens.startup-performance/1' || !valid(baseline) || !valid(candidate) ||
      baseline.pluginSha256 === candidate.pluginSha256 || ['hostBuild', ...conditionHashes].some(key =>
        baseline.conditions[key] !== candidate.conditions[key])) return null;
  return measurements.map(([metric, key, percentile, absoluteMs, jitterMs]) => {
    const beforeMs = quantile(baseline.samples.map(sample => sample[key]), percentile) / 1_000_000;
    const observedMs = quantile(candidate.samples.map(sample => sample[key]), percentile) / 1_000_000;
    const limitMs = Math.min(absoluteMs, relativeTimeLimitMs(beforeMs, jitterMs));
    return { metric, beforeMs, observedMs, absoluteMs, limitMs };
  });
}

function knowledgeBudget(report) {
  const valid = pack => validHash(pack?.packSha256) && Array.isArray(pack.samples) && pack.samples.length === 5 &&
    new Set(pack.samples.map(sample => sample?.process)).size === 5 && pack.samples.every(sample =>
      positiveInt(sample?.process) && sample.process <= 5 && positiveTime(sample.coldLoadMs) && validHash(sample.resultHash) &&
      Array.isArray(sample.mixedMs) && sample.mixedMs.length === 6 && sample.mixedMs.every(positiveTime) &&
      Number.isSafeInteger(sample.rssDeltaBytes) && sample.rssDeltaBytes >= 0);
  if (report?.schemaVersion !== 'quallens.knowledge-performance/1' || !validHash(report.machineSha256) ||
      !validHash(report.workloadSha256) || !validHash(report.loaderSha256) || !valid(report.baseline) || !valid(report.candidate)) return null;
  const summarize = ({ samples }) => {
    const queries = samples.flatMap(sample => sample.mixedMs).sort((a, b) => a - b);
    return [Math.max(...samples.map(sample => sample.coldLoadMs)), queries[Math.ceil(queries.length * .95) - 1],
      Math.max(...samples.map(sample => sample.rssDeltaBytes)) / 2 ** 20];
  };
  const before = summarize(report.baseline), after = summarize(report.candidate);
  const comparable = new Set([...report.baseline.samples, ...report.candidate.samples].map(sample => sample.resultHash)).size === 1;
  return { comparable, metrics: [['cold-load', 800, 'ms'], ['mixed-query-p95', 120, 'ms'], ['rss-delta', 60, 'MiB']].map(
    ([metric, absolute, unit], i) => ({ metric, absolute, unit, observed: after[i], before: before[i] })) };
}

async function scanPressureBudget(report) {
  const keys = [...conditionHashes, 'inputSha256'];
  const modernFields = ['requestSha256', 'sdkFilesSha256', 'resultSha256'];
  const { baseline, candidate } = report ?? {};
  const valid = run => validHash(run?.bundleSha256) && run.mode === 'production' && run.warmup === 1 &&
    run.fileCount === 5000 && keys.every(key => validHash(run.conditions?.[key])) &&
    validHash(run.reportSha256) && positiveInt(run.idleRssBytes) && typeof run.coverage?.status === 'string' &&
    typeof run.coverage.findingLimitReached === 'boolean' && positiveInt(run.coverage.scopeCount) &&
    Array.isArray(run.samples) && run.samples.length === 30 && run.samples.every(sample =>
      positiveTime(sample?.elapsedMs) && positiveInt(sample.peakRssBytes));
  if (report?.schemaVersion !== 'quallens.scan-pressure-performance/1' || !valid(baseline) || !valid(candidate) ||
      baseline.bundleSha256 === candidate.bundleSha256) return null;
  // 任一侧登记新语义字段时，两侧都必须完整且格式有效，禁止混用旧身份绕过。
  const anyModern = [baseline, candidate].some(run => modernFields.some(key => Object.hasOwn(run, key)));
  const modern = anyModern && [baseline, candidate].every(run => modernFields.every(key => validHash(run[key])));
  if (anyModern && !modern) return null;
  if (modern) {
    if (['fixtureSha256', 'machineSha256', 'validationSha256'].some(key => baseline.conditions[key] !== candidate.conditions[key]) ||
        baseline.requestSha256 !== candidate.requestSha256 || baseline.sdkFilesSha256 !== candidate.sdkFilesSha256) return null;
  } else if (keys.some(key => baseline.conditions[key] !== candidate.conditions[key])) return null;
  const expectedCoverage = run => run.coverage.status === 'incomplete' && run.coverage.findingLimitReached && run.coverage.scopeCount === 5000;
  const summarize = ({ samples }) => {
    const times = samples.map(sample => sample.elapsedMs);
    return [quantile(times, .5), quantile(times, .95), Math.max(...samples.map(sample => sample.peakRssBytes))];
  };
  const before = summarize(baseline), after = summarize(candidate);
  const sameResult = modern ? baseline.resultSha256 === candidate.resultSha256 : baseline.reportSha256 === candidate.reportSha256;
  const hasProof = Object.hasOwn(report, 'statementPlanProof');
  const migration = hasProof && modern ? await compareStatementProof(report.statementPlanProof, baseline, candidate) : undefined;
  return { comparable: (hasProof ? Boolean(migration) : sameResult) && [baseline, candidate].every(expectedCoverage), migration,
    metrics: [['scan-cold-p50', 1000, 'ms'], ['scan-cold-p95', 1500, 'ms']].map(
      ([metric, absolute, unit], i) => ({ metric, absolute, unit, observed: after[i], before: before[i] })),
    peakRss: { observedBytes: after[2], baselineBytes: before[2] } };
}

let missing = 0, incomplete = 0, failed = 0;
for (const file of files) {
  const label = path.relative(root, file);
  if (!fs.existsSync(file)) {
    const hint = startup ? '先采集并合并宿主启动样本' : knowledge ? '先运行 benchmark-knowledge.mjs' :
      scanPressure ? '先运行 benchmark:large --pressure' : '先运行 benchmark:large 或 soak:large';
    console.error(`PERFORMANCE_GATE_MISSING: ${label}（${hint}）`);
    missing += 1;
    continue;
  }
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { console.error(`PERFORMANCE_GATE_JSON: ${label}`); failed += 1; continue; }
  if (hostSoak || modes === 0 && report?.schemaVersion?.startsWith?.('quallens.host-soak/')) {
    const { code, detail } = evaluateHostSoak(report);
    if (code === 0) console.log(`PERFORMANCE_GATE_PASS: ${detail}`);
    else if (code === 1) { console.error(`PERFORMANCE_GATE_FAILED: ${detail}`); failed += 1; }
    else { console.error(`PERFORMANCE_GATE_INCOMPLETE: ${detail}`); incomplete += 1; }
    continue;
  }
  if (startup) {
    const metrics = startupBudget(report);
    if (!metrics) {
      console.error(`PERFORMANCE_GATE_INCOMPLETE: ${label}（启动样本或同条件包身份不完整）`);
      incomplete += 1;
      continue;
    }
    for (const { metric, beforeMs, observedMs, absoluteMs, limitMs } of metrics) {
      const detail = `${metric}: ${observedMs.toFixed(2)}ms; absolute=${absoluteMs}ms; baseline=${beforeMs.toFixed(2)}ms; limit=${limitMs.toFixed(2)}ms`;
      if (observedMs > limitMs) {
        console.error(`PERFORMANCE_GATE_FAILED: ${detail}`);
        failed += 1;
      } else console.log(`PERFORMANCE_GATE_PASS: ${detail}`);
    }
    continue;
  }
  if (knowledge || scanPressure) {
    const result = knowledge ? knowledgeBudget(report) : await scanPressureBudget(report);
    if (!result) {
      console.error(`PERFORMANCE_GATE_INCOMPLETE: ${label}（${knowledge ? '知识包、加载器或样本身份不完整' : '生产扫描样本或同条件身份不完整'}）`);
      incomplete += 1;
      continue;
    }
    if (!result.comparable) {
      console.error(`PERFORMANCE_GATE_FAILED: ${label}（${knowledge ? '知识查询或回读结果不一致' : '扫描覆盖或报告结果不一致'}）`);
      failed += 1;
    } else if (scanPressure) {
      if (result.migration?.statements) console.log(`PERFORMANCE_GATE_PLAN: 已验证整句分号变更 ${result.migration.statements} 条，其余报告字段一致`);
      if (result.migration?.anchors) console.log(`PERFORMANCE_GATE_ANCHORS: 已从固定夹具逐条验证新增语义锚点 ${result.migration.anchors} 条，其余报告字段一致`);
      console.log('PERFORMANCE_GATE_COVERAGE: coverage=incomplete（压力夹具达到发现上限；完整覆盖另验）');
    }
    for (const { metric, absolute, unit, observed, before } of result.metrics) {
      const detail = `${metric}: ${observed.toFixed(2)} ${unit}; absolute=${absolute}; baseline=${before.toFixed(2)} × 110%`;
      if (observed > absolute || observed > before * 1.1) { console.error(`PERFORMANCE_GATE_FAILED: ${detail}`); failed += 1; }
      else console.log(`PERFORMANCE_GATE_PASS: ${detail}`);
    }
    if (result.peakRss) {
      const { observedBytes, baselineBytes } = result.peakRss;
      // 350 MB 只提示；相对上限按整字节计算，显示精度不参与判定。
      const limitBytes = BigInt(baselineBytes) * 11n / 10n;
      const mb = bytes => (Number(bytes) / 1e6).toFixed(2);
      const detail = `scan-peak-rss: ${mb(observedBytes)} MB; reference=350 MB; baseline=${mb(baselineBytes)} MB × 110%; limit=${mb(limitBytes)} MB`;
      if (BigInt(observedBytes) > limitBytes) { console.error(`PERFORMANCE_GATE_FAILED: ${detail}`); failed += 1; }
      else console.log(`PERFORMANCE_GATE_PASS: ${detail}`);
    }
    continue;
  }
  const violations = Array.isArray(report.violations) ? report.violations : [];
  if (report.budgetStatus === 'failed' || report.status === 'failed' || violations.length) {
    console.error(`PERFORMANCE_GATE_FAILED: ${label}${violations.length ? ` — ${violations.join('; ')}` : ''}`);
    failed += 1;
  } else if (report.status !== 'passed') {
    console.error(`PERFORMANCE_GATE_INCOMPLETE: ${label}（status=${report.status ?? 'unknown'}）`);
    incomplete += 1;
  } else {
    const budget = report.budgets?.source ?? 'default';
    console.log(`PERFORMANCE_GATE_PASS: ${label} p50=${Math.round(report.p50Ms)}ms p95=${Math.round(report.p95Ms)}ms rss=${report.maxRssMb}MB budget=${budget}`);
  }
}
if (failed) process.exitCode = 1;
else if (strict && (missing || incomplete)) process.exitCode = 2;
