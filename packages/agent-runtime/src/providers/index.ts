import { stableHash, type ModelCapabilities, type ModelMessage, type ModelSnapshot, type ModelStreamEvent,
  type ModelToolSpec, type ProviderConfig } from '@quallens/contracts';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { validateLocalEndpoint, type CrashModelTransport } from '@quallens/core';
import { deepseekTextModel } from './deepseek.js';
import { providerCapabilities } from './capabilities.js';
import { streamingModel, type StreamingModel } from './streaming.js';
import { decisionModel, type AgentDecision, type AgentMessage } from './decision.js';
import { DEEPSEEK_ENDPOINT, remoteBase, providerUrl, outputTokens } from './endpoints.js';
import { estimateInputTokens, type OutputProfile } from './budget.js';
import { modelHeaders, modelHttpError, modelRequestKey, providerCredential, validateCredential } from './credentials.js';
import { anthropicTextModel } from './anthropic.js';
import type { StreamTimeouts } from './sse.js';
import { redactModelContent, verifyApprovedModelMessages } from './content.js';

export { deepseekTextModel, providerCapabilities };
export { OUTPUT_BUDGETS, REASONING_OUTPUT_FLOOR, CONTEXT_RESERVE_TOKENS, MIN_OUTPUT_TOKENS,
  outputBudget, estimateInputTokens } from './budget.js';
export type { OutputProfile, OutputBudgetInput } from './budget.js';
export type { StreamingModel } from './streaming.js';

class ModelError extends Error {}
/** 连接类失败只补充可判定的底层代码，避免把堆栈或地址写进用户可见结果。 */
function transportCause(error: unknown): string {
  if (!(error instanceof Error)) return '';
  const code = (error as { cause?: { code?: unknown } }).cause?.code;
  if (typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code)) return `（${code}）`;
  if (/^(TypeError|AbortError|SyntaxError)$/.test(error.name)) return `（${error.name}）`;
  return '';
}
const TYPES: ProviderConfig['type'][] = ['local', 'deepseek', 'openai', 'anthropic'];
const REASONING = ['off', 'low', 'medium', 'high', 'max'];
export function validateProvider(value: unknown): ProviderConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_PROVIDER');
  const config = value as ProviderConfig;
  if (!TYPES.includes(config.type)) throw Error('MODEL_PROVIDER');
  if (Object.keys(value).some(key => !['type', 'endpoint', 'model', 'reasoning', 'capabilities', 'credential', 'maxOutputTokens'].includes(key)))
    throw Error('MODEL_CONFIG');
  if (typeof config.model !== 'string' || !config.model.trim() || config.model.length > 200 || /[\s\0]/.test(config.model))
    throw Error('MODEL_ID');
  if (typeof config.endpoint !== 'string' || config.endpoint.length > 4096) throw Error('MODEL_ENDPOINT');
  if (config.type === 'local') validateLocalEndpoint(config.endpoint);
  else if (config.type === 'deepseek' && !DEEPSEEK_ENDPOINT.test(config.endpoint))
    throw Error('MODEL_ENDPOINT: DeepSeek 仅允许 https://api.deepseek.com 或 /v1');
  else if (config.type !== 'deepseek') remoteBase(config.endpoint);
  if (config.credential !== undefined) validateCredential(config.credential);
  if (config.maxOutputTokens !== undefined && (!Number.isSafeInteger(config.maxOutputTokens) ||
    config.maxOutputTokens < 1 || config.maxOutputTokens > 1_000_000)) throw Error('MODEL_OUTPUT_TOKENS');
  if (config.reasoning !== undefined && !REASONING.includes(config.reasoning)) throw Error('MODEL_REASONING');
  if (config.capabilities !== undefined) {
    const overrides = config.capabilities;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw Error('MODEL_CAPABILITIES');
    if (Object.keys(overrides).some(key => !['tools', 'reasoning', 'contextTokens', 'images'].includes(key)))
      throw Error('MODEL_CAPABILITIES');
    for (const key of ['tools', 'reasoning', 'images'] as const)
      if (overrides[key] !== undefined && typeof overrides[key] !== 'boolean') throw Error('MODEL_CAPABILITIES');
    const context = overrides.contextTokens;
    if (context !== undefined && context !== null && (!Number.isSafeInteger(context) || context < 1 || context > 10_000_000))
      throw Error('MODEL_CAPABILITIES');
  }
  // 档位与能力覆盖必须自洽；不支持的组合在此明确失败。
  providerCapabilities(config);
  return { ...config, ...(config.capabilities ? { capabilities: { ...config.capabilities } } : {}),
    ...(config.credential ? { credential: { ...config.credential } } : {}) };
}
export function localTextModel(config: Omit<ProviderConfig, 'type'>): CrashModelTransport {
  return chatTextModel(validateProvider({ type: 'local', ...config }));
}
/** 对照只连接数字回环；独立连接不使用环境代理或跟随跳转。 */
export function localCrashComparisonModel(value: unknown, revision?: number): CrashModelTransport {
  const config = validateProvider(value);
  if (config.type !== 'local') throw Error('CRASH_COMPARE_LOCAL_MODEL: 必须选择本机模型');
  return chatTextModel(config, 'chat', true, revision);
}

