import { stableHash, createToolValidator, type ToolDescriptor, type ToolResult, type ActionIdentity, type Evidence, type ArtifactReference, type ProviderConfig } from '@quallens/contracts';
import { redactSecretsValue, redactValue } from '../providers/decision.js';
import { cancellable, limited } from '../context/bounds.js';
import type { ApprovalPolicy, ApprovalRequest, ApprovalTier } from '../policy/approval.js';
import type { ResourceLocks, ResourceLease } from '../storage/locks.js';
import type { ArtifactStore } from '../storage/artifacts.js';
import type { ThreadJournal } from '../storage/journal.js';
import type { AnalysisExecutor } from '../session/analysis.js';
import type { AppGalleryCheckInput } from '@quallens/core';
import { developmentHashes, markDevelopmentExposure } from '../evolution/exposure.js';
import type { SpillContext } from '../context/spill.js';
import { ToolGuard } from './pipeline.js';

export interface ToolOutput {
  data: unknown; status?: 'completed' | 'incomplete' | 'failed' | 'cancelled'; missing?: string[]; citationIds?: string[];
  exitCode?: number | null; truncated?: boolean;
  evidence?: Evidence[];
  artifacts?: ArtifactReference[];
}
/** 仅宿主提供；不属于公共工具参数或模型工具 schema。 */
export interface AppGalleryExecutionContext extends Pick<AppGalleryCheckInput, 'imageConsent'> {
  modelPolicy: 'none' | 'optional' | 'required'; provider?: ProviderConfig; configRevision?: number;
}
export type ToolHandler = (args: Record<string, unknown>, signal: AbortSignal) => Promise<ToolOutput> | ToolOutput;
export interface ToolExecution { result: ToolResult; citationIds: string[] }
export type ToolBinding = Pick<ActionIdentity, 'projectRoot' | 'targets' | 'executableHash' | 'configRevision'> & {
  verify?: () => Promise<void>;
};
export interface ToolRegistryOptions {
  policy?: ApprovalPolicy; locks?: ResourceLocks; onApproval?: (request: ApprovalRequest) => void;
  artifacts?: ArtifactStore; journal?: ThreadJournal;
  analysis?: AnalysisExecutor;
  appgallery?: AppGalleryExecutionContext;
  /** none 表示本次会话只做确定性分析；内置工具不得读取模型凭据或启用默认远端模型。 */
  modelPolicy?: 'none' | 'default';
  /** Trusted deterministic host only; Agent prompts retain the 32KB diagnostic budget. */
  allowLargeCrashInputs?: boolean;
  /** 宿主白名单：只对明确声明的工具签发免弹窗票据，其余工具仍走审批。 */
  autoApprove?: (descriptor: ToolDescriptor) => boolean;
  /** 副作用审批分级；默认安装/源码编辑为 elevated，其余为 standard。 */
  approvalTier?: (descriptor: ToolDescriptor) => ApprovalTier;
  /** 当前项目的技能启用状态；只影响路由和 skill.list，不改变工具权限。 */
  skills?: import('../skills/store.js').SkillState;
  developmentRoot?: string;
  /** 大结果 spill：模型只接收头尾，完整文本落盘并可由 evidence.read 读回。 */
  spill?: SpillContext;
  onApprovalWait?: (waiting: boolean) => void;
  configure?: (registry: ToolRegistry, signal: AbortSignal) => Promise<void>;
}
type ToolValidators = ReturnType<ReturnType<typeof createToolValidator>>;
const builtinValidators = new Map<string, ToolValidators>();
const MAX_BUILTIN_VALIDATORS = 64;

