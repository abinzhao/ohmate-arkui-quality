import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, contentHash, type ToolDescriptor } from '@quallens/contracts';
import { normalizeSymbolResult, resolveSymbolFile, SymbolCache,
  type SymbolCall, type SymbolLocation, type SymbolNormalized } from '@quallens/core';
import type { DevecoMcpClient, McpResponse, ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

const SOURCE = /\.(?:ets|ts|js|c|cc|cpp|h|hpp)$/i;
const stringSchema = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const positionProperties = {
  file: stringSchema(1024), line: { type: 'integer', minimum: 0, maximum: 10000000 },
  character: { type: 'integer', minimum: 0, maximum: 1000000 }
};
const positionSchema = { type: 'object', additionalProperties: false, required: ['file', 'line', 'character'],
  properties: positionProperties };

function symbolPath(root: string, value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || value.includes('\\') ||
    value.includes('\0') || path.isAbsolute(value) || value.split('/').some(part => !part || part === '.' || part === '..'))
    throw Error('SYMBOL_PATH');
  const resolved = resolveSymbolFile(value, root);
  if (!resolved?.inProject || !SOURCE.test(resolved.file)) throw Error('SYMBOL_PATH');
  return resolved.file;
}

/** MCP needs a READY project; a single attempt must not block the Agent for the whole indexing run. */
async function callReady(client: DevecoMcpClient, tool: string, args: Record<string, unknown>, signal: AbortSignal,
  readinessMs: number): Promise<McpResponse> {
  const deadline = performance.now() + readinessMs;
  let response = await client.call(tool, args, signal, 8000);
  while (response.status === 'notReady' && performance.now() < deadline && !signal.aborted) {
    await new Promise(resolve => setTimeout(resolve, Math.min(3000, Math.max(500, deadline - performance.now()))));
    if (signal.aborted) break;
    response = await client.call(tool, args, signal, 8000);
  }
  return response;
}

function statusOf(normalized: SymbolNormalized, status: McpResponse['status']):
  'completed' | 'incomplete' | 'failed' | 'cancelled' {
  if (status === 'cancelled') return 'cancelled';
  if (status === 'unavailable') return 'failed';
  if (status !== 'completed') return 'incomplete';
  return normalized.status;
}

function missingOf(normalized: SymbolNormalized, response: McpResponse): string[] {
  const missing = [...normalized.missing];
  if (response.status === 'notReady') missing.push('DevEco MCP 工程索引尚未就绪；本次符号结果不完整，可稍后重试');
  else if (response.status === 'timedOut') missing.push('DevEco MCP 查询超时；本次符号结果不完整');
  else if (response.status === 'failed') missing.push(`DevEco MCP 查询失败：${(response.error ?? 'unknown').slice(0, 300)}`);
  else if (response.status === 'unavailable') missing.push(`DevEco MCP 不可用：${(response.error ?? 'unknown').slice(0, 300)}`);
  return [...new Set(missing)];
}

/** 上游可能在 # 处截短文件名，保留其余有效位置，避免提供失效跳转。缓存命中也要复核。 */
async function checkTargets(root: string, value: SymbolNormalized): Promise<SymbolNormalized> {
  const rejected = new Set<string>();
  const points = [...value.locations, ...value.nodes, ...value.calls.flatMap(call => [call.from, call.to])];
  const files = new Set(points.flatMap(point => point?.inProject ? [point.file] : []));
  for (const file of files) {
    try {
      const target = await fs.realpath(path.resolve(root, file));
      const relative = path.relative(root, target);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
        !(await fs.stat(target)).isFile()) rejected.add(file);
    } catch { rejected.add(file); }
  }
  if (!rejected.size) return value;
  const keep = (point: SymbolLocation | undefined) => !point?.inProject || !rejected.has(point.file);
  return { ...value, status: 'incomplete', locations: value.locations.filter(keep), nodes: value.nodes.filter(keep),
    calls: value.calls.filter(call => keep(call.from) && keep(call.to)),
    missing: [...value.missing, ...Array.from(rejected, file => '未能核对工程内符号目标：' + file)] };
}

