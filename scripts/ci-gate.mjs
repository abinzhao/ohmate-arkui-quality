#!/usr/bin/env node
// CI 示例入口：用已构建的受管 CLI 执行质量门禁，不需要 DevEco IDE。
// 退出码与 IDE/Hvigor 一致：0 通过、1 门禁失败、2 工程或证据不完整。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'build/node/quallens.mjs');
if (!existsSync(entry)) {
  console.error('CI_GATE: 缺少 build/node/quallens.mjs；请先执行 pnpm build:node，或使用发行 TGZ 的 runtime 入口。');
  process.exit(1);
}
const project = path.resolve(process.argv[2] ?? process.cwd());
const output = process.argv[3] ?? path.join(project, '.quallens/ci');
const result = spawnSync(process.execPath,
  [entry, 'ci', '--project', project, '--output', output, '--format', 'json'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
