import { validateLocalEndpoint } from '@quallens/core';

export const DEEPSEEK_ENDPOINT = /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/;
export function localChatUrl(endpoint: string): URL { return validateLocalEndpoint(endpoint); }
export function deepseekChatUrl(endpoint: string): URL {
  if (!DEEPSEEK_ENDPOINT.test(endpoint)) throw Error('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  const url = new URL(endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return url;
}

