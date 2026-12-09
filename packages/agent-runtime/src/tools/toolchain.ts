import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, contentHash, stableHash, type ToolDescriptor, type TextSnapshot } from '@quallens/contracts';
import { projectContext, readIntegrationFile, redact, executeTask, testSourceBindings, deepOperations, governanceOperations } from '@quallens/core';
import { redactValue } from '../providers/decision.js';
import { ProcessRunner, ToolchainResolver, EnvironmentInstaller, prepareBuild, verifyBuild, executeBuild, prepareTest, executeTest, TEST_SCOPE_PATTERN, fileIdentity, compareVersions,
  parseDeviceList, deviceListArguments, DEVICE_LIST_TIMEOUT_MS, discoverLocalDocs, executeLocalDocs, scaffoldPreview,
  HeavyAnalysis, heavyOperations, DevecoMcpClient, toolchainCapabilities,
  type HeavyOperation, type ScaffoldOptions, type Capability, type BuildSelection, type TestSelection,
  type ToolchainSnapshot } from '@quallens/toolchain';
import { ConfigStore } from '../storage/config.js';
import { ToolRegistry, type ToolBinding, type ToolHandler } from './registry.js';
import { SourceReader, sourcePath } from './source.js';
import { prepareDeviceTool } from './devices.js';
import { prepareCaptureTool } from './capture.js';
import { prepareDesignVerifyTool } from './design.js';
import { prepareVerifyTool } from './verify.js';
import { prepareTestingTool } from './testing.js';
import { prepareEnvironmentTool, prepareEmulatorCreateTool, prepareNetworkListTool } from './environment.js';
import { prepareCrashInspectTool, prepareCrashTool } from './crash.js';
import { prepareDeepTool } from './deep.js';
import { prepareGovernanceTool } from './governance.js';
import { prepareDevecoCheckTool, prepareDevecoCompatTool, prepareDevecoCompatVersionsTool } from './deveco.js';
import { prepareCodeScannerTool } from './codescanner.js';
import { prepareSymbolTool } from './symbols.js';
import type { AnalysisExecutor } from '../session/analysis.js';

