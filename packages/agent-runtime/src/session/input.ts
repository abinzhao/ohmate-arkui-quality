import fs from 'node:fs/promises';
import { contentHash, type TextSnapshot } from '@ohmate/contracts';
import type { AgentMessage } from '../providers/decision.js';
import { sourcePath } from '../tools/source.js';
import { AGENT_BUDGET, boundedString } from '../context/bounds.js';
import type { MemorySnapshot } from '../memory/project.js';

export interface AgentInput {
  projectRoot: string; prompt: string; history?: AgentMessage[]; snapshots?: TextSnapshot[];
  userContext?: { memory?: string; rules?: string }; product?: string;
  selectedSkills?: string[];
  memorySnapshot?: MemorySnapshot;
}
export interface PreparedInput extends AgentInput {
  history: AgentMessage[]; snapshots: TextSnapshot[]; userContext: { memory?: string; rules?: string };
}
/** 在首个异步边界之前复制输入，避免宿主后续编辑改变已经接受的 Turn。 */
export async function prepareInput(input: AgentInput): Promise<PreparedInput> {
  const accepted: PreparedInput = structuredClone({ ...input, history: input.history ?? [],
    snapshots: input.snapshots ?? [], userContext: input.userContext ?? {} });
  boundedString(accepted.prompt, 'prompt', 16000);
  boundedString(accepted.projectRoot, 'projectRoot', 4096);
  const { history, snapshots, userContext } = accepted;
  if (!Array.isArray(history) || history.length > AGENT_BUDGET.history || history.some(m =>
    !m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || m.content.length > 8000) ||
    JSON.stringify(history).length > 32000) throw Error('HISTORY_LIMIT');
  if (!Array.isArray(snapshots) || snapshots.length > 64 || JSON.stringify(snapshots).length > 4 * 1024 * 1024)
    throw Error('SNAPSHOT_LIMIT');
  const seen = new Set<string>();
  for (const s of snapshots) {
    if (!s || typeof s.text !== 'string' || contentHash(s.text) !== s.contentHash || seen.has(s.file) ||
      !['string', 'number'].includes(typeof s.revision)) throw Error('SNAPSHOT_IDENTITY');
    sourcePath(s.file); seen.add(s.file);
  }
  if (!userContext || typeof userContext !== 'object' || Array.isArray(userContext) ||
    Object.entries(userContext).some(([key, value]) => !['memory', 'rules'].includes(key) || typeof value !== 'string' ||
      Buffer.byteLength(value) > 16384)) throw Error('CONTEXT_LIMIT');
  if (accepted.product !== undefined) boundedString(accepted.product, 'product', 200);
  if (accepted.selectedSkills !== undefined && (!Array.isArray(accepted.selectedSkills) || accepted.selectedSkills.length > 8 ||
    accepted.selectedSkills.some(key => typeof key !== 'string' || !key || key.length > 128))) throw Error('SKILL_SELECTION');
  accepted.projectRoot = await fs.realpath(accepted.projectRoot);
  return accepted;
}
