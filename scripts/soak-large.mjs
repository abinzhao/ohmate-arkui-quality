import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cli = path.join(root, 'build/node/quallens.mjs');
const project = path.join(root, 'packages/QualLensDebugKit');
const iterationsArg = process.argv.indexOf('--iterations');
const iterations = iterationsArg >= 0 ? Number(process.argv[iterationsArg + 1]) : 10;
const output = path.join(root, 'docs/performance-soak.json');

if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100) {
  console.error('--iterations 必须是 1–100 的整数');
  process.exit(1);
}
if (!fs.existsSync(cli)) {
  console.error('缺少 build/node/quallens.mjs；先运行 pnpm build:node。');
  process.exit(1);
}

const runs = [];
for (let index = 0; index < iterations; index += 1) {
  const startedAt = Date.now();
  const result = spawnSync('/usr/bin/time', ['-l', process.execPath, cli, 'scan', '--project', project, '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, DEVECO_HOME: process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents' },
    maxBuffer: 256 * 1024 * 1024,
  });
  const durationMs = Date.now() - startedAt;
  const rssMatch = /(\d+)\s+maximum resident set size/.exec(result.stderr ?? '');
  let report;
  try { report = JSON.parse(result.stdout); } catch { report = null; }
  runs.push({
    iteration: index + 1,
    exitCode: result.status ?? 1,
    durationMs,
    maxRssMb: rssMatch ? Math.round(Number(rssMatch[1]) / 1024 / 1024) : null,
    status: report?.status ?? 'unknown',
    findings: (report?.findings ?? []).length,
  });
  process.stdout.write(`run ${index + 1}/${iterations}: exit=${runs.at(-1).exitCode} ${durationMs}ms rss=${runs.at(-1).maxRssMb}MB\n`);
}

const failures = runs.filter(run => run.exitCode !== 0 && run.exitCode !== 2);
const firstRss = runs[0]?.maxRssMb;
const lastRss = runs.at(-1)?.maxRssMb;
const growth = firstRss && lastRss ? (lastRss - firstRss) / firstRss : null;
const summary = {
  schemaVersion: 'quallens.large-soak/1',
  generatedAt: new Date().toISOString(),
  iterations,
  runs,
  maxRssMb: Math.max(...runs.map(run => run.maxRssMb ?? 0)),
  rssGrowth: growth,
  failures: failures.length,
};
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
console.log('\n=== 大型工程稳定性冒烟 ===');
console.log(JSON.stringify({ iterations, failures: failures.length, rssGrowth: growth, maxRssMb: summary.maxRssMb }, null, 2));
if (failures.length || (growth !== null && growth > 0.5)) {
  console.error('稳定性检查失败：存在非 0/2 退出码，或 RSS 增长超过 50%。');
  process.exit(1);
}
console.log('稳定性冒烟通过；该结果不是 2 小时长时压测。');
