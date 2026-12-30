import fs from 'node:fs/promises';
import { contentHash, type ModelImage, type TextSnapshot } from '@quallens/contracts';
import { explicitSinglePageRequest, readUiDesignRevision, validateUiDesignOptions, type UiDesignOptions, type UiDesignPageSpec } from '@quallens/core';
import type { AgentMessage } from '../providers/decision.js';
import { sourcePath } from '../tools/source.js';
import { AGENT_BUDGET, boundedString } from '../context/bounds.js';
import type { MemorySnapshot } from '../memory/project.js';
import { PROMPT_TASKS, type PromptTask } from '../prompts/registry.js';

export interface AgentDesignMode {
  options: UiDesignOptions;
  pageType?: string;
  parentDesignId?: string;
  targetPageId?: string;
}

export interface AgentKnowledgeHit {
  id: string; source: string; heading: string; sourceHash: string; excerpt: string;
}
export interface AgentSkillSelection { id: string; name: string; score: number; reasons: string[] }
export interface AgentInput {
  projectRoot: string; prompt: string; history?: AgentMessage[]; snapshots?: TextSnapshot[]; images?: ModelImage[];
  conversationId?: string;
  userContext?: { memory?: string; rules?: string }; product?: string;
  memorySnapshot?: MemorySnapshot;
  /** 可选任务 profile；不提供时由 Prompt Registry 按输入推断。 */
  taskProfile?: PromptTask;
  design?: AgentDesignMode;
  /** Runtime-derived context; callers must not use these fields to grant permissions. */
  skillContext?: string; skillSelections?: AgentSkillSelection[];
  knowledgeContext?: { reason: string; hits: AgentKnowledgeHit[]; budget?: { omitted: number; clipped: number; duplicates: number } };
}
export interface PreparedInput extends AgentInput {
  history: AgentMessage[]; snapshots: TextSnapshot[]; userContext: { memory?: string; rules?: string };
  contextTokens?: number;
  designRevisionPage?: UiDesignPageSpec;
}
/** 在首个异步边界之前复制输入，避免宿主后续编辑改变已经接受的 Turn。 */
export async function prepareInput(input: AgentInput): Promise<PreparedInput> {
  const accepted: PreparedInput = structuredClone({ ...input, history: input.history ?? [],
    snapshots: input.snapshots ?? [], userContext: input.userContext ?? {} });
  delete accepted.designRevisionPage;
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
  if (accepted.taskProfile !== undefined && !PROMPT_TASKS.includes(accepted.taskProfile)) throw Error('PROMPT_TASK');
  if (accepted.images !== undefined) {
    if (!Array.isArray(accepted.images) || accepted.images.length > 2) throw Error('IMAGE_LIMIT');
    let total = 0;
    for (const image of accepted.images) {
      if (!image || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mediaType) ||
        typeof image.base64 !== 'string' || !image.base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.base64) ||
        image.base64.length > 4 * 1024 * 1024) throw Error('IMAGE_FORMAT');
      if (image.name !== undefined && (typeof image.name !== 'string' || image.name.length > 200)) throw Error('IMAGE_NAME');
      total += image.base64.length;
      if (total > 5 * 1024 * 1024) throw Error('IMAGE_LIMIT');
    }
  }
  if (accepted.design !== undefined) {
    if (!accepted.design || typeof accepted.design !== 'object' || Array.isArray(accepted.design)) throw Error('DESIGN_MODE');
    accepted.design.options = validateUiDesignOptions(accepted.design.options);
    if (accepted.design.options.scope === 'auto' && !accepted.design.targetPageId && explicitSinglePageRequest(accepted.prompt))
      accepted.design.options.scope = 'single';
    if (accepted.design.pageType !== undefined) boundedString(accepted.design.pageType, 'pageType', 40);
    if (accepted.design.parentDesignId !== undefined &&
      (typeof accepted.design.parentDesignId !== 'string' ||
        !/^[A-Za-z0-9-]{8,128}$/.test(accepted.design.parentDesignId))) throw Error('DESIGN_PARENT');
    if (accepted.design.targetPageId !== undefined && (!accepted.design.parentDesignId ||
      typeof accepted.design.targetPageId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(accepted.design.targetPageId)))
      throw Error('UI_DESIGN_PAGE_TARGET');
  }
  accepted.projectRoot = await fs.realpath(accepted.projectRoot);
  if (accepted.design?.targetPageId && accepted.design.parentDesignId) {
    const { page, options } = await readUiDesignRevision(accepted.projectRoot,
      accepted.design.parentDesignId, accepted.design.targetPageId);
    accepted.designRevisionPage = page;
    accepted.design.options = options;
  }
  return accepted;
}
