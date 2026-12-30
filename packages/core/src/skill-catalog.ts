import catalog from '../resources/skills/catalog.json' with { type: 'json' };

/**
 * 运行时技能目录：只描述“何时该用哪个技能”，正文来自仓库内 `resources/skills`。
 *
 * 目录由 `pnpm skill:pack` 从技能原文与 `selection.json` 生成，
 * 规则依据由 `quality-rule-sources.ts` 反查；这里不读取外部技能目录，
 * 也不把技能声明为工具权限。
 */
export type SkillCategory = 'arkts' | 'ui' | 'performance' | 'crash' | 'api' |
  'architecture' | 'config' | 'security' | 'device' | 'data';
export type SkillCapability = 'scan' | 'crash' | 'deep' | 'govern' | 'design' | 'appgallery' | 'docs' | 'agent';
export type SkillTier = 'A' | 'B' | 'C';

export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  category: SkillCategory;
  /** 该技能主要支撑的产品入口；用于工作台分组与文档，不参与权限判定。 */
  capability: SkillCapability;
  tier: SkillTier;
  triggers: readonly string[];
  /** 相对技能目录的入口文件；技能内路径为 `<id>/<file>`。 */
  entry: string;
  files: readonly string[];
  /** 以该技能为依据的静态/治理规则 ID。 */
  ruleIds: readonly string[];
}

interface RawCatalog {
  schemaVersion: string;
  sourceRevision: string;
  skills: SkillCatalogEntry[];
}

const raw = catalog as RawCatalog;
if (raw?.schemaVersion !== 'quallens.skills-catalog/1.0' || !Array.isArray(raw.skills) || !raw.skills.length)
  throw Error('SKILL_CATALOG_SCHEMA');
for (const skill of raw.skills)
  if (!skill.id || !skill.name || !skill.entry || !Array.isArray(skill.triggers) || !Array.isArray(skill.files))
    throw Error(`SKILL_CATALOG_ENTRY: ${skill.id ?? '(missing)'}`);

/** 目录与技能原文来自同一快照；运行时只读，不写回。 */
export const SKILL_CATALOG: readonly SkillCatalogEntry[] = Object.freeze(raw.skills.map(skill => Object.freeze({
  id: skill.id, name: skill.name, description: skill.description, category: skill.category,
  capability: skill.capability, tier: skill.tier, triggers: Object.freeze([...skill.triggers]),
  entry: skill.entry, files: Object.freeze([...skill.files]), ruleIds: Object.freeze([...skill.ruleIds])
})));

export const COMMUNITY_SKILL_REVIEW = catalog.communityReview;
/** 生成目录所依据的知识快照 hash；用于把报告与技能版本绑定。 */
export const SKILL_SOURCE_REVISION: string = raw.sourceRevision;
export const SKILL_PROVENANCE = { sourceRevision: SKILL_SOURCE_REVISION, communityReview: COMMUNITY_SKILL_REVIEW,
  sourceReview: catalog.sourceReview };

export function skillById(id: string): SkillCatalogEntry | undefined {
  return SKILL_CATALOG.find(skill => skill.id === id);
}
