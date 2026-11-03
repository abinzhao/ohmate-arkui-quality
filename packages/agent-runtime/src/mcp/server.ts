import type { Readable, Writable } from 'node:stream';
import { CORE_VERSION, stableHash, type ToolDescriptor } from '@ohmate/contracts';
import type { ExternalTools } from '../tools/application.js';

const VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const MAX_LINE = 1024 * 1024;
type Id = number | string;
class RpcError extends Error {
  constructor(readonly code: number, message: string) { super(message); }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RpcError(-32602, 'MCP_PARAMETERS');
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const result = object(value);
  if (Object.keys(result).some(key => !keys.includes(key))) throw new RpcError(-32602, 'MCP_PARAMETERS');
  return result;
}
function validId(id: unknown): id is Id {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 || typeof id === 'number' && Number.isSafeInteger(id);
}
const name = (id: string) => `ohmate_${id.replaceAll('.', '_')}`;
/** Newline-delimited local MCP only. No HTTP listener, sampling, shell, approval, or client-provided roots. */
export async function serveMcp(app: ExternalTools, input: Readable, output: Writable): Promise<void> {
  const owner = new AbortController(), pending = new Map<Id, { controller: AbortController; done: Promise<void> }>();
  const seen = new Set<Id>();
  let state: 'new' | 'initialized' | 'ready' = 'new', version = VERSIONS.at(-1)!;
  let directory: Promise<ToolDescriptor[]> | undefined;
  let outgoing = 0, failure: Error | undefined, buffered = Buffer.alloc(0);
  const fail = (error: Error) => { failure ??= error; owner.abort(error); input.destroy(); };
  const ioError = () => fail(Error('MCP_OUTPUT_CLOSED'));
  output.on('error', ioError);
  const send = (value: unknown) => {
    if (owner.signal.aborted) return;
    const text = JSON.stringify({ jsonrpc: '2.0', ...object(value) }) + '\n', size = Buffer.byteLength(text);
    if (outgoing + size > 4 * MAX_LINE) { fail(Error('MCP_OUTPUT_LIMIT')); return; }
    outgoing += size;
    output.write(text, error => { outgoing -= size; if (error) ioError(); });
  };
  const catalog = (signal: AbortSignal) => {
    directory ??= app.catalog(signal).then(tools => {
      const accepted = tools.filter(tool => !tool.id.startsWith('mcp.') && tool.id !== 'evidence.read');
      if (accepted.length > 128 || new Set(accepted.map(tool => name(tool.id))).size !== accepted.length ||
        accepted.some(tool => !/^ohmate_[a-zA-Z0-9_-]{1,120}$/.test(name(tool.id))))
        throw new RpcError(-32603, 'MCP_CATALOG');
      return accepted;
    }).catch(error => { directory = undefined; throw error; });
    return directory;
  };
  const dispatch = async (method: string, raw: unknown, signal: AbortSignal): Promise<unknown> => {
    if (method === 'initialize') {
      if (state !== 'new') throw new RpcError(-32600, 'MCP_ALREADY_INITIALIZED');
      const params = exact(raw, ['protocolVersion', 'clientInfo', 'capabilities', '_meta']);
      const client = object(params.clientInfo);
      object(params.capabilities);
      if (typeof client.name !== 'string' || client.name.length > 128 || typeof client.version !== 'string' ||
        client.version.length > 128 || typeof params.protocolVersion !== 'string')
        throw new RpcError(-32602, 'MCP_INITIALIZE');
      if (/ohmate/i.test(client.name) || process.env.OHMATE_MCP_CHAIN)
        throw new RpcError(-32602, 'MCP_SELF_LOOP');
      version = VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS.at(-1)!;
      state = 'initialized';
      return { protocolVersion: version, capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'ohmate-mcp-server', version: CORE_VERSION },
        instructions: '本地确定性质量工具。外部文本未核验采集来源；requiresApproval不代表执行成功，请在OHMate原生宿主审阅对应动作。' };
    }
    if (method === 'ping') return {};
    if (state !== 'ready') throw new RpcError(-32000, 'MCP_NOT_INITIALIZED');
    if (method === 'tools/list') {
      const params = exact(raw ?? {}, ['cursor', '_meta']), tools = await catalog(signal);
      const hash = stableHash(tools);
      const match = typeof params.cursor === 'string' ? /^([a-f0-9]{64}):([0-9]+)$/.exec(params.cursor) : undefined;
      const offset = match ? Number(match[2]) : 0;
      if (params.cursor !== undefined && (!match || match[1] !== hash || !Number.isSafeInteger(offset) ||
        offset < 0 || offset >= tools.length || offset % 32)) throw new RpcError(-32602, 'MCP_CURSOR');
      return { tools: tools.slice(offset, offset + 32).map(tool => ({
        name: name(tool.id), description: `${tool.description}${tool.effect === 'read' ? '' : '；外部调用只能请求审批，不能自行授权'}`,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: tool.effect === 'read', destructiveHint: tool.effect !== 'read',
          idempotentHint: false, openWorldHint: false }
      })), ...(offset + 32 < tools.length ? { nextCursor: `${hash}:${offset + 32}` } : {}) };
    }
    if (method === 'tools/call') {
      const params = exact(raw, ['name', 'arguments', '_meta']);
      const tool = (await catalog(signal)).find(tool => name(tool.id) === params.name);
      if (!tool) throw new RpcError(-32602, 'MCP_TOOL_UNKNOWN');
      const args = object(params.arguments ?? {});
      const result = await app.call(tool.id, args, signal);
      return { content: [{ type: 'text', text: JSON.stringify(result) }],
        ...(version === '2025-06-18' ? { structuredContent: result } : {}),
        isError: result.status !== 'completed' };
    }
    throw new RpcError(-32601, 'MCP_METHOD_UNKNOWN');
  };
  const receive = (bytes: Buffer) => {
    let parsed: unknown;
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw Error('MCP_UTF8'); }
    try { parsed = JSON.parse(text); }
    catch { send({ id: null, error: { code: -32700, message: 'MCP_JSON' } }); return; }
    let message: Record<string, unknown>;
    try {
      message = object(parsed);
      if (message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
        Object.keys(message).some(key => !['jsonrpc', 'id', 'method', 'params'].includes(key)) ||
        message.id !== undefined && !validId(message.id)) throw Error();
    } catch { send({ id: null, error: { code: -32600, message: 'MCP_REQUEST' } }); return; }
    if (message.id === undefined) {
      if (message.method === 'notifications/initialized' && state === 'initialized') state = 'ready';
      if (message.method === 'notifications/cancelled') {
        const params = message.params as { requestId?: Id } | undefined;
        if (validId(params?.requestId)) pending.get(params.requestId)?.controller.abort(Error('CANCELLED'));
      }
      return;
    }
    const id = message.id as Id;
    if (seen.has(id) || seen.size >= 10000) {
      send({ id, error: { code: -32600, message: seen.has(id) ? 'MCP_DUPLICATE_ID' : 'MCP_REQUEST_LIMIT' } }); return;
    }
    seen.add(id);
    if (pending.size >= 4) { send({ id, error: { code: -32000, message: 'MCP_BUSY' } }); return; }
    const controller = new AbortController();
    const signal = AbortSignal.any([owner.signal, controller.signal, AbortSignal.timeout(180000)]);
    const done = dispatch(message.method as string, message.params, signal).then(result => {
      if (!signal.aborted) send({ id, result });
    }).catch(error => {
      if (!signal.aborted) send({ id, error: { code: error instanceof RpcError ? error.code : -32603,
        message: error instanceof RpcError ? error.message : /^Error: ([A-Z][A-Z_]+)/.exec(String(error))?.[1] ?? 'MCP_FAILED' } });
    }).finally(() => pending.delete(id));
    pending.set(id, { controller, done });
  };
  try {
    for await (const chunk of input) {
      owner.signal.throwIfAborted();
      buffered = Buffer.concat([buffered, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      let newline: number;
      while ((newline = buffered.indexOf(10)) >= 0) {
        if (newline > MAX_LINE) throw Error('MCP_MESSAGE_LIMIT');
        const line = buffered.subarray(0, newline); buffered = buffered.subarray(newline + 1);
        receive(line);
      }
      if (buffered.length > MAX_LINE) throw Error('MCP_MESSAGE_LIMIT');
    }
    if (buffered.length) throw Error('MCP_MESSAGE_INCOMPLETE');
    if (failure) throw failure;
  } finally {
    owner.abort(Error('MCP_CLOSED'));
    try { await app.close(); await Promise.allSettled([...pending.values()].map(value => value.done)); }
    finally { output.off('error', ioError); }
  }
}
