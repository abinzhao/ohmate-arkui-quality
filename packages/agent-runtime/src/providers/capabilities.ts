import type { ModelCapabilities, ProviderConfig } from '@quallens/contracts';

const verification = { method: 'adapter-contract; per-chunk parse and final finish_reason check', verifiedAt: null };
const DEFAULT_LEVELS: Record<ProviderConfig['type'], ModelCapabilities['reasoningLevels']> = {
  deepseek: ['low', 'high', 'max'],
  local: [],
  openai: [],
  anthropic: []
};
/** 能力来自适配器表并由配置覆盖；显式声明不支持的档位会直接失败，不静默忽略。 */
export function providerCapabilities(config: ProviderConfig): ModelCapabilities {
  let toolCalling = config.type !== 'local';
  let reasoningLevels = [...DEFAULT_LEVELS[config.type]];
  let contextTokens: number | null = null;
  let images = config.type !== 'local';
  if (config.capabilities?.tools !== undefined) toolCalling = config.capabilities.tools;
  if (config.capabilities?.reasoning === false) reasoningLevels = [];
  else if (config.capabilities?.reasoning === true && reasoningLevels.length === 0 && config.type !== 'anthropic')
    reasoningLevels = ['low', 'medium', 'high'];
  if (config.type === 'anthropic' && config.capabilities?.reasoning === true)
    throw Error('MODEL_REASONING: Anthropic 签名推理续接尚未支持');
  if (config.capabilities?.contextTokens !== undefined) contextTokens = config.capabilities.contextTokens;
  if (config.capabilities?.images !== undefined) images = config.capabilities.images;
  if (config.reasoning && config.reasoning !== 'off' && !reasoningLevels.includes(config.reasoning))
    throw Error('MODEL_REASONING: 当前适配器不支持所选推理档位');
  return { structuredOutput: true, toolCalling, streaming: true, inputModalities: images ? ['text', 'image'] : ['text'],
    reasoningLevels, contextTokens, verification };
}
export function reasoningEnabled(config: ProviderConfig): boolean {
  return config.reasoning !== 'off' && providerCapabilities(config).reasoningLevels.length > 0;
}
/** DeepSeek 接受 low/high/max；medium 提升为 high，未配置时保持默认 high。 */
export function deepseekEffort(config: ProviderConfig): 'low' | 'high' | 'max' {
  if (config.reasoning === 'low') return 'low';
  if (config.reasoning === 'max') return 'max';
  return 'high';
}
