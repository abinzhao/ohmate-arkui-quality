import { redact, redactSecrets, type CrashModelTransport } from '@quallens/core';
import type { ModelCapabilities, ModelImage, ModelMessage, ModelStreamEvent, ModelToolSpec } from '@quallens/contracts';

export interface AgentMessage { role: 'system' | 'user' | 'assistant'; content: string; images?: ModelImage[] }
export interface AgentDecision {
  type: 'tool' | 'final'; text: string; tool: string; arguments: Record<string, unknown>; citations: string[];
}
/** 原生流式模型提供 stream 与能力；JSON 决策适配器只提供 complete，保持向后兼容。 */
export interface AgentModel {
  capabilities?: ModelCapabilities;
  complete?(messages: AgentMessage[], signal: AbortSignal): Promise<AgentDecision>;
  stream?(messages: ModelMessage[], tools: ModelToolSpec[], signal: AbortSignal): AsyncIterable<ModelStreamEvent>;
}
function mapValue(value: unknown, apply: (text: string) => string): unknown {
  if (typeof value === 'string') return apply(value);
  if (Array.isArray(value)) return value.map(item => mapValue(item, apply));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, /password|secret|token|authorization|cookie|api[_-]?key/i.test(key) ? '[redacted]' : mapValue(item, apply)]));
  return value;
}
export function redactValue(value: unknown): unknown {
  return mapValue(value, redact);
}
/** 结构化输出只屏蔽凭据与联系方式，保留来源 URL、工程路径等可用字段。 */
export function redactSecretsValue(value: unknown): unknown {
  return mapValue(value, redactSecrets);
}
export function validateDecision(value: unknown): AgentDecision {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_SCHEMA');
  const decision = value as AgentDecision;
  if (!['tool', 'final'].includes(decision.type) || typeof decision.text !== 'string' || decision.text.length > 16000 ||
    typeof decision.tool !== 'string' || !decision.arguments || typeof decision.arguments !== 'object' ||
    Array.isArray(decision.arguments) || !Array.isArray(decision.citations) || decision.citations.length > 32 ||
    decision.citations.some(id => typeof id !== 'string' || id.length > 100) ||
    JSON.stringify(decision.arguments).length > 48000 ||
    Object.keys(value).some(key => !['type', 'text', 'tool', 'arguments', 'citations'].includes(key))) throw Error('MODEL_SCHEMA');
  return decision;
}
export function decisionModel(transport: CrashModelTransport): AgentModel {
  return { async complete(messages, signal) {
    const text = await transport.complete(messages, signal);
    if (typeof text !== 'string' || Buffer.byteLength(text) > 64000) throw Error('MODEL_OUTPUT_LIMIT');
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw Error('MODEL_JSON: 模型未返回有效结构化结果'); }
    const result = validateDecision(value);
    result.arguments = Object.fromEntries(Object.entries(result.arguments).filter(([, item]) => item !== null));
    return result;
  } };
}
