import { validateLocalEndpoint } from '@quallens/core';

export const DEEPSEEK_ENDPOINT = /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/;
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
export function outputTokens(config: { type: string; endpoint: string; maxOutputTokens?: number }, probe = false) {
  const count = probe ? 1 : config.maxOutputTokens ?? 4096;
  return config.type === 'openai' && remoteBase(config.endpoint).hostname === 'api.openai.com'
    ? { max_completion_tokens: count } : { max_tokens: count };
}