interface Point { file: string; line: number; character: number }
interface CallQuery { calls: SymbolCall[]; normalized: SymbolNormalized[]; truncated: boolean; missing: string[] }

/** Breadth-first call hierarchy bounded to 3 levels and 12 MCP requests. */
async function queryCallHierarchy(client: DevecoMcpClient, cache: SymbolCache, root: string, origin: Point,
  direction: 'incoming' | 'outgoing', depth: number, signal: AbortSignal): Promise<CallQuery> {
  const result: CallQuery = { calls: [], normalized: [], truncated: false, missing: [] };
  let frontier: Point[] = [origin], requests = 0;
  const seen = new Set<string>([`${origin.file}:${origin.line}:${origin.character}`]);
  for (let level = 0; level < depth && frontier.length; level += 1) {
    const next: Point[] = [];
    for (const point of frontier.slice(0, 6)) {
      if (requests >= 12) { result.truncated = true; break; }
      requests += 1;
      const text = await fs.readFile(path.join(root, point.file), 'utf8').catch(() => undefined);
      if (text === undefined) { result.missing.push(`无法读取符号所在文件：${point.file}`); continue; }
      const fileHash = contentHash(text);
      const cacheKey = `callHierarchy:${direction}`;
      const previous = level === 0 ? await cache.read<SymbolNormalized>(cacheKey, point.file, fileHash, point) : undefined;
      const cached = previous && await checkTargets(root, previous);
      let normalized: SymbolNormalized;
      if (cached?.status === 'completed') normalized = cached;
      else {
        const response = await callReady(client, 'callHierarchy', { ...point, direction }, signal, 60000);
        normalized = await checkTargets(root, normalizeSymbolResult('callHierarchy', response.value, root));
        if (response.status !== 'completed') result.missing.push(...missingOf(normalized, response));
        if (response.status === 'completed' && normalized.status === 'completed') await cache.write(cacheKey, point.file, fileHash, point, normalized);
        if (response.status === 'cancelled') return result;
      }
      result.missing.push(...normalized.missing);
      result.calls.push(...normalized.calls);
      result.normalized.push(normalized);
      if (normalized.truncated) result.truncated = true;
      for (const call of normalized.calls) {
        const target = direction === 'incoming' ? call.from : call.to;
        if (!target || !target.inProject || !SOURCE.test(target.file)) continue;
        const key = `${target.file}:${target.range.start.line}:${target.range.start.character}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ file: target.file, line: target.range.start.line, character: target.range.start.character });
      }
    }
    frontier = next;
  }
  for (const call of result.calls) {
    for (const target of [call.from, call.to]) {
      if (target && !target.inProject) result.missing.push(`工程外符号位置未作为跳转目标：${target.file}`);
    }
  }
  result.missing = [...new Set(result.missing)];
  return result;
}

export async function prepareSymbolTool(id: string, rootInput: string, client: DevecoMcpClient, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const tool = id.slice('symbol.'.length);
  if (!['definition', 'references', 'callHierarchy', 'workspace'].includes(tool)) throw Error('SYMBOL_UNKNOWN');
  const root = await fs.realpath(rootInput);
  const cache = new SymbolCache(root, snapshot.sdk ?? 'no-sdk', snapshot.tools.cli?.version ?? 'unknown');
  const descriptor: ToolDescriptor = {
    id, version: CORE_VERSION,
    description: (tool === 'definition' ? '查询位置符号的定义；只读，工程外系统路径不作为跳转目标' :
      tool === 'references' ? '查询位置符号的全部引用；只读，结果有界并标注工程外路径' :
      tool === 'callHierarchy' ? '查询函数的调用方/被调用方，可递归到 3 层；只读，未就绪时明确不完整' :
      '按名称搜索工程符号；只读') + '。使用 DevEco MCP 稳定版能力，输入为工程内相对路径和 0-based 行列。',
    inputSchema: tool === 'workspace' ? { type: 'object', additionalProperties: false, required: ['query'],
      properties: { query: stringSchema(200) } } : tool === 'callHierarchy' ?
      { type: 'object', additionalProperties: false, required: ['file', 'line', 'character'], properties: {
        ...positionProperties, direction: { enum: ['incoming', 'outgoing'] },
        depth: { type: 'integer', minimum: 1, maximum: 3 } } } : positionSchema,
    outputSchema: {}, effect: 'read', requiredCapabilities: ['serve.mcp'],
    timeoutMs: tool === 'callHierarchy' ? 120000 : 60000, outputLimit: 1024 * 1024, resourceLocks: []
  };
  return { descriptor, binding: { projectRoot: root, targets: [root],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const toolchainIdentity = snapshot.identity;
    if (tool === 'workspace') {
      const query = String(args.query ?? '').trim();
      if (!query || query.length > 200 || /[\u0000-\u001f]/.test(query)) throw Error('SYMBOL_QUERY');
      const response = await callReady(client, 'workspaceSymbol', { query }, runSignal, 60000);
      const normalized = await checkTargets(root, normalizeSymbolResult('workspaceSymbol', response.value, root));
      const missing = missingOf(normalized, response);
      return { data: { query, nodes: normalized.nodes, missing, truncated: normalized.truncated,
        source: 'mcp', toolchainIdentity }, status: statusOf(normalized, response.status),
      missing, truncated: normalized.truncated };
    }
    const file = symbolPath(root, args.file), line = Number(args.line), character = Number(args.character);
    if (!Number.isInteger(line) || line < 0 || !Number.isInteger(character) || character < 0) throw Error('SYMBOL_POSITION');
    const text = await fs.readFile(path.join(root, file), 'utf8').catch(() => undefined);
    if (text === undefined) throw Error('SYMBOL_SOURCE');
    if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw Error('SYMBOL_SOURCE_LIMIT');
    const fileHash = contentHash(text), point = { file, line, character };
    if (tool === 'callHierarchy') {
      const direction = args.direction === 'outgoing' ? 'outgoing' : 'incoming';
      const depth = Math.min(3, Math.max(1, Number(args.depth ?? 1)));
      const hierarchy = await queryCallHierarchy(client, cache, root, point, direction, depth, runSignal);
      const failed = hierarchy.normalized.every(item => item.status === 'incomplete') && !hierarchy.calls.length;
      return { data: { tool: 'callHierarchy', file, fileHash, line, character, direction, depth,
        calls: hierarchy.calls, missing: hierarchy.missing, truncated: hierarchy.truncated,
        source: 'mcp', toolchainIdentity },
      status: runSignal.aborted ? 'cancelled' : failed || hierarchy.truncated || hierarchy.missing.length ? 'incomplete' : 'completed',
      missing: hierarchy.missing, truncated: hierarchy.truncated };
    }
    const mcpTool = tool === 'definition' ? 'definition' : 'references';
    const previous = await cache.read<SymbolNormalized>(mcpTool, file, fileHash, point);
    const checked = previous && await checkTargets(root, previous);
    const cached = checked?.status === 'completed' ? checked : undefined;
    const response = cached ? { status: 'completed' as const, tool: mcpTool, value: cached, durationMs: 0 } :
      await callReady(client, mcpTool, { file, line, character }, runSignal, 60000);
    const normalized = cached ?? await checkTargets(root, normalizeSymbolResult(mcpTool, response.value, root));
    if (!cached && response.status === 'completed' && normalized.status === 'completed')
      await cache.write(mcpTool, file, fileHash, point, normalized);
    const missing = missingOf(normalized, response);
    return { data: { tool: mcpTool, file, fileHash, line, character, locations: normalized.locations, missing,
      truncated: normalized.truncated, cacheHit: cached ? 'hit' : 'miss', source: 'mcp', toolchainIdentity },
    status: statusOf(normalized, response.status), missing, truncated: normalized.truncated };
  } };
}
