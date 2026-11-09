import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const cli = path.join(root, 'build/node/quallens.mjs');
const project = path.join(root, 'packages/QualLensDebugKit');
const countArg = process.argv.indexOf('--count');
const count = countArg >= 0 ? Number(process.argv[countArg + 1]) : 5000;
const restore = process.argv.includes('--no-restore') ? null : 1000;
const output = path.join(root, 'docs/performance-large.json');

if (!fs.existsSync(cli)) {
  console.error('缺少 build/node/quallens.mjs；先运行 pnpm build:node。');
  process.exit(1);
}

const generate = spawnSync(process.execPath, ['scripts/generate-large-fixture.mjs', '--count', String(count), '--clean'], {
  cwd: root, stdio: 'inherit',
});
if (generate.status !== 0) process.exit(generate.status ?? 1);

const startedAt = Date.now();
const result = spawnSync('/usr/bin/time', ['-l', process.execPath, cli, 'scan', '--project', project, '--format', 'json'], {
  cwd: root,
  encoding: 'utf8',
  env: { ...process.env, DEVECO_HOME: process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents' },
  maxBuffer: 256 * 1024 * 1024,
});
const durationMs = Date.now() - startedAt;
const rssMatch = /(\d+)\s+maximum resident set size/.exec(result.stderr ?? '');
const maxRssMb = rssMatch ? Math.round(Number(rssMatch[1]) / 1024 / 1024) : null;

let report;
try {
  report = JSON.parse(result.stdout);
} catch (error) {
  console.error(`扫描输出不是 JSON：${error.message}`);
  console.error((result.stdout ?? '').slice(0, 2000));
  process.exit(1);
}
const findings = report.findings ?? report.data?.findings ?? [];
const summary = {
  schemaVersion: 'quallens.large-benchmark/1',
  generatedAt: new Date().toISOString(),
  command: 'quallens scan --project packages/QualLensDebugKit --format json',
  fileCount: count,
  status: report.status ?? report.data?.status ?? 'unknown',
  exitCode: result.status ?? 1,
  durationMs,
  maxRssMb,
  findings: findings.length,
  coverage: report.coverage ?? report.data?.coverage ?? null,
  missing: report.missing ?? report.data?.missing ?? null,
};
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');

console.log('\n=== 大型工程扫描基准 ===');
console.log(JSON.stringify(summary, null, 2));
if ((result.status ?? 1) !== 0 && (result.status ?? 1) !== 2) {
  console.error('扫描命令失败；结果保留供排查。');
  process.exit(result.status ?? 1);
}

if (restore) {
  const restoreResult = spawnSync(process.execPath, ['scripts/generate-large-fixture.mjs', '--count', String(restore), '--clean'], {
    cwd: root, stdio: 'inherit',
  });
  if (restoreResult.status !== 0) process.exit(restoreResult.status ?? 1);
}
