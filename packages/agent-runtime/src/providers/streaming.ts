import type { ModelCapabilities, ModelMessage, ModelStreamEvent, ModelToolSpec, ProviderConfig } from '@ohmate/contracts';
import { redact } from '@ohmate/core';
import { deepseekCredential } from './deepseek.js';
import { providerCapabilities, deepseekEffort } from './capabilities.js';
import { deepseekChatUrl, localChatUrl } from './endpoints.js';
import { jsonEvents, DEFAULT_TIMEOUTS, type StreamTimeouts } from './sse.js';

class ModelError extends Error {}
export interface StreamingOptions { timeouts?: StreamTimeouts }
export interface StreamingModel {
  identity: { provider: string; endpoint: string; model: string };
  capabilities: ModelCapabilities;
  stream(messages: ModelMessage[], tools: ModelToolSpec[], signal: AbortSignal): AsyncIterable<ModelStreamEvent>;
}
/** OpenAI Chat 兼容的消息投影；显式 none/off 由调用方处理，未知字段不进入协议。 */
export function wireMessage(message: ModelMessage, provider: ProviderConfig['type']) {
  const replay = provider === 'deepseek' && message.role === 'assistant' && message.reasoning;
  if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: redact(message.content) };
  if (message.role === 'assistant' && message.toolCalls?.length)
    return { role: 'assistant', content: message.content ? redact(message.content) : null,
      tool_calls: message.toolCalls.map(call => ({ id: call.id, type: 'function',
        function: { name: call.name, arguments: call.arguments } })),
      ...(replay ? { reasoning_content: message.reasoning } : {}) };
  return { role: message.role, content: redact(message.content), ...(replay ? { reasoning_content: message.reasoning } : {}) };
}
interface PendingCall { id: string; name: string; arguments: string }
/** OpenAI Chat / DeepSeek 的 SSE 适配：文本与推理增量实时输出，工具调用在流结束后按 id 给出完整参数。 */
export function streamingModel(config: ProviderConfig, overrides: Partial<ModelCapabilities> = {},
  options: StreamingOptions = {}): StreamingModel {
  const deepseek = config.type === 'deepseek';
  if (!deepseek && config.type !== 'local') throw new ModelError('MODEL_PROVIDER: 该协议由 Anthropic 适配器处理');
  const url = deepseek ? deepseekChatUrl(config.endpoint) : localChatUrl(config.endpoint);
  const capabilities = { ...providerCapabilities(config), ...overrides };
  const timeouts = options.timeouts ?? DEFAULT_TIMEOUTS;
  return {
    identity: { provider: config.type, endpoint: config.endpoint, model: config.model },
    capabilities,
    async *stream(messages, tools, outer) {
      outer.throwIfAborted();
      const key = deepseek ? await deepseekCredential(outer) : undefined;
      const reasoning = deepseek
        ? (config.reasoning === 'off' ? { thinking: { type: 'disabled' } }
          : { thinking: { type: 'enabled' }, reasoning_effort: deepseekEffort(config) })
        : (config.reasoning && config.reasoning !== 'off' && capabilities.reasoningLevels.length
          ? { reasoning_effort: config.reasoning } : {});
      const body = JSON.stringify({
        model: config.model,
        messages: messages.map(message => wireMessage(message, config.type)),
        stream: true, max_tokens: 4096,
        ...(deepseek ? { ...reasoning, stream_options: { include_usage: true } } : { temperature: 0, ...reasoning }),
        ...(tools.length ? { tools: tools.map(tool => ({ type: 'function',
          function: { name: tool.name, description: tool.description, parameters: tool.parameters } })), tool_choice: 'auto' } : {})
      });
      if (Buffer.byteLength(body) > 192 * 1024) throw new ModelError('MODEL_INPUT_LIMIT');
      yield { type: 'start' } as ModelStreamEvent;
      const calls = new Map<number, PendingCall>();
      let reasoningText = '', reason = '', usage: { inputTokens: number | null; outputTokens: number | null } | undefined;
      try {
        for await (const chunk of jsonEvents(url, { method: 'POST',
          headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body },
        outer, timeouts, true)) {
          const choice = chunk.choices?.[0], delta = choice?.delta ?? {};
          if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
            reasoningText += delta.reasoning_content;
            yield { type: 'reasoning-delta', text: delta.reasoning_content } as ModelStreamEvent;
          }
          if (typeof delta.content === 'string' && delta.content)
            yield { type: 'text-delta', text: delta.content } as ModelStreamEvent;
          for (const call of delta.tool_calls ?? []) {
            if (!Number.isInteger(call?.index) || call.index < 0 || call.index > 63) throw new ModelError('MODEL_TOOL_INDEX');
            const pending = calls.get(call.index) ?? { id: '', name: '', arguments: '' };
            if (typeof call.id === 'string' && call.id) pending.id = call.id.slice(0, 200);
            if (typeof call.function?.name === 'string' && call.function.name && !pending.name)
              pending.name = call.function.name.slice(0, 200);
            if (typeof call.function?.arguments === 'string') pending.arguments += call.function.arguments;
            if (pending.arguments.length > 128 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
            calls.set(call.index, pending);
          }
          if (typeof choice?.finish_reason === 'string' && choice.finish_reason) reason = choice.finish_reason;
          if (chunk.usage) usage = { inputTokens: Number.isFinite(chunk.usage.prompt_tokens) ? chunk.usage.prompt_tokens : null,
            outputTokens: Number.isFinite(chunk.usage.completion_tokens) ? chunk.usage.completion_tokens : null };
        }
      } catch (error) {
        if (error instanceof ModelError) throw error;
        throw new ModelError((error as Error).message);
      }
      for (const [index, pending] of [...calls.entries()].sort((left, right) => left[0] - right[0])) {
        const id = pending.id || `call-${index}`, name = pending.name || `tool-${index}`;
        yield { type: 'tool-call-start', id, name } as ModelStreamEvent;
        yield { type: 'tool-call-delta', id, arguments: pending.arguments } as ModelStreamEvent;
        yield { type: 'tool-call-end', id, name, arguments: pending.arguments } as ModelStreamEvent;
      }
      if (reasoningText) yield { type: 'reasoning-state', state: reasoningText } as ModelStreamEvent;
      if (usage) yield { type: 'usage', ...usage } as ModelStreamEvent;
      yield { type: 'finish', reason: reason === 'tool_calls' ? 'tool-calls' : reason === 'length' ? 'length' : 'stop' } as ModelStreamEvent;
    }
  };
}