/** 注册表只接收产品宿主装配的实现；模型输入不能增加工具或改变权限。 */
export class ToolRegistry {
  private readonly tools = new Map<string, { descriptor: ToolDescriptor; handler: ToolHandler; binding?: ToolBinding;
    validate: ToolValidators }>();
  private compileTool?: ReturnType<typeof createToolValidator>;
  private readonly executions = new Set<Promise<unknown>>();
  readonly usage = { approvalWaitMs: 0, toolWaitMs: 0 };
  constructor(private readonly options: ToolRegistryOptions = {}) {}
  register(descriptor: ToolDescriptor, handler: ToolHandler, binding?: ToolBinding): void {
    this.add(descriptor, handler, binding, false);
  }
  /** 只接收产品代码内固定的只读 JSON 描述；执行器与工程状态仍按回合绑定。 */
  registerBuiltin(descriptor: ToolDescriptor, handler: ToolHandler): void {
    this.add(descriptor, handler, undefined, true);
  }
  private add(descriptor: ToolDescriptor, handler: ToolHandler, binding: ToolBinding | undefined, builtin: boolean): void {
    const copy = structuredClone(descriptor);
    if (this.tools.has(copy.id)) throw Error('TOOL_DUPLICATE');
    if (this.tools.size >= 128) throw Error('TOOL_LIMIT');
    // 用完整描述区分 schema 和诊断文案；AJV 生成的函数可复用，注册表及引用解析仍独立。
    const key = builtin && copy.effect === 'read' ? JSON.stringify(copy) : undefined;
    let validate = key === undefined ? undefined : builtinValidators.get(key);
    if (!validate) {
      validate = (this.compileTool ??= createToolValidator())(copy);
      if (key !== undefined && builtinValidators.size < MAX_BUILTIN_VALIDATORS) builtinValidators.set(key, validate);
    }
    // 函数可复用，注册表上的诊断包装仍只属于本次注册。
    this.tools.set(copy.id, { descriptor: copy, handler, validate: { ...validate },
      binding: binding ? { projectRoot: binding.projectRoot, targets: [...binding.targets],
        executableHash: binding.executableHash, configRevision: binding.configRevision, verify: binding.verify } : undefined });
  }
  catalog(): ToolDescriptor[] { return structuredClone([...this.tools.values()].map(t => t.descriptor)); }
  get identity(): string { return stableHash(this.catalog()); }
  async drain(signal?: AbortSignal): Promise<void> {
    const pending = Promise.allSettled([...this.executions]).then(() => {});
    return signal ? cancellable(pending, signal) : pending;
  }
  async execute(callId: string, toolId: string, args: Record<string, unknown>, signal: AbortSignal):
    Promise<ToolExecution> {
    const result: ToolResult = { callId, toolId, status: 'failed', exitCode: null, truncated: false,
      data: null, evidence: [], artifacts: [], missing: [] };
    let lease: ResourceLease | undefined;
    let cleanupUncertain = false;
    const guard = new ToolGuard({ callId, toolId });
    try {
      signal.throwIfAborted();
      const tool = this.tools.get(toolId);
      if (!tool) { guard.deny('TOOL_DENIED'); throw Error('TOOL_DENIED'); }
      tool.validate.input(args);
      const accepted = structuredClone(args);
      if (this.options.developmentRoot) await markDevelopmentExposure(this.options.developmentRoot, developmentHashes(accepted));
      if (tool.descriptor.effect !== 'read') {
        const { binding, descriptor } = tool, { policy, locks } = this.options;
        if (!binding || !policy || !locks || binding.projectRoot !== locks.projectRoot || !descriptor.resourceLocks.length) {
          guard.deny('TOOL_DENIED');
          throw Error('TOOL_DENIED');
        }
        const action: ActionIdentity = { toolId, toolVersion: descriptor.version, argumentsHash: stableHash(accepted),
          projectRoot: binding.projectRoot, targets: [...binding.targets], executableHash: binding.executableHash,
          capabilities: [...descriptor.requiredCapabilities], configRevision: binding.configRevision };
        let ticket = policy.grant(action) ?? (this.options.autoApprove?.(descriptor) ? policy.issue(action) : null);
        if (!ticket) {
          const tier: ApprovalTier = this.options.approvalTier?.(descriptor) ??
            (descriptor.effect === 'install' || descriptor.effect === 'ide-edit' ? 'elevated' : 'standard');
          const request = policy.request(action, { description: descriptor.description, parameters: redactValue(accepted),
            ...(tier === 'elevated' ? { warning: '高风险操作：请核对目标与范围后再批准' } : {}) }, tier);
          await this.options.journal?.append('pipeline', { callId, toolId, stage: 'approval', asked: true,
            requestId: request.id, actionHash: request.actionHash, expiresAt: request.expiresAt, tier });
          if (!this.options.onApproval) return { result: { ...result, status: 'requiresApproval', data: request }, citationIds: [] };
          const started = performance.now();
          this.options.onApprovalWait?.(true);
          try { ticket = await policy.wait(request, signal, this.options.onApproval); }
          finally {
            this.usage.approvalWaitMs += performance.now() - started;
            this.options.onApprovalWait?.(false);
          }
          await this.options.journal?.append('pipeline', { callId, toolId, stage: 'approval', decided: Boolean(ticket),
            requestId: request.id, actionHash: request.actionHash });
          if (!ticket) { guard.deny('APPROVAL_REJECTED'); throw Error('APPROVAL_REJECTED'); }
        }
        lease = await locks.acquire(descriptor.resourceLocks, signal);
        await binding.verify?.();
        if (!policy.verify(ticket, action)) { guard.deny('APPROVAL_EXPIRED'); throw Error('APPROVAL_EXPIRED'); }
      } else if (tool.descriptor.resourceLocks.length) {
        if (!this.options.locks) { guard.deny('RESOURCE_REQUIRED'); throw Error('RESOURCE_REQUIRED'); }
        lease = await this.options.locks.acquire(tool.descriptor.resourceLocks, signal);
      }
      guard.assert();
      await this.options.journal?.append('pipeline', { ...guard.describe(), stage: 'guard' });
      signal.throwIfAborted();
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(tool.descriptor.timeoutMs)]);
      await this.options.journal?.append('intent', { callId, toolId, toolVersion: tool.descriptor.version,
        effect: tool.descriptor.effect, argumentsHash: stableHash(accepted), binding: tool.binding ?
          { ...tool.binding, verify: undefined } : null });
      const pending = Promise.resolve().then(async () => {
        bounded.throwIfAborted();
        const output = await tool.handler(accepted, bounded);
        // Discard a stale read; a settled side effect still needs its actual result for reconciliation.
        if (tool.descriptor.effect === 'read') bounded.throwIfAborted();
        tool.validate.output(output.data);
        const data = redactSecretsValue(output.data);
        if (this.options.developmentRoot) await markDevelopmentExposure(this.options.developmentRoot, developmentHashes(output.data));
        const text = JSON.stringify(data);
        if (typeof text !== 'string' || Buffer.byteLength(text) > tool.descriptor.outputLimit) throw Error('TOOL_OUTPUT_LIMIT');
        const artifacts = [...(this.options.artifacts ? [await this.options.artifacts.put(text)] : []), ...(output.artifacts ?? [])];
        const finished = { ...result, data, artifacts, evidence: output.evidence ?? [],
          exitCode: output.exitCode ?? null, truncated: output.truncated ?? text.length > 12000,
          status: output.status ?? 'completed', missing: output.missing ?? [] } satisfies ToolResult;
        if (tool.descriptor.effect === 'read') bounded.throwIfAborted();
        await this.options.journal?.append('result', { callId, toolId, status: finished.status, artifacts,
          contentHash: stableHash(data), missing: finished.missing, settled: true });
        return { result: finished, citationIds: output.citationIds ?? [] };
      }).catch(async error => {
        cleanupUncertain = String(error).includes('PROCESS_CLEANUP');
        const cancelledRead = signal.aborted && tool.descriptor.effect === 'read' && !cleanupUncertain;
        await this.options.journal?.append('result', { callId, toolId, status: cancelledRead ? 'cancelled' : 'failed', settled: !cleanupUncertain,
          error: limited(String(error), 2000) });
        throw error;
      });
      // A timed out side effect may still be cleaning up; its resource stays leased until the handler settles.
      const held = lease;
      lease = undefined;
      const execution = held ? pending.finally(() => {
        // A failed process-tree cleanup cannot authorize another writer to the same resources.
        if (!cleanupUncertain) return held.release();
      }) : pending;
      this.executions.add(execution);
      void execution.finally(() => this.executions.delete(execution)).catch(() => {});
      const started = performance.now();
      let output: ToolExecution;
      try { output = await cancellable(execution, bounded); }
      finally { this.usage.toolWaitMs += performance.now() - started; }
      signal.throwIfAborted();
      return output;
    } catch (failure) {
      signal.throwIfAborted();
      const message = limited(String(failure), 2000);
      result.error = { code: /^Error: ([A-Z][A-Z_]+)/.exec(message)?.[1] ?? 'TOOL_FAILED', message };
      return { result, citationIds: [] };
    } finally { await lease?.release(); }
  }
}
