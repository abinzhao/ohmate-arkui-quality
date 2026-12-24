/**
 * 任务型输出预算：4096 只是普通对话的默认值，不是全局上限。
 * 参考 Codex/Trae 的做法，按“这一轮要产出什么”分配 max_tokens，
 * 再受用户显式配置、模型上下文窗口和输入估算共同约束。
 */
export type OutputProfile = 'probe' | 'chat' | 'agent' | 'design-single' | 'design-suite' | 'review';

export const OUTPUT_BUDGETS: Readonly<Record<OutputProfile, number>> = Object.freeze({
  /** 连通性测试只验证协议与鉴权，不生成正文。 */
  probe: 1,
  /** 普通对话：短回答，控制成本与延迟。 */
  chat: 4096,
  /** 工具循环：需要容纳工具参数、观察摘要和最终说明。 */
  agent: 8192,
  /** 单页 UI 设计：一份结构化 spec。 */
  'design-single': 8192,
  /** 整套 UI 设计：2–6 页结构化 document。 */
  'design-suite': 12288,
  /** 设计审阅 / AppGallery AI：多条结构化结论。 */
  review: 8192
});

/**
 * DeepSeek 等推理模型的 reasoning token 计入 max_tokens；
 * 4K 预算会被思考过程直接吃光，导致正文被截断。
 */
export const REASONING_OUTPUT_FLOOR = 32768;
/** 为协议字段、工具结果回填和模型收尾预留的上下文空间。 */
export const CONTEXT_RESERVE_TOKENS = 1024;
export const MIN_OUTPUT_TOKENS = 256;

export interface OutputBudgetInput {
  profile: OutputProfile;
  /** 用户在模型设置中显式配置的 maxOutputTokens；优先级高于任务默认值。 */
  requested?: number;
  maxOutputTokens?: number;
  /** 是否启用推理；启用时输出预算至少提升到 REASONING_OUTPUT_FLOOR。 */
  reasoning?: boolean;
  /** 用户配置的上下文窗口；未知时不做窗口裁剪。 */
  contextTokens?: number | null;
  /** 本轮输入 token 的保守估算；与 contextTokens 同时存在时才裁剪。 */
  estimatedInputTokens?: number;
}

/**
 * 混合中英文与 JSON 的保守估算：实测约 0.33 token/字符，
 * 这里按 0.5 预留，避免低估输入挤占输出空间。
 */
export function estimateInputTokens(messages: readonly { content: string }[]): number {
  let characters = 0;
  for (const message of messages) characters += message.content.length;
  return Math.ceil(characters / 2);
}

/** 解析本轮实际发送给提供方的 max_tokens；超上下文时明确失败而不是静默截断。 */
export function outputBudget(input: OutputBudgetInput): number {
  let value = input.profile === 'probe' ? OUTPUT_BUDGETS.probe
    : input.requested ?? OUTPUT_BUDGETS[input.profile];
  if (input.reasoning && input.profile !== 'probe') value = Math.max(value, REASONING_OUTPUT_FLOOR);
  if (input.maxOutputTokens != null) value = Math.min(value, input.maxOutputTokens);
  if (input.contextTokens != null && input.estimatedInputTokens != null) {
    const available = input.contextTokens - input.estimatedInputTokens - CONTEXT_RESERVE_TOKENS;
    if (available < MIN_OUTPUT_TOKENS)
      throw Error(`MODEL_CONTEXT_EXCEEDED: 输入约 ${input.estimatedInputTokens} tokens，` +
        `已接近上下文窗口 ${input.contextTokens}（需为输出保留至少 ${MIN_OUTPUT_TOKENS}），请提高上下文上限或缩短输入`);
    value = Math.min(value, available);
  }
  return Math.max(1, Math.floor(value));
}
