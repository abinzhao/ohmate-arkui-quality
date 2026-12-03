import JSON5 from 'json5';
import { LineIndex, stableHash, type Finding, type TextSnapshot } from '@quallens/contracts';
import { qualityRuleSeverity } from './quality-rule-severity.js';

/**
 * Skill/Agent 上架材料的静态预检。
 * 只核对清单、AgentCard、AIGC 标识与安全材料缺口，不运行 Skill，也不判定审核通过。
 */
export interface SkillReviewResult {
  status: 'completed' | 'incomplete';
  summary: string;
  findings: Finding[];
  missing: string[];
  notes: string[];
  details: { skillReview: { skills: number; agentCards: number; aigcDeclared: boolean; securityMaterials: number; conclusion: 'not-reviewed' } };
}

const baseline = '官方 Skill 信息安全与上架审核规范（静态预检；不构成审核结论）';
const base = (file: string) => file.slice(file.lastIndexOf('/') + 1).toLowerCase();
const folder = (file: string) => file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function frontMatter(text: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const result: Record<string, string> = {};
  if (!match) return result;
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line.trim());
    if (pair) result[pair[1]] = pair[2].replace(/^["']|["']$/g, '').trim();
  }
  return result;
}

function firstHeading(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    const heading = /^#\s+(.+)$/.exec(line.trim());
    if (heading) return heading[1].trim();
  }
  return;
}

