import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const checkOnly = process.argv.includes('--check');
const { errorCatalog, errorFamilies } = await import('../packages/cli/src/errors.ts');

const markdown = [
  '<!-- 由 scripts/docs-errors.mjs 生成，请勿手工编辑；更新：pnpm docs:errors -->',
  '',
  '# 错误码目录',
  '',
  '`quallens explain <错误码>` 与本文档使用同一份目录（`packages/cli/src/errors.ts`）。',
  '核心内部还会抛出更多细分码；未单列时按前缀归入下方「按前缀归类」。',
  '',
  '## 常见错误码',
  '',
  '| 错误码 | 含义 | 下一步 | 相关命令 |',
  '|---|---|---|---|',
  ...errorCatalog.map(item => `| \`${item.code}\` | ${item.title} | ${item.action} | ${(item.commands ?? []).map(name => `\`${name}\``).join('、') || '—'} |`),
  '',
  '## 按前缀归类',
  '',
  '| 前缀 | 含义 | 下一步 |',
  '|---|---|---|',
  ...errorFamilies.map(item => `| \`${item.prefix}*\` | ${item.title} | ${item.action} |`),
  '',
  '## 退出码',
  '',
  '| 退出码 | 含义 |',
  '|---:|---|',
  '| 0 | 完成 |',
  '| 1 | 失败 |',
  '| 2 | 不完整或待批准 |',
  '| 130 | 取消 |',
  ''
].join('\n');

const target = path.join(root, 'docs/errors.md');
const previous = await fs.readFile(target, 'utf8').catch(() => undefined);
if (checkOnly) {
  if (previous !== markdown) {
    console.error('错误码目录已过期，请运行 pnpm docs:errors 后提交 docs/errors.md');
    process.exitCode = 1;
  } else console.log(`错误码目录一致：${errorCatalog.length} 个常见码、${errorFamilies.length} 个前缀归类`);
} else {
  await fs.writeFile(target, markdown);
  console.log(`错误码目录已写入 docs/errors.md（${errorCatalog.length} 个常见码、${errorFamilies.length} 个前缀归类）`);
}