export interface RegisteredTool { descriptor: ToolDescriptor; handler: ToolHandler; binding?: ToolBinding }
const schema = { type: 'object', additionalProperties: false, properties: {} };
const descriptor = (id: string, effect: ToolDescriptor['effect'], description: string): ToolDescriptor => ({
  id, version: CORE_VERSION, description, inputSchema: schema, outputSchema: {}, effect,
  requiredCapabilities: [id], timeoutMs: effect === 'build' ? 400000 : 30000, outputLimit: 1024 * 1024,
  resourceLocks: effect === 'build' ? ['toolchain'] : []
});
/** Host-owned service: IDE, Agent and CLI register the same tools and cannot supply raw process commands. */
export class ToolchainService {
  private readonly runner = new ProcessRunner();
  private shared?: { resolver: ToolchainResolver; config: Awaited<ReturnType<ConfigStore['read']>>;
    snapshot: ToolchainSnapshot };
  private mcp?: DevecoMcpClient;
  private readonly environment = new EnvironmentInstaller();
  constructor(readonly root: string, private readonly bundledPlugin?: string,
    private readonly selectionOverride: Partial<BuildSelection> = {},
    private readonly analyze: AnalysisExecutor = (task, payload, signal) => executeTask(task, { ...payload, signal })) {}
  async close(): Promise<void> { await this.mcp?.close(); await this.runner.close(); await this.environment.close(); }
  /** One stdio MCP process per toolchain snapshot; a replaced CLI or SDK starts a fresh session. */
  private async mcpClient(resolver: ToolchainResolver, snapshot: ToolchainSnapshot): Promise<DevecoMcpClient> {
    const identity = `${snapshot.identity}:${this.root}`;
    if (this.mcp?.alive && this.mcp.identity === identity) return this.mcp;
    await this.mcp?.close();
    this.mcp = new DevecoMcpClient(resolver, snapshot, this.root);
    return this.mcp;
  }
  /** Reuse one toolchain snapshot for a whole configure pass; otherwise discover per call. */
  private async context(signal: AbortSignal): Promise<{ resolver: ToolchainResolver;
    config: Awaited<ReturnType<ConfigStore['read']>>; snapshot: ToolchainSnapshot }> {
    if (this.shared) return this.shared;
    const { resolver, config } = await this.resolve();
    return { resolver, config, snapshot: await resolver.discover(signal) };
  }
  private async resolve() {
    const config = await new ConfigStore(this.root).read();
    const resolver = new ToolchainResolver(this.runner, {
      node: config.tools.nodePath || undefined, cli: config.tools.cliPath || undefined
    });
    return { resolver, config };
  }
  async register(registry: ToolRegistry, id: string, signal: AbortSignal, input?: Record<string, unknown>): Promise<void> {
    const { descriptor, handler, binding } = await this.prepare(id, signal, input);
    registry.register(descriptor, handler, binding);
  }
  async configure(registry: ToolRegistry, signal: AbortSignal, snapshots: TextSnapshot[] = []): Promise<void> {
    // One discovery per configure: preparing a dozen tools used to re-hash the
    // same toolchain each time, which dominated MCP and IDE startup.
    const owned = this.shared === undefined;
    // A failed shared discovery must not abort the whole catalog: each prepare
    // retries and its own failure stays scoped to that tool, as before.
    if (owned) this.shared = await this.context(signal).catch(() => undefined);
    try { await this.registerConfigured(registry, signal, snapshots); }
    finally { if (owned) this.shared = undefined; }
  }
  private async registerConfigured(registry: ToolRegistry, signal: AbortSignal, snapshots: TextSnapshot[]): Promise<void> {
    for (const operation of deepOperations) await this.register(registry, `deep.${operation}`, signal);
    for (const operation of governanceOperations) await this.register(registry, `govern.${operation}`, signal);
    for (const id of ['toolchain.doctor', 'toolchain.environment', 'device.list']) await this.register(registry, id, signal);
    if (this.bundledPlugin) for (const operation of heavyOperations) await this.register(registry, `heavy.${operation}`, signal);
    for (const id of ['crash.collect', 'crash.inspect', 'emulator.list', 'emulator.start', 'emulator.stop', 'device.logs',
      'device.displays', 'localDocs.catalog', 'localDocs.search', 'localDocs.read', 'scaffold.preview',
      'quality.devecoCheck', 'quality.devecoScanner', 'quality.devecoCompat', 'quality.devecoCompatVersions', 'verify.run', 'test.serviceList', 'test.serviceRun',
      'device.environment', 'device.networkList', 'emulator.create',
      'symbol.definition', 'symbol.references', 'symbol.callHierarchy', 'symbol.workspace']) {
      try { await this.register(registry, id, signal); }
      catch { signal.throwIfAborted(); /* Optional CLI capability: unavailable tools stay out of the catalog. */ }
    }
    const disk = new SourceReader(this.root, []);
    try {
      for (const snapshot of snapshots) {
        if ((await disk.read(sourcePath(snapshot.file))).contentHash !== snapshot.contentHash) return;
      }
    } catch { signal.throwIfAborted(); return; }
    for (const id of ['toolchain.sync', 'toolchain.build', 'toolchain.test']) {
      try { await this.register(registry, id, signal); }
      catch (error) {
        signal.throwIfAborted();
        registry.register(descriptor(id, 'build', `当前不可用：${String(error).slice(0, 500)}`), () => { throw error; });
      }
    }
  }
  async prepare(id: string, signal: AbortSignal, input?: Record<string, unknown>): Promise<RegisteredTool> {
    if (id.startsWith('deep.')) return prepareDeepTool(id, this.root, this.analyze);
    if (id.startsWith('govern.')) return prepareGovernanceTool(id, this.root, this.analyze);
    if (id.startsWith('heavy.')) {
      const operation = id.slice(6) as HeavyOperation;
      if (!heavyOperations.includes(operation) || !this.bundledPlugin) throw Error('HEAVY_UNAVAILABLE');
      const service = new HeavyAnalysis(this.root, path.dirname(this.bundledPlugin), this.runner, (text, json) =>
        json ? JSON.stringify(redactValue(JSON.parse(text.replace(/^\uFEFF/, ''))), null, 2) : redact(text));
      const text = { type: 'string', minLength: 1, maxLength: 4096 };
      const properties: Record<string, unknown> = operation === 'status' ? {} : { input: text };
      const required = operation === 'status' ? [] : ['input'];
      if (operation === 'compare') { properties.baseline = text; required.push('baseline');
        properties.mode = { enum: ['standard', 'experimental'] }; }
      if (operation === 'heap') properties.mode = { enum: ['single', 'batch', 'multi'] };
      if (operation === 'nativeStacks') for (const key of ['database', 'map', 'nodeIds']) { properties[key] = text; required.push(key); }
      if (operation === 'symbolize') { properties.offset = text; required.push('offset'); }
      if (operation === 'matchSo') { properties.buildId = text; required.push('buildId'); }
      return { descriptor: { ...descriptor(id, 'read', '本地重型分析：只接受工程内显式输入，复制后运行固定脚本，保留原件hash和候选证据'),
        timeoutMs: 210000, resourceLocks: operation === 'status' ? [] : ['heavy-analysis'],
        inputSchema: { type: 'object', additionalProperties: false, required, properties } },
        handler: async (args, signal) => operation === 'status' ? { data: await service.status() } :
          service.execute(operation, args, signal) };
    }
    if (id === 'toolchain.environment') return {
      descriptor: descriptor(id, 'read', '检测Node、DevEco CLI及文档依赖，展示固定版本安装清单'),
      handler: async (_args, signal) => {
        let status: Awaited<ReturnType<EnvironmentInstaller['status']>>;
        try {
          const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal);
          const docs = await discoverLocalDocs(snapshot);
          status = await this.environment.status(signal);
          const cliReady = Boolean(snapshot.tools.cli);
          const updateAvailable = Boolean(snapshot.tools.cli && status.latest &&
            compareVersions(snapshot.tools.cli.version, status.latest.version) < 0);
          return { data: { ready: cliReady && docs.available, cliReady, docsReady: docs.available,
            ...(snapshot.cliProbeFailed ? { cliDetectionFailed: true } : {}),
            cli: snapshot.tools.cli ? { version: snapshot.tools.cli.version, source: snapshot.tools.cli.source,
              realPath: snapshot.tools.cli.realPath } : null,
            latest: status.latest ?? null, updateAvailable,
            latestError: status.error ?? null,
            tools: snapshot.tools, docs, prerequisites: { sdk: snapshot.sdk, studio: snapshot.home, missing: snapshot.missing },
            installCommand: 'quallens environment install --apply' } };
        } catch (error) {
          signal.throwIfAborted();
          return { data: { ready: false, cliReady: false, docsReady: false, cliDetectionFailed: true, reason: String(error),
            action: '显式路径无效时修正配置或清空后使用受管环境；安装不会覆盖显式配置',
            installCommand: 'quallens environment install --apply' } };
        }
      }
    };
    if (id === 'toolchain.install') {
      const offline = input?.offlineDirectory;
      if (offline !== undefined && (typeof offline !== 'string' || !offline || offline.length > 4096))
        throw Error('ENVIRONMENT_OFFLINE_DIRECTORY');
      const plan = await this.environment.preview({ offline }, signal), config = await new ConfigStore(this.root).read();
      const verify = async () => {
        if ((await this.environment.preview({ offline }, signal)).identity !== plan.identity ||
          (await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('ENVIRONMENT_STALE');
      };
      return {
        descriptor: { ...descriptor(id, 'install', `安装受管Node ${plan.node.version}、DevEco CLI ${plan.cli.version}${plan.knowledgebase ? ` / 文档 ${plan.knowledgebase.version}` : ''}和${plan.packages.length}个依赖。${offline ? '来源：选定的离线归档' : '来源：推荐稳定版的官方归档'}；至少2GiB空间；不执行安装脚本、不改PATH。目标${plan.target}；清单${plan.identity}。显式路径仍优先；仅影响后续工具调用。`),
          resourceLocks: ['environment-install'], timeoutMs: 400000,
          inputSchema: { type: 'object', properties: { offlineDirectory: { type: 'string', minLength: 1, maxLength: 4096 } },
            additionalProperties: false } },
        binding: { projectRoot: this.root, targets: [plan.target], configRevision: config.revision,
          executableHash: stableHash(plan), verify },
        handler: async (args, signal) => {
          if (args.offlineDirectory !== offline) throw Error('ENVIRONMENT_STALE');
          await verify();
          const result = await this.environment.install(plan, signal, offline);
          return { data: { identity: result.identity, root: result.root, node: result.node, cli: result.cli,
            message: '依赖自检完成。后续IDE/CLI共享受管版本；SDK、设备、签名、模型及工程依赖分别检测。' } };
        }
      };
    }
    if (id === 'scaffold.preview') return {
      descriptor: { ...descriptor(id, 'read', '检查新工程目标并展示官方创建参数；仅预览，不创建工程'),
        inputSchema: { type: 'object', additionalProperties: false, required: ['target', 'name', 'apiLevel'],
          properties: { target: { type: 'string', maxLength: 4096 }, name: { type: 'string', maxLength: 50 },
            apiLevel: { type: 'integer', minimum: 17, maximum: 999 }, bundleName: { type: 'string', maxLength: 200 },
            deviceType: { enum: ['phone', 'tablet', '2in1', 'car', 'wearable', 'tv'] } } } },
      handler: async (args, signal) => {
        const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal);
        const available = (await resolver.capability(snapshot, 'create', signal)).available;
        return { data: await scaffoldPreview(args as unknown as ScaffoldOptions, available) };
      }
    };
    if (['localDocs.catalog', 'localDocs.search', 'localDocs.read'].includes(id)) {
      const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal), docs = await discoverLocalDocs(snapshot);
      if (!docs.available) throw Error(`LOCAL_DOCS_UNAVAILABLE: ${docs.reason}`);
      const operation = id.slice('localDocs.'.length) as 'catalog' | 'search' | 'read';
      return { descriptor: { ...descriptor(id, 'read', '访问本机已安装DevEco文档；不自动下载，不替代内置知识'),
        timeoutMs: 65000, resourceLocks: ['local-docs'],
        inputSchema: { type: 'object', additionalProperties: false,
          required: operation === 'catalog' ? [] : [operation === 'search' ? 'query' : 'id'],
          properties: operation === 'catalog' ? {} : operation === 'search' ? {
            query: { type: 'string', minLength: 1, maxLength: 500 }, limit: { type: 'integer', minimum: 1, maximum: 8 }
          } : { id: { type: 'string', minLength: 1, maxLength: 1024 } } } },
      handler: async (args, signal) => {
        const result = await executeLocalDocs(resolver, snapshot, docs, this.root, operation, args, signal);
        return { data: result, exitCode: result.exitCode, truncated: result.truncated,
          status: result.status === 'cancelled' ? 'cancelled' : result.status !== 'completed' ? 'failed' :
            result.truncated ? 'incomplete' : 'completed',
          missing: result.truncated ? ['本地CLI输出被截断；保留预览，未声称完整原文'] : [] };
      } };
    }
    if (id === 'crash.collect') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareCrashTool(this.root, this.runner, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, this.analyze, signal);
    }
    if (id === 'crash.inspect') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareCrashInspectTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'quality.devecoCheck') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareDevecoCheckTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'quality.devecoScanner') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareCodeScannerTool(this.root, this.runner, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      });
    }
    if (id === 'quality.devecoCompat') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareDevecoCompatTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'quality.devecoCompatVersions') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareDevecoCompatVersionsTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id.startsWith('symbol.')) {
      const { resolver, config, snapshot } = await this.context(signal);
      const capability = await toolchainCapabilities.probe(resolver, snapshot, 'serve.mcp', signal);
      if (!capability.available) throw Error('DEVECO_MCP_UNAVAILABLE');
      return prepareSymbolTool(id, this.root, await this.mcpClient(resolver, snapshot), snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'device.capture') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareCaptureTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'design.verify') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareDesignVerifyTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal, this.runner);
    }
    if (id === 'device.networkList') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareNetworkListTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'device.environment' || id === 'emulator.create') {
      const { resolver, config, snapshot } = await this.context(signal);
      const prepare = id === 'emulator.create' ? prepareEmulatorCreateTool : prepareEnvironmentTool;
      return prepare(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'test.serviceList' || id === 'test.serviceRun') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareTestingTool(id, this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'verify.run') {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareVerifyTool(this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal, this.runner);
    }
    if (['emulator.list', 'emulator.start', 'emulator.stop', 'device.logs'].includes(id)) {
      const { resolver, config, snapshot } = await this.context(signal);
      return prepareDeviceTool(id, this.root, resolver, snapshot, config.revision, async () => {
        if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      }, signal);
    }
    if (id === 'toolchain.doctor') return {
      descriptor: descriptor(id, 'read', '检查本机工具路径、版本和实际可用能力'),
      handler: async (_args, signal) => {
        const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal);
        const capabilities: Record<string, unknown> = {};
        for (const name of ['log', 'log.parse', 'device.list', 'plugin'] as Capability[])
          capabilities[name] = await resolver.capability(snapshot, name, signal);
        const environment = await this.environment.status(signal).catch(error => ({ error: String(error) }));
        const latest = (environment as { latest?: { version?: string } }).latest;
        const updateAvailable = Boolean(snapshot.tools.cli && latest?.version &&
          compareVersions(snapshot.tools.cli.version, latest.version) < 0);
        return { data: { ...snapshot, capabilities, environment: { ...environment, updateAvailable } } };
      }
    };
    if (id === 'device.displays') return {
      descriptor: { ...descriptor(id, 'read', '列出设备显示器与分辨率；display ID 供 device capture --display 使用'),
        inputSchema: { type: 'object', additionalProperties: false,
          properties: { device: { type: 'string', minLength: 1, maxLength: 128 } } },
        requiredCapabilities: ['ui.display'] },
      handler: async (args, signal) => {
        const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal);
        if (!(await resolver.capability(snapshot, 'ui.display', signal)).available)
          throw Error('DEVICE_CAPABILITY_UNAVAILABLE: 当前 DevEco CLI 不支持 ui display list；升级 CLI 后可用');
        await resolver.verify(snapshot);
        const device = typeof args.device === 'string' ? args.device : undefined;
        const result = await resolver.cli(snapshot, ['ui', 'display', 'list', '--format', 'json',
          ...(device ? ['--device', device] : [])], this.root, signal, { timeoutMs: 30000 });
        if (result.status !== 'completed' || result.truncated) throw Error('DEVICE_DISPLAY_LIST_FAILED');
        const start = result.stdout.search(/[[{]/);
        try {
          if (start < 0) throw Error('no json');
          return { data: { displays: JSON.parse(result.stdout.slice(start)) as unknown, toolchainIdentity: snapshot.identity } };
        } catch {
          return { data: { displays: [], raw: result.stdout.slice(0, 8000), toolchainIdentity: snapshot.identity },
            status: 'incomplete' as const, missing: ['ui display list 输出不是 JSON；display ID 需人工核对'] };
        }
      }
    };
    if (id === 'device.list') return {
      descriptor: descriptor(id, 'read', '列出已连接设备；不自动启动或选择设备'),
      handler: async (_args, signal) => {
        const { resolver } = await this.resolve(), snapshot = await resolver.discover(signal);
        if (!(await resolver.capability(snapshot, 'device.list', signal)).available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE');
        await resolver.verify(snapshot);
        const result = await resolver.cli(snapshot, deviceListArguments(), this.root, signal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
        if (result.status !== 'completed' || result.truncated)
          throw Error(`DEVICE_LIST_FAILED: ${result.status}${result.exitCode === null ? '' : ` / ${result.exitCode}`}`);
        return { data: { devices: parseDeviceList(result.stdout), toolchainIdentity: snapshot.identity }, exitCode: result.exitCode };
      }
    };
    if (id === 'toolchain.test') {
      const { resolver, config } = await this.resolve(), context = await projectContext(this.root);
      if (context.status !== 'ready') throw Error('PROJECT_INCOMPLETE');
      const snapshot = await resolver.discover(signal);
      const product = config.selection.product || (context.products.length === 1 ? context.products[0].name : '');
      return {
        descriptor: { ...descriptor(id, 'build', '执行 Local/Instrument Test 并生成 quallens.tests/1 报告；需要 TTY 批准'),
          inputSchema: { type: 'object', additionalProperties: false, required: ['module'], properties: {
            module: { type: 'string', minLength: 1, maxLength: 128 },
            type: { type: 'string', enum: ['local', 'instrument'] },
            coverage: { type: 'boolean' }, scope: { type: 'string', minLength: 1, maxLength: 200, pattern: TEST_SCOPE_PATTERN }, asan: { type: 'boolean' }
          } }, timeoutMs: 600000 },
        binding: { projectRoot: this.root, targets: [this.root], executableHash: stableHash([snapshot.identity, context.inputHash]),
          configRevision: config.revision, verify: async () => { await resolver.verify(snapshot); } },
        handler: async (args, signal) => {
          const module = typeof args.module === 'string' ? args.module : '';
          const type = args.type === 'instrument' ? 'instrument' : 'local';
          const coverage = args.coverage !== false;
          const scope = typeof args.scope === 'string' ? args.scope : undefined;
          const asan = args.asan === true;
          const selection: TestSelection = { product, module, type, coverage, ...(scope ? { scope } : {}), ...(asan ? { asan } : {}) };
          const plan = await prepareTest(resolver, snapshot, this.root, selection);
          const testFiles = await Promise.all((plan.sourceFiles ?? []).map(async f => ({ file: f.file, revision: 'test-input', contentHash: f.hash, text: await fs.readFile(path.join(this.root, f.file), 'utf8') })));
          const bindings = await testSourceBindings(testFiles, signal); plan.caseSources = bindings.cases;
          plan.gaps.push(...bindings.missing);
          const result = await executeTest(resolver, plan, signal);
          return { data: { ...result, selection: plan.selection }, status: result.status, exitCode: result.exitCode,
            truncated: result.truncated, missing: result.report.gaps };
        }
      };
    }
    if (!['toolchain.sync', 'toolchain.build'].includes(id)) throw Error('TOOL_DENIED');
    const { resolver, config } = await this.resolve(), context = await projectContext(this.root);
    if (context.status !== 'ready') throw Error('PROJECT_INCOMPLETE');
    const selection = { ...config.selection, ...this.selectionOverride,
      product: this.selectionOverride.product ?? (config.selection.product || (context.products.length === 1 ? context.products[0].name : '')) };
    if (!selection.product) throw Error('BUILD_SELECTION');
    const snapshot = await resolver.discover(signal);
    const plan = await prepareBuild(resolver, snapshot, this.root, id === 'toolchain.sync' ? 'sync' : 'build', selection);
    const integration = await this.integrationIdentity();
    const verify = async () => {
      if ((await new ConfigStore(this.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
      if (await this.integrationIdentity() !== integration) throw Error('INTEGRATION_CHANGED');
      await verifyBuild(resolver, plan);
    };
    return {
      descriptor: descriptor(id, 'build', `${id === 'toolchain.sync' ? '安装依赖并同步' : '构建'} ${selection.product}/${selection.buildMode}；保留质量与生产门禁`),
      binding: { projectRoot: plan.projectRoot, targets: [plan.projectRoot], executableHash: stableHash([snapshot.identity, plan.identity, integration]),
        configRevision: config.revision, verify },
      handler: async (_args, signal) => {
        await verify();
        const result = await executeBuild(resolver, plan, signal);
        return { data: { ...result, selection: plan.selection, toolchainIdentity: snapshot.identity },
          status: result.status, exitCode: result.exitCode, truncated: result.truncated,
          missing: result.status === 'completed' ? [] : [`${id}: ${result.status}`] };
      }
    };
  }
  private async integrationIdentity(): Promise<string> {
    const source = await readIntegrationFile(this.root, 'hvigorfile.ts');
    const receipt = await readIntegrationFile(this.root, '.quallens/integration.json');
    if (!source) throw Error('INTEGRATION_REQUIRED');
    if (receipt) {
      const record = JSON.parse(receipt);
      const installed = await readIntegrationFile(this.root, '.quallens/hvigor-plugin.cjs');
      if (!installed || record.schemaVersion !== '1.0' || record.version !== CORE_VERSION ||
        record.packageHash !== contentHash(installed) || typeof record.importBlock !== 'string' || !record.importBlock ||
        typeof record.entryBlock !== 'string' || !record.entryBlock || !source.includes(record.importBlock) || !source.includes(record.entryBlock))
        throw Error('INTEGRATION_CHANGED');
      return stableHash([source, receipt, contentHash(installed)]);
    }
    // The product's own consumer uses a source-controlled direct import, with no managed receipt.
    const match = /import\s*\{\s*quallensQuality\s*\}\s*from\s*['"]([^'"]+)['"]/.exec(source);
    if (!this.bundledPlugin || !match || !/plugins\s*:\s*\[\s*quallensQuality\(\)\s*\]/.test(source))
      throw Error('INTEGRATION_REQUIRED: 请先应用质量接入计划');
    const imported = await fs.realpath(path.resolve(this.root, match[1]));
    const actual = await fileIdentity(imported), bundled = await fileIdentity(this.bundledPlugin);
    if (actual.hash !== bundled.hash) throw Error('INTEGRATION_REQUIRED');
    return stableHash([source, actual, bundled]);
  }
}
