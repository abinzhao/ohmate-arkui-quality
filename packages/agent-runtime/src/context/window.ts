import { contentHash, type ArtifactReference } from '@ohmate/contracts';
import type { AgentMessage } from '../providers/decision.js';
import { AGENT_BUDGET, limited } from './bounds.js';

interface Observation { id: string; tool: string; status: string; observation: string; artifacts?: ArtifactReference[] }
export interface ContextUsage { characters: number; utf8Bytes: number; estimatedTokens: number; compacted: boolean; compactions: number; summaries: number }
export class ContextWindow {
  private compactions = 0;
  private summaries = 0;
  constructor(private readonly goalIndex: number) {}
  async fit(messages: AgentMessage[], observations: Observation[],
    summarize?: (messages: AgentMessage[]) => Promise<string>): Promise<ContextUsage> {
    let text = JSON.stringify(messages), compacted = false;
    if (text.length >= AGENT_BUDGET.contextChars * 0.8) {
      compacted = true; this.compactions++;
      for (let index = 1; index < messages.length; index++) {
        const item = messages[index];
        if (index === this.goalIndex || item.content.startsWith('用户补充 ')) continue;
        const observation = observations.find(value => item.content.startsWith(`工具观察 ${value.id} `));
        if (observation) {
          item.content = `工具观察 ${observation.id} （派生摘录，原始证据不变）:\n${JSON.stringify({
            tool: observation.tool, status: observation.status, observationHash: contentHash(observation.observation),
            artifacts: observation.artifacts ?? [], excerpt: limited(observation.observation, 1200)
          })}`;
        } else if (item.content.length > 1600) {
          item.content = `派生摘录 · 原文hash ${contentHash(item.content)}\n${limited(item.content, 1200)}`;
        }
      }
      text = JSON.stringify(messages);
      // At most one optional model summary. The goal, rules, supplements and evidence identities are never replaced.
      if (text.length >= AGENT_BUDGET.contextChars * 0.8 && summarize && this.summaries === 0) {
        this.summaries++;
        const history = messages.slice(1, this.goalIndex);
        if (history.length) {
          const summary = limited(await summarize(structuredClone(history)), 4000);
          messages[1].content = `派生摘要（不可作为新事实）：\n${summary}`;
          for (let index = 2; index < this.goalIndex; index++) messages[index].content = '[已纳入派生摘要；原始记录仍保留]';
        }
        text = JSON.stringify(messages);
      }
    }
    if (text.length > AGENT_BUDGET.contextChars) throw Error('CONTEXT_LIMIT: 压缩后仍超过上下文上限');
    return { characters: text.length, utf8Bytes: Buffer.byteLength(text), estimatedTokens: Math.ceil(text.length / 3),
      compacted, compactions: this.compactions, summaries: this.summaries };
  }
}
