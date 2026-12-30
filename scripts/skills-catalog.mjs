import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 由仓库内技能原文生成运行时目录 `catalog.json`。
 *
 * 元数据来自两处：`SKILL.md` 的 front-matter（name/description/keywords），
 * 以及人工维护的 `selection.json`（分类、能力入口、触发词、档位）。
 * 规则绑定从 `quality-rule-sources.ts` 反查，保证每条规则的技能依据可路由。
 */
const root = path.resolve(import.meta.dirname, '..');
const directory = path.join(root, 'packages/core/resources/skills');
const catalogFile = path.join(directory, 'catalog.json');
const ruleSourcesFile = path.join(root, 'packages/core/src/quality-rule-sources.ts');
const check = process.argv.includes('--check');

const unquote = value => {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"'))
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'"))
    return trimmed.slice(1, -1).replace(/''/g, "'");
  return trimmed;
};

/** 只解析技能 front-matter 实际用到的 YAML 子集：标量、折叠块与关键词列表。 */
export function frontMatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/), result = { keywords: [] };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^\s/.test(line)) continue;
    if (/^keywords:\s*$/.test(line)) {
      for (index++; index < lines.length && /^\s+-\s+/.test(lines[index]); index++)
        result.keywords.push(unquote(lines[index].replace(/^\s+-\s+/, '')));
      index--;
      continue;
    }
    const scalar = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!scalar) continue;
    const [, key, value] = scalar;
    if (/^[>|][+-]?$/.test(value.trim())) {
      const folded = [];
      for (index++; index < lines.length && (/^\s+\S/.test(lines[index]) || !lines[index].trim()); index++)
        folded.push(lines[index].trim());
      index--;
      result[key] = folded.join(value.trim().startsWith('|') ? '\n' : ' ').trim();
    } else result[key] = unquote(value);
  }
  return result;
}

const selection = JSON.parse(await fs.readFile(path.join(directory, 'selection.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(directory, 'SOURCES.json'), 'utf8'));
const ruleText = await fs.readFile(ruleSourcesFile, 'utf8');
const ruleIds = new Map();
for (const match of ruleText.matchAll(/'([A-Z][A-Z0-9-]+)':\s*\{\s*skill:\s*'([a-z0-9-]+)'/g)) {
  const list = ruleIds.get(match[2]) ?? [];
  list.push(match[1]);
  ruleIds.set(match[2], list);
}

const skills = [];
for (const entry of [...selection.skills].sort((a, b) => a.id.localeCompare(b.id))) {
  const skill = sources.skills[entry.id];
  if (!skill) throw Error(`SKILL_SOURCE_MISSING: ${entry.id}`);
  const text = await fs.readFile(path.join(directory, entry.id, 'SKILL.md'), 'utf8');
  const meta = frontMatter(text);
  if (meta.name !== entry.id) throw Error(`SKILL_NAME_MISMATCH: ${entry.id} → ${meta.name ?? '(missing)'}`);
  if (typeof meta.description !== 'string' || meta.description.trim().length < 20) throw Error(`SKILL_DESCRIPTION: ${entry.id}`);
  const full = meta.description.trim().replace(/\s+/g, ' ');
  const description = full.length <= 300 ? full : `${full.slice(0, 297).replace(/[\s,，;；:：、-]+$/, '')}…`;
  const files = Object.keys(skill.files).sort();
  if (!files.includes('SKILL.md')) throw Error(`SKILL_ENTRY_MISSING: ${entry.id}`);
  const keywords = (meta.keywords ?? []).filter(item => typeof item === 'string' && item.trim()).slice(0, 16);
  const triggers = [...new Set([...entry.triggers.map(item => item.trim().toLowerCase()), ...keywords.map(item => item.toLowerCase())])];
  if (triggers.length > 24) throw Error(`SKILL_TRIGGERS: ${entry.id} has ${triggers.length}`);
  skills.push({
    id: entry.id, name: meta.name, description, category: entry.category,
    capability: entry.capability, tier: entry.tier, entry: 'SKILL.md', triggers, files,
    ruleIds: [...new Set(ruleIds.get(entry.id) ?? [])].sort()
  });
}

const { communityReview, ...sourceReview } = selection.linkReview;
const catalog = { schemaVersion: 'quallens.skills-catalog/1.0', sourceRevision: sources.revision, communityReview, sourceReview, skills };
const next = `${JSON.stringify(catalog, null, 2)}\n`;
if (check) {
  const current = await fs.readFile(catalogFile, 'utf8').catch(() => '');
  if (current !== next) throw Error('SKILL_CATALOG_STALE: 运行 pnpm skill:pack 更新 catalog.json');
  console.log(`技能目录一致：${skills.length} 个技能，${skills.reduce((sum, skill) => sum + skill.files.length, 0)} 个文件，` +
    `${skills.reduce((sum, skill) => sum + skill.ruleIds.length, 0)} 条规则绑定`);
  process.exit(0);
}
await fs.writeFile(catalogFile, next);
console.log(`技能目录已生成：${skills.length} 个技能，${skills.reduce((sum, skill) => sum + skill.files.length, 0)} 个文件，` +
  `${skills.reduce((sum, skill) => sum + skill.ruleIds.length, 0)} 条规则绑定`);
