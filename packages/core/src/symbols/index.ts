import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// MCP symbol responses are LSP-shaped JSON. Normalization keeps 0-based
// line/character positions, resolves project-relative files, bounds every list
// and marks outside-project paths so callers never turn /system libraries into
// jump targets. Nothing here invents a symbol that the server did not return.

export interface SymbolPosition { line: number; character: number }
export interface SymbolRange { start: SymbolPosition; end: SymbolPosition }
export interface SymbolLocation { file: string; range: SymbolRange; inProject: boolean }
export interface SymbolNode extends SymbolLocation { name: string; kind: number; kindName: string; container?: string }
export interface SymbolCall { direction: 'incoming' | 'outgoing'; from?: SymbolLocation; to?: SymbolLocation }
export interface SymbolNormalized {
  tool: string; status: 'completed' | 'incomplete'; nodes: SymbolNode[]; locations: SymbolLocation[];
  calls: SymbolCall[]; missing: string[]; truncated: boolean;
}

const KINDS: Record<number, string> = {
  1: 'file', 2: 'module', 3: 'namespace', 4: 'package', 5: 'class', 6: 'method', 7: 'property', 8: 'field',
  9: 'constructor', 10: 'enum', 11: 'interface', 12: 'function', 13: 'variable', 14: 'constant', 15: 'string',
  16: 'number', 17: 'boolean', 18: 'array', 19: 'object', 20: 'key', 21: 'null', 22: 'enumMember', 23: 'struct',
  24: 'event', 25: 'operator', 26: 'typeParameter'
};
const MAX_NODES = 500, MAX_LOCATIONS = 2000, MAX_CALLS = 200;

export function symbolKindName(kind: number): string { return KINDS[kind] ?? 'unknown'; }

/** Accepts `file://` URIs, absolute paths and already-relative paths. */
export function resolveSymbolFile(uri: unknown, root: string): { file: string; inProject: boolean } | undefined {
  if (typeof uri !== 'string' || !uri.trim() || uri.length > 4096) return undefined;
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(root);
  const paths = windows ? path.win32 : path.posix;
  let value = uri;
  if (value.startsWith('file://')) {
    try {
      const url = new URL(value);
      if (url.search || url.hash) return undefined;
      value = fileURLToPath(url, { windows });
    } catch { return undefined; }
  }
  if (value.includes('\0')) return undefined;
  const absolute = paths.isAbsolute(value);
  const relative = absolute ? paths.relative(root, value) : value;
  const normalized = relative.replaceAll('\\', '/');
  if (!normalized) return undefined;
  const inProject = !normalized.split('/').includes('..') && !paths.isAbsolute(normalized);
  // Outside-project paths stay absolute/verbatim so a system library is never
  // rendered as a misleading `../..` traversal inside the project.
  return { file: inProject ? normalized : absolute ? value : value.replaceAll('\\', '/'), inProject };
}

function position(value: unknown): SymbolPosition | undefined {
  const item = value as Record<string, unknown> | undefined;
  const line = Number(item?.line), character = Number(item?.character);
  if (!Number.isInteger(line) || line < 0 || line > 10000000 ||
    !Number.isInteger(character) || character < 0 || character > 10000000) return undefined;
  return { line, character };
}

function range(value: unknown): SymbolRange | undefined {
  const item = value as Record<string, unknown> | undefined;
  const start = position(item?.start), end = position(item?.end);
  return start && end ? { start, end } : undefined;
}

function location(value: unknown, root: string): SymbolLocation | undefined {
  const item = value as Record<string, unknown> | undefined;
  const file = resolveSymbolFile(item?.uri, root), span = range(item?.range);
  return file && span ? { ...file, range: span } : undefined;
}

function uniqueLocations(values: SymbolLocation[]): SymbolLocation[] {
  const seen = new Set<string>(), result: SymbolLocation[] = [];
  for (const value of values) {
    const key = `${value.file}:${value.range.start.line}:${value.range.start.character}:${value.range.end.line}:${value.range.end.character}`;
    if (seen.has(key)) continue;
    seen.add(key); result.push(value);
  }
  return result;
}

function nodeOf(raw: Record<string, unknown>, root: string): SymbolNode | undefined {
  const located = location(raw.location ?? raw, root);
  if (!located) return undefined;
  return { ...located, name: String(raw.name ?? '').slice(0, 300), kind: Number(raw.kind ?? 0) || 0,
    kindName: symbolKindName(Number(raw.kind ?? 0) || 0),
    ...(typeof raw.containerName === 'string' && raw.containerName ? { container: raw.containerName.slice(0, 300) } : {}) };
}

function flattenNodes(values: unknown, root: string, output: SymbolNode[], depth = 0): void {
  if (!Array.isArray(values) || depth > 20) return;
  for (const value of values) {
    if (output.length >= MAX_NODES) return;
    const item = value as Record<string, unknown>;
    const node = nodeOf(item, root);
    if (node) output.push(node);
    if (Array.isArray(item.children)) flattenNodes(item.children, root, output, depth + 1);
  }
}

