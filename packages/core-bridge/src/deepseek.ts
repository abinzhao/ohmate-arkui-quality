import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { redact, type CrashModelTransport } from '@ohmate/core';

const execute = promisify(execFile);
class ModelError extends Error {}
async function credential(signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  let key = process.env.DEEPSEEK_API_KEY;
  if (!key && process.platform === 'darwin') {
    try {
      const result = await execute('/usr/bin/security',
        ['find-generic-password', '-s', 'io.ohmate.deepseek', '-a', 'default', '-w'],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 8192, signal });
      key = result.stdout.trim();
    } catch {
      if (signal.aborted) signal.throwIfAborted();
      throw new ModelError('MODEL_CREDENTIAL: 请配置 DEEPSEEK_API_KEY 或 macOS 钥匙串 io.ohmate.deepseek/default');
    }
  }
  if (!key || key.length > 4096 || /[\s\0]/.test(key))
    throw new ModelError('MODEL_CREDENTIAL: DeepSeek 凭据缺失或格式无效');
  return key;
}
/** Only an explicitly selected provider may access this fixed remote origin. */
export function deepseekTextModel(config: { endpoint: string; model: string }): CrashModelTransport {
  if (!/^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/.test(config.endpoint))
    throw new ModelError('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  if (typeof config.model !== 'string' || !config.model.trim() || config.model.length > 200 || /[\s\0]/.test(config.model))
    throw new ModelError('MODEL_ID: DeepSeek 模型 ID 无效');
  const url = new URL(config.endpoint);
  url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
  return {
    identity: { provider: 'deepseek', endpoint: config.endpoint, model: config.model },
    async complete(messages, outerSignal) {
      const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(45000)]);
      try {
        signal.throwIfAborted();
        const key = await credential(signal);
        const safeMessages = messages.map(({ role, content }) => ({ role, content: redact(content.split(key).join('[redacted-key]')) }));
        const body = JSON.stringify({ model: config.model, messages: safeMessages, temperature: 0,
          max_tokens: 4096, stream: false, thinking: { type: 'disabled' }, response_format: { type: 'json_object' } });
        if (Buffer.byteLength(body) > 192 * 1024) throw new ModelError('MODEL_INPUT_LIMIT');
        const response = await fetch(url, { method: 'POST', headers: {
          'content-type': 'application/json', authorization: `Bearer ${key}`
        }, body, redirect: 'error', signal });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new ModelError(`MODEL_HTTP: ${response.status}`);
        }
        const reader = response.body.getReader(), parts: Uint8Array[] = [];
        let bytes = 0;
        try {
          for (;;) {
            signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            if ((bytes += next.value.length) > 256 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
            parts.push(next.value);
          }
        } finally { await reader.cancel(); }
        signal.throwIfAborted();
        const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
        const choice = value.choices?.[0];
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' ||
          !choice.message.content.trim() || choice.message.tool_calls?.length)
          throw new ModelError('MODEL_INCOMPLETE: 模型未完整返回正文');
        if (Buffer.byteLength(choice.message.content) > 64000) throw new ModelError('MODEL_OUTPUT_LIMIT');
        return redact(choice.message.content.split(key).join('[redacted-key]'));
      } catch (error) {
        // Never propagate fetch/JSON/keychain errors: they may contain request data or credentials.
        if (outerSignal.aborted) throw new ModelError('CANCELLED');
        if (signal.aborted) throw new ModelError('MODEL_TIMEOUT');
        if (error instanceof ModelError) throw error;
        throw new ModelError('MODEL_TRANSPORT: DeepSeek 连接、重定向或响应格式错误');
      }
    }
  };
}
