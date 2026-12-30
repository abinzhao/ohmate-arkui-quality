import { SKILL_CATALOG, SKILL_SOURCE_REVISION, COMMUNITY_SKILL_REVIEW } from '@quallens/core';
import { SkillStore } from '@quallens/agent-runtime';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, type CliResult } from './io.js';

/** 运行时技能开关；只改本机 skills.json，不修改技能正文或工具权限。 */
export async function skillsCommand(command: Command, host: CliHost): Promise<CliResult> {
  const store = new SkillStore(host.root), state = await store.read();
  if (command.name === 'skills list') {
    const allow = state.mode === 'manual' ? new Set(state.enabled) : null, deny = new Set(state.disabled);
    return outcome({ state, sourceRevision: SKILL_SOURCE_REVISION, communityReview: COMMUNITY_SKILL_REVIEW, skills: SKILL_CATALOG.map(skill => ({ id: skill.id, name: skill.name,
      category: skill.category, capability: skill.capability, tier: skill.tier, ruleIds: skill.ruleIds,
      description: skill.description,
      enabled: state.mode !== 'off' && !deny.has(skill.id) && (state.mode !== 'manual' || allow!.has(skill.id)) })) });
  }
  const value = command.args[0];
  if (command.name === 'skills mode') {
    if (!['auto', 'manual', 'off'].includes(String(value))) throw Error('CLI_ARGUMENT: 模式必须是 auto、manual 或 off');
    return outcome({ state: await store.update(state.revision, { ...state, mode: value }) });
  }
  if (command.name === 'skills enable' || command.name === 'skills disable') {
    if (!SKILL_CATALOG.some(skill => skill.id === value)) throw Error('CLI_ARGUMENT: 未知技能 ID');
    const enabled = new Set(state.enabled), disabled = new Set(state.disabled);
    if (command.name === 'skills enable') { disabled.delete(value); if (state.mode === 'manual') enabled.add(value); }
    else { disabled.add(value); enabled.delete(value); }
    return outcome({ state: await store.update(state.revision, { ...state, enabled: [...enabled], disabled: [...disabled] }) });
  }
  throw Error('CLI_ARGUMENT: 未知 skills 命令');
}
