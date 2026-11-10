import { stableHash, type ModelMessage, type ModelToolSpec } from '@quallens/contracts';

/** Remote protocols require restricted names; keep runtime IDs unchanged and replay aliases deterministically. */
export function toolNames(type: string, messages: ModelMessage[], tools: ModelToolSpec[]) {
  const remote = type !== 'local';
  const encode = (name: string) => remote ? `ql_${stableHash(name).slice(0, 48)}` : name;
  const originals = new Map<string, string>();
  for (const name of [...tools.map(tool => tool.name), ...messages.flatMap(message => (message.toolCalls ?? []).map(call => call.name))])
    originals.set(encode(name), name);
  return { encode, decode(name: string) {
    if (!remote) return name;
    const original = originals.get(name);
    if (!original) throw Error('MODEL_TOOL_NAME');
    return original;
  } };
}
