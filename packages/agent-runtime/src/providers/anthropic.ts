import type { ModelCapabilities, ModelMessage, ModelStreamEvent, ModelToolSpec, ProviderConfig } from '@ohmate/contracts';
import { redact } from '@ohmate/core';
import { anthropicMessagesUrl } from './endpoints.js';
import { jsonEvents, DEFAULT_TIMEOUTS, type StreamTimeouts } from './sse.js';
import { providerCapabilities } from './capabilities.js';
import type { StreamingModel } from './streaming.js';

class ModelError extends Error {}
const BUDGET: Record<string, number> = { low: 2048, medium: 4096, high: 8192, max: 16384 };
interface ReasoningState { text: string; signature?: string }
export interface AnthropicOptions { timeouts?: StreamTimeouts }
export function anthropicCredential(): string {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || key.length > 4096 || /[\s\0]/.test(key))
    throw new ModelError('MODEL_CREDENTIAL: 请配置 ANTHROPIC_API_KEY');
  return key;
}
function parseStates(value?: string): ReasoningState[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.blocks) ? parsed.blocks : [parsed];
    return list.filter((item: any) => item && typeof item.text === 'string')
      .map((item: any) => ({ text: item.text, ...(typeof item.signature === 'string' && item.signature ? { signature: item.signature } : {}) }));
  } catch { return [{ text: value }]; }
}
function toolInput(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
/** Anthropic Messages 投影：system 独立、tool_result 进入 user 内容块、thinking 保留签名。 */
export function anthropicMessages(messages: ModelMessage[]) {
  const system = messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
  const list: Record<string, unknown>[] = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'tool') {
      list.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: message.toolCallId,
        content: redact(message.content) }] });
      continue;
    }
    if (message.role === 'assistant') {
      const content: Record<string, unknown>[] = [];
      for (const state of parseStates(message.reasoning))
        content.push({ type: 'thinking', thinking: state.text, ...(state.signature ? { signature: state.signature } : {}) });
      if (message.content) content.push({ type: 'text', text: redact(message.content) });
      for (const call of message.toolCalls ?? [])
        content.push({ type: 'tool_use', id: call.id, name: call.name, input: toolInput(call.arguments) });
      if (content.length) list.push({ role: 'assistant', content });
      continue;
    }
    list.push({ role: 'user', content: [{ type: 'text', text: redact(message.content) }] });
  }
  return { system, messages: list };
}
interface PendingCall { id: string; name: string; arguments: string }
export function anthropicStreamingModel(config: ProviderConfig, overrides: Partial<ModelCapabilities> = {},
  options: AnthropicOptions = {}): StreamingModel {
  const url = anthropicMessagesUrl(config.endpoint);
  const capabilities = { ...providerCapabilities(config), ...overrides };
  const timeouts = options.timeouts ?? DEFAULT_TIMEOUTS;
  return {
    identity: { provider: 'anthropic', endpoint: config.endpoint, model: config.model },
    capabilities,
    async *stream(messages, tools: ModelToolSpec[], outer) {
      outer.throwIfAborted();
      const key = anthropicCredential(), projected = anthropicMessages(messages);
      const thinking = config.reasoning !== 'off' && capabilities.reasoningLevels.length > 0;
      const budget = BUDGET[config.reasoning && config.reasoning !== 'off' ? config.reasoning : 'high'] ?? 4096;
      const body = JSON.stringify({
        model: config.model,
        max_tokens: thinking ? Math.max(4096, budget + 2048) : 4096,
        stream: true,
        ...(projected.system ? { system: projected.system } : {}),
        messages: projected.messages,
        ...(thinking ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
        ...(tools.length ? { tools: tools.map(tool => ({ name: tool.name, description: tool.description,
          input_schema: tool.parameters })) } : {})
      });
      if (Buffer.byteLength(body) > 192 * 1024) throw new ModelError('MODEL_INPUT_LIMIT');
      yield { type: 'start' } as ModelStreamEvent;
      const calls = new Map<number, PendingCall>(), thoughts = new Map<number, ReasoningState>();
      let reason = '', inputTokens: number | null = null, outputTokens: number | null = null, stopped = false;
      for await (const event of jsonEvents(url, { method: 'POST', body,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' } },
      outer, timeouts)) {
        if (event.type === 'message_stop') { stopped = true; continue; }
        if (event.type === 'message_start') {
          inputTokens = Number.isFinite(event.message?.usage?.input_tokens) ? event.message.usage.input_tokens : null;
          continue;
        }
        if (event.type === 'content_block_start') {
          const index = Number(event.index), block = event.content_block ?? {};
          if (block.type === 'tool_use') calls.set(index, { id: String(block.id ?? `call-${index}`),
            name: String(block.name ?? `tool-${index}`), arguments: '' });
          if (block.type === 'thinking') thoughts.set(index, { text: '' });
          continue;
        }
        if (event.type === 'content_block_delta') {
          const index = Number(event.index), delta = event.delta ?? {};
          if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text)
            yield { type: 'text-delta', text: delta.text } as ModelStreamEvent;
          if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
            const state = thoughts.get(index) ?? { text: '' };
            state.text += delta.thinking; thoughts.set(index, state);
            yield { type: 'reasoning-delta', text: delta.thinking } as ModelStreamEvent;
          }
          if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
            const state = thoughts.get(index) ?? { text: '' };
            state.signature = delta.signature; thoughts.set(index, state);
          }
          if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const call = calls.get(index);
            if (call) {
              call.arguments += delta.partial_json;
              if (call.arguments.length > 128 * 1024) throw new ModelError('MODEL_OUTPUT_LIMIT');
            }
          }
          continue;
        }
        if (event.type === 'message_delta') {
          if (typeof event.delta?.stop_reason === 'string') reason = event.delta.stop_reason;
          if (Number.isFinite(event.usage?.output_tokens)) outputTokens = event.usage.output_tokens;
        }
      }
      if (!stopped) throw new ModelError('MODEL_INCOMPLETE: 流在 message_stop 前结束');
      for (const [index, call] of [...calls.entries()].sort((left, right) => left[0] - right[0])) {
        yield { type: 'tool-call-start', id: call.id, name: call.name } as ModelStreamEvent;
        yield { type: 'tool-call-delta', id: call.id, arguments: call.arguments } as ModelStreamEvent;
        yield { type: 'tool-call-end', id: call.id, name: call.name, arguments: call.arguments } as ModelStreamEvent;
      }
      const states = [...thoughts.values()].filter(state => state.text);
      if (states.length) yield { type: 'reasoning-state', state: JSON.stringify({ blocks: states }) } as ModelStreamEvent;
      if (inputTokens !== null || outputTokens !== null) yield { type: 'usage', inputTokens, outputTokens } as ModelStreamEvent;
      yield { type: 'finish', reason: reason === 'tool_use' ? 'tool-calls' : reason === 'max_tokens' ? 'length' : 'stop' } as ModelStreamEvent;
    }
  };
}