function normalizeCalls(value: unknown, root: string, direction: 'incoming' | 'outgoing'): SymbolCall[] {
  const record = value as Record<string, unknown> | undefined;
  const calls: SymbolCall[] = [];
  for (const entry of Array.isArray(record?.calls) ? record.calls : []) {
    if (calls.length >= MAX_CALLS) break;
    const item = entry as Record<string, unknown>;
    const from = location(item.from, root), to = location(item.to, root);
    if (from || to) calls.push({ direction, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  }
  return calls;
}

export function normalizeSymbolResult(tool: string, value: unknown, root: string): SymbolNormalized {
  const nodes: SymbolNode[] = [], locations: SymbolLocation[] = [], calls: SymbolCall[] = [], missing: string[] = [];
  let truncated = false;
  if (tool === 'documentSymbol') {
    flattenNodes(value, root, nodes);
    truncated = nodes.length >= MAX_NODES;
  } else if (tool === 'workspaceSymbol') {
    flattenNodes(value, root, nodes);
    truncated = nodes.length >= MAX_NODES;
  } else if (tool === 'callHierarchy') {
    const record = value as Record<string, unknown> | undefined;
    flattenNodes(record?.items, root, nodes);
    calls.push(...normalizeCalls(value, root, 'incoming'), ...normalizeCalls(value, root, 'outgoing'));
    truncated = nodes.length >= MAX_NODES || calls.length >= MAX_CALLS;
  } else if (Array.isArray(value)) {
    for (const entry of value) {
      if (locations.length >= MAX_LOCATIONS) { truncated = true; break; }
      const located = location(entry, root);
      if (located) locations.push(located);
      else missing.push('MCP 返回的符号位置或文件 URI 无效');
    }
  } else if (typeof value === 'string') {
    // hover and other text tools stay text; they cannot produce a jump target.
    missing.push('MCP 返回文本结果，未解析为符号位置');
  } else if (value !== undefined) {
    missing.push('MCP 返回了未识别的符号结构；未生成位置');
  }
  const bounded = uniqueLocations(locations);
  if (bounded.length < locations.length) truncated = true;
  for (const item of [...bounded, ...nodes, ...calls.flatMap(call => [call.from, call.to])]) {
    if (item && !item.inProject) missing.push(`工程外符号位置未作为跳转目标：${item.file}`);
  }
  return { tool, status: truncated || missing.length ? 'incomplete' : 'completed',
    nodes, locations: bounded, calls, missing: [...new Set(missing)], truncated };
}

function keyOf(parts: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40);
}

/**
 * Per-query cache: key = tool + file hash + position + SDK + MCP identity.
 * Source, SDK or CLI changes therefore invalidate every entry instead of
 * returning a symbol from an older tree. Writes are best effort; a read error
 * only means a cache miss.
 */
export class SymbolCache {
  private readonly directory: string;
  constructor(private readonly root: string, private readonly sdkVersion: string, private readonly mcpVersion: string,
    private readonly maxEntries = 2000) {
    this.directory = path.join(root, '.quallens', 'cache', 'symbols');
  }
  private key(tool: string, file: string, fileHash: string, position?: { line: number; character: number }): string {
    return keyOf({ tool, file, fileHash, position: position ?? null, sdk: this.sdkVersion, mcp: this.mcpVersion });
  }
  async read<T>(tool: string, file: string, fileHash: string,
    position?: { line: number; character: number }): Promise<T | undefined> {
    const target = path.join(this.directory, `${this.key(tool, file, fileHash, position)}.json`);
    try {
      const value = JSON.parse(await fs.readFile(target, 'utf8')) as Record<string, unknown>;
      if (value.schemaVersion !== 'quallens.symbols-cache/2' || value.tool !== tool || value.file !== file ||
        value.fileHash !== fileHash || value.sdkVersion !== this.sdkVersion || value.mcpVersion !== this.mcpVersion)
        return undefined;
      return value.result as T;
    } catch { return undefined; }
  }
  async write(tool: string, file: string, fileHash: string, position: { line: number; character: number } | undefined,
    result: unknown): Promise<void> {
    try {
      await fs.mkdir(this.directory, { recursive: true });
      const target = path.join(this.directory, `${this.key(tool, file, fileHash, position)}.json`);
      const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify({ schemaVersion: 'quallens.symbols-cache/2', tool, file,
        fileHash, ...(position ? { position } : {}), sdkVersion: this.sdkVersion, mcpVersion: this.mcpVersion,
        result })}\n`);
      await fs.rename(temporary, target);
      await this.prune();
    } catch { /* cache is an optimization; the live MCP result remains authoritative */ }
  }
  async prune(): Promise<void> {
    try {
      const entries = await fs.readdir(this.directory);
      if (entries.length <= this.maxEntries) return;
      const stats = await Promise.all(entries.map(async name => {
        const file = path.join(this.directory, name);
        try { return { file, mtime: (await fs.stat(file)).mtimeMs }; } catch { return undefined; }
      }));
      const sorted = stats.filter((item): item is { file: string; mtime: number } => Boolean(item))
        .sort((left, right) => left.mtime - right.mtime);
      for (const item of sorted.slice(0, sorted.length - this.maxEntries))
        await fs.rm(item.file, { force: true });
    } catch { /* pruning is best effort */ }
  }
}
