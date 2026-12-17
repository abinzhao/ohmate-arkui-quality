import { CORE_VERSION, stableHash, type ToolDescriptor, type ToolResult } from '@quallens/contracts';
import { listArchivedReports } from '@quallens/core';
import { redactSecretsValue } from '@quallens/agent-runtime';
import type { CliHost } from './host.js';
import { outcome, type CliIO, type CliResult } from './io.js';

/**
 * Minimal, dependency-free MCP server over stdio.
 *
 * Only `effect: 'read'` tools are exposed: device writes still need a real TTY
 * approval, which an MCP client cannot provide. The transport is JSON-RPC 2.0
 * with one JSON message per line, as the MCP stdio transport specifies.
 */
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const MAX_TOOL_TEXT = 200_000;
const CACHE_LIMIT = 64;
/** 仅缓存不随设备/工程写入变化的只读知识/规则结果，避免重复解压和查询。 */
const CACHEABLE = new Set(['knowledge.search', 'knowledge.catalog', 'knowledge.read', 'knowledge.issues', 'knowledge.rules', 'appgallery.rules']);
const PROJECT_RESOURCE = 'quallens://project/context';
const REPORTS_RESOURCE = 'quallens://reports/recent';

interface RpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

/** MCP tool names must stay shell- and client-safe, so dotted ids become underscores. */
export function mcpToolName(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
}

function textResult(payload: unknown): { content: { type: 'text'; text: string }[]; isError?: boolean } {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return { content: [{ type: 'text', text: text.slice(0, MAX_TOOL_TEXT) }] };
}

function toolResult(result: ToolResult, options: { cached?: boolean } = {}) {
  const failed = result.status === 'failed';
  return { ...textResult({ status: result.status, data: result.data, missing: result.missing,
    evidence: result.evidence, artifacts: result.artifacts, error: result.error ?? null,
    ...(options.cached ? { cached: true } : {}) }), ...(failed ? { isError: true } : {}) };
}

export async function serveMcp(host: CliHost, io: CliIO): Promise<CliResult> {
  const catalog = await host.app.catalog(io.signal);
  const exposed = catalog.filter((tool: ToolDescriptor) => tool.effect === 'read');
  const byName = new Map(exposed.map(tool => [mcpToolName(tool.id), tool]));
  const send = (message: unknown): void => { io.output.write(`${JSON.stringify(message)}\n`); };
  let closing = false;
  let buffer = '';
  const cache = new Map<string, ToolResult>();
  let cacheHits = 0;

  const handle = async (request: RpcRequest): Promise<void> => {
    const id = request.id;
    const reply = (result: unknown): void => { if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, result }); };
    const fail = (code: number, message: string): void => {
      if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, error: { code, message } });
    };
    if (request.jsonrpc !== '2.0' || typeof request.method !== 'string') return fail(-32600, 'Invalid Request');
    const method = request.method;
    const params = request.params && typeof request.params === 'object' ? request.params as Record<string, unknown> : {};
    switch (method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSIONS[0]!;
        const protocolVersion = PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0]!;
        return reply({ protocolVersion, capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
          serverInfo: { name: 'quallens', version: CORE_VERSION },
          instructions: 'QualLens 只读工具：静态检查、故障事实、知识检索、设计审阅与治理分析。设备写入与修复仍需在真实终端用 CLI 批准。' });
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return;
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: exposed.map(tool => ({ name: mcpToolName(tool.id), description: tool.description,
          inputSchema: tool.inputSchema, outputSchema: tool.outputSchema,
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
          requiredCapabilities: tool.requiredCapabilities })) });
      case 'resources/list':
        return reply({ resources: [
          { uri: PROJECT_RESOURCE, name: '工程上下文', description: '当前工程产品、模块与输入缺口的只读 JSON 摘要', mimeType: 'application/json' },
          { uri: REPORTS_RESOURCE, name: '最近报告', description: '工程归档中最近最多 20 份报告的只读摘要列表', mimeType: 'application/json' }
        ] });
      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (uri === PROJECT_RESOURCE) {
          const result = await host.call('project.context', {}, io.signal);
          const text = JSON.stringify(redactSecretsValue(result), null, 2);
          return reply({ contents: [{ uri, mimeType: 'application/json', text: text.slice(0, MAX_TOOL_TEXT) }] });
        }
        if (uri === REPORTS_RESOURCE) {
          const result = await listArchivedReports(host.root, 20);
          const text = JSON.stringify(redactSecretsValue(result), null, 2);
          return reply({ contents: [{ uri, mimeType: 'application/json', text: text.slice(0, MAX_TOOL_TEXT) }] });
        }
        return fail(-32602, `Unknown resource: ${uri || '(empty)'}`);
      }
      case 'prompts/list':
        return reply({ prompts: [] });
      case 'shutdown':
        reply(null);
        closing = true;
        return;
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : '';
        const tool = byName.get(name);
        if (!tool) return fail(-32602, `Unknown tool: ${name}`);
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? params.arguments as Record<string, unknown> : {};
        const meta = params._meta && typeof params._meta === 'object' && !Array.isArray(params._meta)
          ? params._meta as Record<string, unknown> : {};
        const progressToken = meta.progressToken ?? params.progressToken;
        const progress = (value: number, total: number, message: string): void => {
          if (progressToken === undefined || progressToken === null) return;
          send({ jsonrpc: '2.0', method: 'notifications/progress',
            params: { progressToken, progress: value, total, message } });
        };
        const key = `${tool.id}:${stableHash(args)}`;
        if (CACHEABLE.has(tool.id)) {
          const hit = cache.get(key);
          if (hit) { cacheHits++; progress(1, 1, `cache hit: ${tool.id}`); return reply(toolResult(hit, { cached: true })); }
        }
        try {
          progress(0, 1, `running ${tool.id}`);
          const result = await host.call(tool.id, args, io.signal);
          if (CACHEABLE.has(tool.id) && result.status === 'completed') {
            if (cache.size >= CACHE_LIMIT) {
              const oldest = cache.keys().next().value;
              if (oldest !== undefined) cache.delete(oldest);
            }
            cache.set(key, result);
          }
          progress(1, 1, `completed ${tool.id}`);
          return reply(toolResult(result));
        } catch (error) {
          return reply({ content: [{ type: 'text', text: `ERROR ${String(error).slice(0, 400)}` }], isError: true });
        }
      }
      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  };

  const consume = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let request: RpcRequest;
    try { request = JSON.parse(trimmed) as RpcRequest; }
    catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    await handle(request);
  };

  for await (const chunk of io.input) {
    if (closing || io.signal.aborted) break;
    buffer += String(chunk);
    if (Buffer.byteLength(buffer) > MAX_FRAME_BYTES) {
      buffer = '';
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Frame too large' } });
      continue;
    }
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      await consume(line);
      if (closing || io.signal.aborted) break;
      index = buffer.indexOf('\n');
    }
  }
  if (!closing && buffer.trim()) await consume(buffer);
  return outcome({ server: 'mcp', transport: 'stdio', tools: exposed.map(tool => mcpToolName(tool.id)),
    resources: [PROJECT_RESOURCE, REPORTS_RESOURCE], cache: { hits: cacheHits, size: cache.size },
    protocolVersions: PROTOCOL_VERSIONS }, 'completed', 'OK', []);
}
