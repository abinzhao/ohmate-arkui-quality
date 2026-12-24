import type { ModelCapabilities, ProviderConfig } from '@quallens/contracts';

const verification = { method: 'adapter-contract; per-chunk parse and final finish_reason check', verifiedAt: null };
const DEFAULT_LEVELS: Record<ProviderConfig['type'], ModelCapabilities['reasoningLevels']> = {
  deepseek: ['high', 'max'],
  local: [],
  openai: [],
  anthropic: []
};
/** 能力来自适配器表并由配置覆盖；显式声明不支持的档位会直接失败，不静默忽略。 */
export function providerCapabilities(config: ProviderConfig): ModelCapabilities {
  let toolCalling = config.type !== 'local';
  let reasoningLevels = [...DEFAULT_LEVELS[config.type]];
  const officialDeepseek = config.type === 'deepseek' &&
    /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/.test(config.endpoint);
  const flash = officialDeepseek && config.model === 'deepseek-flash';
  let contextTokens: number | null = flash ? 1_000_000 : null;
  let images = config.type !== 'local' && !officialDeepseek;
  if (config.capabilities?.tools !== undefined) toolCalling = config.capabilities.tools;
  if (config.capabilities?.reasoning === false) reasoningLevels = [];
  else if (config.capabilities?.reasoning === true && reasoningLevels.length === 0 && config.type !== 'anthropic')
    reasoningLevels = ['low', 'medium', 'high'];
  if (config.type === 'anthropic' && config.capabilities?.reasoning === true)
    throw Error('MODEL_REASONING: Anthropic 签名推理续接尚未支持');
  if (!flash && config.capabilities?.contextTokens !== undefined) contextTokens = config.capabilities.contextTokens;
  if (!officialDeepseek && config.capabilities?.images !== undefined) images = config.capabilities.images;
  const effort = officialDeepseek && (config.reasoning === 'low' || config.reasoning === 'medium') ? 'high' : config.reasoning;
  if (effort && effort !== 'off' && !reasoningLevels.includes(effort))
    throw Error('MODEL_REASONING: 当前适配器不支持所选推理档位');
  return { structuredOutput: true, toolCalling, streaming: true, inputModalities: images ? ['text', 'image'] : ['text'],
    reasoningLevels, contextTokens, ...(flash ? { maxOutputTokens: 384_000 } : {}),
    verification: flash ? { method: 'DeepSeek 官方模型文档 / quick_start/pricing · guides/thinking_mode', verifiedAt: null } : verification };
}
export function reasoningEnabled(config: ProviderConfig): boolean {
  return Boolean(config.reasoning && config.reasoning !== 'off') && providerCapabilities(config).reasoningLevels.length > 0;
}
/** Flash 的旧 low/medium 配置按官方规则映射到 high。 */
export function deepseekEffort(config: ProviderConfig): 'high' | 'max' {
  if (config.reasoning === 'max') return 'max';
  return 'high';
}
