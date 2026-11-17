import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { entries, sdkEntries } from './test-entries.mjs';

const root = process.cwd();
const portable = process.argv.includes('--portable');


if (process.argv.includes('--list')) {
  console.log(entries.join('\n'));
  process.exit(0);
}

const results = [];
for (const entry of entries) {
  if (portable && sdkEntries.has(entry)) {
    results.push({ entry, status: null, durationMs: 0, reason: 'requires actual ETS parser / SDK' });
    continue;
  }
  process.stdout.write(`\n>>> ${entry}\n`);
  const startedAt = Date.now();
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'packages/QualLensDebugKit/validation/run.mjs'), entry,
      ...(portable && entry === 'regression.mjs' ? ['--portable'] : [])],
    { cwd: root, stdio: 'inherit', env: process.env },
  );
  results.push({ entry, status: result.status ?? 1, durationMs: Date.now() - startedAt });
  if (result.error) console.error(result.error);
}

console.log(`\n=== QualLens ${portable ? '无 SDK CI' : '完整 Node/ETS'} 测试汇总 ===`);
for (const item of results) {
  console.log(`${item.status === null ? 'SKIP' : item.status === 0 ? 'PASS' : 'FAIL'}  ${item.entry}  ${item.durationMs}ms${item.reason ? `  ${item.reason}` : ''}`);
}
const failed = results.filter(item => item.status !== null && item.status !== 0);
if (failed.length) {
  console.error(`\n${failed.length} 个入口失败；请按上方输出修复。`);
  process.exit(1);
}
const skipped = results.filter(item => item.status === null).length;
console.log(`\n${results.length - skipped} 个已执行入口全部通过；${skipped} 个 SDK 集成入口未执行。`);
