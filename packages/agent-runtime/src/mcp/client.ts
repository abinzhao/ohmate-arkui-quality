import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORE_VERSION, stableHash, toolValidators, validateToolDescriptor,
  type McpServerConfig, type ToolDescriptor } from '@ohmate/contracts';
import { StdioProcess, fileIdentity, type FileIdentity } from '@ohmate/toolchain';
import { ToolRegistry } from '../tools/registry.js';

export interface McpRegistration {
  config: McpServerConfig; projectRoot: string; configRevision: number; files: FileIdentity[];
  sourceIdentity?: string;
  environment?: Record<string, string>;
  verify?: () => Promise<void>;
  validateArguments?: (tool: string, args: Record<string, unknown>) => Promise<void | { identity: string; verify(): Promise<void> }>;
}
interface McpTool {
  name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>;
}
export interface McpSnapshot {
  identity: string; server: { name: string; version: string }; protocolVersion: string;
  tools: McpTool[]; resources: { uri: string; name: string }[];
}
const versions = ['2024-11-05', '2025-03-26', '2025-06-18'];
const identifier = /^[A-Za-z0-9_-]{1,48}$/;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MCP_SCHEMA');
  return value as Record<string, unknown>;
}
/** Local registrations come from the host/installation store, never from model tool arguments. */
export class McpClient {
  private transport!: StdioProcess;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private changed = 0;
  private snapshotGeneration = 0;
  private directory?: McpSnapshot;
  private capabilities: Record<string, unknown> = {};
  private busy = false;
  private closing?: Promise<void>;
  private status: 'initializing' | 'ready' | 'closed' = 'initializing';
  private constructor(private readonly registration: McpRegistration) {}
  get pid(): number { return this.transport.pid; }
  get state(): 'initializing' | 'ready' | 'closed' { return this.status; }
  static async connect(registration: McpRegistration, signal: AbortSignal): Promise<McpClient> {
    const copy = { ...structuredClone({ ...registration, verify: undefined, validateArguments: undefined }),
      verify: registration.verify, validateArguments: registration.validateArguments };
    const config = copy.config;
    if (!config?.enabled) throw Error('MCP_DISABLED');
    if (!identifier.test(config.id) || !path.isAbsolute(config.command) || !/^[a-f0-9]{64}$/.test(config.executableHash) ||
      !Array.isArray(config.args) || config.args.length > 32 || config.args.some(arg => typeof arg !== 'string' ||
        arg.length > 4096 || /[\0\r\n]/.test(arg)) || !Number.isSafeInteger(copy.configRevision) ||
      !Array.isArray(copy.files) || copy.files.length > 32) throw Error('MCP_CONFIG');
    const permissions = record(config.toolPermissions);
    if (Object.keys(permissions).length > 64 || Object.entries(permissions).some(([name, effect]) =>
      !identifier.test(name) || !['read', 'build', 'capture', 'install', 'ide-edit'].includes(String(effect)))) throw Error('MCP_PERMISSIONS');
    if (copy.environment && Object.entries(copy.environment).some(([key, value]) =>
      !['PATH', 'JAVA_HOME', 'DEVECO_HOME', 'DEVECO_SDK_HOME', 'DEVECO_CLI_STUDIO_PATH', 'DEVECO_CLI_CLT_PATH', 'DEVECO_CLI_CPP_ENABLED'].includes(key) ||
      typeof value !== 'string' || value.length > 4096)) throw Error('MCP_ENVIRONMENT');
    copy.projectRoot = await fs.realpath(copy.projectRoot);
    const client = new McpClient(copy);
    await client.verify();
    signal.throwIfAborted();
    client.transport = new StdioProcess({ executable: config.command, args: config.args, cwd: copy.projectRoot,
      env: { ...copy.environment, PROJECT_PATH: copy.projectRoot, DEVECO_CLI_CPP_ENABLED: 'false', OHMATE_MCP_CHAIN: 'ohmate' },
      onLine: line => client.receive(line), onClose: error => {
        client.status = 'closed';
        for (const request of client.pending.values()) request.reject(error ?? Error('MCP_DISCONNECTED'));
        client.pending.clear();
      } });
    try {
      const result = record(await client.request('initialize', { protocolVersion: '2025-06-18',
        capabilities: { roots: { listChanged: false } }, clientInfo: { name: 'ohmate', version: CORE_VERSION } }, signal));
      if (!versions.includes(String(result.protocolVersion))) throw Error('MCP_VERSION');
      const info = record(result.serverInfo);
      if (typeof info.name !== 'string' || typeof info.version !== 'string' || info.name.length > 128 || info.version.length > 128)
        throw Error('MCP_SCHEMA');
      if (/ohmate/i.test(info.name)) throw Error('MCP_SELF_LOOP');
      client.capabilities = record(result.capabilities);
      client.directory = { identity: '', server: { name: info.name, version: info.version },
        protocolVersion: result.protocolVersion as string, tools: [], resources: [] };
      client.notify('notifications/initialized');
      await client.refresh(signal);
      client.status = 'ready';
      return client;
    } catch (error) { await client.close(); throw error; }
  }
  private async verify(): Promise<void> {
    const executable = await fileIdentity(this.registration.config.command);
    if (executable.hash !== this.registration.config.executableHash) throw Error('MCP_IDENTITY');
    for (const expected of this.registration.files) {
      const actual = await fileIdentity(expected.path);
      if (actual.hash !== expected.hash || actual.realPath !== expected.realPath) throw Error('MCP_IDENTITY');
    }
    await this.registration.verify?.();
  }
  private receive(line: string): void {
    let message: Record<string, unknown>;
    try { message = record(JSON.parse(line)); } catch { throw Error('MCP_JSON'); }
    if (message.jsonrpc !== '2.0') throw Error('MCP_PROTOCOL');
    if (typeof message.method === 'string') {
      if (message.id !== undefined) {
        if (typeof message.id !== 'string' && typeof message.id !== 'number') throw Error('MCP_PROTOCOL');
        if (message.method === 'ping') this.transport.send({ jsonrpc: '2.0', id: message.id, result: {} });
        else if (message.method === 'roots/list') this.transport.send({ jsonrpc: '2.0', id: message.id,
          result: { roots: [{ uri: pathToFileURL(this.registration.projectRoot).href, name: path.basename(this.registration.projectRoot) }] } });
        else this.transport.send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Host capability not enabled' } });
      } else if (['notifications/tools/list_changed', 'notifications/resources/list_changed'].includes(message.method)) this.changed++;
      return;
    }
    if (typeof message.id !== 'number' || !Number.isInteger(message.id)) throw Error('MCP_PROTOCOL');
    const pending = this.pending.get(message.id);
    if (!pending) return; // Timed out requests never regain a consumer.
    if (Object.hasOwn(message, 'error')) {
      const error = record(message.error);
      pending.reject(Error(`MCP_REMOTE: ${String(error.code).slice(0, 16)}`));
    } else if (Object.hasOwn(message, 'result')) pending.resolve(message.result);
    else pending.reject(Error('MCP_PROTOCOL'));
  }
  private notify(method: string, params?: Record<string, unknown>): void {
    this.transport.send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
  }
  private async request(method: string, params: Record<string, unknown>, outer: AbortSignal): Promise<unknown> {
    if (this.status === 'closed') throw Error('MCP_DISCONNECTED');
    if (this.pending.size >= 4 || this.nextId >= 10000) throw Error('MCP_REQUEST_LIMIT');
    const signal = AbortSignal.any([outer, AbortSignal.timeout(60000)]);
    signal.throwIfAborted();
    const id = ++this.nextId;
    let abort!: () => void;
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      abort = () => {
        this.pending.delete(id);
        try { this.notify('notifications/cancelled', { requestId: id, reason: 'Host cancelled' }); } catch { /* Already closing. */ }
        // Cancellation is cooperative in MCP; close the process before releasing any side-effect lease.
        void this.close().then(() => reject(signal.reason), reject);
      };
      signal.addEventListener('abort', abort, { once: true });
      try { this.transport.send({ jsonrpc: '2.0', id, method, params }); } catch (error) { reject(error); }
    });
    try { return await promise; }
    finally { this.pending.delete(id); signal.removeEventListener('abort', abort); }
  }
  snapshot(): McpSnapshot {
    if (!this.directory) throw Error('MCP_NOT_READY');
    return structuredClone(this.directory);
  }
  async refresh(signal: AbortSignal): Promise<void> {
    if (this.busy) throw Error('MCP_BUSY');
    if (!this.directory) throw Error('MCP_NOT_READY');
    this.busy = true;
    try {
      const generation = this.changed, tools: McpTool[] = [], resources: McpSnapshot['resources'] = [];
      for (const kind of ['tools', 'resources'] as const) {
        if (!this.capabilities[kind]) continue;
        let cursor: string | undefined;
        const visited = new Set<string>();
        do {
          const page = record(await this.request(`${kind}/list`, cursor ? { cursor } : {}, signal));
          if (!Array.isArray(page[kind]) || (page[kind] as unknown[]).length > 64) throw Error('MCP_CATALOG_LIMIT');
          for (const raw of page[kind] as unknown[]) {
            const item = record(raw);
            if (kind === 'tools') {
              if (typeof item.name !== 'string' || !identifier.test(item.name) || tools.some(tool => tool.name === item.name) ||
                item.description !== undefined && (typeof item.description !== 'string' || item.description.length > 4000))
                throw Error('MCP_TOOL_SCHEMA');
              const tool: McpTool = { name: item.name, description: item.description as string | undefined,
                inputSchema: record(item.inputSchema), ...(item.outputSchema ? { outputSchema: record(item.outputSchema) } : {}) };
              if (JSON.stringify(tool).length > 16384) throw Error('MCP_TOOL_SCHEMA');
              validateToolDescriptor(this.descriptor(tool));
              tools.push(tool);
            } else {
              if (typeof item.uri !== 'string' || item.uri.length > 4096 || typeof item.name !== 'string' || item.name.length > 200)
                throw Error('MCP_RESOURCE_SCHEMA');
              resources.push({ uri: item.uri, name: item.name });
            }
          }
          if (tools.length > 64 || resources.length > 64) throw Error('MCP_CATALOG_LIMIT');
          cursor = page.nextCursor as string | undefined;
          if (cursor !== undefined) {
            if (typeof cursor !== 'string' || !cursor || cursor.length > 1024 || visited.has(cursor) || visited.size >= 8)
              throw Error('MCP_CURSOR');
            visited.add(cursor);
          }
        } while (cursor);
      }
      if (generation !== this.changed) throw Error('MCP_CATALOG_STALE');
      this.snapshotGeneration = generation;
      this.directory = { ...this.directory, tools, resources, identity: stableHash([this.registration.config,
        this.registration.files, this.registration.configRevision, this.directory.server, tools, resources, generation]) };
    } finally { this.busy = false; }
  }
  private descriptor(tool: McpTool): ToolDescriptor {
    return { id: `mcp.${this.registration.config.id}.${tool.name}`, version: CORE_VERSION,
      description: `${this.registration.config.id}: ${tool.description ?? tool.name}`,
      inputSchema: tool.inputSchema, outputSchema: tool.outputSchema ?? {},
      effect: Object.hasOwn(this.registration.config.toolPermissions, tool.name) ? this.registration.config.toolPermissions[tool.name] : 'read',
      requiredCapabilities: [`mcp:${this.registration.config.id}:${tool.name}`], timeoutMs: 60000, outputLimit: 1024 * 1024,
      resourceLocks: [`mcp-${this.registration.config.id}`] };
  }
  register(registry: ToolRegistry): void {
    if (this.status !== 'ready') throw Error('MCP_NOT_READY');
    const snapshot = this.snapshot();
    for (const tool of snapshot.tools) {
      if (!Object.hasOwn(this.registration.config.toolPermissions, tool.name)) continue;
      const descriptor = this.descriptor(tool), output = toolValidators(descriptor);
      // Read calls are serialized by this client. Side effects additionally acquire the project resource lease.
      registry.register({ ...descriptor, outputSchema: {}, resourceLocks: descriptor.effect === 'read' ? [] : descriptor.resourceLocks },
        async (args, signal) => {
          if (this.changed !== this.snapshotGeneration || snapshot.identity !== this.directory?.identity) throw Error('MCP_CATALOG_STALE');
          if (this.status !== 'ready') throw Error('MCP_DISCONNECTED');
          if (this.busy) throw Error('MCP_BUSY');
          this.busy = true;
          try {
            await this.verify(); signal.throwIfAborted();
            const input = await this.registration.validateArguments?.(tool.name, args);
            signal.throwIfAborted();
            const result = record(await this.request('tools/call', { name: tool.name, arguments: args }, signal));
            await input?.verify();
            if (!Array.isArray(result.content) || result.content.length > 64 ||
              result.isError !== undefined && typeof result.isError !== 'boolean') throw Error('MCP_OUTPUT');
            for (const item of result.content) {
              const block = record(item);
              if (typeof block.type !== 'string' || block.type === 'text' && typeof block.text !== 'string') throw Error('MCP_OUTPUT');
            }
            if (!result.isError && tool.outputSchema) {
              try { output.output(result.structuredContent); } catch { throw Error('MCP_OUTPUT_SCHEMA'); }
            }
            const missing = result.isError ? ['MCP工具报告错误；结果不代表成功'] : [];
            if (this.changed !== this.snapshotGeneration) missing.push('MCP目录在调用期间发生变化，需要刷新后重新核对');
            return { data: { server: snapshot.server, catalogIdentity: snapshot.identity, inputIdentity: input?.identity ?? null,
              tool: tool.name, result },
              status: missing.length ? 'incomplete' : 'completed', missing };
          } catch (error) {
            if (signal.aborted) await this.close();
            throw error;
          } finally { this.busy = false; }
        }, { projectRoot: this.registration.projectRoot, targets: [this.registration.projectRoot],
          executableHash: stableHash([this.registration.config, this.registration.files, snapshot.identity]),
          configRevision: this.registration.configRevision, verify: () => this.verify() });
    }
  }
  async callReadonly(tool: string, args: Record<string, unknown>, identity: string, signal: AbortSignal) {
    if (identity !== this.directory?.identity) throw Error('MCP_CATALOG_STALE');
    if (!Object.hasOwn(this.registration.config.toolPermissions, tool) || this.registration.config.toolPermissions[tool] !== 'read')
      throw Error('MCP_TOOL_DENIED');
    const registry = new ToolRegistry();
    this.register(registry);
    const id = `mcp.${this.registration.config.id}.${tool}`;
    try {
      const { result } = await registry.execute(`mcp-${this.nextId + 1}`, id, args, signal);
      if (result.status === 'failed') throw Error(result.error?.code ?? 'MCP_FAILED');
      return { data: result.data, status: result.status === 'completed' ? 'completed' as const : 'incomplete' as const,
        missing: result.missing };
    } finally { await registry.drain(); }
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.status = 'closed';
    this.closing = this.transport.close();
    return this.closing;
  }
}
