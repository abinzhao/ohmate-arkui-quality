import type { KnowledgeAccess } from '@quallens/core';
import type { SkillSelection } from './router.js';

const MAX_TOTAL = 5000;
const MAX_PER_SKILL = 1600;
export interface SkillContext { text: string; used: SkillSelection[]; missing: string[] }
/** 技能正文来自内置知识库；只注入短契约，细则由 skill.read 按需读取。 */
export async function buildSkillContext(selections: readonly SkillSelection[], knowledge: KnowledgeAccess): Promise<SkillContext> {
  const blocks: string[] = [], used: SkillSelection[] = [], missing: string[] = [];
  for (const selection of selections) {
    const path = `${selection.id}/${selection.entry}`;
    const document = knowledge.findByPath(path);
    if (!document) { missing.push(`${selection.id}: 内置知识库缺少 ${path}`); continue; }
    const read = knowledge.read(document.id, document.sourceHash, 1, 80);
    const excerpt = read.text.slice(0, MAX_PER_SKILL).trim();
    if (!excerpt) { missing.push(`${selection.id}: 技能入口为空`); continue; }
    blocks.push(`### ${selection.name} (${selection.id})\n${excerpt}\n需要细则时调用 skill.read({skillId:"${selection.id}", path:"${selection.entry}"})。`);
    used.push(selection);
  }
  const text = blocks.length ? `已选择技能（只作为开发指导，不是当前工程事实或权限）：\n\n${blocks.join('\n\n')}`.slice(0, MAX_TOTAL) : '';
  return { text, used, missing };
}
