import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stableHash, type InputIdentity, type ToolResult } from '@quallens/contracts';
import { attachTaskReport, KnowledgeIndex, LazyKnowledgeIndex, type KnowledgeAccess } from '@quallens/core';
import { ApplicationTools, AnalysisPool, developmentHashes, markDevelopmentExposure, redactSecretsValue, runProjectScan, SourceReader, ToolchainService,
  type ToolRegistry, type ApprovalRequest, type AppGalleryExecutionContext } from '@quallens/agent-runtime';
import type { BuildSelection } from '@quallens/toolchain';

export interface CliResources { resources: string; workerEntry: URL }
/** 所有命令共用一套项目资源所有者；知识只在真正查询时加载。 */
export class CliHost {
  readonly app: ApplicationTools;
  readonly analysis: AnalysisPool;
  readonly toolchain: ToolchainService;
  private knowledge?: Promise<KnowledgeIndex>;
  constructor(readonly root: string, readonly resources: CliResources, private readonly selection: Partial<BuildSelection> = {},
    readonly approval?: (request: ApprovalRequest, respond: (decision: 'approve' | 'reject') => void) => void) {
    this.analysis = new AnalysisPool(resources.workerEntry, path.join(resources.resources, 'knowledge.json.gz'));
    this.toolchain = new ToolchainService(root, path.join(resources.resources, 'hvigor-plugin.cjs'), selection, this.analysis.execute);
    this.app = new ApplicationTools(root, { knowledge: this.loadKnowledge, analysis: this.analysis.execute,
      product: selection.product, onApproval: approval,
      configure: async (registry, signal, id) => {
        if (!id) await this.toolchain.configure(registry, signal);
        else if (/^(toolchain|device|emulator|localDocs|scaffold|heavy|deep|govern)\./.test(id) ||
          ['crash.collect', 'crash.inspect', 'quality.devecoCheck', 'quality.devecoScanner', 'quality.devecoCompat', 'quality.devecoCompatVersions',
            'design.verify', 'verify.run', 'test.serviceList', 'test.serviceRun'].includes(id))
          await this.toolchain.register(registry, id, signal);
      } });
    this.app.runtime.attach('analysis', this.analysis);
    this.app.runtime.attach('toolchain', this.toolchain);
  }
  loadKnowledge = (): Promise<KnowledgeIndex> => this.knowledge ??= KnowledgeIndex.load(path.join(this.resources.resources, 'knowledge.json.gz'))
    .catch(error => { if (error.code === 'ENOENT') throw Error('KNOWLEDGE_UNAVAILABLE: 缺少随包知识资源'); throw error; });
  /** Agent 首次知识查询才解压索引；普通聊天不承担加载成本。 */
  agentKnowledge = (): KnowledgeAccess => {
    try { return new LazyKnowledgeIndex(path.join(this.resources.resources, 'knowledge.json.gz')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw Error('KNOWLEDGE_UNAVAILABLE: 缺少随包知识资源');
      throw error;
    }
  };

  identity(input: unknown, thread?: string): InputIdentity {
    return { threadId: thread ?? `cli-${randomUUID()}`, turnId: `turn-${randomUUID()}`,
      generation: 1, inputHash: stableHash(input) };
  }
  call(id: string, args: Record<string, unknown>, signal: AbortSignal, context?: AppGalleryExecutionContext): Promise<ToolResult> {
    return this.app.call(id, args, signal, context);
  }
  async projectScan(options: { cache?: boolean; batch?: number }, signal: AbortSignal): Promise<ToolResult> {
    const sources = new SourceReader(this.root, []);
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
    const { run, missing } = await runProjectScan(this.root, { product: this.selection.product, ...options },
      bounded, this.analysis.execute, sources);
    if (run) {
      const changed = await sources.verify();
      if (changed.length) {
        run.missing.push(...changed);
        if (run.status === 'completed') run.status = 'incomplete';
        attachTaskReport(run);
      }
      await markDevelopmentExposure(this.root, [...new Set([...sources.hashes.values(), ...developmentHashes(run)])]);
    }
    bounded.throwIfAborted();
    return { callId: `call-${randomUUID()}`, toolId: 'quality.projectScan',
      status: run?.status === 'completed' ? 'completed' : 'incomplete', exitCode: null, truncated: false,
      data: run ? redactSecretsValue(run) : { findings: [] }, evidence: [], artifacts: [],
      missing: redactSecretsValue(run ? [...run.missing, ...run.errors] : missing) as string[] };
  }
  runTool(id: string, configure: (registry: ToolRegistry, signal: AbortSignal) => Promise<void>, signal: AbortSignal,
    args: Record<string, unknown> = {}): Promise<ToolResult> {
    const identity = this.identity({ id, args });
    return this.app.runtime.runTool(identity, id, args, configure, { signal, onApproval: this.approval ? request =>
      this.approval!(request, decision => this.app.runtime.approve(identity, request.id, decision)) : undefined });
  }
  close(): Promise<void> { return this.app.close(); }
}
