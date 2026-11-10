import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { composeRulesText, ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { contextReasons, privateContext, type ContextKind, type ContextMetadata, type ContextSetting } from './metadata.js';
import { memoryEnvironment } from './environment.js';
import { evolutionMemory } from '../evolution/active.js';
import { projectInstructions, type ProjectInstructionFile } from './project-files.js';
import { projectLearnings, type ProjectLearnings } from './learnings.js';
import { clipContext, queryIdentity, type MemoryQuery } from './relevance.js';

const RULES_BUDGET = 16384;
const COMPACT_GLOBAL_LIMIT = 2048;
const COMPACT_PROJECT_LIMIT = 4096;
/** 按 UTF-8 字节裁剪，避免多字节字符被截断；仅用于注入上下文，不改写已保存原文。 */
/** 全局与工程规则各自只合并启用条目；效果优先保留完整内容，精简优先限制两段预算。 */
function composeRules(config: ProjectAgentConfig, projectText: string) {
  const compact = config.rulesLength === 'compact';
  const project = clipContext(projectText, compact ? COMPACT_PROJECT_LIMIT : RULES_BUDGET);
  const globalText = composeRulesText(config.globalRules);
  const remaining = Math.max(0, RULES_BUDGET - Buffer.byteLength(project) - (project ? 2 : 0));
  const global = clipContext(globalText, Math.min(remaining, compact ? COMPACT_GLOBAL_LIMIT : RULES_BUDGET));
  const text = [global, project].filter(Boolean).join('\n\n') || undefined;
  const usage = (before: string, after: string) => ({ bytes: Buffer.byteLength(after),
    availableBytes: Buffer.byteLength(before), truncated: Buffer.byteLength(after) < Buffer.byteLength(before) });
  return { text, usage: { global: usage(globalText, global), project: usage(projectText, project),
    limitBytes: RULES_BUDGET, usedBytes: Buffer.byteLength(text ?? '') } };
}

export interface ContextView {
  metadata: ContextMetadata | null; enabled: boolean; injected: boolean;
  status: 'empty' | 'active' | 'disabled' | 'needs-review'; reasons: string[];
}
export interface MemorySnapshot {
  identity: string; configRevision: number; contexts: Record<ContextKind, ContextView>;
  projectFiles: { files: (ProjectInstructionFile & { injected: boolean })[]; injected: boolean; truncated: boolean };
  learnings: ProjectLearnings & { injected: boolean };
  evolution?: Awaited<ReturnType<typeof evolutionMemory>>['snapshot'];
  budget: { limitBytes: number; usedBytes: number; truncated: boolean;
    segments: { kind: string; bytes: number; availableBytes: number; truncated: boolean }[] };
  queryHash: string;
  rulesUsage: ReturnType<typeof composeRules>['usage'];
}
export interface MemoryReviewPlan {
  identity: string; kind: ContextKind; revision: number; scope: string; environmentHash: string;
  sourceHashes: Record<string, string>; before: { text: string; metadata: ContextMetadata | null };
}
/** Single context policy for IDE, CLI and future adapters. No model can edit this store. */
export class ProjectMemory {
  constructor(readonly root: string) {}
  async resolve(snapshots: TextSnapshot[] = [], acceptedConfig?: ProjectAgentConfig, query?: MemoryQuery): Promise<MemorySnapshot & { userContext: { memory?: string; rules?: string } }> {
    const config = acceptedConfig ?? await new ConfigStore(this.root).read();
    const files = [...new Set((['memory', 'rules'] as const).flatMap(key => Object.keys(config[key].metadata?.sourceHashes ?? {})))];
    const environment = await memoryEnvironment(this.root, config, files, snapshots);
    const userContext: { memory?: string; rules?: string } = {};
    const view = (key: ContextKind): ContextView => {
      const group = key === 'rules' ? config.rules : null;
      const value: ContextSetting = group
        ? { text: composeRulesText(group), enabled: group.entries.some(entry => entry.enabled && entry.text), metadata: group.metadata }
        : config.memory;
      const reasons = contextReasons(value, environment), hasText = group ? group.entries.some(entry => entry.text) : Boolean(value.text);
      const status = !hasText ? 'empty' : !value.enabled ? 'disabled' : reasons.length ? 'needs-review' : 'active';
      if (status === 'active') userContext[key] = redact(value.text);
      return { metadata: value.metadata ?? null, enabled: value.enabled, status, reasons, injected: status === 'active' };
    };
    const contexts = { memory: view('memory'), rules: view('rules') };
    // 规则上下文由全局规则与工程规则共同组成；工程规则停用或待复核时仍可注入全局部分。
    delete userContext.rules;
    const rules = contexts.rules.status === 'active' ? redact(composeRulesText(config.rules)) : '';
    const composed = composeRules(config, rules);
    if (composed.text) userContext.rules = composed.text;
    // 对齐成熟 Agent 产品：工程约定文件与本地历史经验都进入参考上下文，
    // 但只作为数据，不授予权限，也不替换确定性扫描结论。
    const instructions = await projectInstructions(this.root);
    const learned = await projectLearnings(this.root, query, snapshots);
    const segments: MemorySnapshot['budget']['segments'] = [];
    let combined = '';
    const append = (kind: string, text: string, whole = false) => {
      const separator = combined ? '\n\n' : '';
      const remaining = Math.max(0, 16384 - Buffer.byteLength(combined + separator));
      const body = whole && Buffer.byteLength(text) > remaining ? '' : clipContext(text, remaining);
      const bytes = Buffer.byteLength(body), availableBytes = Buffer.byteLength(text);
      segments.push({ kind, bytes, availableBytes, truncated: bytes < availableBytes });
      if (body) combined += separator + body;
      return body;
    };
    append('memory', userContext.memory ?? '');
    const instructionText = append('project-files', instructions.text ?? '');
    const learnedText = append('learnings', learned.text ?? '', true);
    const evolution = await evolutionMemory(this.root, config, snapshots, query);
    for (const block of evolution.blocks) if (!append(`candidate:${block.id}`, block.text, true)) {
      evolution.snapshot.candidates = evolution.snapshot.candidates.filter(c => c.id !== block.id);
      const match = evolution.snapshot.matches.find(m => m.id === block.id);
      if (match) { match.selected = false; match.reason = 'budget'; }
    }
    if (combined) userContext.memory = combined;
    else delete userContext.memory;
    evolution.snapshot.identity = stableHash({ ...evolution.snapshot, identity: undefined });
    const projectFiles = { files: instructions.files.map(file => ({ ...file,
      injected: instructionText.includes(`## ${file.path}\n`) })), injected: Boolean(instructionText),
      truncated: instructions.truncated || instructionText.length < (instructions.text?.length ?? 0) };
    const learnings = { ...learned, injected: Boolean(learnedText),
      selection: { ...learned.selection, selected: learnedText ? learned.selection.selected : [],
        skipped: learnedText ? learned.selection.skipped : learned.sources.length,
        truncated: learned.selection.truncated || Boolean(learned.text && !learnedText) } };
    const budget = { limitBytes: 16384, usedBytes: Buffer.byteLength(combined),
      truncated: segments.some(s => s.truncated), segments };
    return { configRevision: config.revision, contexts, userContext, projectFiles, learnings,
      evolution: evolution.snapshot, budget, queryHash: queryIdentity(query), rulesUsage: composed.usage,
      identity: stableHash({ configRevision: config.revision, contexts, environment, userContext,
        projectFiles, rulesUsage: composed.usage,
        learnings, budget, queryHash: queryIdentity(query),
        evolution: evolution.snapshot }) };
  }
  async review(kind: ContextKind, revision: number, files?: string[]) {
    if (!['memory', 'rules'].includes(kind)) throw Error('CONTEXT_KIND');
    const config = await new ConfigStore(this.root).read();
    return new ConfigStore(this.root).reviewContext(kind, revision, files ?? Object.keys(config[kind].metadata?.sourceHashes ?? {}));
  }
  async previewReview(kind: ContextKind, revision?: number, files?: string[]): Promise<MemoryReviewPlan> {
    if (!['memory', 'rules'].includes(kind)) throw Error('CONTEXT_KIND');
    const config = await new ConfigStore(this.root).read();
    if (revision !== undefined && revision !== config.revision) throw Error('CONFIG_CONFLICT');
    const current: ContextSetting = kind === 'memory' ? config.memory
      : { text: composeRulesText(config.rules), enabled: config.rules.entries.some(entry => entry.enabled && entry.text),
        metadata: config.rules.metadata };
    if (privateContext(current.text)) throw Error('CONTEXT_PRIVATE');
    const environment = await memoryEnvironment(this.root, config,
      files ?? Object.keys(current.metadata?.sourceHashes ?? {}), [], true);
    const body = { kind, revision: config.revision, scope: environment.scope, environmentHash: stableHash(environment),
      sourceHashes: environment.sourceHashes, before: { text: current.text, metadata: current.metadata ?? null } };
    return { ...body, identity: stableHash(body) };
  }
  async registerReview(registry: ToolRegistry, raw: MemoryReviewPlan): Promise<string> {
    const plan = structuredClone(raw), { identity, ...body } = plan, root = await fs.realpath(this.root);
    if (stableHash(body) !== identity || contentHash(root) !== plan.scope) throw Error('MEMORY_STALE');
    const verify = async () => {
      const current = await this.previewReview(plan.kind, plan.revision, Object.keys(plan.sourceHashes));
      if (current.identity !== identity) throw Error('MEMORY_STALE');
    };
    await verify();
    registry.register({ id: 'memory.review', version: CORE_VERSION,
      description: `复核工程${plan.kind === 'memory' ? '记忆' : '规则'}，绑定当前SDK/规则及${Object.keys(plan.sourceHashes).length}个来源文件；正文不变`,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['memory:write'], timeoutMs: 30000, outputLimit: 256 * 1024,
      resourceLocks: ['config-operation'] }, async (_args, signal) => {
      signal.throwIfAborted(); await verify();
      const config = await new ConfigStore(root).reviewContext(plan.kind, plan.revision, Object.keys(plan.sourceHashes), plan.environmentHash);
      return { data: { config, memory: await this.resolve() } };
    }, { projectRoot: root, targets: [path.join(root, '.quallens/agent/config.json')], configRevision: plan.revision,
      executableHash: stableHash({ version: CORE_VERSION, plan: plan.identity }), verify });
    return 'memory.review';
  }
}
