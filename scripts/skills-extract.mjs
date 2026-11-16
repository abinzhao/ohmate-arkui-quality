import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

/**
 * 把入选技能从仓库内的知识快照还原成普通文件。
 *
 * 事实源是 `packages/core/resources/knowledge/skills.json.gz`（仓库内），
 * 不再读取仓库外的 `.codex/skills` 或 `.trae/skills`。
 * `--check` 只校验，不写入；`pnpm skills:extract` 用于同步。
 */
const root = path.resolve(import.meta.dirname, '..');
const resources = path.join(root, 'packages/core/resources');
const directory = path.join(resources, 'skills');
const snapshotFile = path.join(resources, 'knowledge/skills.json.gz');
const manifestFile = path.join(resources, 'knowledge/manifest.json');
const sourcesFile = path.join(directory, 'SOURCES.json');
const check = process.argv.includes('--check');
const hash = data => createHash('sha256').update(data).digest('hex');

const selection = JSON.parse(await fs.readFile(path.join(directory, 'selection.json'), 'utf8'));
if (selection.schemaVersion !== 'quallens.skills-selection/1.0' || !Array.isArray(selection.skills) ||
  selection.skills.length === 0 || selection.skills.length > 64) throw Error('SKILL_SELECTION');
const ids = selection.skills.map(skill => skill.id);
if (new Set(ids).size !== ids.length) throw Error('SKILL_SELECTION_DUPLICATE');
for (const skill of selection.skills) {
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(skill.id) || !['A', 'B', 'C'].includes(skill.tier) ||
    !Array.isArray(skill.triggers) || skill.triggers.length === 0 || skill.triggers.length > 24 ||
    skill.triggers.some(trigger => typeof trigger !== 'string' || !trigger.trim() || trigger.length > 60))
    throw Error(`SKILL_SELECTION_ENTRY: ${skill.id}`);
}

const bytes = await fs.readFile(snapshotFile);
const revision = hash(bytes);
const corpus = JSON.parse(gunzipSync(bytes, { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8'));
const texts = new Map();
for (const source of corpus.sources) for (const name of source.paths) texts.set(name, source.text);
const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
const licensePaths = new Set((manifest.licenses ?? []).map(item => item.path));

const expected = new Map();
for (const skill of selection.skills) {
  const files = [...texts.keys()].filter(name => name.startsWith(`${skill.id}/`)).sort();
  if (!files.includes(`${skill.id}/SKILL.md`)) throw Error(`SKILL_ENTRY_MISSING: ${skill.id}`);
  expected.set(skill.id, files);
}

const sources = { schemaVersion: 'quallens.skills-sources/1.0', source: 'knowledge/skills.json.gz', revision, skills: {} };
for (const [id, files] of expected) {
  sources.skills[id] = {
    files: Object.fromEntries(files.map(name => [name.slice(id.length + 1), hash(texts.get(name))])),
    licenses: files.filter(name => licensePaths.has(name))
  };
}

async function listFiles(dir, prefix = '') {
  const result = [];
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return result; }
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...await listFiles(path.join(dir, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}

if (check) {
  const errors = [];
  for (const [id, files] of expected) {
    for (const name of files) {
      const file = path.join(directory, name);
      const text = await fs.readFile(file, 'utf8').catch(() => undefined);
      if (text === undefined) errors.push(`缺少文件：${name}`);
      else if (text !== texts.get(name)) errors.push(`内容漂移：${name}`);
    }
  }
  for (const name of await listFiles(directory)) {
    const skill = name.split('/')[0];
    if (!expected.has(skill) || name === 'SOURCES.json') continue;
    if (!expected.get(skill).includes(name)) errors.push(`多余文件：${name}`);
  }
  const current = await fs.readFile(sourcesFile, 'utf8').catch(() => '');
  if (current !== `${JSON.stringify(sources, null, 2)}\n`) errors.push('SOURCES.json 与快照不一致，请运行 pnpm skills:extract');
  if (errors.length) throw Error(`SKILL_EXTRACT_STALE\n${errors.slice(0, 40).join('\n')}`);
  console.log(`技能快照一致：${expected.size} 个技能，${[...expected.values()].flat().length} 个文件，revision ${revision.slice(0, 12)}`);
  process.exit(0);
}

for (const [id, files] of expected) {
  await fs.mkdir(path.join(directory, id), { recursive: true });
  for (const name of files) {
    const target = path.join(directory, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, texts.get(name));
  }
}
for (const name of await listFiles(directory)) {
  const skill = name.split('/')[0];
  if (name === 'SOURCES.json' || name === 'selection.json' || name === 'catalog.json') continue;
  if (!expected.has(skill) || !expected.get(skill).includes(name)) await fs.rm(path.join(directory, name), { force: true });
}
for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
  if (!entry.isDirectory() || expected.has(entry.name)) continue;
  await fs.rm(path.join(directory, entry.name), { recursive: true, force: true });
}
await fs.writeFile(sourcesFile, `${JSON.stringify(sources, null, 2)}\n`);
console.log(`技能已同步：${expected.size} 个技能，${[...expected.values()].flat().length} 个文件，revision ${revision.slice(0, 12)}`);
