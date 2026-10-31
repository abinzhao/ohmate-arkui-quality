import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyEvidenceArchives, evidenceIndex } from './evidence.mjs';

const root = path.resolve(import.meta.dirname, '..');
const excluded = new Set(['.git', '.idea', '.hvigor', '.gradle', '.kotlin', '.ohmate', '.test', '.preview',
  'build', 'dist', 'node_modules', 'oh_modules']);
const errors = [], markdown = [];
const archives = await verifyEvidenceArchives(root);
const index = await evidenceIndex(root);
const referenced = new Set(Object.values(index.files).map(entry => entry.archive));
async function walk(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || excluded.has(entry.name)) continue;
    const file = path.join(directory, entry.name), relative = path.relative(root, file).split(path.sep).join('/');
    if (entry.isDirectory()) await walk(file);
    else if (entry.isFile()) {
      if (entry.name.endsWith('.md')) markdown.push(file);
      if (relative.startsWith('docs/evidence/') && !referenced.has(relative)) errors.push(`无索引归档：${relative}`);
      if (index.files[relative]) errors.push(`原文与归档重复：${relative}`);
    }
  }
}
await walk(root);
let links = 0, generatedLinks = 0;
for (const file of markdown) {
  for (const match of (await fs.readFile(file, 'utf8')).matchAll(/!?\[[^\]\n]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
    const relative = path.relative(root, resolved).split(path.sep).join('/');
    // 历史报告里的构建产物链接只作位置说明，不要求缓存常驻仓库。
    if (relative.split('/').some(part => excluded.has(part))) { generatedLinks++; continue; }
    links++;
    try { await fs.access(resolved); }
    catch { errors.push(`本地链接失效：${path.relative(root, file)} → ${target}`); }
  }
}
const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
for (const [name, command] of Object.entries(metadata.scripts)) {
  for (const match of command.matchAll(/\bscripts\/[\w./-]+\.(?:mjs|mts|ts|py)\b/g)) {
    try { await fs.access(path.join(root, match[0])); }
    catch { errors.push(`命令入口失效：${name} → ${match[0]}`); }
  }
}
if (errors.length) throw Error(errors.join('\n'));
console.log(`仓库检查通过：${markdown.length}份Markdown、${links}个本地链接、${Object.keys(metadata.scripts).length}个命令；` +
  `${archives.files}份原文/${archives.archives}份归档哈希一致；${generatedLinks}个历史产物链接按需重建。`);
