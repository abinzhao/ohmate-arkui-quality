import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@ohmate/contracts';
import { ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import { memoryEnvironment } from '../memory/environment.js';
import { contextMetadata, contextReasons } from '../memory/metadata.js';
import type { SkillSource } from '../skills/library.js';
import { EvolutionStore } from './store.js';
import type { Candidate } from './types.js';
import { candidateSource } from './source.js';

export async function activeCandidates(root: string, config?: ProjectAgentConfig, snapshots: TextSnapshot[] = []) {
  const state = await new EvolutionStore(root).read().catch(() => null);
  if (!state) return { revision: -1, enabled: false, candidates: [], unavailable: true };
  const accepted = config ?? await new ConfigStore(root).read();
  const candidates: Candidate[] = [];
  if (state.enabled) for (const c of state.candidates.filter(c => c.status === 'active')) {
    const environment = await memoryEnvironment(root, accepted, Object.keys(c.source.sourceHashes), snapshots);
    const metadata = contextMetadata({ text: c.text, enabled: true }, c.environment, 'candidate');
    const origin = await candidateSource(root, c.source.threadId, c.source.turnId).catch(() => null);
    if (origin && stableHash(origin.source) === stableHash(c.source) &&
      !contextReasons({ text: c.text, enabled: true, metadata }, environment).length &&
      c.replay?.status === 'passed' && c.replay.runtimeVersion === CORE_VERSION) candidates.push(c);
  }
  return { revision: state.revision, enabled: state.enabled, candidates };
}
export function candidateText(c: Candidate): string {
  return `用户确认的候选（不是确定性事实） · ${c.name} · v${c.version}\n适用：${c.trigger}\n${c.text}`;
}
export function candidateSkill(c: Candidate): SkillSource {
  const text = candidateText(c), entry = 'SKILL.md';
  return { scope: 'project', enabled: true, descriptors: [{ id: `learned-${c.family.slice(0, 24)}`, name: c.name,
    version: `${c.version}.0.0`, description: c.trigger, source: `evolution:${c.id}`, entry,
    contentHash: contentHash(text), references: [], requiredTools: c.requiredTools, compatibility: { runtime: CORE_VERSION } }],
  read: async file => { if (file !== entry) throw Error('SKILL_REFERENCE'); return text; } };
}
export async function evolutionMemory(root: string, config: ProjectAgentConfig, snapshots: TextSnapshot[]) {
  const active = await activeCandidates(root, config, snapshots);
  const candidates = active.candidates.map(c => ({ id: c.id, version: c.version, kind: c.kind,
    sourceRunId: c.source.runId, sourceHash: c.source.reportHash }));
  return { text: active.candidates.filter(c => c.kind === 'memory').map(candidateText).join('\n\n'),
    snapshot: { revision: active.revision, enabled: active.enabled, unavailable: active.unavailable === true, candidates,
      identity: stableHash({ revision: active.revision, enabled: active.enabled, candidates }) } };
}
