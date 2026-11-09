import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const root = process.cwd();
const budgetMs = Number(process.env.QUALLENS_BENCHMARK_BUDGET_MS ?? 180000);
const cases = [
  { name: 'boundaries', command: ['node', 'scripts/check-boundaries.mjs'] },
  { name: 'repository', command: ['node', 'scripts/check-repository.mjs'] },
  { name: 'secrets', command: ['node', 'scripts/check-secrets.mjs'] },
  { name: 'regression', command: ['node', 'packages/QualLensDebugKit/validation/run.mjs', 'regression.mjs'] },
  { name: 'knowledge-search', command: ['node', 'packages/QualLensDebugKit/validation/run.mjs', 'knowledge-search.mjs'] },
];

const results = [];
for (const item of cases) {
  const rssBefore = process.memoryUsage().rss;
  const startedAt = performance.now();
  const result = spawnSync(item.command[0], item.command.slice(1), { cwd: root, stdio: 'inherit' });
  const durationMs = Math.round(performance.now() - startedAt);
  const rssAfter = process.memoryUsage().rss;
  results.push({
    name: item.name,
    status: result.status ?? 1,
    durationMs,
    rssDeltaMb: Math.round((rssAfter - rssBefore) / 1024 / 1024),
    budgetMs,
  });
}

console.log('\n=== QualLens 运行时冒烟基准 ===');
for (const result of results) {
  const budget = result.durationMs <= result.budgetMs ? 'OK' : 'OVER';
  console.log(`${result.status === 0 ? 'PASS' : 'FAIL'}  ${result.name.padEnd(18)} ${String(result.durationMs).padStart(7)}ms  ${budget}  rssDelta=${result.rssDeltaMb}MB`);
}

const failed = results.filter(result => result.status !== 0 || result.durationMs > result.budgetMs);
if (failed.length) {
  console.error(`\n${failed.length} 项失败或超出预算（${budgetMs}ms/项）。`);
  process.exit(1);
}
console.log('\n所有基准项通过预算。该结果是冒烟基准，不是大型工程扫描或长时稳定性结论。');
