import { validateLocalEndpoint } from '@quallens/core';
import { outputBudget, type OutputProfile } from './budget.js';

export const DEEPSEEK_ENDPOINT = /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/;
/** 只有这些官方主机允许隐式使用默认环境凭据；自定义 Origin 必须显式配置凭据引用。 */
const OFFICIAL_HOSTS: Record<string, string> = { openai: 'api.openai.com', anthropic: 'api.anthropic.com' };
export function officialProviderHost(config: { type: string; endpoint: string }): string | undefined {
  const expected = OFFICIAL_HOSTS[config.type];
  if (!expected) return undefined;
  try {
    const url = remoteBase(config.endpoint);
    return url.hostname === expected && (!url.port || url.port === '443') ? expected : undefined;
  } catch { return undefined; }
}
export function localChatUrl(endpoint: string): URL { return validateLocalEndpoint(endpoint); }
export function deepseekChatUrl(endpoint: string): URL {
  if (!DEEPSEEK_ENDPOINT.test(endpoint)) throw Error('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  const url = new URL(endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return url;
}
export function remoteBase(endpoint: string): URL {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw Error('MODEL_ENDPOINT'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
    url.search || url.hash || !/^https:\/\//.test(endpoint)) throw Error('MODEL_ENDPOINT');
  return url;
}
export function providerUrl(config: { type: string; endpoint: string }): URL {
  if (config.type === 'local') return localChatUrl(config.endpoint);
  if (config.type === 'deepseek') return deepseekChatUrl(config.endpoint);
  const url = remoteBase(config.endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + (config.type === 'anthropic' ? '/messages' : '/chat/completions');
  return url;
}
/** 官方 OpenAI 使用新参数名；兼容协议保持常见 max_tokens。 */
export function outputTokens(config: { type: string; endpoint: string; maxOutputTokens?: number;
  reasoning?: string; capabilities?: { contextTokens?: number | null } },
  profile: OutputProfile = 'chat', estimatedInputTokens?: number) {
  const count = outputBudget({ profile, requested: config.maxOutputTokens,
    reasoning: config.reasoning !== undefined && config.reasoning !== 'off',
    contextTokens: config.capabilities?.contextTokens, estimatedInputTokens });
  return config.type === 'openai' && remoteBase(config.endpoint).hostname === 'api.openai.com'
    ? { max_completion_tokens: count } : { max_tokens: count };
}
