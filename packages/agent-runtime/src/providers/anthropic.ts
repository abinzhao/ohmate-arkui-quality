import type { ModelMessage, ModelStreamEvent, ModelToolSpec, ProviderConfig } from '@quallens/contracts';
import type { CrashModelTransport } from '@quallens/core';
import { redactModelContent, StreamKeyFilter, verifyApprovedModelMessages } from './content.js';
import { providerUrl } from './endpoints.js';
import { modelHeaders, modelHttpError, providerCredential } from './credentials.js';
import { jsonEvents, DEFAULT_TIMEOUTS, type StreamTimeouts } from './sse.js';
import { toolNames } from './tool-names.js';
import { estimateInputTokens, outputBudget, type OutputProfile } from './budget.js';

function toolInput(text: string): Record<string, unknown> {
  let input: unknown;
  try { input = JSON.parse(text); } catch { throw Error('MODEL_TOOL_INPUT'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('MODEL_TOOL_INPUT');
  return input as Record<string, unknown>;
}
function messageBody(messages: { role: string; content: string; images?: ModelMessage['images']; toolCallId?: string; toolCalls?: ModelMessage['toolCalls'] }[],
  encode: (name: string) => string, key?: string) {
  const system: string[] = [], wire: { role: string; content: Record<string, unknown>[] }[] = [];
  for (const message of messages) {
    const text = redactModelContent(message.content, key);
    if (message.role === 'system') { system.push(text); continue; }
    const content: Record<string, unknown>[] = [];
    if (message.role === 'tool') {
      if (!message.toolCallId) throw Error('MODEL_TOOL_ID');
      content.push({ type: 'tool_result', tool_use_id: message.toolCallId, content: text });
    } else {
      if (text) content.push({ type: 'text', text });
      for (const image of message.images ?? []) content.push({ type: 'image', source: {
        type: 'base64', media_type: image.mediaType, data: image.base64 } });
      for (const call of message.toolCalls ?? []) {
        const input = toolInput(redactModelContent(call.arguments, key));
        content.push({ type: 'tool_use', id: call.id, name: encode(call.name), input });
      }
    }
    if (!content.length) throw Error('MODEL_MESSAGE_EMPTY');
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const previous = wire.at(-1);
    if (previous?.role === role) previous.content.push(...content);
    else wire.push({ role, content });
  }
  return { ...(system.length ? { system: system.join('\n\n') } : {}), messages: wire };
}
function body(config: ProviderConfig, messages: Parameters<typeof messageBody>[0], tools: ModelToolSpec[], stream: boolean,
  encode: (name: string) => string, key?: string, profile: OutputProfile = 'chat') {
  const maxTokens = outputBudget({ profile, requested: config.maxOutputTokens,
    reasoning: config.reasoning !== undefined && config.reasoning !== 'off',
    contextTokens: config.capabilities?.contextTokens, estimatedInputTokens: estimateInputTokens(messages) });
  const encoded = JSON.stringify({ model: config.model, max_tokens: maxTokens, stream,
    ...messageBody(messages, encode, key),
    ...(tools.length ? { tools: tools.map(tool => ({ name: encode(tool.name), description: tool.description,
      input_schema: tool.parameters })) } : {}) });
  if (Buffer.byteLength(encoded) > (messages.some(message => message.images?.length) ? 12 * 1024 * 1024 : 192 * 1024))
    throw Error('MODEL_INPUT_LIMIT');
  return encoded;
}
/** Anthropic 以 message_stop 为完成标记；截流、工具参数不完整时不发可执行调用。 */
export async function* anthropicStream(config: ProviderConfig, messages: ModelMessage[], tools: ModelToolSpec[],
  outer: AbortSignal, timeouts: StreamTimeouts = DEFAULT_TIMEOUTS,
  profile: OutputProfile = 'agent'): AsyncIterable<ModelStreamEvent> {
  outer.throwIfAborted();
  const key = await providerCredential(config, outer);
  const names = toolNames(config.type, messages, tools);
  const encoded = body(config, messages, tools, true, names.encode, key, profile);
  yield { type: 'start' };
  const calls = new Map<number, { id: string; name: string; arguments: string; input: unknown; stopped: boolean }>();
  const textFilter = new StreamKeyFilter(key);
  let stopped = false, reason = '', inputTokens: number | null = null, outputTokens: number | null = null;
  for await (const event of jsonEvents(providerUrl(config),
    { method: 'POST', headers: modelHeaders(config, key), body: encoded }, outer, timeouts)) {
    if (event.type === 'error') throw Error('MODEL_REMOTE_ERROR');
    if (event.type === 'message_start') {
      inputTokens = Number.isSafeInteger(event.message?.usage?.input_tokens) ? event.message.usage.input_tokens : null;
      outputTokens = Number.isSafeInteger(event.message?.usage?.output_tokens) ? event.message.usage.output_tokens : null;
    } else if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (block?.type === 'tool_use') {
        if (!Number.isInteger(event.index) || event.index < 0 || event.index > 63 || calls.has(event.index) ||
          typeof block.id !== 'string' || !block.id || typeof block.name !== 'string' || !block.name)
          throw Error('MODEL_TOOL_ID');
        calls.set(event.index, { id: block.id, name: block.name, arguments: '', input: block.input, stopped: false });
      } else if (block?.type === 'text') {
        if (typeof block.text !== 'string') throw Error('MODEL_INCOMPLETE');
        const text = textFilter.push(block.text);
        if (text) yield { type: 'text-delta', text };
      }
      else if (block?.type === 'thinking' || block?.type === 'redacted_thinking') throw Error('MODEL_REASONING');
    } else if (event.type === 'content_block_delta') {
      if (event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') {
        const text = textFilter.push(event.delta.text);
        if (text) yield { type: 'text-delta', text };
      }
      else if (event.delta?.type === 'input_json_delta') {
        const call = calls.get(event.index);
        if (!call || call.stopped || typeof event.delta.partial_json !== 'string') throw Error('MODEL_TOOL_INPUT');
        call.arguments += event.delta.partial_json;
        if (call.arguments.length > 128 * 1024) throw Error('MODEL_OUTPUT_LIMIT');
      }
    } else if (event.type === 'content_block_stop') {
      const call = calls.get(event.index);
      if (call) call.stopped = true;
    } else if (event.type === 'message_delta') {
      reason = event.delta?.stop_reason ?? '';
      if (Number.isSafeInteger(event.usage?.output_tokens)) outputTokens = event.usage.output_tokens;
    } else if (event.type === 'message_stop') { stopped = true; break; }
  }
  if (!stopped || !['end_turn', 'stop_sequence', 'tool_use', 'max_tokens'].includes(reason)) throw Error('MODEL_INCOMPLETE');
  const tail = textFilter.finish();
  if (tail) yield { type: 'text-delta', text: tail };
  if (reason === 'tool_use') {
    if (!calls.size) throw Error('MODEL_INCOMPLETE');
    // Validate all calls before yielding any executable result.
    const completed = [...calls.values()].map(call => {
      if (!call.stopped) throw Error('MODEL_INCOMPLETE');
      const argumentsText = call.arguments || JSON.stringify(call.input);
      toolInput(argumentsText);
      const name = names.decode(call.name);
      if (key && (call.id.includes(key) || name.includes(key))) throw Error('MODEL_TOOL_ID');
      return { ...call, name, arguments: key && argumentsText.includes(key) ? redactModelContent(argumentsText, key) : argumentsText };
    });
    for (const call of completed) {
      yield { type: 'tool-call-start', id: call.id, name: call.name };
      yield { type: 'tool-call-delta', id: call.id, arguments: call.arguments };
      yield { type: 'tool-call-end', id: call.id, name: call.name, arguments: call.arguments };
    }
  } else if (calls.size && reason !== 'max_tokens') throw Error('MODEL_INCOMPLETE');
  yield { type: 'usage', inputTokens, outputTokens };
  yield { type: 'finish', reason: reason === 'tool_use' ? 'tool-calls' : reason === 'max_tokens' ? 'length' : 'stop' };
}
export function anthropicTextModel(config: ProviderConfig, profile: OutputProfile = 'chat', revision?: number): CrashModelTransport {
  return { identity: { provider: config.type, endpoint: config.endpoint, model: config.model },
    async complete(messages, outer, expectedMessagesHash, observer) {
      const signal = AbortSignal.any([outer, AbortSignal.timeout(45000)]);
      try {
        signal.throwIfAborted();
        const key = await providerCredential(config, signal, revision);
        verifyApprovedModelMessages(messages, key, expectedMessagesHash);
        const response = await fetch(providerUrl(config), { method: 'POST', redirect: 'error', signal,
          headers: modelHeaders(config, key), body: body(config, messages, [], false, name => name, key, profile) });
        if (!response.ok || !response.body) { await response.body?.cancel(); throw Error(modelHttpError(response.status)); }
        const reader = response.body.getReader(), parts: Uint8Array[] = [];
        let bytes = 0;
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            if (!bytes && next.value.length) observer?.firstByte();
            if ((bytes += next.value.length) > 256 * 1024) throw Error('MODEL_OUTPUT_LIMIT');
            parts.push(next.value);
          }
        } finally { await reader.cancel(); }
        signal.throwIfAborted();
        const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
        observer?.usage(value?.usage?.input_tokens, value?.usage?.output_tokens);
        if (!['end_turn', 'stop_sequence'].includes(value.stop_reason) || !Array.isArray(value.content) ||
          value.content.some((block: { type: string; text: unknown } | null) =>
            !block || block.type !== 'text' || typeof block.text !== 'string')) throw Error('MODEL_INCOMPLETE');
        const text = value.content.map((block: { text: string }) => block.text).join('');
        if (!text.trim()) throw Error('MODEL_INCOMPLETE');
        if (Buffer.byteLength(text) > 64000) throw Error('MODEL_OUTPUT_LIMIT');
        return redactModelContent(text, key);
      } catch (error) {
        if (outer.aborted) throw Error('CANCELLED');
        if (signal.aborted) throw Error('MODEL_TIMEOUT');
        const code = error instanceof Error ? error.message.match(/^MODEL_[A-Z_]+(?:: \d{3})?/)?.[0] : undefined;
        throw Error(code ?? 'MODEL_TRANSPORT');
      }
    } };
}
