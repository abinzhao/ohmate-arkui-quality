import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { stableHash, type InputIdentity, type ToolResult } from '@ohmate/contracts';
import { KnowledgeIndex } from '@ohmate/core';
import { ApplicationTools, AnalysisPool, ToolchainService, McpManager, SkillLibrary, loadProjectSkills,
  registerConfigOperation, type ToolRegistry, type ApprovalRequest } from '@ohmate/agent-runtime';
import type { BuildSelection } from '@ohmate/toolchain';

export interface CliResources { resources: string; workerEntry: URL }
/** 所有命令共用一套项目资源所有者；知识只在真正查询时加载。 */
export class CliHost {
  readonly app: ApplicationTools;
  readonly analysis: AnalysisPool;
  readonly toolchain: ToolchainService;
  readonly mcp: McpManager;
  private knowledge?: Promise<KnowledgeIndex>;
  private builtin?: Promise<SkillLibrary>;
  constructor(readonly root: string, readonly resources: CliResources, selection: Partial<BuildSelection> = {},
    readonly approval?: (request: ApprovalRequest, respond: (decision: 'approve' | 'reject') => void) => void) {
    this.analysis = new AnalysisPool(resources.workerEntry, path.join(resources.resources, 'knowledge.json.gz'));
    this.toolchain = new ToolchainService(root, path.join(resources.resources, 'hvigor-plugin.cjs'), selection, this.analysis.execute);
    this.mcp = new McpManager(root);
    this.app = new ApplicationTools(root, { knowledge: this.loadKnowledge, analysis: this.analysis.execute,
      skills: this.loadSkills, product: selection.product, onApproval: approval,
      configure: async (registry, signal, id) => {
        if (!id) await this.toolchain.configure(registry, signal);
        else if (/^(toolchain|device|emulator|localDocs|scaffold|heavy|deep|govern)\./.test(id)) await this.toolchain.register(registry, id, signal);
      } });
    this.app.runtime.attach('analysis', this.analysis);
    this.app.runtime.attach('toolchain', this.toolchain);
    this.app.runtime.attach('mcp', this.mcp);
  }
  loadKnowledge = (): Promise<KnowledgeIndex> => this.knowledge ??= KnowledgeIndex.load(path.join(this.resources.resources, 'knowledge.json.gz'))
    .catch(error => { if (error.code === 'ENOENT') throw Error('KNOWLEDGE_UNAVAILABLE: 缺少随包知识资源'); throw error; });
  loadSkills = async (): Promise<SkillLibrary> => {
    this.builtin ??= SkillLibrary.fromBundle(path.join(this.resources.resources, 'skills.json'));
    return loadProjectSkills(this.root, await this.builtin, os.homedir());
  };
  identity(input: unknown, thread?: string): InputIdentity {
    return { threadId: thread ?? `cli-${randomUUID()}`, turnId: `turn-${randomUUID()}`,
      generation: 1, inputHash: stableHash(input) };
  }
  call(id: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    return this.app.call(id, args, signal);
  }
  runTool(id: string, configure: (registry: ToolRegistry, signal: AbortSignal) => Promise<void>, signal: AbortSignal): Promise<ToolResult> {
    const identity = this.identity({ id });
    return this.app.runtime.runTool(identity, id, {}, configure, { signal, onApproval: this.approval ? request =>
      this.approval!(request, decision => this.app.runtime.approve(identity, request.id, decision)) : undefined });
  }
  /** 配置更新同样绑定旧revision和候选hash；启动进程仍需下一次独立审批。 */
  async updateConfig(candidate: unknown, revision: number, description: string, signal: AbortSignal): Promise<ToolResult> {
    return this.runTool('config.update', async registry => {
      await registerConfigOperation(registry, this.root, candidate, revision, description);
    }, signal);
  }
  close(): Promise<void> { return this.app.close(); }
}