async function directLoopbackResponse(url: URL, body: string, headers: Record<string, string>, signal: AbortSignal, firstByte?: () => void): Promise<string> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const call = request(url, { method: 'POST', agent: false, signal,
      headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) } }, resolve);
    call.once('error', reject);
    call.end(body);
  });
  try {
    if (response.statusCode === undefined || response.statusCode < 200 || response.statusCode >= 300)
      throw new ModelError(modelHttpError(response.statusCode ?? 0));
    let size = 0;
    const parts: Buffer[] = [];
    for await (const part of response) {
      signal.throwIfAborted();
      if (!size && part.length) firstByte?.();
      if ((size += part.length) > 256 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
      parts.push(part as Buffer);
    }
    return Buffer.concat(parts).toString('utf8');
  } finally { response.destroy(); }
}

function chatResponseContent(body: string, key: string | undefined, observer?: Parameters<CrashModelTransport['complete']>[3]): string {
  const value = JSON.parse(body), choice = value?.choices?.[0];
  observer?.usage(value?.usage?.prompt_tokens, value?.usage?.completion_tokens);
  if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' ||
    !choice.message.content.trim() || choice.message.tool_calls?.length)
    throw new ModelError('MODEL_INCOMPLETE: 模型未完整返回正文');
  if (Buffer.byteLength(choice.message.content) > 64000) throw new ModelError('MODEL_OUTPUT_LIMIT');
  return redactModelContent(choice.message.content, key);
}

