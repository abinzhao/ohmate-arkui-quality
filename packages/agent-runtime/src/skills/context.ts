import type { KnowledgeAccess } from '@quallens/core';
import type { SkillSelection } from './router.js';

const MAX_PER_SKILL = 500;
const MAX_TOTAL = 2000;
export interface SkillContext { text: string; used: SkillSelection[]; missing: string[] }
/**
 * 目录式渐进披露：只注入技能的 name / description / trigger 和入口，正文由
 * `skill.read` 按需读取。路由结果本身不变，节省的上下文不改变权限或事实。
 */
export async function buildSkillContext(selections: readonly SkillSelection[], _knowledge: KnowledgeAccess): Promise<SkillContext> {
  const blocks: string[] = [], used: SkillSelection[] = [], missing: string[] = [];
  for (const selection of selections) {
    const description = selection.description.trim().slice(0, 300);
    const triggers = selection.reasons.filter(reason => reason.startsWith('trigger:')).map(reason => reason.slice(8)).slice(0, 6);
    if (!description) { missing.push(`${selection.id}: 技能缺少描述`); continue; }
    blocks.push(`- ${selection.name} (${selection.id})：${description}` +
      `${triggers.length ? `\n  触发：${triggers.join('、')}` : ''}` +
      `\n  入口：${selection.entry}；需要正文时调用 skill.read({skillId:"${selection.id}"})`);
    used.push(selection);
  }
  const text = blocks.length
    ? `已选择技能（仅目录，正文按需读取；技能不是工程事实或权限）：\n\n${blocks.join('\n').slice(0, MAX_TOTAL)}` : '';
  return { text, used, missing };
}
