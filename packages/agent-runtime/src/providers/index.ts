import { stableHash, type ModelCapabilities, type ModelMessage, type ModelSnapshot, type ModelStreamEvent,
  type ModelToolSpec, type ProviderConfig } from '@ohmate/contracts';
import { execFileSync } from 'node:child_process';
import { redact, validateLocalEndpoint, type CrashModelTransport } from '@ohmate/core';
import { deepseekTextModel, deepseekCredential } from './deepseek.js';
import { providerCapabilities } from './capabilities.js';
import { streamingModel, type StreamingModel } from './streaming.js';
import { anthropicStreamingModel, anthropicCredential } from './anthropic.js';
import { decisionModel, type AgentDecision, type AgentMessage } from './decision.js';
import { ANTHROPIC_ENDPOINT, DEEPSEEK_ENDPOINT, isLoopbackEndpoint, anthropicMessagesUrl, deepseekChatUrl, localChatUrl } from './endpoints.js';
import type { StreamTimeouts } from './sse.js';

export { deepseekTextModel, providerCapabilities };
export type { StreamingModel } from './streaming.js';

class ModelError extends Error {}
const TYPES: ProviderConfig['type'][] = ['local', 'deepseek', 'anthropic'];
const REASONING = ['off', 'low', 'medium', 'high', 'max'];
export function validateProvider(value: unknown): ProviderConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_PROVIDER');
  const config = value as ProviderConfig;
  if (!TYPES.includes(config.type)) throw Error('MODEL_PROVIDER');
  if (Object.keys(value).some(key => !['type', 'endpoint', 'model', 'reasoning', 'capabilities'].includes(key)))
    throw Error('MODEL_CONFIG');
  if (typeof config.model !== 'string' || !config.model.trim() || config.model.length > 200 || /[\s\0]/.test(config.model))
    throw Error('MODEL_ID');
  if (typeof config.endpoint !== 'string' || config.endpoint.length > 4096) throw Error('MODEL_ENDPOINT');
  if (config.type === 'local') validateLocalEndpoint(config.endpoint);
  else if (config.type === 'deepseek') {
    if (!DEEPSEEK_ENDPOINT.test(config.endpoint)) throw Error('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  } else if (!ANTHROPIC_ENDPOINT.test(config.endpoint) && !isLoopbackEndpoint(config.endpoint))
    throw Error('MODEL_ENDPOINT: Anthropic 仅允许 https://api.anthropic.com 或数字回环');
  if (config.reasoning !== undefined && !REASONING.includes(config.reasoning)) throw Error('MODEL_REASONING');
  if (config.capabilities !== undefined) {
    const overrides = config.capabilities;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw Error('MODEL_CAPABILITIES');
    if (Object.keys(overrides).some(key => !['tools', 'reasoning', 'contextTokens'].includes(key)))
      throw Error('MODEL_CAPABILITIES');
    for (const key of ['tools', 'reasoning'] as const)
      if (overrides[key] !== undefined && typeof overrides[key] !== 'boolean') throw Error('MODEL_CAPABILITIES');
    const context = overrides.contextTokens;
    if (context !== undefined && context !== null && (!Number.isSafeInteger(context) || context < 1 || context > 10_000_000))
      throw Error('MODEL_CAPABILITIES');
  }
  // 档位与能力覆盖必须自洽；不支持的组合在此明确失败。
  providerCapabilities(config);
  return { ...config, ...(config.capabilities ? { capabilities: { ...config.capabilities } } : {}) };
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
  if (type === 'anthropic') throw Error('MODEL_TRANSPORT: Crash 仅支持本地或 DeepSeek 传输');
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
/**
 * 显式 none 时不读取环境凭据、钥匙串或默认远端配置；显式 Provider 优先于默认模型。
 * 编排层与工具共用此入口，避免“未选择模型仍自动调用”的分叉。
 */
export function resolveCrashModel(policy: unknown, selected?: unknown): CrashModelTransport | undefined {
  if (policy === 'none') return undefined;
  if (selected !== undefined) return createTextModel(selected);
  return defaultCrashModel();
}
export interface ModelProbe {
  ok: boolean; protocol: ProviderConfig['type']; model: string;
  tools: boolean; reasoning: string[]; status: number | null; latencyMs: number; error?: string;
}
/** 测试连接只发一次最小请求；不写报告、历史、日志或证据。 */
export async function probeModel(value: unknown, signal?: AbortSignal): Promise<ModelProbe> {
  const config = validateProvider(value), started = performance.now(), capabilities = providerCapabilities(config);
  const controller = new AbortController();
  const bounded = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(15000)]);
  const abort = () => controller.abort(Error('CANCELLED'));
  bounded.addEventListener('abort', abort, { once: true });
  const base = { protocol: config.type, model: config.model, tools: capabilities.toolCalling,
    reasoning: [...capabilities.reasoningLevels] };
  const latency = () => Math.round(performance.now() - started);
  try {
    let url: URL, body: string;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (config.type === 'anthropic') {
      url = anthropicMessagesUrl(config.endpoint);
      headers['x-api-key'] = anthropicCredential();
      headers['anthropic-version'] = '2023-06-01';
      body = JSON.stringify({ model: config.model, max_tokens: 1,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }] });
    } else {
      url = config.type === 'deepseek' ? deepseekChatUrl(config.endpoint) : localChatUrl(config.endpoint);
      if (config.type === 'deepseek') headers.authorization = `Bearer ${await deepseekCredential(controller.signal)}`;
      body = JSON.stringify({ model: config.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false });
    }
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal: controller.signal, headers, body });
    await response.body?.cancel();
    if (!response.ok) return { ...base, ok: false, status: response.status, latencyMs: latency(),
      error: `MODEL_HTTP: ${response.status}` };
    return { ...base, ok: true, status: response.status, latencyMs: latency() };
  } catch (error) {
    const message = bounded.aborted ? 'MODEL_TIMEOUT' : redact(String(error)).slice(0, 300);
    return { ...base, ok: false, status: null, latencyMs: latency(), error: message };
  } finally {
    bounded.removeEventListener('abort', abort);
    if (!controller.signal.aborted) controller.abort(Error('CANCELLED'));
  }
}
/** 原生工具调用驱动；能力不支持时保留 JSON 决策适配器。 */
export interface AgentModelDriver {
  capabilities: ModelCapabilities;
  complete?: (messages: AgentMessage[], signal: AbortSignal) => Promise<AgentDecision>;
  stream?: (messages: ModelMessage[], tools: ModelToolSpec[], signal: AbortSignal) => AsyncIterable<ModelStreamEvent>;
}
export function createAgentModel(value: unknown, overrides: Partial<ModelCapabilities> = {},
  options: { timeouts?: StreamTimeouts } = {}): AgentModelDriver {
  const config = validateProvider(value);
  const capabilities = { ...providerCapabilities(config), ...overrides };
  if (capabilities.toolCalling && capabilities.streaming) {
    const model = config.type === 'anthropic' ? anthropicStreamingModel(config, overrides, options)
      : streamingModel(config, overrides, options);
    return { capabilities, stream: (messages, tools, signal) => model.stream(messages, tools, signal) };
  }
  const model = decisionModel(createTextModel(config));
  return { capabilities, complete: (messages, signal) => model.complete!(messages, signal) };
}
export function modelSnapshot(value: unknown, configRevision: number): ModelSnapshot {
  const config = validateProvider(value);
  if (!Number.isSafeInteger(configRevision) || configRevision < 0) throw Error('CONFIG_REVISION');
  const capabilities = providerCapabilities(config);
  const snapshot: ModelSnapshot = { config, configRevision, identity: stableHash({ config, configRevision }), capabilities };
  Object.freeze(config); Object.freeze(capabilities.inputModalities);
  Object.freeze(capabilities.reasoningLevels); Object.freeze(capabilities.verification);
  Object.freeze(capabilities);
  return Object.freeze(snapshot);
}
