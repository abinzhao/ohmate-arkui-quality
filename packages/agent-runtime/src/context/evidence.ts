import { contentHash, CORE_VERSION, type Evidence, type ToolResult, type ArtifactReference } from '@quallens/contracts';
import { redactValue } from '../providers/decision.js';
import { boundedString, limited } from './bounds.js';
import { shouldSpill, spillObservation, type SpillContext } from './spill.js';

export interface AgentObservation {
  id: string; tool: string; arguments: Record<string, unknown>;
  status: 'completed' | 'incomplete' | 'rejected'; observation: string;
  artifacts: ArtifactReference[]; truncated: boolean;
}
export class EvidenceLedger {
  readonly steps: AgentObservation[] = [];
  readonly evidence: Evidence[] = [];
  readonly missing: string[] = [];
  private readonly citations = new Set<string>();
  constructor(private readonly inputHash: string, private readonly textInputs: string[],
    private readonly spill?: SpillContext) {}
  acceptInput(text: string): void { this.textInputs.push(text); }
  /** 自动检索的知识在本轮开始时就已展示给模型；只登记有界 ID，不改变工具权限。 */
  acceptKnowledge(ids: string[]): void {
    for (const id of ids) if (typeof id === 'string' && id.length > 0 && id.length <= 100) this.citations.add(id);
  }
  /** 原生工具调用没有独立 citations 字段；最终回答只能引用本轮真实出现过的证据 ID。 */
  citationIds(): string[] { return [...this.citations]; }
  artifact(callId: string, index = 0): ArtifactReference {
    if (!Number.isSafeInteger(index) || index < 0 || index > 7) throw Error('ARTIFACT_RANGE');
    const reference = this.steps.find(step => step.id === callId)?.artifacts[index];
    if (!reference) throw Error('ARTIFACT_UNAVAILABLE');
    return { ...reference };
  }
  diagnosticText(value: unknown, max = 32000): string {
    const text = boundedString(value, 'text', max);
    if (![...this.textInputs, ...this.steps.map(s => s.observation)].some(source => source.includes(text)))
      throw Error('EVIDENCE_REQUIRED: 只分析用户输入或工具已读取的日志原文');
    return text;
  }
  /** 失败工具保留审计步骤，但不进入 missing 或可引用证据；是否硬失败由编排层决定。 */
  recordFailure(result: ToolResult, args: Record<string, unknown>): void {
    const observation = limited(`${result.error?.code ?? 'TOOL_FAILED'}: ${result.error?.message ?? ''}`, 2000);
    this.steps.push({ id: result.callId, tool: result.toolId, arguments: redactValue(args) as Record<string, unknown>,
      status: 'rejected', observation, artifacts: result.artifacts, truncated: false });
  }
  async record(result: ToolResult, args: Record<string, unknown>, citationIds: string[]): Promise<string> {
    const limit = result.toolId === 'ui-design.generate' ? 24000 : 12000;
    const full = result.error ? limited(`${result.error.code}: ${result.error.message}`, 2000)
      : JSON.stringify(redactValue(result.data));
    let observation = result.error ? full : limited(full, limit);
    let spill: { path: string; hash: string; bytes: number } | undefined;
    if (!result.error && this.spill && shouldSpill(this.spill, full)) {
      const saved = await spillObservation(this.spill, result.callId, full);
      if (saved.spilled) {
        observation = saved.text;
        if (saved.path) spill = { path: saved.path, hash: saved.hash, bytes: saved.bytes };
      } else if (saved.missing) this.missing.push(saved.missing);
    }
    const valid = result.status === 'completed' || result.status === 'incomplete';
    this.steps.push({ id: result.callId, tool: result.toolId, arguments: redactValue(args) as Record<string, unknown>,
      status: valid ? result.status as 'completed' | 'incomplete' : 'rejected', observation,
      artifacts: result.artifacts, truncated: result.truncated });
    if (valid) {
      this.citations.add(result.callId);
      // 只允许实际展示给模型的引用，不能使用被截断的候选身份。
      citationIds.filter(id => observation.includes(JSON.stringify(id))).forEach(id => this.citations.add(id));
      this.evidence.push({ id: result.callId, source: result.toolId, sourceVersion: CORE_VERSION, inputHash: this.inputHash,
        contentHash: contentHash(observation), createdAt: new Date().toISOString(),
        environment: { artifacts: result.artifacts, truncated: result.truncated, ...(spill ? { spill } : {}) },
        ...(result.artifacts[0] ? { artifactPath: result.artifacts[0].path } : {}), result: observation, missing: result.missing });
    }
    if (result.status !== 'completed')
      this.missing.push(`${result.toolId}: ${result.error?.code ?? result.status}`, ...result.missing);
    return observation;
  }
  verify(ids: string[], answer?: string): string[] {
    const missing: string[] = [];
    if (ids.some(id => !this.citations.has(id))) missing.push('模型引用无法与本轮证据匹配');
    if (this.evidence.length && !ids.length) missing.push('回答没有引用本轮工具证据');
    if (answer && this.evidence.length && ids.length) {
      const cited = this.steps.filter(step => ids.includes(step.id) && step.status !== 'rejected')
        .map(step => step.observation).join('\n');
      if (cited) {
        for (const token of supportTokens(answer).slice(0, 8)) {
          if (!cited.includes(token)) missing.push(`引用证据不支持建议中的关键标识：${token}`);
        }
      }
    }
    return missing;
  }
}

/** 提取建议中的可验证标识（规则ID与工程路径），用于拒绝“引用存在但不支持建议”。 */
export function supportTokens(answer: string): string[] {
  const text = answer.replace(/https?:\/\/\S+/g, ' ');
  const tokens = new Set<string>();
  for (const match of text.matchAll(/\b[A-Z][A-Z0-9]{2,}(?:-[A-Z0-9]+)+\b/g)) tokens.add(match[0]);
  for (const match of text.matchAll(/\b(?:[\w.-]+\/)*[\w.-]+\.(?:ets|tsx?|json5?|md|log|hap|har|zip)\b/g)) {
    if (match[0].length >= 4) tokens.add(match[0]);
  }
  return [...tokens];
}
