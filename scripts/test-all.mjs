import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const entries = [
  'appgallery.mjs',
  'design.mjs',
  'ui-design.mjs',
  'agent-runtime.mjs',
  'providers.mjs',
  'model-stream.mjs',
  'bridge.mjs',
  'protocol-2.0.mjs',
  'assets.mjs',
  'module-scope.mjs',
  'regression.mjs',
  'contracts.mjs',
  'repair.mjs',
  'rules.mjs',
  'knowledge.mjs',
  'knowledge-issues.mjs',
  'knowledge-search.mjs',
  'api20.mjs',
  'diagnosis.mjs',
  'deep.mjs',
  'governance.mjs',
  'evidence.mjs',
  'config.mjs',
  'memory.mjs',
  'evolution.mjs',
  'boundaries.mjs',
  'repository.mjs',
  'quickfix.mjs',
  'panel.mjs',
  'configuration.mjs',
  'mock-rules.mjs',
  'structured.mjs',
  'skills.mjs',
  'ai-eval.mjs',
  'cli.mjs',
  'dsh-plugin.mjs',
  'test-run.mjs',
  'acceptance-status.mjs',
  'p1-quality.mjs',
  'p2-scan.mjs',
  'p2-fix.mjs',
  'p2-eval.mjs',
  'p2-timeline.mjs',
];

if (process.argv.includes('--list')) {
  console.log(entries.join('\n'));
  process.exit(0);
}

const results = [];
for (const entry of entries) {
  process.stdout.write(`\n>>> ${entry}\n`);
  const startedAt = Date.now();
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'packages/QualLensDebugKit/validation/run.mjs'), entry],
    { cwd: root, stdio: 'inherit', env: process.env },
  );
  results.push({ entry, status: result.status ?? 1, durationMs: Date.now() - startedAt });
  if (result.error) console.error(result.error);
}

console.log('\n=== QualLens 无外部环境测试汇总 ===');
for (const item of results) {
  console.log(`${item.status === 0 ? 'PASS' : 'FAIL'}  ${item.entry}  ${item.durationMs}ms`);
}
const failed = results.filter(item => item.status !== 0);
if (failed.length) {
  console.error(`\n${failed.length} 个入口失败；请按上方输出修复。`);
  process.exit(1);
}
console.log(`\n${results.length} 个入口全部通过。`);
