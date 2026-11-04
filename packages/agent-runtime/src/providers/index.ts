import { stableHash, type ModelSnapshot, type ProviderConfig } from '@ohmate/contracts';
import { execFileSync } from 'node:child_process';
import { redact, validateLocalEndpoint, type CrashModelTransport } from '@ohmate/core';
import { deepseekTextModel } from './deepseek.js';
export { deepseekTextModel };

class ModelError extends Error {}
export function validateProvider(value: unknown): ProviderConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_PROVIDER');
  const config = value as ProviderConfig;
  if (!['local', 'deepseek'].includes(config.type)) throw Error('MODEL_PROVIDER');
  if (Object.keys(value).some(key => !['type', 'endpoint', 'model'].includes(key))) throw Error('MODEL_CONFIG');
  if (typeof config.model !== 'string' || !config.model.trim() || config.model.length > 200 || /[\s\0]/.test(config.model))
    throw Error('MODEL_ID');
  if (typeof config.endpoint !== 'string' || config.endpoint.length > 4096) throw Error('MODEL_ENDPOINT');
  if (config.type === 'local') validateLocalEndpoint(config.endpoint);
  else if (!/^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/.test(config.endpoint)) throw Error('MODEL_ENDPOINT');
  return { ...config };
}
export function localTextModel(config: { endpoint: string; model: string }): CrashModelTransport {
  validateProvider({ type: 'local', ...config });
  const url = validateLocalEndpoint(config.endpoint), model = config.model;
  return {
    identity: { provider: 'local', endpoint: config.endpoint, model },
    async complete(messages, outerSignal) {
      const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(45000)]);
      try {
        signal.throwIfAborted();
        const body = JSON.stringify({ model, messages: messages.map(({ role, content }) => ({ role, content: redact(content) })),
          temperature: 0, max_tokens: 4096, stream: false, response_format: { type: 'json_object' } });
        if (Buffer.byteLength(body) > 192 * 1024) throw new ModelError('MODEL_INPUT_LIMIT');
        const response = await fetch(url, { method: 'POST', redirect: 'error', signal,
          headers: { 'content-type': 'application/json' }, body });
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
        const value = JSON.parse(Buffer.concat(parts).toString('utf8')), choice = value.choices?.[0];
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' ||
          !choice.message.content.trim() || choice.message.tool_calls?.length)
          throw new ModelError('MODEL_INCOMPLETE: 模型未完整返回正文');
        if (Buffer.byteLength(choice.message.content) > 64000) throw new ModelError('MODEL_OUTPUT_LIMIT');
        return redact(choice.message.content);
      } catch (error) {
        if (outerSignal.aborted) throw new ModelError('CANCELLED');
        if (signal.aborted) throw new ModelError('MODEL_TIMEOUT');
        if (error instanceof ModelError) throw error;
        throw new ModelError('MODEL_TRANSPORT: 本地模型连接、重定向或响应格式错误');
      }
    }
  };
}
export function createTextModel(value: unknown): CrashModelTransport {
  const { type, ...config } = validateProvider(value);
  return type === 'deepseek' ? deepseekTextModel(config) : localTextModel(config);
}
/** Crash 默认 AI：仅在用户显式提供凭据或 OHMATE_AI_DEFAULT=on 时启用；否则保持规则首选。 */
function hasKeychainCredential(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    execFileSync('/usr/bin/security',
      ['find-generic-password', '-s', 'io.ohmate.deepseek', '-a', 'default'],
      { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch { return false; }
}
export function defaultCrashModel(): CrashModelTransport | undefined {
  if (process.env.OHMATE_AI_DEFAULT === 'off') return undefined;
  if (!process.env.DEEPSEEK_API_KEY && process.env.OHMATE_AI_DEFAULT !== 'on' && !hasKeychainCredential()) return undefined;
  return deepseekTextModel({ endpoint: 'https://api.deepseek.com',
    model: process.env.OHMATE_AI_MODEL || 'deepseek-flash' });
}
export function modelSnapshot(value: unknown, configRevision: number): ModelSnapshot {
  const config = validateProvider(value);
  if (!Number.isSafeInteger(configRevision) || configRevision < 0) throw Error('CONFIG_REVISION');
  const snapshot: ModelSnapshot = { config, configRevision, identity: stableHash({ config, configRevision }),
    capabilities: { structuredOutput: true, toolCalling: false, streaming: false, inputModalities: ['text'],
      reasoningLevels: [], contextTokens: null, verification: { method: 'adapter-contract; per-call response validation', verifiedAt: null } } };
  Object.freeze(config); Object.freeze(snapshot.capabilities.inputModalities);
  Object.freeze(snapshot.capabilities.reasoningLevels); Object.freeze(snapshot.capabilities.verification);
  Object.freeze(snapshot.capabilities);
  return Object.freeze(snapshot);
}
