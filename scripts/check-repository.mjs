import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const errors = [];
for (const name of ['README.md', 'docs/internals/technical-design.md', 'docs/internals/milestones.md',
  'docs/internals/product-design.md', 'docs/internals/acceptance-report.md']) {
  const stat = await fs.lstat(path.join(root, name)).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!stat?.isFile() || !stat.size) errors.push(`缺少正式文档：${name}`);
}
const deleted = new Set(execFileSync('git', ['ls-files', '--deleted', '-z'], { cwd: root }).toString().split('\0'));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(name => name && !deleted.has(name));
const sourceFiles = [...new Set([...tracked, ...execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'],
  { cwd: root }).toString().split('\0').filter(Boolean)])];
const sourceSet = new Set(sourceFiles);
// .gitignore 不会自动取消已跟踪文件；显式检查索引，阻止验收产物再次提交。
const ignored = spawnSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
  cwd: root, input: tracked.length ? tracked.join('\0') + '\0' : '', encoding: 'utf8'
});
if (![0, 1].includes(ignored.status)) throw Error(ignored.stderr || '无法检查 Git 忽略规则');
const forbidden = ignored.stdout.split('\0').filter(Boolean);
if (forbidden.length)
  errors.push(`Git仍跟踪${forbidden.length}个应忽略的文件：\n${forbidden.slice(0, 30).join('\n')}`);

const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
for (const [name, command] of Object.entries(metadata.scripts)) {
  for (const match of command.matchAll(/\bscripts\/[\w./-]+\.(?:mjs|mts|ts|py)\b/g)) {
    if (!sourceSet.has(match[0])) errors.push(`命令入口未纳入源码清单：${name} → ${match[0]}`);
    try { await fs.access(path.join(root, match[0])); }
    catch { errors.push(`命令入口失效：${name} → ${match[0]}`); }
  }
}
for (const relative of sourceFiles.filter(name => name.startsWith('scripts/') && name.endsWith('.mjs'))) {
  const text = await fs.readFile(path.join(root, relative), 'utf8');
  for (const match of text.matchAll(/\bfrom\s+['"](\.\/[^'"]+)['"]/g)) {
    const dependency = path.relative(root, path.resolve(path.dirname(path.join(root, relative)), match[1])).split(path.sep).join('/');
    if (!sourceSet.has(dependency)) errors.push(`脚本依赖未纳入源码清单：${relative} → ${match[1]}`);
    try { await fs.access(path.join(root, dependency)); }
    catch { errors.push(`脚本依赖失效：${relative} → ${match[1]}`); }
  }
}
let links = 0;
const inside = file => file === root || file.startsWith(`${root}${path.sep}`);
for (const relative of sourceFiles.filter(name => name.endsWith('.md'))) {
  // 技能原文按上游内容原样保存；其内部链接由 `pnpm skill:check` 校验，并显式登记上游死链。
  if (relative.startsWith('packages/core/resources/skills/')) continue;
  const file = path.join(root, relative);
  for (const match of (await fs.readFile(file, 'utf8')).matchAll(/!?\[[^\]\n]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) {
    const target = match[1].split('#')[0];
    if (!target) continue;
    if (/^file:/i.test(target) || target.startsWith('/')) {
      errors.push(`仓库外本地链接：${relative} → ${target}`);
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    links++;
    try {
      const local = path.resolve(path.dirname(file), decodeURIComponent(target));
      if (!inside(local)) errors.push(`仓库外本地链接：${relative} → ${target}`);
      else if (!inside(await fs.realpath(local))) errors.push(`仓库外链接目标：${relative} → ${target}`);
    } catch { errors.push(`本地链接失效：${relative} → ${target}`); }
  }
}
if (errors.length) throw Error(errors.join('\n'));
console.log(`仓库检查通过：${tracked.length}个跟踪文件，无被忽略的测试或产物；` +
  `${Object.keys(metadata.scripts).length}个命令、${links}个本地链接有效（含未提交源码）。`);
