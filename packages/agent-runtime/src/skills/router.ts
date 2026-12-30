import { SKILL_CATALOG, type SkillCatalogEntry } from '@quallens/core';
import type { SkillState } from './store.js';

export interface SkillSelection {
  id: string; name: string; description: string; score: number; reasons: string[]; entry: string;
}
const ASCII = /^[a-z0-9_@./:-]+$/i;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hit(text: string, trigger: string): boolean {
  const value = trigger.trim().toLowerCase();
  if (!value) return false;
  if (!ASCII.test(value)) return text.includes(value);
  return new RegExp(`(^|[^a-z0-9_])${escape(value)}([^a-z0-9_]|$)`, 'i').test(text);
}
/** 纯本地路由：显式 /skill 强制优先；否则按触发词和领域信号打分，最多注入 2 个技能。 */
export function routeSkills(prompt: string, state: SkillState, catalog: readonly SkillCatalogEntry[] = SKILL_CATALOG): SkillSelection[] {
  if (state.mode === 'off' || !prompt.trim()) return [];
  const forced = /^\s*\/skill(?::|\s+)([a-z0-9-]{1,128})(?=\s|$)/i.exec(prompt)?.[1]?.toLowerCase();
  const allow = state.mode === 'manual' ? new Set(state.enabled) : null;
  const deny = new Set(state.disabled);
  const eligible = catalog.filter(skill => !deny.has(skill.id) && (state.mode !== 'manual' || allow!.has(skill.id)));
  if (forced) {
    const selected = eligible.find(skill => skill.id === forced);
    return selected ? [{ id: selected.id, name: selected.name, description: selected.description,
      score: 100, reasons: ['explicit'], entry: selected.entry }] : [];
  }
  const text = prompt.toLowerCase().replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|“[^”]*”|"[^"\n]*"|「[^」]*」/g, ' ')
    .replace(/\/skill(?::|\s+)[a-z0-9-]+/g, ' ')
    .split(/[，,。；;！!？?\n]|\.(?=\s|$)/).map(clause => clause.split(/不要|不用|无需|避免|忽略|不必|\b(?:do not|don't|without|skip|ignore)\b/i)[0]).join(' ');
  const crashSignal = /\b(?:cppcrash|jscrash|appfreeze|fd|heap|oom|sigsegv|sigabrt|error message|stacktrace)\b/i.test(text) ||
    /(?:错误码|error\s*code)\s*[:：]?\s*\d+/i.test(text);
  const etsSignal = /\.ets\b/i.test(text);
  // 更长的触发词更具体：'废弃接口' 应压过泛化的 '废弃'，避免具体意图被通用词挤掉。
  const weight = (trigger: string) => 4 + Math.min(4, Math.floor([...trigger.trim()].length / 4));
  const scored = eligible.map(skill => {
    const reasons: string[] = [];
    let score = 0;
    for (const trigger of skill.triggers) if (hit(text, trigger)) { score += weight(trigger); reasons.push(`trigger:${trigger}`); }
    if (etsSignal && skill.category === 'arkts') { score += 2; reasons.push('signal:.ets'); }
    if (crashSignal && (skill.category === 'crash' || skill.category === 'api')) { score += 2; reasons.push('signal:diagnostic'); }
    return { id: skill.id, name: skill.name, description: skill.description, score, reasons: reasons.slice(0, 6), entry: skill.entry };
  }).filter(skill => skill.score >= 4).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, 2);
}
