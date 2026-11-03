import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION } from '@ohmate/contracts';
import type { KnowledgeIndex } from '@ohmate/core';
import { ConfigStore } from '../storage/config.js';
import { privateContext } from '../memory/metadata.js';
import { memoryEnvironment } from '../memory/environment.js';
import type { ToolRegistry } from '../tools/registry.js';
import { EvolutionStore } from './store.js';
import { candidateSource } from './source.js';
import { replayCandidate } from './replay.js';
import { activeCandidates } from './active.js';
import { markDevelopmentExposure, readDevelopmentExposure } from './exposure.js';
import type { Candidate, EvolutionPlan, EvolutionRequest } from './types.js';

const notice = '用户确认的候选，不是确定性事实。回放仅验证来源中的只读工具观察可复现，不证明建议正确或模型准确率提升。';
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || Buffer.byteLength(value) > max)
    throw Error('EVOLUTION_ARGUMENT');
  if (privateContext(value)) throw Error('CONTEXT_PRIVATE');
  return value.trim();
}
function request(raw: unknown): EvolutionRequest {
  const v = structuredClone(raw) as EvolutionRequest;
  const keys = v?.action === 'extract' ? ['action', 'threadId', 'turnId', 'kind', 'name', 'trigger', 'text'] :
    v?.action === 'enable' || v?.action === 'disable' ? ['action'] : ['action', 'id'];
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(key => !keys.includes(key)) ||
    !['enable', 'disable', 'extract', 'replay', 'activate', 'reject', 'withdraw'].includes(v.action))
    throw Error('EVOLUTION_ARGUMENT');
  if (v.action === 'extract') {
    if (!['memory', 'skill'].includes(String(v.kind))) throw Error('EVOLUTION_ARGUMENT');
    v.threadId = text(v.threadId, 128); v.turnId = text(v.turnId, 128);
    v.name = text(v.name, 200); v.trigger = text(v.trigger, 1000);
    if (v.text !== undefined) v.text = text(v.text, 8000);
  } else if (!['enable', 'disable'].includes(v.action) && !/^[a-f0-9]{64}$/.test(String(v.id))) throw Error('EVOLUTION_ARGUMENT');
  return v;
}
/** Host-only lifecycle. The Agent tool registry never exposes this controller. */
export class EvolutionService {
  constructor(readonly root: string, private readonly knowledge: () => Promise<KnowledgeIndex>) {}
  async catalog() {
    const exposure = await readDevelopmentExposure(this.root);
    const state = await new EvolutionStore(this.root).read(), active = await activeCandidates(this.root);
    return { ...state, candidates: state.candidates.map(c => ({ ...c,
      effective: c.status !== 'active' ? c.status : !state.enabled ? 'disabled' :
        active.candidates.some(value => value.id === c.id) ? 'active' : 'needs-review' })),
      exposure: { scope: exposure.scope, hash: exposure.hash, count: exposure.hashes.length }, notice };
  }
  async preview(raw: unknown): Promise<EvolutionPlan> {
    const input = request(raw), state = await new EvolutionStore(this.root).read();
    if (!state.enabled && !['enable', 'disable', 'withdraw', 'reject'].includes(input.action)) throw Error('EVOLUTION_DISABLED');
    let candidate: Candidate | null = input.id ? state.candidates.find(c => c.id === input.id) ?? null : null;
    if (input.id && !candidate) throw Error('EVOLUTION_NOT_FOUND');
    let suppressed = false;
    const config = await new ConfigStore(this.root).read();
    if (input.action === 'extract') {
      const origin = await candidateSource(this.root, input.threadId!, input.turnId!);
      const body = text(input.text ?? origin.answer, 8000);
      const requiredTools = [...new Set(origin.steps.map(step => step.tool))].sort();
      const id = stableHash({ kind: input.kind, text: body.replace(/\s+/g, ' '), trigger: input.trigger, requiredTools });
      candidate = state.candidates.find(c => c.id === id) ?? null;
      if (candidate) suppressed = candidate.status === 'rejected';
      else {
        if (state.candidates.length >= 64) throw Error('EVOLUTION_LIMIT');
        const environment = await memoryEnvironment(this.root, config, Object.keys(origin.source.sourceHashes), [], true);
        if (stableHash(environment.sourceHashes) !== stableHash(origin.source.sourceHashes)) throw Error('EVOLUTION_STALE');
        candidate = { id, family: stableHash({ kind: input.kind, name: input.name }), kind: input.kind!, name: input.name!,
          trigger: input.trigger!, text: body, requiredTools, source: origin.source, environment, status: 'pending', version: 0 };
      }
    }
    const environment = await memoryEnvironment(this.root, config, Object.keys(candidate?.source.sourceHashes ?? {}));
    let environmentHash = stableHash(environment);
    if (input.action === 'activate') {
      if (!candidate || candidate.status === 'rejected' || candidate.replay?.status !== 'passed') throw Error('REPLAY_REQUIRED');
      const knowledge = await this.knowledge();
      if (candidate.replay.environmentHash !== environmentHash || candidate.replay.runtimeVersion !== CORE_VERSION ||
        candidate.replay.knowledgeHash !== knowledge.identity) throw Error('EVOLUTION_STALE');
      const origin = await candidateSource(this.root, candidate.source.threadId, candidate.source.turnId);
      if (stableHash(origin.source) !== stableHash(candidate.source)) throw Error('EVOLUTION_SOURCE');
      environmentHash = stableHash({ environment, knowledgeHash: knowledge.identity });
      const active = state.candidates.filter(c => c.status === 'active' && c.id !== candidate!.id && c.family !== candidate!.family);
      if (active.length >= 8 || active.filter(c => c.kind === 'memory').reduce((n, c) => n + c.text.length + c.trigger.length + 300, 0) +
        (candidate.kind === 'memory' ? candidate.text.length + candidate.trigger.length + 300 : 0) > 12000) throw Error('EVOLUTION_LIMIT');
    }
    if (input.action === 'replay' && candidate?.status === 'rejected') throw Error('EVOLUTION_REJECTED');
    if (input.action === 'withdraw' && candidate?.status !== 'active') throw Error('EVOLUTION_NOT_ACTIVE');
    const before = candidate ? state.candidates.find(c => c.family === candidate!.family && c.status === 'active') ?? null : null;
    const body = { request: input, revision: state.revision, scope: state.scope, environmentHash,
      candidate, suppressed, diff: { before, after: candidate }, notice };
    return { ...body, identity: stableHash(body) };
  }
  async register(registry: ToolRegistry, raw: EvolutionPlan): Promise<void> {
    const plan = structuredClone(raw), { identity, ...body } = plan, root = await fs.realpath(this.root);
    if (stableHash(body) !== identity || plan.scope !== contentHash(root)) throw Error('EVOLUTION_STALE');
    const verify = async () => {
      try { if ((await this.preview(plan.request)).identity !== identity) throw Error('EVOLUTION_STALE'); }
      catch (error) { throw Error(`EVOLUTION_STALE: ${String(error)}`); }
    };
    await verify();
    registry.register({ id: 'evolution.apply', version: CORE_VERSION,
      description: `${plan.request.action}：${plan.candidate?.name ?? '工程改进开关'}；${notice}`,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['evolution:write'], timeoutMs: 180000,
      outputLimit: 1024 * 1024, resourceLocks: ['evolution-state'] }, async (_args, signal) => {
      signal.throwIfAborted(); await verify();
      const store = new EvolutionStore(root), state = await store.read(), next = structuredClone(state);
      const { action } = plan.request;
      if (action === 'enable' || action === 'disable') next.enabled = action === 'enable';
      else if (action === 'extract') {
        const origin = await candidateSource(root, plan.request.threadId!, plan.request.turnId!);
        await markDevelopmentExposure(root, origin.hashes);
        if (!next.candidates.some(c => c.id === plan.candidate!.id)) next.candidates.push(plan.candidate!);
      } else {
        const candidate = next.candidates.find(c => c.id === plan.request.id)!;
        if (action === 'reject') candidate.status = 'rejected';
        if (action === 'withdraw') candidate.status = 'withdrawn';
        if (action === 'replay') {
          candidate.replay = await replayCandidate(root, candidate, await this.knowledge(), signal);
          // A failed fresh replay cannot leave an earlier approval active.
          if (candidate.status === 'active' && candidate.replay.status !== 'passed') candidate.status = 'withdrawn';
        }
        if (action === 'activate') {
          for (const other of next.candidates) if (other.family === candidate.family && other.id !== candidate.id && other.status === 'active')
            other.status = 'withdrawn';
          candidate.version = Math.max(0, ...next.candidates.filter(c => c.family === candidate.family).map(c => c.version)) + 1;
          candidate.status = 'active';
        }
      }
      signal.throwIfAborted();
      // Revalidate after asynchronous work, except replay which records changed observations as failed.
      if (action !== 'replay') await verify();
      await store.write(state, next);
      return { data: await this.catalog() };
    }, { projectRoot: root, targets: [path.join(root, '.ohmate/agent/evolution/state.json')],
      configRevision: plan.revision, executableHash: stableHash({ version: CORE_VERSION, identity }), verify });
  }
}
