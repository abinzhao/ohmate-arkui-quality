import type { ModelMessage } from '@quallens/contracts';

// Conservative local estimate: CJK roughly one token per character, other text
// four characters per token, plus per-message envelope. This is only used for
// compaction thresholds; provider usage remains authoritative when reported.
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af\u3040-\u30ff]/g;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  const other = Math.max(0, text.length - cjk);
  return Math.ceil(cjk + other / 4) + 4;
}

export function estimateMessageTokens(message: ModelMessage): number {
  return estimateTokens(message.content) + (message.toolCalls?.length
    ? estimateTokens(JSON.stringify(message.toolCalls)) : 0) + 4;
}

export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  let total = 0;
  for (const message of messages) total += estimateMessageTokens(message);
  return total;
}