function chatTextModel(provider: ProviderConfig, profile: OutputProfile = 'chat', direct = false, revision?: number): CrashModelTransport {
  const config = provider;
  const capabilities = providerCapabilities(provider);
  const url = providerUrl(provider), model = config.model;
  return {
    identity: { provider: provider.type, endpoint: config.endpoint, model },
    async complete(messages, outerSignal, expectedMessagesHash, observer) {
      const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(45000)]);
      try {
        signal.throwIfAborted();
        const key = await providerCredential(provider, signal, revision);
        verifyApprovedModelMessages(messages, key, expectedMessagesHash);
        const safeMessages = messages.map(({ role, content, images }) => ({ role,
          content: images?.length ? [
            ...(content ? [{ type: 'text', text: redactModelContent(content, key) }] : []),
            ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.base64}` } }))
          ] : redactModelContent(content, key) }));
        const body = JSON.stringify({ model, messages: safeMessages,
          ...(config.type === 'local' ? { temperature: 0 } : {}), ...outputTokens(config, profile, estimateInputTokens(messages)),
          stream: false, response_format: { type: 'json_object' },
          ...(config.reasoning && config.reasoning !== 'off' && capabilities.reasoningLevels.length
            ? { reasoning_effort: config.reasoning } : {}) });
        if (Buffer.byteLength(body) > (messages.some(message => message.images?.length) ? 12 * 1024 * 1024 : 192 * 1024))
          throw new ModelError('MODEL_INPUT_LIMIT');
        if (direct) {
          const text = await directLoopbackResponse(url, body, modelHeaders(provider, key), signal, observer?.firstByte);
          signal.throwIfAborted();
          try { return chatResponseContent(text, key, observer); }
          catch (error) { if (error instanceof SyntaxError) throw new ModelError('MODEL_RESPONSE_FORMAT'); throw error; }
        }
        const response = await fetch(url, { method: 'POST', redirect: 'error', signal,
          headers: modelHeaders(provider, key), body });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new ModelError(modelHttpError(response.status));
        }
        const reader = response.body.getReader(), parts: Uint8Array[] = [];
        let bytes = 0;
        try {
          for (;;) {
            signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            if (!bytes && next.value.length) observer?.firstByte();
            if ((bytes += next.value.length) > 256 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
            parts.push(next.value);
          }
        } finally { await reader.cancel(); }
        signal.throwIfAborted();
        return chatResponseContent(Buffer.concat(parts).toString('utf8'), key, observer);
      } catch (error) {
        if (outerSignal.aborted) throw new ModelError('CANCELLED');
        if (signal.aborted) throw new ModelError('MODEL_TIMEOUT');
        if (error instanceof Error && error.message.startsWith('MODEL_CREDENTIAL')) throw new ModelError('MODEL_CREDENTIAL');
        if (error instanceof ModelError) throw error;
        // 预算与输入上限是调用前的确定性拒绝，不能被压成“连接失败”，否则用户无法区分该改配置还是该查网络。
        if (error instanceof Error && /^MODEL_[A-Z_]+/.test(error.message)) throw new ModelError(error.message);
        throw new ModelError(`MODEL_TRANSPORT: 本地模型连接、重定向或响应格式错误${transportCause(error)}`);
      }
    }
  };
}
export function createTextModel(value: unknown, profile: OutputProfile = 'chat', revision?: number): CrashModelTransport {
  const config = validateProvider(value);
  if (config.type === 'deepseek') return deepseekTextModel(config, profile, revision);
  if (config.type === 'anthropic') return anthropicTextModel(config, profile, revision);
  return chatTextModel(config, profile, false, revision);
}
/** 未明确选择模型时只运行本地规则。 */
export function resolveCrashModel(policy: unknown, selected?: unknown, revision?: number): CrashModelTransport | undefined {
  return policy === 'none' || selected === undefined ? undefined : createTextModel(selected, 'chat', revision);
}
export interface ModelProbe {
  ok: boolean; protocol: ProviderConfig['type']; model: string;
  tools: boolean; reasoning: string[]; status: number | null; latencyMs: number; error?: string;
}
/** 测试连接只发一次最小请求；不写报告、历史、日志或证据。 */
export async function probeModel(value: unknown, signal?: AbortSignal, draftKey?: Buffer): Promise<ModelProbe> {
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
    bounded.throwIfAborted();
    url = providerUrl(config);
    const key = draftKey ? modelRequestKey(draftKey) : await providerCredential(config, bounded);
    const headers = modelHeaders(config, key);
    body = JSON.stringify({ model: config.model, messages: [{ role: 'user', content: 'ping' }], ...outputTokens(config, 'probe'),
      ...(config.type === 'deepseek' ? { thinking: { type: 'disabled' } } : {}), stream: false });
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal: controller.signal, headers, body });
    await response.body?.cancel();
    if (!response.ok) return { ...base, ok: false, status: response.status, latencyMs: latency(),
      error: `MODEL_HTTP: ${response.status}` };
    return { ...base, ok: true, status: response.status, latencyMs: latency() };
  } catch (error) {
    const message = bounded.aborted ? (signal?.aborted ? 'CANCELLED' : 'MODEL_TIMEOUT')
      : error instanceof Error && /^MODEL_[A-Z_]+/.test(error.message)
        ? error.message.match(/^MODEL_[A-Z_]+/)![0] : 'MODEL_TRANSPORT';
    return { ...base, ok: false, status: null, latencyMs: latency(), error: message };
  } finally {
    bounded.removeEventListener('abort', abort);
    if (!controller.signal.aborted) controller.abort(Error('CANCELLED'));
  }
}
/** 只读取兼容协议的模型 ID；端点未提供目录时由用户手动录入。 */
export async function listProviderModels(value: unknown, signal: AbortSignal, draftKey?: Buffer) {
  const config = validateProvider(value);
  const url = providerUrl(config);
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|messages)$/, '/models');
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const key = draftKey ? modelRequestKey(draftKey) : await providerCredential(config, bounded);
  let response: Response;
  try { response = await fetch(url, { redirect: 'error', signal: bounded, headers: modelHeaders(config, key) }); }
  catch { throw new ModelError('MODEL_TRANSPORT'); }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if ([404, 405, 501].includes(response.status)) return { supported: false, models: [], partial: false };
    throw new ModelError(modelHttpError(response.status));
  }
  const reader = response.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if ((size += next.value.length) > 512 * 1024) throw new ModelError('MODEL_LIST_LIMIT');
      parts.push(next.value);
    }
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!Array.isArray(data?.data)) return { supported: false, models: [], partial: false };
    const ids = [...new Set<string>(data.data.flatMap((item: { id?: unknown } | null) => {
      const id = item?.id;
      return typeof id === 'string' && /^[!-~]{1,200}$/.test(id) && redactModelContent(id, key) === id ? [id] : [];
    }))].sort();
    return { supported: true, models: ids.slice(0, 200), partial: data.has_more === true || ids.length > 200 };
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError('MODEL_LIST_RESPONSE');
  } finally { await reader.cancel(); }
}
/** 原生工具调用驱动；能力不支持时保留 JSON 决策适配器。 */
export interface AgentModelDriver {
  capabilities: ModelCapabilities;
  complete?: (messages: AgentMessage[], signal: AbortSignal) => Promise<AgentDecision>;
  stream?: (messages: ModelMessage[], tools: ModelToolSpec[], signal: AbortSignal) => AsyncIterable<ModelStreamEvent>;
}
export function createAgentModel(value: unknown, overrides: Partial<ModelCapabilities> = {},
  options: { timeouts?: StreamTimeouts; outputProfile?: OutputProfile } = {}): AgentModelDriver {
  const config = validateProvider(value);
  const capabilities = { ...providerCapabilities(config), ...overrides };
  const profile = options.outputProfile ?? 'agent';
  if (capabilities.toolCalling && capabilities.streaming) {
    const model = streamingModel(config, overrides, { ...options, outputProfile: profile });
    return { capabilities, stream: (messages, tools, signal) => model.stream(messages, tools, signal) };
  }
  const model = decisionModel(createTextModel(config, profile));
  return { capabilities, complete: (messages, signal) => model.complete!(messages, signal) };
}
export function modelSnapshot(value: unknown, configRevision: number): ModelSnapshot {
  const config = validateProvider(value);
  if (!Number.isSafeInteger(configRevision) || configRevision < 0) throw Error('CONFIG_REVISION');
  const capabilities = providerCapabilities(config);
  const snapshot: ModelSnapshot = { config, configRevision, identity: stableHash({ config, configRevision }), capabilities };
  if (config.credential) Object.freeze(config.credential);
  if (config.capabilities) Object.freeze(config.capabilities);
  Object.freeze(config); Object.freeze(capabilities.inputModalities);
  Object.freeze(capabilities.reasoningLevels); Object.freeze(capabilities.verification);
  Object.freeze(capabilities);
  return Object.freeze(snapshot);
}
