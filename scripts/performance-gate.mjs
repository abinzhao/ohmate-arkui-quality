#!/usr/bin/env node
// 性能门禁：读取 benchmark:large / soak:large 的预算报告。
// 退出码：0 全部完成且在预算内；1 超预算或失败；2 缺少报告或仍有缺口。
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const strict = args.includes('--require-complete');
const files = (args.filter(arg => !arg.startsWith('--')).length ? args.filter(arg => !arg.startsWith('--'))
  : ['build/performance-large.json', 'build/performance-cli-soak.json']).map(file => path.resolve(root, file));
let missing = 0, incomplete = 0, failed = 0;
for (const file of files) {
  const label = path.relative(root, file);
  if (!fs.existsSync(file)) {
    console.error(`PERFORMANCE_GATE_MISSING: ${label}（先运行 benchmark:large 或 soak:large）`);
    missing += 1;
    continue;
  }
  let report;
  try { report = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { console.error(`PERFORMANCE_GATE_JSON: ${label}`); failed += 1; continue; }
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
