import fs from 'node:fs/promises';
import path from 'node:path';

// 宿主界面用 text(中文, English) 与 WorkbenchText.labels 做双语。
// 这里只守最容易回归的两点：英文位为空，或英文位残留中文。
const root = path.resolve(import.meta.dirname, '..');
const base = path.join(root, 'adapters/deveco/src/main/kotlin');
const cjk = /[\u4e00-\u9fff]/;
const pair = /text\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\)/g;
const label = /"((?:[^"\\]|\\.)*)"\s+to\s+"((?:[^"\\]|\\.)*)"/g;

async function kotlinFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await kotlinFiles(target));
    else if (entry.name.endsWith('.kt')) files.push(target);
  }
  return files;
}

const problems = [];
let pairs = 0;
for (const file of await kotlinFiles(base)) {
  const source = await fs.readFile(file, 'utf8');
  const relative = path.relative(root, file);
  for (const match of source.matchAll(pair)) {
    pairs++;
    const [, zh, en] = match;
    if (!en.trim()) problems.push(`${relative}：缺少英文文案（中文：${zh.slice(0, 24)}）`);
    else if (cjk.test(en)) problems.push(`${relative}：英文位残留中文（${en.slice(0, 24)}）`);
  }
  if (relative.endsWith('WorkbenchText.kt')) {
    for (const match of source.matchAll(label)) {
      const [, zh, en] = match;
      if (!en.trim() || cjk.test(en)) problems.push(`${relative}：labels 英文缺失或残留中文（${zh.slice(0, 24)}）`);
    }
  }
}
if (!pairs) throw Error('未找到任何 text(中文, English) 调用，检查解析规则');
if (problems.length) {
  console.error(['双语文案检查未通过：', ...problems].join('\n'));
  process.exitCode = 1;
} else console.log(`双语文案检查通过：${pairs} 处 text(中文, English)`);
