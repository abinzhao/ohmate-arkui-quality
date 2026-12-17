import { contentHash, type ArtifactReference } from '@quallens/contracts';
import type { EvidenceLedger } from '../context/evidence.js';
import type { PreparedInput } from './input.js';
import { limited } from '../context/bounds.js';

export interface SessionStateFact {
  id: string; tool: string; status: string; summary: string; observationHash: string;
  artifacts?: ArtifactReference[];
}
export interface SessionStateEvidence { id: string; source: string; contentHash: string }
export interface SessionState {
  schemaVersion: 'quallens.session-state/1';
  goal: { text: string; hash: string };
  constraints: string[];
  facts: SessionStateFact[];
  evidence: SessionStateEvidence[];
  openItems: string[];
  status: string;
  updatedAt: string;
}

/** 从已启用开发约定/参考记忆中提取有界约束；只做结构化展示，不提升为权限。 */
export function extractConstraints(input: Pick<PreparedInput, 'userContext'>): string[] {
  const text = [input.userContext.rules ?? '', input.userContext.memory ?? ''].filter(Boolean).join('\n');
  if (!text) return [];
  const lines = text.split(/\r?\n/).map(line => line.replace(/^[\s>*#\-+\d.、）)]+/, '').trim()).filter(Boolean);
  const matched = lines.filter(line => /必须|禁止|不得|不要|不能|务必|要求|约束|must|never|avoid|require|do not/i.test(line));
  return [...new Set((matched.length ? matched : lines).slice(0, 8))].map(line => limited(line, 160)).filter(Boolean);
}

export function buildSessionState(input: PreparedInput, ledger: EvidenceLedger,
  options: { status?: string; missing?: string[] } = {}): SessionState {
  const facts: SessionStateFact[] = ledger.steps.slice(-16).map(step => ({
    id: step.id, tool: step.tool, status: step.status,
    summary: limited(step.observation, 240), observationHash: contentHash(step.observation),
    ...(step.artifacts.length ? { artifacts: step.artifacts.slice(0, 4) } : {})
  }));
  const evidence: SessionStateEvidence[] = ledger.evidence.slice(-32).map(item => ({
    id: item.id, source: item.source, contentHash: item.contentHash
  }));
  const openItems = [...new Set([...(options.missing ?? []), ...ledger.missing])]
    .slice(0, 20).map(item => limited(item, 200));
  return {
    schemaVersion: 'quallens.session-state/1',
    goal: { text: limited(input.prompt, 1600), hash: contentHash(input.prompt) },
    constraints: extractConstraints(input),
    facts,
    evidence,
    openItems,
    status: options.status ?? 'running',
    updatedAt: new Date().toISOString()
  };
}

/** 压缩后仍可放回提示或检查点的紧凑状态文本；不包含原始凭据或隐藏推理。 */
export function renderSessionState(state: SessionState): string {
  const lines = [
    `目标：${state.goal.text}（hash ${state.goal.hash.slice(0, 12)}）`,
    `约束：${state.constraints.length ? state.constraints.join('；') : '无'}`,
    `事实：${state.facts.map(fact => `${fact.id} ${fact.tool} ${fact.status}`).join('，') || '无'}`,
    `证据：${state.evidence.map(item => `${item.id}@${item.contentHash.slice(0, 12)}`).join('，') || '无'}`,
    `未决项：${state.openItems.join('；') || '无'}`
  ];
  return lines.join('\n');
}