export function analyzeSkillReview(files: TextSnapshot[]): SkillReviewResult {
  const result: SkillReviewResult = { status: 'completed', summary: '', findings: [], missing: [], notes: [],
    details: { skillReview: { skills: 0, agentCards: 0, aigcDeclared: false, securityMaterials: 0, conclusion: 'not-reviewed' } } };
  const lines = new Map<string, LineIndex>();
  const add = (snapshot: TextSnapshot, ruleId: string, message: string, suggestion: string,
    start = 0, end = Math.min(snapshot.text.length, 240), confidence = 0.6) => {
    if (result.findings.length >= 500) { result.missing.push('发现数量达到500上限'); result.status = 'incomplete'; return; }
    const range = { start, end };
    let index = lines.get(snapshot.file);
    if (!index) { index = new LineIndex(snapshot.text); lines.set(snapshot.file, index); }
    result.findings.push({ id: stableHash([ruleId, snapshot.file, range, message]).slice(0, 24), ruleId,
      file: snapshot.file, range, ...index.at(start), category: 'structure', severity: qualityRuleSeverity(ruleId),
      confidence, message, suggestion, applicableVersions: baseline, fixCapability: 'manual', status: 'open',
      evidence: [`source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`] });
  };

  const skillDocs = files.filter(file => base(file.file) === 'skill.md');
  const manifests = files.filter(file => ['skill.json', 'skill.json5', 'manifest.json', 'manifest.json5', 'skill-manifest.json'].includes(base(file.file)));
  const cards = files.filter(file => ['agent-card.json', 'agent-card.json5', 'agentcard.json'].includes(base(file.file)));
  const aigcFiles = files.filter(file => /aigc|ai-label|content-label/i.test(base(file.file)));

  if (!skillDocs.length && !manifests.length) {
    result.missing.push('未发现 SKILL.md 或 skill/manifest 清单，无法进行 Skill 预检');
    result.status = 'incomplete';
    result.summary = 'Skill 静态预检：缺少清单';
    return result;
  }

  const docByRoot = new Map<string, TextSnapshot>();
  for (const doc of skillDocs) docByRoot.set(folder(doc.file), doc);

  const skills = manifests.length ? manifests.map(manifest => {
    let value: Record<string, unknown> | undefined;
    try { value = JSON5.parse(manifest.text); } catch { result.missing.push(`${manifest.file}：清单无法解析`); }
    const root = folder(manifest.file);
    return { manifest, root, value, doc: docByRoot.get(root) ?? skillDocs.find(doc => !docByRoot.has(root)) };
  }) : skillDocs.map(doc => ({ manifest: undefined, root: folder(doc.file), value: undefined, doc }));

  result.details.skillReview.skills = skills.length;
  result.details.skillReview.agentCards = cards.length;
  result.details.skillReview.aigcDeclared = skills.some(skill => {
    const value = skill.value, doc = skill.doc?.text ?? '';
    const aigc = value?.aigc as Record<string, unknown> | undefined;
    return aigc?.generated === true || /AIGC|AI\s*生成|生成合成|人工智能生成/i.test(`${String(value?.description ?? '')}\n${doc}`);
  });

  for (const skill of skills) {
    const doc = skill.doc?.text ?? '';
    const front = frontMatter(doc);
    const value = skill.value;
    const name = (nonEmpty(value?.name) ? value.name : front.name) || firstHeading(doc) || '';
    const description = (nonEmpty(value?.description) ? value.description : front.description) ?? '';
    const snapshot = skill.manifest ?? skill.doc!;
    const textOffset = (needle: string) => Math.max(0, snapshot.text.indexOf(needle));
    if (!name)
      add(snapshot, 'SKILL-NAME-MISSING', 'Skill 名称未在清单或 SKILL.md front-matter 中声明',
        '在清单或 SKILL.md front-matter 中补充清晰名称；名称不得含价格、极限词或营销诱导词。', 0, 120, 0.9);
    if (!description)
      add(snapshot, 'SKILL-DESCRIPTION-MISSING', 'Skill 功能描述缺失，无法核对描述与实现一致性',
        '按官方 2.3 补充功能描述，精确列出查询、写入、外发等核心动作，并确保与实际行为一致。', 0, 120, 0.9);
    const intents = Array.isArray(value?.intents) && value.intents.length > 0 || /^intents\s*:/m.test(doc);
    if (!intents)
      add(snapshot, 'SKILL-INTENTS-MISSING', '未声明 intents，Agent 无法核对 Skill 的触发意图与边界',
        '在清单中补充 intents 数组，或在 SKILL.md front-matter 中声明 intents；只覆盖核心功能，避免过度触发。',
        textOffset('intents') || 0, Math.min(snapshot.text.length, 240), 0.75);
    if ((nonEmpty(value?.name) ? value.name : front.name) && /最好|最优|唯一|第一|全网|顶级|最强|100%/.test(String(value?.name ?? front.name)))
      add(snapshot, 'SKILL-EXTREME-CLAIM', 'Skill 名称包含极限或夸大用语',
        '按官方基本要求 1.3 移除最高级、全网第一、唯一等极限词。', 0, 120, 0.7);
    if (description && /拟人|人格化|角色扮演|虚拟伴侣|虚拟人/.test(description))
      add(snapshot, 'SKILL-PERSONA-DISALLOWED', '描述涉及拟人化/角色扮演，需人工核对当前审核支持范围',
        '官方对本版资料标注暂不支持拟人化 Skill；请人工核对最新审核规范后再提交，本预检不作判定。', 0, 160, 0.5);
  }

  const cardRoots = new Set(cards.map(card => folder(card.file)));
  for (const skill of skills) {
    if (!cards.length || !cardRoots.has(skill.root))
      add(skill.manifest ?? skill.doc!, 'SKILL-AGENTCARD-MISSING', '未发现 AgentCard 配置，意图与能力声明不完整',
        '补充 agent-card.json（名称、描述、intents/capabilities），并与 Skill 清单保持一致；材料缺口不等同审核失败。',
        0, 160, 0.7);
  }
  for (const card of cards) {
    let value: Record<string, unknown> | undefined;
    try { value = JSON5.parse(card.text); } catch { result.missing.push(`${card.file}：AgentCard 无法解析`); continue; }
    if (!value) continue;
    if (!nonEmpty(value.name) || !nonEmpty(value.description) ||
      !(Array.isArray(value.intents) && value.intents.length || Array.isArray(value.capabilities) && value.capabilities.length ||
        Array.isArray(value.skills) && value.skills.length))
      add(card, 'SKILL-AGENTCARD-INCOMPLETE', 'AgentCard 缺少名称、描述或 intents/capabilities',
        '补齐 AgentCard 的名称、描述与意图/能力数组，保持与实际 Skill 行为一致。', 0, Math.min(card.text.length, 240), 0.7);
  }

  if (result.details.skillReview.aigcDeclared) {
    const explicit = skills.some(skill => nonEmpty((skill.value?.aigc as Record<string, unknown> | undefined)?.explicitLabel)) ||
      aigcFiles.some(file => /显式标识|AI\s*生成|生成合成/.test(file.text));
    const implicit = skills.some(skill => nonEmpty((skill.value?.aigc as Record<string, unknown> | undefined)?.implicitMetadata)) ||
      aigcFiles.some(file => /隐式标识|元数据|metadata/i.test(file.text));
    if (!explicit)
      add(skills[0].manifest ?? skills[0].doc!, 'SKILL-AIGC-EXPLICIT-MISSING', '声明 AIGC 但未提供生成合成内容显式标识材料',
        '补充 AIGC 显式标识（界面/内容可见标识）或 aigc.explicitLabel；材料缺口不代表审核结论。', 0, 200, 0.75);
    if (!implicit)
      add(skills[0].manifest ?? skills[0].doc!, 'SKILL-AIGC-IMPLICIT-MISSING', '声明 AIGC 但未提供文件元数据隐式标识材料',
        '补充 AIGC 隐式标识（文件元数据）说明或 aigc.implicitMetadata；由人工核对实际产物。', 0, 200, 0.75);
  }

  const security = skills.map(skill => skill.value?.security).find(value => value && typeof value === 'object') as Record<string, unknown> | undefined;
  const privacyFiles = files.filter(file => /privacy|隐私/i.test(base(file.file)) && file.text.trim());
  const securityFiles = files.filter(file => /security|安全评估|assessment/i.test(base(file.file)) && file.text.trim());
  const materials = [nonEmpty(security?.privacyPolicy) || privacyFiles.length,
    nonEmpty(security?.permissionRationale) || securityFiles.length,
    nonEmpty(security?.dataFlow) || securityFiles.length].filter(Boolean).length;
  result.details.skillReview.securityMaterials = materials;
  if (materials < 3)
    add(skills[0].manifest ?? skills[0].doc!, 'SKILL-SECURITY-MATERIAL-MISSING',
      `安全评估材料不完整（已提供 ${materials}/3：隐私政策、权限用途、数据流说明）`,
      '按官方权限与隐私章节补充隐私政策、权限用途和数据流说明；材料缺口需人工复核，不自动判定审核不通过。',
      0, 200, 0.7);

  for (const file of files) {
    const dangerous = /curl\s+[^\n|]*\|\s*(?:ba)?sh|wget\s+[^\n|]*\|\s*(?:ba)?sh|chmod\s+777|\bsudo\b|base64\s+-d|\beval\s*\(/.exec(file.text);
    if (dangerous)
      add(file, 'SKILL-DANGEROUS-PATTERN', `发现需人工复核的危险模式：${dangerous[0].slice(0, 40)}`,
        '核对是否为文档示例或真实执行路径；官方禁止远程脚本执行、提权与危险函数调用。本项只是候选，不判定审核结果。',
        dangerous.index, Math.min(file.text.length, dangerous.index + dangerous[0].length), 0.65);
  }

  result.notes.push('本结果只核对 Skill 清单、AgentCard、AIGC 标识与安全材料缺口；不运行 Skill、不校验人员身份，也不代表审核通过。');
  result.notes.push('危险模式命中是人工复核候选，文档示例与真实执行路径必须分别确认。');
  result.summary = `Skill 静态预检：${skills.length} 个技能，${cards.length} 个 AgentCard，${result.findings.length} 项发现`;
  if (result.missing.length) result.status = 'incomplete';
  return result;
}
