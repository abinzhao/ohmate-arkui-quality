import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@ohmate/contracts';
import { redact } from '@ohmate/core';
import { ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { contextReasons, privateContext, type ContextKind, type ContextMetadata } from './metadata.js';
import { memoryEnvironment } from './environment.js';
import { evolutionMemory } from '../evolution/active.js';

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
      const value = config[key], reasons = contextReasons(value, environment);
      const status = !value.text ? 'empty' : reasons.length ? 'needs-review' : value.enabled ? 'active' : 'disabled';
      if (status === 'active') userContext[key] = redact(value.text);
      return { metadata: value.metadata ?? null, enabled: value.enabled, status, reasons, injected: status === 'active' };
    };
    const contexts = { memory: view('memory'), rules: view('rules') };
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
    if (privateContext(config[kind].text)) throw Error('CONTEXT_PRIVATE');
    const environment = await memoryEnvironment(this.root, config,
      files ?? Object.keys(config[kind].metadata?.sourceHashes ?? {}), [], true);
    const body = { kind, revision: config.revision, scope: environment.scope, environmentHash: stableHash(environment),
      sourceHashes: environment.sourceHashes, before: { text: config[kind].text, metadata: config[kind].metadata ?? null } };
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
