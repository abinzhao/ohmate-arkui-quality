import type { ModelMessage } from '@quallens/contracts';

// Conservative local estimate: CJK roughly one token per character, other text
// four characters per token, plus per-message envelope. Provider usage remains
// authoritative and calibrates this estimate when reported.
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af\u3040-\u30ff]/g;
const MESSAGE_OVERHEAD = 4;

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

/** 不序列化完整消息即可度量字符规模，避免每轮对上下文调用 JSON.stringify。 */
export function measureMessageCharacters(message: ModelMessage): number {
  let total = message.content.length + 32;
  if (message.toolCalls?.length) {
    for (const call of message.toolCalls) total += call.id.length + call.name.length + call.arguments.length + 24;
  }
  if (message.reasoning) total += message.reasoning.length;
  if (message.images?.length) {
    for (const image of message.images) total += image.base64.length + 32;
  }
  return total;
}

export function measureMessages(messages: readonly ModelMessage[]): { characters: number; tokens: number } {
  let characters = 0, tokens = 0;
  for (const message of messages) {
    characters += measureMessageCharacters(message);
    tokens += estimateMessageTokens(message);
  }
  return { characters, tokens };
}

export interface TokenMeterOptions {
  provider?: string;
  model?: string;
}

export interface TokenMeterSnapshot {
  version: 'quallens.token-meter/1';
  provider: string;
  model: string;
  inputCalibration: number;
  outputCalibration: number;
  samples: number;
  actualInputTokens: number | null;
  actualOutputTokens: number | null;
  estimatedInputTokens: number;
}

/**
 * Token 计量器：本地估算 + 响应 usage 回填校准。
 * 校准系数有界在 0.25–4 之间；未收到 usage 时保持 neutral，不把估算当成实测。
 */
export class TokenMeter {
  private readonly provider: string;
  private readonly model: string;
  private inputRatio = 1;
  private outputRatio = 1;
  private samples = 0;
  private actualInput: number | null = null;
  private actualOutput: number | null = null;
  private lastEstimatedInput = 0;
  private lastEstimatedOutput = 0;

  constructor(options: TokenMeterOptions = {}) {
    this.provider = options.provider ?? 'unknown';
    this.model = options.model ?? 'unknown';
  }

  estimateText(text: string): number {
    return Math.max(1, Math.ceil(estimateTokens(text) * this.inputRatio));
  }

  estimateMessages(messages: readonly ModelMessage[]): number {
    const raw = estimateMessagesTokens(messages);
    this.lastEstimatedInput = Math.max(1, Math.ceil(raw * this.inputRatio));
    return this.lastEstimatedInput;
  }

  /** 记录本轮模型用量；只有提供方返回整数 token 时才回填校准与合计。 */
  recordUsage(usage: { inputTokens: number | null; outputTokens: number | null } | null,
    messages?: readonly ModelMessage[]): void {
    if (!usage) return;
    const raw = messages ? estimateMessagesTokens(messages) : 0;
    let recorded = false;
    if (Number.isSafeInteger(usage.inputTokens) && usage.inputTokens! >= 0) {
      this.actualInput = (this.actualInput ?? 0) + usage.inputTokens!;
      if (raw > 0) this.inputRatio = Math.min(4, Math.max(0.25, usage.inputTokens! / raw));
      recorded = true;
    }
    if (Number.isSafeInteger(usage.outputTokens) && usage.outputTokens! >= 0) {
      this.actualOutput = (this.actualOutput ?? 0) + usage.outputTokens!;
      recorded = true;
    }
    if (recorded) this.samples++;
  }

  /** 供报告/比较脚本读取；不包含提示词或回答原文。 */
  snapshot(): TokenMeterSnapshot {
    return {
      version: 'quallens.token-meter/1',
      provider: this.provider,
      model: this.model,
      inputCalibration: Number(this.inputRatio.toFixed(4)),
      outputCalibration: Number(this.outputRatio.toFixed(4)),
      samples: this.samples,
      actualInputTokens: this.actualInput,
      actualOutputTokens: this.actualOutput,
      estimatedInputTokens: this.lastEstimatedInput
    };
  }
}
