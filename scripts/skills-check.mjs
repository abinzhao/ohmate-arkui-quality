import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

/**
 * 仓库内技能资产的完整性检查。
 *
 * 覆盖：入选清单与目录一致、文件与快照 hash 一致、front-matter 可用、
 * 规则依据可解析且 hash 匹配、技能内相对链接有效（上游已知死链显式登记）。
 */
const root = path.resolve(import.meta.dirname, '..');
const directory = path.join(root, 'packages/core/resources/skills');
const sourceFiles = [path.join(root, 'packages/core/src/quality-rule-sources.ts'),
  path.join(root, 'packages/core/src/test-guidance.ts')];
const hash = data => createHash('sha256').update(data).digest('hex');

const selection = JSON.parse(await fs.readFile(path.join(directory, 'selection.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(directory, 'SOURCES.json'), 'utf8'));
const catalog = JSON.parse(await fs.readFile(path.join(directory, 'catalog.json'), 'utf8'));
const sourceTexts = await Promise.all(sourceFiles.map(file => fs.readFile(file, 'utf8')));
const errors = [];
const known = new Set(selection.knownDanglingLinks ?? []);
const seenDangling = new Set();
const review = selection.linkReview;
const { communityReview, ...sourceReview } = review ?? {};

if (catalog.schemaVersion !== 'quallens.skills-catalog/1.0' || sources.schemaVersion !== 'quallens.skills-sources/1.0')
  errors.push('schema 版本不匹配');
if (catalog.sourceRevision !== sources.revision) errors.push('catalog 与 SOURCES 的 revision 不一致');

if (JSON.stringify(catalog.communityReview) !== JSON.stringify(communityReview))
  errors.push('社区来源对照尚未生成到离线目录');
for (const item of communityReview?.decisions ?? []) {
  if (item.localSkill && !catalog.skills.some(skill => skill.id === item.localSkill)) errors.push('社区对照技能不存在');
  if (![item.target, item.decision, item.license, item.positive, item.negative].every(x => typeof x === 'string' && x.trim()))
    errors.push('社区对照缺少适用范围、许可、决策或正反例');
}
const selected = new Map(selection.skills.map(skill => [skill.id, skill]));
const catalogued = new Map(catalog.skills.map(skill => [skill.id, skill]));
for (const id of selected.keys()) if (!catalogued.has(id)) errors.push(`目录缺少技能：${id}`);
for (const id of catalogued.keys()) if (!selected.has(id)) errors.push(`目录包含未入选技能：${id}`);

async function listFiles(dir, prefix = '') {
  const result = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...await listFiles(path.join(dir, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}
const onDisk = (await listFiles(directory)).filter(name =>
  !['SOURCES.json', 'selection.json', 'catalog.json'].includes(name));

for (const [id, skill] of catalogued) {
  const entry = selected.get(id);
  if (entry.tier !== skill.tier || entry.category !== skill.category || entry.capability !== skill.capability)
    errors.push(`元数据与入选清单不一致：${id}`);
  if (skill.entry !== 'SKILL.md' || !skill.files.includes('SKILL.md')) errors.push(`入口无效：${id}`);
  if (skill.triggers.length === 0 || skill.triggers.length > 24 || new Set(skill.triggers).size !== skill.triggers.length)
    errors.push(`触发词无效：${id}`);
  if (!skill.description || skill.description.length > 320) errors.push(`描述无效：${id}`);
  const expected = sources.skills[id]?.files ?? {};
  const files = Object.keys(expected).sort();
  if (JSON.stringify(files) !== JSON.stringify([...skill.files].sort())) errors.push(`文件清单漂移：${id}`);
  for (const name of files) {
    const file = path.join(directory, id, name);
    const bytes = await fs.readFile(file).catch(() => undefined);
    if (bytes === undefined) { errors.push(`缺少文件：${id}/${name}`); continue; }
    if (hash(bytes) !== expected[name]) errors.push(`内容漂移：${id}/${name}`);
  }
  const text = await fs.readFile(path.join(directory, id, 'SKILL.md'), 'utf8').catch(() => '');
  const name = /^name:\s*"?([^"\n]+)"?\s*$/m.exec(text.split('\n---')[0])?.[1]?.trim();
  if (name !== id) errors.push(`front-matter name 不匹配：${id} → ${name ?? '(missing)'}`);
}
for (const name of onDisk) {
  const id = name.split('/')[0];
  if (!catalogued.has(id) || !catalogued.get(id).files.includes(name.slice(id.length + 1)))
    errors.push(`多余文件：${name}`);
}

let bound = 0;
for (const text of sourceTexts)
  for (const match of text.matchAll(/'([A-Z][A-Z0-9-]+)':\s*\{\s*skill:\s*'([a-z0-9-]+)',\s*path:\s*'([^']+)',\s*section:\s*'[^']*',\s*hash:\s*'([a-f0-9]{64})'/g)) {
    const [, ruleId, id, relative, expected] = match;
    bound++;
    if (!catalogued.has(id)) { errors.push(`依据 ${ruleId} 引用了未融合技能 ${id}`); continue; }
    const bytes = await fs.readFile(path.join(directory, id, relative)).catch(() => undefined);
    if (bytes === undefined) { errors.push(`依据 ${ruleId} 的文件缺失：${id}/${relative}`); continue; }
    if (hash(bytes) !== expected) errors.push(`依据 ${ruleId} 的 hash 不匹配：${id}/${relative}`);
  }

for (const name of onDisk.filter(file => file.endsWith('.md'))) {
  const text = await fs.readFile(path.join(directory, name), 'utf8');
  for (const match of text.matchAll(/!?\[[^\]\n]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/') || target.startsWith('<')) continue;
    const local = path.posix.normalize(path.posix.join(path.posix.dirname(name), decodeURIComponent(target)));
    if (onDisk.includes(local)) continue;
    const key = `${name} -> ${target}`;
    seenDangling.add(key);
    if (!known.has(key)) errors.push(`技能内链接失效：${key}`);
  }
}
for (const key of known) if (!seenDangling.has(key)) errors.push(`登记的死链已消失，请更新 selection.json：${key}`);
if (JSON.stringify(catalog.sourceReview) !== JSON.stringify(sourceReview)) errors.push('来源链接处置尚未同步到发行目录');
if (review?.teamRules?.classification !== 'procedure' || review.teamRules.detector !== null || review.teamRules.countsAsAutomatic !== false)
  errors.push('团队人工规则分类与自动检测边界不符');
if (review?.revision !== sources.revision || !/^\d{4}-\d\d-\d\d$/.test(review?.reviewedOn ?? '') || !review?.scope)
  errors.push('技能快照已变化或缺少适用范围、复核日期，请复核所有断链处置');
for (const key of new Set([...known, ...Object.keys(review?.dispositions ?? {})])) {
  const row = review?.dispositions?.[key];
  if (!known.has(key) || !row?.reason || !(row.status === 'retired' && !row.replacement ||
    row.status === 'alternative' && onDisk.includes(row.replacement))) errors.push('断链处置缺失或替代文件不可用：' + key);
  if (row?.conflict !== undefined) {
    const [file, reference] = key.split(' -> ');
    const original = path.posix.join(path.posix.dirname(file), reference ?? '');
    if (row.conflict !== 'path-case' || row.status !== 'alternative' || original === row.replacement ||
      original.toLowerCase() !== row.replacement?.toLowerCase()) errors.push('来源路径大小写冲突与实际替代路径不符：' + key);
  }
}

if (errors.length) throw Error(`SKILL_CHECK\n${[...new Set(errors)].slice(0, 40).join('\n')}`);
if (process.argv.includes('--validity')) console.log(JSON.stringify({ reviewedOn: review.reviewedOn, source: sources.source,
  revision: review.revision, scope: review.scope, links: review.dispositions,
  teamRules: review.teamRules }, null, 2));
else console.log(`技能检查通过：${catalogued.size} 个技能，${onDisk.length} 个文件，` +
  `${catalog.skills.reduce((sum, skill) => sum + skill.ruleIds.length, 0)} 条规则绑定，${bound} 条技能依据，${known.size} 条上游已知死链`);
