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
/**
 * 宿主 ApplicationTools 用 busy 标志做单飞保护，并发 host.call 会直接 TOOL_BUSY，
 * 因此 MCP 层对所有宿主调用保持一条 FIFO 串行通道；读帧与控制消息不排在这条通道上。
 */
const MAX_CONCURRENT_CALLS = 1;
/** 已受理的工具/资源请求合计上限；控制消息旁路，超出返回 -32603。 */
const MAX_PENDING_CALLS = 64;

type RpcId = string | number;

interface RpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface CallEntry {
  id: RpcId;
  controller: AbortController;
  cancelled: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** JSON-RPC id 只允许字符串、数字或 null；缺省表示通知。 */
function isValidId(value: unknown): value is string | number | null | undefined {
  return value === undefined || value === null || typeof value === 'string' || typeof value === 'number';
}

/** 无法从非法帧提取合法 id 时，按规范用 null 作为错误响应 id。 */
function errorIdOf(value: unknown): RpcId | null {
  return typeof value === 'string' || typeof value === 'number' || value === null ? value : null;
}

function cancelledError(): Error {
  const error = new Error('Request cancelled');
  error.name = 'AbortError';
  return error;
}

interface SemaphoreWaiter {
  signal: AbortSignal;
  onAbort: () => void;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** 公平 FIFO 信号量：排队中的请求可被 notifications/cancelled 立即移出队列。 */
class CallSemaphore {
  private available = MAX_CONCURRENT_CALLS;
  private readonly waiters: SemaphoreWaiter[] = [];

  acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.available > 0) { this.available -= 1; return Promise.resolve(); }
    return new Promise<void>((resolve, reject) => {
      const waiter: SemaphoreWaiter = {
        signal, resolve, reject,
        onAbort: () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(cancelledError());
        }
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next.signal.removeEventListener('abort', next.onAbort);
      next.resolve();
    } else {
      this.available += 1;
    }
  }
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
  const send = (message: unknown): void => {
    // stdout 关闭或背压错误不能让读帧循环崩溃；传输属主负责流错误。
    try { io.output.write(`${JSON.stringify(message)}\n`); }
    catch { /* stream closed */ }
  };
  let closing = false;
  let buffer = '';
  const cache = new Map<string, ToolResult>();
  let cacheHits = 0;
  /** 按 JSON-RPC id 登记可取消的 tools/call（含排队与执行中）。 */
  const calls = new Map<RpcId, CallEntry>();
  const semaphore = new CallSemaphore();
  /** resources/read 等非 tools/call 宿主调用共用的关闭信号。 */
  const resourceGate = new AbortController();
  /** 所有已派发请求的生命周期，EOF/关闭时等待已受理工作落定再返回。 */
  const inflight = new Set<Promise<void>>();
  let pendingHostRequests = 0;
  const stop = (): void => {
    closing = true;
    for (const entry of calls.values()) { entry.cancelled = true; entry.controller.abort(); }
    resourceGate.abort();
    io.input.destroy();
  };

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
        return;
      case 'notifications/cancelled': {
        // MCP 取消通知只按 requestId 作用于对应 tools/call；未知/已结束 id 是无操作通知。
        const targetId = params.requestId;
        if (typeof targetId === 'string' || typeof targetId === 'number') {
          const entry = calls.get(targetId);
          if (entry) { entry.cancelled = true; entry.controller.abort(); }
        }
        return;
      }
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
        if (uri !== PROJECT_RESOURCE && uri !== REPORTS_RESOURCE) {
          return fail(-32602, `Unknown resource: ${uri || '(empty)'}`);
        }
        let acquired = false;
        const signal = AbortSignal.any([io.signal, resourceGate.signal]);
        try {
          // 与 tools/call 共用宿主单飞通道，避免并发 host.call 触发 TOOL_BUSY。
          await semaphore.acquire(signal);
          acquired = true;
          signal.throwIfAborted();
          if (uri === PROJECT_RESOURCE) {
            const result = await host.call('project.context', {}, signal);
            const text = JSON.stringify(redactSecretsValue(result), null, 2);
            return reply({ contents: [{ uri, mimeType: 'application/json', text: text.slice(0, MAX_TOOL_TEXT) }] });
          }
          const result = await listArchivedReports(host.root, 20);
          const text = JSON.stringify(redactSecretsValue(result), null, 2);
          return reply({ contents: [{ uri, mimeType: 'application/json', text: text.slice(0, MAX_TOOL_TEXT) }] });
        } catch (error) {
          if (signal.aborted) return fail(-32800, 'Request cancelled');
          throw error;
        } finally {
          if (acquired) semaphore.release();
        }
      }
      case 'prompts/list':
        return reply({ prompts: [] });
      case 'shutdown':
        reply(null);
        stop();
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
        const controller = new AbortController();
        const entry: CallEntry | undefined = typeof request.id === 'string' || typeof request.id === 'number'
          ? { id: request.id, controller, cancelled: false } : undefined;
        if (entry && calls.has(entry.id)) return fail(-32600, 'Duplicate active request ID');
        if (entry) calls.set(entry.id, entry);
        const signal = AbortSignal.any([io.signal, controller.signal, resourceGate.signal]);
        const run = async (): Promise<void> => {
          let acquired = false;
          try {
            // 所有宿主调用共用一条 FIFO 通道，匹配 ApplicationTools 的单飞约束。
            await semaphore.acquire(signal);
            acquired = true;
            signal.throwIfAborted();
            if (entry?.cancelled) throw cancelledError();
            if (CACHEABLE.has(tool.id)) {
              const hit = cache.get(key);
              if (hit) { cacheHits++; progress(1, 1, `cache hit: ${tool.id}`); return reply(toolResult(hit, { cached: true })); }
            }
            progress(0, 1, `running ${tool.id}`);
            const result = await host.call(tool.id, args, signal);
            // 取消与完成竞态时，迟到的成功结果不得升级为 completed 响应。
            if (entry?.cancelled || signal.aborted) return fail(-32800, 'Request cancelled');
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
            if (entry?.cancelled || signal.aborted) return fail(-32800, 'Request cancelled');
            return reply({ content: [{ type: 'text', text: `ERROR ${String(error).slice(0, 400)}` }], isError: true });
          } finally {
            if (acquired) semaphore.release();
            if (entry) calls.delete(entry.id);
          }
        };
        return run();
      }
      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  };

  /**
   * 读帧循环不等待请求落定：长 tools/call 执行期间，ping 与 notifications/cancelled
   * 仍须被读取和处理。校验在派发前同步完成，非法帧回 -32600 后继续处理后续帧。
   */
  const dispatch = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); }
    catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (!isPlainObject(parsed) || !isValidId(parsed.id) || parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string') {
      return send({ jsonrpc: '2.0', id: errorIdOf(isPlainObject(parsed) ? parsed.id : undefined),
        error: { code: -32600, message: 'Invalid Request' } });
    }
    const request = parsed as RpcRequest;
    const hostRequest = request.method === 'tools/call' || request.method === 'resources/read';
    if (hostRequest && pendingHostRequests >= MAX_PENDING_CALLS)
      return send({ jsonrpc: '2.0', id: errorIdOf(request.id), error: { code: -32603, message: 'Too many pending MCP requests' } });
    if (hostRequest) pendingHostRequests++;
    const job = handle(request).catch(() => {
      send({ jsonrpc: '2.0', id: errorIdOf(request.id), error: { code: -32603, message: 'Internal error' } });
    });
    inflight.add(job);
    void job.finally(() => {
      inflight.delete(job);
      if (hostRequest) pendingHostRequests--;
    });
  };

  if (io.signal.aborted) stop();
  else io.signal.addEventListener('abort', stop, { once: true });
  try {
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
        dispatch(line);
        if (closing || io.signal.aborted) break;
        index = buffer.indexOf('\n');
      }
    }
    if (!closing && !io.signal.aborted && buffer.trim()) dispatch(buffer);
  } catch (error) {
    if (!closing && !io.signal.aborted) { stop(); throw error; }
  } finally {
    io.signal.removeEventListener('abort', stop);
    // EOF 保留已受理调用；显式关闭/中断已通知工具释放资源，等待其落定后才关闭宿主。
    await Promise.allSettled([...inflight]);
  }
  if (io.signal.aborted) return outcome(null, 'cancelled', 'CANCELLED');
  return outcome({ server: 'mcp', transport: 'stdio', tools: exposed.map(tool => mcpToolName(tool.id)),
    resources: [PROJECT_RESOURCE, REPORTS_RESOURCE], cache: { hits: cacheHits, size: cache.size },
    protocolVersions: PROTOCOL_VERSIONS }, 'completed', 'OK', []);
}
