import fs from 'node:fs/promises';
import { stableHash, type InputIdentity, type QualityRun, type ToolResult } from '@quallens/contracts';
import { AgentControl } from './control.js';
import { prepareInput, type AgentInput } from './input.js';
import { runAgent, type AgentOptions } from '../loop/run.js';
import { ThreadJournal, type Recovery } from '../storage/journal.js';
import { ArtifactStore } from '../storage/artifacts.js';
import { ResourceLocks } from '../storage/locks.js';
import { ApprovalPolicy } from '../policy/approval.js';
import { redactValue } from '../providers/decision.js';
import { isMissing } from '../storage/files.js';
import { ToolRegistry, type ToolRegistryOptions } from '../tools/registry.js';
import { ProjectMemory } from '../memory/project.js';
import { extractProjectMemory } from '../memory/extract.js';
import { SkillStore } from '../skills/store.js';
import { developmentHashes, markDevelopmentExposure } from '../evolution/exposure.js';
import { ConversationContext } from '../context/conversation.js';
import { outputBudget } from '../providers/budget.js';
import { reasoningEnabled } from '../providers/capabilities.js';

export interface RuntimeResource { close(): Promise<void> }
interface Active { control: AgentControl; policy: ApprovalPolicy; done: Promise<QualityRun> }
/** One owner per opened project, shared by IDE/CLI entrypoints; transport state is not session state. */
export class ProjectRuntime {
  private active?: Active;
  private closing?: Promise<void>;
  private closed = false;
  private readonly resources = new Map<string, RuntimeResource>();
  private readonly toolCalls = new Map<string, { identity: InputIdentity; policy: ApprovalPolicy;
    controller: AbortController; done: Promise<ToolResult> }>();
  constructor(readonly projectRoot: string) {}
  async assertProject(candidate: unknown): Promise<string> {
    if (typeof candidate !== 'string' || await fs.realpath(candidate) !== await fs.realpath(this.projectRoot))
      throw Error('PROJECT_MISMATCH');
    return fs.realpath(this.projectRoot);
  }
  attach(id: string, resource: RuntimeResource): void {
    if (this.closed) throw Error('RUNTIME_CLOSED');
    if (this.resources.has(id) || this.resources.size >= 32) throw Error('RESOURCE_DUPLICATE_OR_LIMIT');
    this.resources.set(id, resource);
  }
  async detach(id: string): Promise<void> {
    const resource = this.resources.get(id);
    if (!resource) return;
    await resource.close(); this.resources.delete(id);
  }
  run(identity: InputIdentity, raw: AgentInput, options: AgentOptions): Promise<QualityRun> {
    if (this.closed) return Promise.reject(Error('RUNTIME_CLOSED'));
    if (this.active) return Promise.reject(Error('AGENT_BUSY'));
    const control = new AgentControl(identity), policy = new ApprovalPolicy();
    // Snapshot before the first async operation; caller mutations cannot alter an accepted request.
    const input = structuredClone(raw);
    const done = Promise.resolve().then(async () => {
      const root = await this.assertProject(input.projectRoot);
      const memory = await new ProjectMemory(root).resolve(input.snapshots, undefined,
        { prompt: input.prompt, files: input.snapshots?.map(s => s.file), contextTokens: options.modelSnapshot?.capabilities.contextTokens ?? undefined });
      const { userContext, ...memorySnapshot } = memory;
      // A saved-context adapter passes no text. Direct callers may still supply explicit per-request context.
      input.userContext = { ...userContext, ...input.userContext };
      input.memorySnapshot = memorySnapshot;
      options.signal?.throwIfAborted(); control.signal.throwIfAborted();
      const lease = await new ResourceLocks(root).acquire(['agent-turn'], control.signal);
      let journal: ThreadJournal | undefined;
      try {
        const conversation = input.conversationId ? new ConversationContext(root, input.conversationId) : undefined;
        const context = await conversation?.read();
        const window = options.modelSnapshot?.capabilities.contextTokens ?? null;
        const reserve = outputBudget({ profile: 'agent', requested: options.modelSnapshot?.config.maxOutputTokens,
          maxOutputTokens: options.modelSnapshot?.capabilities.maxOutputTokens,
          reasoning: options.modelSnapshot ? reasoningEnabled(options.modelSnapshot.config) : false });
        const preparedContext = context && conversation?.project(context, { contextTokens: window }, false, input.prompt, reserve);
        if (context && context.revision > 0) input.history = conversation!.history(context);
        const prepared = await prepareInput(input);
        try {
          const previous = await this.recover(identity.threadId);
          if (previous.uncertainActions.length) throw Error('RECOVERY_REQUIRED: 上次副作用结果待核验，不能直接重放');
        } catch (error) { if (!isMissing(error)) throw error; }
        journal = await ThreadJournal.open(root, identity,
          options.signal ? AbortSignal.any([options.signal, control.signal]) : control.signal);
        const artifacts = new ArtifactStore(root, identity.threadId);
        const inputArtifact = await artifacts.put(JSON.stringify(redactValue({ prompt: prepared.prompt,
          history: prepared.history, userContext: prepared.userContext, memory: memorySnapshot,
          snapshots: prepared.snapshots.map(s => ({ file: s.file, contentHash: s.contentHash, revision: s.revision })) })));
        await journal.append('turn-start', { inputHash: identity.inputHash, inputArtifact,
          model: options.modelSnapshot ?? null, memory: memorySnapshot, policy: 'registered-tools-only-v1' });
        await journal.checkpoint({ status: 'running', phase: 'context' });
        options.signal?.throwIfAborted(); control.signal.throwIfAborted();
        options.onAccepted?.(structuredClone(control.identity));
        await markDevelopmentExposure(root, developmentHashes({ ...prepared, inputHash: identity.inputHash }));
        const skills = await new SkillStore(root).read();
        const result = await runAgent(prepared, { ...options, control, skills,
          tools: { ...options.tools, artifacts, journal, policy, developmentRoot: root, locks: new ResourceLocks(root) } });
        const data = result.data as Record<string, unknown> | undefined;
        let saveContext = false;
        if (conversation && context && data) {
          data.conversationId = conversation.id;
          if (['completed', 'incomplete'].includes(result.status) && typeof data.answer === 'string' && data.answer.trim()) {
            const supplements = Array.isArray(data.supplements) ? data.supplements.flatMap(item =>
              typeof item?.text === 'string' ? [item.text] : []) : [];
            conversation.add(context, { id: identity.turnId, threadId: identity.threadId, question: [prepared.prompt, ...supplements].join('\n'),
              answer: data.answer, evidence: result.evidence.map(item => item.id) });
            const usage = conversation.project(context, { contextTokens: window }, data.manualCompaction === true, '', reserve);
            data.conversationContext = { ...usage, compacted: usage.compacted + (preparedContext?.compacted ?? 0) };
            saveContext = true;
          } else data.conversationContext = preparedContext;
        }
        await markDevelopmentExposure(root, developmentHashes(result));
        await journal.checkpoint({ status: result.status, phase: 'idle', inputHash: result.inputHash,
          sourceHashes: (result.data as Record<string, unknown>)?.sourceHashes ?? {},
          sessionState: (result.data as Record<string, unknown>)?.sessionState ?? null });
        await journal.append('turn-end', { status: result.status, runId: result.runId, inputHash: result.inputHash,
          missing: result.missing, report: await artifacts.put(JSON.stringify(redactValue(result))) });
        if (saveContext && !options.signal?.aborted && !control.signal.aborted) {
          try { await conversation!.save(context!); }
          catch {
            if (data) data.conversationContext = { ...preparedContext, saveError: 'CONVERSATION_CONTEXT_WRITE' };
          }
        }
        if (process.env.QUALLENS_MEMORY_EXTRACTION !== 'off' && options.modelSnapshot && ['completed', 'incomplete'].includes(result.status)) {
          const extraction = extractProjectMemory(root, result, { model: options.modelSnapshot.config,
            signal: AbortSignal.timeout(15000), threadId: identity.threadId, turnId: identity.turnId })
            .catch(() => undefined);
          if (options.awaitMemoryExtraction) await extraction;
          else void extraction;
        }
        return result;
      } finally {
        try { await journal?.close(); } finally { await lease.release(); }
      }
    }).finally(() => { policy.close(); if (this.active?.control === control) this.active = undefined; });
    this.active = { control, policy, done };
    return done;
  }
  private current(identity: InputIdentity): Active {
    if (!this.active) throw Error('TURN_TERMINAL');
    if (stableHash(identity) !== stableHash(this.active.control.identity)) throw Error('INPUT_IDENTITY');
    return this.active;
  }
  steer(identity: InputIdentity, text: string): number { return this.current(identity).control.steer(identity, text).sequence; }
  approve(identity: InputIdentity, ticketId: string, decision: 'approve' | 'reject'): void {
    const tool = this.toolCalls.get(identity.turnId);
    if (tool) {
      if (stableHash(tool.identity) !== stableHash(identity)) throw Error('INPUT_IDENTITY');
      tool.policy.respond(ticketId, decision);
    } else this.current(identity).policy.respond(ticketId, decision);
  }
  /** Deterministic tools use the same host approvals, locks and intent journal even without a model. */
  runTool(identity: InputIdentity, toolId: string, args: Record<string, unknown>,
    configure: (registry: ToolRegistry, signal: AbortSignal) => Promise<void>,
    options: ToolRegistryOptions & { signal?: AbortSignal }): Promise<ToolResult> {
    identity = structuredClone(identity);
    if (this.closed) return Promise.reject(Error('RUNTIME_CLOSED'));
    if (this.toolCalls.size >= 4 || this.toolCalls.has(identity.turnId)) return Promise.reject(Error('TOOL_BUSY'));
    new AgentControl(identity);
    const acceptedIdentity = structuredClone(identity), acceptedArgs = structuredClone(args);
    const policy = new ApprovalPolicy(), controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, ...(options.signal ? [options.signal] : [])]);
    const done = Promise.resolve().then(async () => {
      const root = await fs.realpath(this.projectRoot);
      const journal = await ThreadJournal.open(root, acceptedIdentity, signal);
      let registry: ToolRegistry | undefined;
      let started = false;
      try {
        const previous = await this.recover(identity.threadId);
        if (previous.uncertainActions.length) throw Error('RECOVERY_REQUIRED');
        signal.throwIfAborted();
        await journal.append('turn-start', { toolId, argumentsHash: stableHash(acceptedArgs), inputHash: identity.inputHash });
        started = true;
        registry = new ToolRegistry({ ...options, policy, journal, locks: new ResourceLocks(root),
          artifacts: new ArtifactStore(root, identity.threadId) });
        await configure(registry, signal);
        const { result } = await registry.execute(`tool-${identity.turnId}`, toolId, acceptedArgs, signal);
        const status = result.status === 'requiresApproval' ? 'incomplete' : result.status;
        await journal.checkpoint({ status, phase: 'idle' });
        await journal.append('turn-end', { status, toolId, exitCode: result.exitCode });
        return result;
      } catch (error) {
        await registry?.drain();
        if (started) {
          const status = signal.aborted ? 'cancelled' : 'failed';
          await journal.checkpoint({ status, phase: 'idle' });
          await journal.append('turn-end', { status, toolId });
        }
        throw error;
      } finally {
        try { await registry?.drain(); } finally { await journal.close(); }
      }
    }).finally(() => { policy.close(); this.toolCalls.delete(identity.turnId); });
    this.toolCalls.set(identity.turnId, { identity: acceptedIdentity, policy, controller, done });
    return done;
  }
  cancel(identity: InputIdentity): void { this.current(identity).control.cancel(); }
  recover(threadId: string, expected?: InputIdentity): Promise<Recovery> {
    return ThreadJournal.recover(this.projectRoot, threadId, expected);
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true; this.active?.control.cancel(); this.active?.policy.close();
    for (const tool of this.toolCalls.values()) { tool.controller.abort(); tool.policy.close(); }
    this.closing = (async () => {
      // Close children even if one fails; an active scan needs its worker terminated before finalization.
      const closures = await Promise.allSettled([...this.resources.values()].map(resource => resource.close()));
      this.resources.clear();
      await this.active?.done.catch(() => {});
      await Promise.allSettled([...this.toolCalls.values()].map(tool => tool.done));
      const errors = closures.filter(item => item.status === 'rejected');
      if (errors.length) throw new AggregateError(errors.map(item => item.reason), 'RUNTIME_CLOSE');
    })();
    return this.closing;
  }
}
