import { validateLocalEndpoint } from '@ohmate/core';

export const DEEPSEEK_ENDPOINT = /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/;
export const ANTHROPIC_ENDPOINT = /^https:\/\/api\.anthropic\.com(?:\/v1)?\/?$/;
const LOOPBACK = new Set(['127.0.0.1', '[::1]', '::1']);
/** 数字回环允许任意已知 Provider 协议，便于本地代理与验证；公网只接受明确列出的官方地址。 */
export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return ['http:', 'https:'].includes(url.protocol) && LOOPBACK.has(url.hostname) &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
export function localChatUrl(endpoint: string): URL { return validateLocalEndpoint(endpoint); }
export function deepseekChatUrl(endpoint: string): URL {
  if (!DEEPSEEK_ENDPOINT.test(endpoint)) throw Error('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  const url = new URL(endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return url;
}
export function anthropicMessagesUrl(endpoint: string): URL {
  if (!ANTHROPIC_ENDPOINT.test(endpoint) && !isLoopbackEndpoint(endpoint))
    throw Error('MODEL_ENDPOINT: Anthropic 仅允许 https://api.anthropic.com 或数字回环');
  const url = new URL(endpoint);
  url.pathname = `${url.pathname.replace(/\/$/, '')}/messages`;
  return url;
}
