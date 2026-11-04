import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@ohmate/contracts';
import { redact } from '@ohmate/core';
import { composeRulesText, ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { contextReasons, privateContext, type ContextKind, type ContextMetadata, type ContextSetting } from './metadata.js';
import { memoryEnvironment } from './environment.js';
import { evolutionMemory } from '../evolution/active.js';

const RULES_BUDGET = 16384;
const COMPACT_GLOBAL_LIMIT = 2048;
const COMPACT_PROJECT_LIMIT = 4096;
/** 按 UTF-8 字节裁剪，避免多字节字符被截断；仅用于注入上下文，不改写已保存原文。 */
function clipBytes(text: string, limit: number): string {
  if (limit <= 0) return '';
  if (Buffer.byteLength(text) <= limit) return text;
  let end = Math.min(text.length, limit);
  while (end > 0 && Buffer.byteLength(text.slice(0, end)) > limit) end = Math.floor(end * 0.9);
  return text.slice(0, end).trimEnd();
}
/** 全局与工程规则各自只合并启用条目；效果优先保留完整内容，精简优先限制两段预算。 */
function composeRules(config: ProjectAgentConfig, projectText: string): string | undefined {
  const compact = config.rulesLength === 'compact';
  const global = clipBytes(composeRulesText(config.globalRules), compact ? COMPACT_GLOBAL_LIMIT : RULES_BUDGET);
  let project = projectText ? clipBytes(projectText, compact ? COMPACT_PROJECT_LIMIT : RULES_BUDGET) : '';
  let combined = [global, project].filter(Boolean).join('\n\n');
  if (Buffer.byteLength(combined) > RULES_BUDGET) {
    const remaining = Math.max(0, RULES_BUDGET - Buffer.byteLength(global) - 2);
    project = project ? clipBytes(project, remaining) : '';
    combined = [global, project].filter(Boolean).join('\n\n');
  }
  return combined || undefined;
}

export interface ContextView {
  metadata: ContextMetadata | null; enabled: boolean; injected: boolean;
  status: 'empty' | 'active' | 'disabled' | 'needs-review'; reasons: string[];
}
export interface MemorySnapshot {
  identity: string; configRevision: number; contexts: Record<ContextKind, ContextView>;
  evolution?: Awaited<ReturnType<typeof evolutionMemory>>['snapshot'];
}
export interface MemoryReviewPlan {
  identity: string; kind: ContextKind; revision: number; scope: string; environmentHash: string;
  sourceHashes: Record<string, string>; before: { text: string; metadata: ContextMetadata | null };
}
/** Single context policy for IDE, CLI and future adapters. No model can edit this store. */
export class ProjectMemory {
  constructor(readonly root: string) {}
  async resolve(snapshots: TextSnapshot[] = [], acceptedConfig?: ProjectAgentConfig): Promise<MemorySnapshot & { userContext: { memory?: string; rules?: string } }> {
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
    if (composed) userContext.rules = composed;
    const evolution = await evolutionMemory(this.root, config, snapshots);
    if (evolution.text) {
      const combined = [userContext.memory, evolution.text].filter(Boolean).join('\n\n');
      // Existing user text has priority if combined context exceeds the established budget.
      if (Buffer.byteLength(combined) <= 16384) userContext.memory = combined;
      else evolution.snapshot.candidates = evolution.snapshot.candidates.filter(c => c.kind !== 'memory');
    }
    evolution.snapshot.identity = stableHash({ ...evolution.snapshot, identity: undefined });
    return { configRevision: config.revision, contexts, userContext, evolution: evolution.snapshot,
      identity: stableHash({ configRevision: config.revision, contexts, environment, userContext, evolution: evolution.snapshot }) };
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
    }, { projectRoot: root, targets: [path.join(root, '.ohmate/agent/config.json')], configRevision: plan.revision,
      executableHash: stableHash({ version: CORE_VERSION, plan: plan.identity }), verify });
    return 'memory.review';
  }
}
