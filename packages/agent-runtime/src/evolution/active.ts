import { stableHash, CORE_VERSION, type TextSnapshot } from '@quallens/contracts';
import { ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import { memoryEnvironment } from '../memory/environment.js';
import { contextMetadata, contextReasons } from '../memory/metadata.js';
import { EvolutionStore } from './store.js';
import type { Candidate } from './types.js';
import { candidateSource } from './source.js';
import { matchContext, queryIdentity, type MemoryQuery } from '../memory/relevance.js';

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
export async function evolutionMemory(root: string, config: ProjectAgentConfig, snapshots: TextSnapshot[], query?: MemoryQuery) {
  const active = await activeCandidates(root, config, snapshots);
  const matches = active.candidates.map(c => ({ id: c.id,
    ...matchContext(query, `${c.name}\n${c.trigger}`, Object.keys(c.source.sourceHashes)), selected: false,
    reason: '' })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const chosen = matches.filter(m => m.score > 0);
  for (const match of matches) {
    match.selected = chosen.includes(match);
    match.reason = match.selected ? 'matched' : 'unrelated';
  }
  const selected = chosen.map(m => active.candidates.find(c => c.id === m.id)!);
  const candidates = selected.map(c => ({ id: c.id, version: c.version, kind: c.kind,
    sourceRunId: c.source.runId, sourceHash: c.source.reportHash }));
  return { text: selected.filter(c => c.kind === 'memory').map(candidateText).join('\n\n'),
    blocks: selected.map(c => ({ id: c.id, text: candidateText(c) })),
    snapshot: { revision: active.revision, enabled: active.enabled, unavailable: active.unavailable === true, candidates,
      matches, queryHash: queryIdentity(query),
      identity: stableHash({ revision: active.revision, enabled: active.enabled, candidates }) } };
}
