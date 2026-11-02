import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const errors = [];
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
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
    try { await fs.access(path.join(root, match[0])); }
    catch { errors.push(`命令入口失效：${name} → ${match[0]}`); }
  }
}
for (const relative of tracked.filter(name => name.startsWith('scripts/') && name.endsWith('.mjs'))) {
  const text = await fs.readFile(path.join(root, relative), 'utf8');
  for (const match of text.matchAll(/\bfrom\s+['"](\.\/[^'"]+)['"]/g)) {
    try { await fs.access(path.resolve(root, 'scripts', match[1])); }
    catch { errors.push(`脚本依赖失效：${relative} → ${match[1]}`); }
  }
}
let links = 0, archivedLinks = 0;
for (const relative of tracked.filter(name => name.endsWith('.md'))) {
  const file = path.join(root, relative);
  for (const match of (await fs.readFile(file, 'utf8')).matchAll(/!?\[[^\]\n]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
    const normalized = path.normalize(path.join(path.dirname(relative), decodeURIComponent(target)));
    if (normalized === 'docs' || normalized.startsWith(`docs${path.sep}`) ||
      normalized === 'acceptance' || normalized.startsWith(`acceptance${path.sep}`) ||
      normalized === 'evidence' || normalized.startsWith(`evidence${path.sep}`)) {
      archivedLinks++;
      continue;
    }
    links++;
    try { await fs.access(path.resolve(path.dirname(file), decodeURIComponent(target))); }
    catch { errors.push(`本地链接失效：${relative} → ${target}`); }
  }
}
if (errors.length) throw Error(errors.join('\n'));
console.log(`仓库检查通过：${tracked.length}个跟踪文件，无被忽略的测试或产物；` +
  `${Object.keys(metadata.scripts).length}个命令、${links}个当前本地链接有效，${archivedLinks}个已清理证据引用按归档处理。`);
