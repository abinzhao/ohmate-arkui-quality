import { CORE_VERSION, stableHash, type TextSnapshot } from '@ohmate/contracts';
import { ConfigStore } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { McpClient, type McpRegistration } from './client.js';
import { prepareDevEcoMcp, waitDevEcoReady } from './deveco.js';
import { prepareExtensionMcp } from './extensions.js';
import { SourceReader, sourcePath } from '../tools/source.js';

/** Project-owned clients survive turns; one failed/disabled service does not discard deterministic tools. */
export class McpManager {
  private readonly owner = new AbortController();
  private readonly clients = new Map<string, { client: McpClient; revision: number; identity: string }>();
  private readonly connecting = new Map<string, Promise<McpClient>>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly failures = new Map<string, string>();
  private configured: string[] = [];
  private revision = -1;
  constructor(private readonly root: string,
    private readonly prepare: (root: string, signal: AbortSignal) => Promise<McpRegistration> = prepareDevEcoMcp) {}
  status(): unknown {
    return { configured: [...this.configured], servers: [...this.clients].map(([id, { client, revision }]) =>
      ({ id, state: client.state, revision, catalog: client.snapshot() })),
    failures: [...this.failures].map(([id, error]) => ({ id, error })) };
  }
  async configure(registry: ToolRegistry, outer: AbortSignal, snapshots: TextSnapshot[] = []): Promise<void> {
    const signal = AbortSignal.any([outer, this.owner.signal]), config = await new ConfigStore(this.root).read();
    signal.throwIfAborted();
    this.configured = [...config.enabledMcpServers];
    this.revision = config.revision;
    for (const [id, value] of this.clients) {
      if (!config.enabledMcpServers.includes(id) || value.revision !== config.revision || value.client.state === 'closed') {
        await this.stop(id);
      }
    }
    for (const id of config.enabledMcpServers) {
      try {
        const disk = new SourceReader(this.root, []);
        for (const document of snapshots) if ((await disk.read(sourcePath(document.file))).contentHash !== document.contentHash)
          throw Error('MCP_UNSAVED_DOCUMENT');
        const deveco = id === 'deveco';
        const registration = deveco ? await this.prepare(this.root, signal) : await prepareExtensionMcp(this.root, id, signal);
        const registrationHash = stableHash({ config: registration.config, files: registration.files,
          source: registration.sourceIdentity ?? null, revision: registration.configRevision });
        if (this.clients.has(id) && this.clients.get(id)!.identity !== registrationHash) await this.stop(id);
        // DevEco initializes with ohpm + hvigor even when C++ is off. Enabling a source is not build approval.
        registry.register({ id: `mcp.${id}.connect`, version: CORE_VERSION,
          description: deveco ? '启动DevEco MCP；会安装依赖、同步工程和初始化ArkTS语言服务，C++分支关闭' :
            `启动已安装扩展MCP ${id}；执行本地进程，按版本及可执行文件身份审批`,
          inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {}, effect: deveco ? 'build' : 'install',
          requiredCapabilities: [`mcp:${id}:initialize`], resourceLocks: ['toolchain', `mcp-${id}`],
          timeoutMs: 150000, outputLimit: 256 * 1024
        }, async (_args, callSignal) => {
          const bounded = AbortSignal.any([callSignal, this.owner.signal]);
          bounded.throwIfAborted();
          let client = this.clients.get(id)?.client;
          if (!client || client.state === 'closed') {
            if (this.connecting.has(id)) throw Error('MCP_BUSY');
            const controller = new AbortController();
            this.controllers.set(id, controller);
            const initialization = AbortSignal.any([bounded, controller.signal]);
            const pending = McpClient.connect(registration, initialization).then(async client => {
              try {
                if (deveco) await waitDevEcoReady(client, initialization);
                initialization.throwIfAborted(); return client;
              } catch (error) { await client.close(); throw error; }
            });
            this.connecting.set(id, pending);
            try {
              client = await pending;
              this.clients.set(id, { client, revision: config.revision, identity: registrationHash });
            } catch (error) {
              this.failures.set(id, this.failureCode(error));
              throw error;
            } finally { this.connecting.delete(id); }
          }
          this.failures.delete(id);
          return { data: { serverId: id, state: client.state, catalog: client.snapshot(),
            readiness: deveco ? '协议与ArkTS语言服务已就绪；不代表源码检查通过' : '协议初始化完成；工具仅按登记权限开放' } };
        }, { projectRoot: registration.projectRoot, targets: [registration.projectRoot],
          executableHash: registrationHash, configRevision: config.revision,
          verify: async () => {
            if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
            for (const document of snapshots) if ((await disk.read(sourcePath(document.file))).contentHash !== document.contentHash)
              throw Error('MCP_UNSAVED_DOCUMENT');
            await registration.verify?.();
          } });
        this.failures.delete(id);
      } catch (error) {
        signal.throwIfAborted();
        await this.stop(id);
        this.failures.set(id, this.failureCode(error));
      }
    }
    // Connected services expose their manifest-declared tools directly to the Agent.
    // Undeclared tools stay invisible and keep requiring an explicit mcp.call identity.
    for (const [id, { client }] of this.clients) {
      if (client.state !== 'ready') continue;
      try { client.register(registry); this.failures.delete(id); }
      catch (error) { this.failures.set(id, this.failureCode(error)); }
    }
    registry.register({ id: 'mcp.status', version: CORE_VERSION, description: '已启用本地MCP服务的状态、目录与未授权工具',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {}, effect: 'read',
      requiredCapabilities: [], resourceLocks: [], timeoutMs: 1000, outputLimit: 1024 * 1024 },
    () => ({ data: this.status() }));
    registry.register({ id: 'mcp.refresh', version: CORE_VERSION, description: '刷新已连接MCP的实际目录；保留宿主工具授权',
      inputSchema: { type: 'object', additionalProperties: false, required: ['serverId'],
        properties: { serverId: { type: 'string', pattern: '^[a-z][a-z0-9_-]{1,47}$' } } },
      outputSchema: {}, effect: 'read', requiredCapabilities: [], resourceLocks: [], timeoutMs: 60000, outputLimit: 256 * 1024 },
    async (args, callSignal) => {
      const client = this.clients.get(args.serverId as string)?.client;
      if (!client || client.state !== 'ready') throw Error('MCP_NOT_READY');
      if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
      await client.refresh(AbortSignal.any([callSignal, this.owner.signal]));
      return { data: client.snapshot() };
    });
    registry.register({ id: 'mcp.call', version: CORE_VERSION,
      description: '调用已连接MCP的登记只读工具；先用mcp.status取得目录身份，参数按远端实际schema校验',
      inputSchema: { type: 'object', additionalProperties: false, required: ['serverId', 'tool', 'catalogIdentity', 'arguments'],
        properties: { serverId: { type: 'string', pattern: '^[a-z][a-z0-9_-]{1,47}$' }, tool: { type: 'string', maxLength: 48 },
          catalogIdentity: { type: 'string', pattern: '^[a-f0-9]{64}$' }, arguments: { type: 'object' } } },
      outputSchema: {}, effect: 'read', requiredCapabilities: [], resourceLocks: [], timeoutMs: 60000, outputLimit: 1024 * 1024 },
    async (args, callSignal) => {
      if (!config.enabledMcpServers.includes(args.serverId as string) || this.failures.has(args.serverId as string)) throw Error('MCP_DISABLED');
      const client = this.clients.get(args.serverId as string)?.client;
      if (!client || client.state !== 'ready') throw Error('MCP_NOT_READY: 请先启动服务');
      if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
      return client.callReadonly(args.tool as string, args.arguments as Record<string, unknown>, args.catalogIdentity as string,
        AbortSignal.any([callSignal, this.owner.signal]));
    });
  }
  private failureCode(error: unknown): string {
    return /^Error: ([A-Z][A-Z_]+)/.exec(String(error))?.[1] ?? 'MCP_FAILED';
  }
  async stop(id: string): Promise<void> {
    this.controllers.get(id)?.abort(Error('MCP_DISABLED'));
    const pending = this.connecting.get(id);
    if (pending) {
      const started = await pending.catch(() => undefined);
      await started?.close();
    }
    await this.clients.get(id)?.client.close();
    this.clients.delete(id); this.connecting.delete(id); this.controllers.delete(id); this.failures.delete(id);
  }
  async reconcile(): Promise<void> {
    const config = await new ConfigStore(this.root).read();
    this.configured = [...config.enabledMcpServers];
    for (const id of new Set([...this.clients.keys(), ...this.connecting.keys(), ...this.failures.keys()]))
      if (!config.enabledMcpServers.includes(id) || config.revision !== this.revision) await this.stop(id);
    this.revision = config.revision;
  }
  async close(): Promise<void> {
    this.owner.abort();
    const pending = await Promise.allSettled(this.connecting.values());
    const clients = new Set([...this.clients.values()].map(value => value.client));
    for (const result of pending) if (result.status === 'fulfilled') clients.add(result.value);
    const results = await Promise.allSettled([...clients].map(client => client.close()));
    this.clients.clear(); this.connecting.clear();
    this.controllers.clear();
    const errors = results.filter(result => result.status === 'rejected');
    if (errors.length) throw new AggregateError(errors.map(result => result.reason), 'MCP_CLOSE');
  }
}
