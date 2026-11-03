import { randomUUID } from 'node:crypto';
import { CORE_VERSION, contentHash, stableHash, type ToolDescriptor, type ToolResult } from '@ohmate/contracts';
import type { KnowledgeIndex } from '@ohmate/core';
import { ProjectRuntime } from '../session/runtime.js';
import { prepareInput } from '../session/input.js';
import type { AnalysisExecutor } from '../session/analysis.js';
import { EvidenceLedger } from '../context/evidence.js';
import { boundedString } from '../context/bounds.js';
import { SkillLibrary } from '../skills/library.js';
import { registerSkillTools } from '../skills/tools.js';
import { registerBuiltinTools } from './builtin.js';
import { SourceReader } from './source.js';
import { ToolRegistry } from './registry.js';
import type { ApprovalRequest } from '../policy/approval.js';

export interface ApplicationOptions {
  knowledge: KnowledgeIndex | (() => Promise<KnowledgeIndex>);
  skills?: SkillLibrary | (() => Promise<SkillLibrary>); analysis?: AnalysisExecutor; product?: string;
  configure?: (registry: ToolRegistry, signal: AbortSignal, requestedTool?: string) => Promise<void>;
  /** 仅宿主装配；MCP请求参数无法提供此回调或取得respond。 */
  onApproval?: (request: ApprovalRequest, respond: (decision: 'approve' | 'reject') => void) => void;
}
export interface ExternalTools {
  catalog(signal: AbortSignal): Promise<ToolDescriptor[]>;
  call(id: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
  close(): Promise<void>;
}
/** External hosts get deterministic use cases, not approval authority or a recursive Agent/MCP relay. */
export class ApplicationTools implements ExternalTools {
  readonly runtime: ProjectRuntime;
  private readonly threadId = `external-${randomUUID()}`;
  private readonly loadedSkills = new Set<string>();
  private generation = 0;
  private busy = false;
  constructor(readonly root: string, private readonly options: ApplicationOptions) {
    this.runtime = new ProjectRuntime(root);
  }
  private async configure(registry: ToolRegistry, signal: AbortSignal, id?: string, args?: Record<string, unknown>) {
    const input = await prepareInput({ projectRoot: this.root, prompt: 'External deterministic tool invocation', product: this.options.product });
    signal.throwIfAborted();
    const supplied = typeof args?.text === 'string' ? boundedString(args.text, 'text', 32000) : '';
    const sources = new SourceReader(input.projectRoot, []);
    const ledger = new EvidenceLedger(stableHash(args ?? {}), supplied ? [supplied] : []);
    registerBuiltinTools(registry, input, this.options.knowledge, sources, ledger, { analysis: this.options.analysis });
    if (this.options.skills) registerSkillTools(registry, typeof this.options.skills === 'function' ?
      await this.options.skills() : this.options.skills, [], this.loadedSkills);
    await this.options.configure?.(registry, signal, id);
    return sources;
  }
  async catalog(signal: AbortSignal): Promise<ToolDescriptor[]> {
    const registry = new ToolRegistry();
    await this.configure(registry, signal);
    return registry.catalog().filter(tool => !tool.id.startsWith('mcp.') && tool.id !== 'evidence.read');
  }
  async call(id: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    if (this.busy) throw Error('TOOL_BUSY: 当前调用尚未结束');
    if (id.startsWith('mcp.') || id === 'evidence.read') throw Error('TOOL_DENIED');
    const accepted = structuredClone(args);
    const identity = { threadId: this.threadId, turnId: `call-${randomUUID()}`,
      generation: ++this.generation, inputHash: stableHash({ tool: id, arguments: accepted }) };
    this.busy = true;
    let sources: SourceReader | undefined;
    try {
      const result = await this.runtime.runTool(identity, id, accepted, async (registry, bounded) => {
        sources = await this.configure(registry, bounded, id, accepted);
      }, { signal, onApproval: this.options.onApproval ? request => this.options.onApproval!(request,
        decision => this.runtime.approve(identity, request.id, decision)) : undefined });
      const changed = await sources?.verify() ?? [];
      if (changed.length && result.status === 'completed') result.status = 'incomplete';
      result.missing.push(...changed);
      if (typeof accepted.text === 'string' && ['completed', 'incomplete'].includes(result.status)) {
        result.evidence.push({ id: `input-${identity.turnId}`, source: 'external-input', sourceVersion: CORE_VERSION,
          contentHash: contentHash(accepted.text), inputHash: identity.inputHash, createdAt: new Date().toISOString(),
          environment: { origin: 'caller-supplied', verification: '未核验设备/采集来源' },
          result: '本次调用显式提供的文本；不代表经过设备采集验证的事实', missing: [] });
      }
      return result;
    } finally { this.busy = false; }
  }
  close(): Promise<void> { return this.runtime.close(); }
}
