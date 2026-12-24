import type { ModelCapabilities, ModelMessage, ModelStreamEvent, ModelToolSpec, ProviderConfig } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { modelHeaders, providerCredential } from './credentials.js';
import { providerCapabilities, deepseekEffort, reasoningEnabled } from './capabilities.js';
import { providerUrl, outputTokens } from './endpoints.js';
import { anthropicStream } from './anthropic.js';
import { redactModelContent, StreamKeyFilter } from './content.js';
import { jsonEvents, DEFAULT_TIMEOUTS, type StreamTimeouts } from './sse.js';
import { estimateInputTokens, type OutputProfile } from './budget.js';
import { toolNames } from './tool-names.js';

class ModelError extends Error {}
export interface StreamingOptions { timeouts?: StreamTimeouts; outputProfile?: OutputProfile }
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
  const content = message.images?.length ? [
    ...(message.content ? [{ type: 'text', text: redact(message.content) }] : []),
    ...message.images.map(image => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.base64}` } }))
  ] : redact(message.content);
  return { role: message.role, content, ...(replay ? { reasoning_content: message.reasoning } : {}) };
}
interface PendingCall { id: string; name: string; arguments: string }
/** OpenAI Chat / DeepSeek 的 SSE 适配：文本与推理增量实时输出，工具调用在流结束后按 id 给出完整参数。 */
export function streamingModel(config: ProviderConfig, overrides: Partial<ModelCapabilities> = {},
  options: StreamingOptions = {}): StreamingModel {
  const deepseek = config.type === 'deepseek';
  const url = providerUrl(config);
  const capabilities = { ...providerCapabilities(config), ...overrides };
  const timeouts = options.timeouts ?? DEFAULT_TIMEOUTS;
  return {
    identity: { provider: config.type, endpoint: config.endpoint, model: config.model },
    capabilities,
    async *stream(messages, tools, outer) {
      outer.throwIfAborted();
      const profile = options.outputProfile ?? 'agent';
      if (config.type === 'anthropic') {
        yield* anthropicStream(config, messages, tools, outer, timeouts, profile); return;
      }
      const key = await providerCredential(config, outer);
      const names = toolNames(config.type, messages, tools);
      const reasoning = deepseek
        ? (!reasoningEnabled(config) ? { thinking: { type: 'disabled' } }
          : { thinking: { type: 'enabled' }, reasoning_effort: deepseekEffort(config) })
        : (config.reasoning && config.reasoning !== 'off' && capabilities.reasoningLevels.length
          ? { reasoning_effort: config.reasoning } : {});
      const body = JSON.stringify({
        model: config.model,
        messages: messages.map(message => wireMessage({ ...message, content: redactModelContent(message.content, key),
          ...(message.toolCalls ? { toolCalls: message.toolCalls.map(call =>
            ({ ...call, name: names.encode(call.name), arguments: redactModelContent(call.arguments, key) })) } : {}) }, config.type)),
        stream: true, ...outputTokens(config, profile, estimateInputTokens(messages)),
        ...(deepseek ? { ...reasoning, stream_options: { include_usage: true } }
          : { ...(config.type === 'local' ? { temperature: 0 } : {}), ...reasoning }),
        ...(tools.length ? { tools: tools.map(tool => ({ type: 'function',
          function: { name: names.encode(tool.name), description: tool.description, parameters: tool.parameters } })), tool_choice: 'auto' } : {})
      });
      if (Buffer.byteLength(body) > (messages.some(message => message.images?.length) ? 12 * 1024 * 1024 : 192 * 1024))
        throw new ModelError('MODEL_INPUT_LIMIT');
      yield { type: 'start' } as ModelStreamEvent;
      const calls = new Map<number, PendingCall>();
      const textFilter = new StreamKeyFilter(key), reasoningFilter = new StreamKeyFilter(key);
      let reasoningText = '', reason = '', usage: { inputTokens: number | null; outputTokens: number | null } | undefined;
      try {
        for await (const chunk of jsonEvents(url, { method: 'POST',
          headers: modelHeaders(config, key), body },
        outer, timeouts, true)) {
          const choice = chunk.choices?.[0], delta = choice?.delta ?? {};
          if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
            const text = reasoningFilter.push(delta.reasoning_content);
            reasoningText += text;
            if (text) yield { type: 'reasoning-delta', text } as ModelStreamEvent;
          }
          if (typeof delta.content === 'string' && delta.content) {
            const text = textFilter.push(delta.content);
            if (text) yield { type: 'text-delta', text } as ModelStreamEvent;
          }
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
      const completed = [...calls.entries()].sort((left, right) => left[0] - right[0]).map(([index, pending]) =>
        ({ ...pending, id: pending.id || `call-${index}`, name: names.decode(pending.name || `tool-${index}`) }));
      if (key && completed.some(call => call.id.includes(key) || call.name.includes(key))) throw new ModelError('MODEL_TOOL_ID');
      const tail = textFilter.finish(), reasoningTail = reasoningFilter.finish();
      if (tail) yield { type: 'text-delta', text: tail } as ModelStreamEvent;
      if (reasoningTail) {
        reasoningText += reasoningTail;
        yield { type: 'reasoning-delta', text: reasoningTail } as ModelStreamEvent;
      }
      for (const { id, name, arguments: args } of completed) {
        const safe = key && args.includes(key) ? redactModelContent(args, key) : args;
        yield { type: 'tool-call-start', id, name } as ModelStreamEvent;
        yield { type: 'tool-call-delta', id, arguments: safe } as ModelStreamEvent;
        yield { type: 'tool-call-end', id, name, arguments: safe } as ModelStreamEvent;
      }
      if (reasoningText) yield { type: 'reasoning-state', state: reasoningText } as ModelStreamEvent;
      if (usage) yield { type: 'usage', ...usage } as ModelStreamEvent;
      yield { type: 'finish', reason: reason === 'tool_calls' ? 'tool-calls' : reason === 'length' ? 'length' : 'stop' } as ModelStreamEvent;
    }
  };
}
