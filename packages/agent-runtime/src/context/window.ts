import { contentHash, type ArtifactReference, type ModelMessage } from '@quallens/contracts';
import { AGENT_BUDGET, limited } from './bounds.js';
import { estimateMessageTokens, estimateMessagesTokens } from './tokens.js';

interface Observation { id: string; tool: string; status: string; observation: string; artifacts?: ArtifactReference[] }
export interface ContextUsage {
  characters: number; utf8Bytes: number; estimatedTokens: number; compacted: boolean; compactions: number; summaries: number;
  thresholdTokens?: number; retainedMessages?: number;
}
export interface ContextWindowOptions {
  /** Model context window in tokens; defaults from the character budget. */
  windowTokens?: number;
  /** Tokens reserved for the next model output. */
  outputReserve?: number;
  /** Fixed block reserve from the harness (schema/tool metadata). */
  blockReserve?: number;
  maxSummaryChars?: number;
}
const DEFAULT_BLOCK_RESERVE = 65536;
export class ContextWindow {
  private compactions = 0;
  private summaries = 0;
  private readonly windowTokens: number;
  private readonly outputReserve: number;
  private readonly blockReserve: number;
  private readonly maxSummaryChars: number;
  constructor(private readonly goalIndex: number, private readonly limitChars: number = AGENT_BUDGET.contextChars,
    options: ContextWindowOptions = {}) {
    this.windowTokens = Math.max(1024, options.windowTokens ?? Math.ceil(limitChars / 1.2));
    this.outputReserve = Math.max(256, options.outputReserve ?? Math.min(8192, Math.floor(this.windowTokens * 0.05)));
    this.blockReserve = Math.max(0, options.blockReserve ??
      Math.min(DEFAULT_BLOCK_RESERVE, Math.floor(this.windowTokens * 0.2)));
    this.maxSummaryChars = Math.max(4000, options.maxSummaryChars ?? 65536);
  }
  /** `min(0.8W, W−O−B)` with a floor so tiny windows still compact deterministically. */
  get thresholdTokens(): number {
    return Math.max(1024, Math.floor(Math.min(this.windowTokens * 0.8,
      this.windowTokens - this.outputReserve - this.blockReserve)));
  }
  private trimObservations(messages: ModelMessage[], observations: Observation[], keepFrom: number): void {
    for (let index = 1; index < messages.length; index++) {
      const item = messages[index]!;
      if (index === this.goalIndex || item.content.startsWith('用户补充 ')) continue;
      const observation = observations.find(value => item.content.startsWith(`工具观察 ${value.id} `));
      if (observation) {
        item.content = `工具观察 ${observation.id} （派生摘录，原始证据不变）:\n${JSON.stringify({
          tool: observation.tool, status: observation.status, observationHash: contentHash(observation.observation),
          artifacts: observation.artifacts ?? [], excerpt: limited(observation.observation, 1200)
        })}`;
      } else if (index < keepFrom && item.content.length > 1600) {
        item.content = `派生摘录 · 原文hash ${contentHash(item.content)}\n${limited(item.content, 1200)}`;
      }
    }
  }
  /** Keep the most recent 16% of the (W−O) budget verbatim; summarize the older history. */
  private retentionStart(messages: ModelMessage[], historyEnd: number): { cutoff: number; retained: number } {
    const budget = Math.max(512, Math.floor((this.windowTokens - this.outputReserve) * 0.16));
    let tokens = 0, cutoff = historyEnd;
    while (cutoff > 1 && tokens < budget) {
      const next = messages[cutoff - 1]!;
      const size = estimateMessageTokens(next);
      if (tokens + size > budget) break;
      tokens += size; cutoff -= 1;
    }
    // A tool result must stay with the assistant message that requested it.
    while (cutoff > 1) {
      const previous = messages[cutoff - 1]!;
      if (previous.role === 'tool' || previous.toolCalls?.length) cutoff -= 1;
      else break;
    }
    return { cutoff: Math.max(1, cutoff), retained: historyEnd - Math.max(1, cutoff) };
  }
  async fit(messages: ModelMessage[], observations: Observation[],
    summarize?: (messages: ModelMessage[]) => Promise<string>, force = false): Promise<ContextUsage> {
    let compacted = false;
    let text = JSON.stringify(messages);
    let tokens = estimateMessagesTokens(messages);
    const over = () => tokens >= this.thresholdTokens || text.length >= this.limitChars * 0.7;
    // A large fixed system block alone must not force compaction before there is
    // any conversation worth compacting; the goal and first turn stay verbatim.
    const conversationTokens = messages.reduce((sum, message, index) =>
      index === 0 ? sum : sum + estimateMessageTokens(message), 0);
    const eligible = conversationTokens > 2048;
    if (force || (over() && eligible)) {
      compacted = true; this.compactions++;
      const historyEnd = Math.max(1, this.goalIndex);
      let { cutoff, retained } = this.retentionStart(messages, historyEnd);
      this.trimObservations(messages, observations, cutoff);
      text = JSON.stringify(messages); tokens = estimateMessagesTokens(messages);
      // A summary costs another model call, so it only runs under real pressure:
      // 70% of the character budget or 90% of the model window. Deterministic
      // trimming still handles the soft token budget on its own.
      const pressure = () => text.length >= this.limitChars * 0.7 || tokens >= this.windowTokens * 0.9;
      // Budget pressure retries once; overflow is retried once more before failing.
      for (let attempt = 0; attempt < 2 && pressure(); attempt++) {
        if (!summarize || this.summaries >= 2) break;
        let history = messages.slice(1, cutoff);
        // Fixed system/goal blocks can exceed the pressure limit while the whole
        // history still fits the 16% retention window. Under real pressure the
        // older history must still be summarized; the goal stays verbatim.
        if (!history.length && this.goalIndex > 2) {
          cutoff = this.goalIndex;
          retained = historyEnd - cutoff;
          history = messages.slice(1, cutoff);
        }
        if (!history.length) break;
        if (history.every(item => item.content.startsWith('<compacted-summary>') ||
          item.content.startsWith('[已纳入派生摘要'))) break;
        this.summaries++;
        const summary = limited(await summarize(structuredClone(history)), this.maxSummaryChars);
        messages[1]!.content = `<compacted-summary>\n派生摘要（不可作为新事实；逐字保留最近 ${retained} 条历史）：\n${summary}\n</compacted-summary>`;
        for (let index = 2; index < cutoff; index++) {
          const item = messages[index]!;
          // Keep tool-call/result pairing: only the content shrinks, roles stay.
          item.content = '[已纳入派生摘要；原始记录仍保留]';
        }
        text = JSON.stringify(messages); tokens = estimateMessagesTokens(messages);
      }
      if (pressure()) {
        // Overflow retry: deterministic aggressive trim without another model call.
        for (let index = 1; index < messages.length; index++) {
          if (index === this.goalIndex) continue;
          const item = messages[index]!;
          if (item.content.length > 600) item.content = limited(item.content, 600);
        }
        text = JSON.stringify(messages); tokens = estimateMessagesTokens(messages);
      }
    }
    if (text.length > this.limitChars) throw Error('CONTEXT_LIMIT: 压缩后仍超过上下文上限');
    return { characters: text.length, utf8Bytes: Buffer.byteLength(text), estimatedTokens: tokens,
      compacted, compactions: this.compactions, summaries: this.summaries,
      thresholdTokens: this.thresholdTokens, retainedMessages: compacted ? messages.length - 1 : undefined };
  }
}
