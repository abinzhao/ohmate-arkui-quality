import { common, bundleManager, ApplicationStateChangeCallback } from '@kit.AbilityKit';
import { systemDateTime } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { UIContext } from '@kit.ArkUI';
import { DEBUG, QUALLENS_DEBUG_KIT } from '../../../BuildProfile';
import { Configuration } from './Configuration';
import { EventStore, redact } from './EventStore';
import { Network } from './Network';
import { StateRegistry, StorageRegistry, PluginRegistry } from './Registries';
import { PreferencesPersistence, SandboxFiles } from './PlatformStorage';
import { PerformanceMonitor } from './Performance';
import { SystemFaultCollector, SystemPerformanceAdapter } from './PlatformDiagnostics';
import { SessionIdentity, SessionJournal } from './SessionJournal';
import { RuntimeInfo, RuntimeInfoSnapshot } from './RuntimeInfo';
import { ComponentInspector, ComponentRecord } from './ComponentInspector';
import { WindowProbe } from './WindowProbe';
import { WebDebug, WebResourceSample } from './WebDebug';
import { IssueExport } from './IssueExport';
import { LeakWatch } from './LeakWatch';
import { ResourceEventRecorder } from './ResourceEventRecorder';
import { SystemTrace, SystemTraceStartResult, SystemTraceStopResult } from './SystemTrace';
import { RuntimeLifecycle, RuntimeWork } from './RuntimeLifecycle';
import { attachOptionalConsole } from './ConsoleHook';
import { PanelExtensionRegistry, ExtensionDataSources } from './PanelExtensions';
import {
  ConfigSnapshot, EnvironmentDefinition, FlagDefinition, NetworkRecord, RuntimeEvent, StorageDescriptor, errorText, validId
} from './RuntimeTypes';

export interface DebugRuntimeOptions {
  scope: string;
  buildMode: string;
  buildId: string;
  allowed: boolean;
  startedAt: number;
  defaultEnvironment: string;
  environments: EnvironmentDefinition[];
  flags: FlagDefinition[];
  networkInfoPermission?: boolean;
  environmentAllowlist?: string[];
  /** 仅在宿主声明了使用同一观察者名的 FaultLogExtension 时开启。 */
  faultLogExtension?: boolean;
}
export interface RuntimeSurface {
  visible(enabled: boolean, available?: boolean): void;
  close(): void;
  highlight(component: ComponentRecord | undefined): void;
  dispose(): void;
}
class RuntimeWindow {
  surface: RuntimeSurface;
  inspector: ComponentInspector;
  probe: WindowProbe;
  page: string = '';
  hiddenPages: string[];
  constructor(surface: RuntimeSurface, inspector: ComponentInspector, probe: WindowProbe, hiddenPages: string[]) {
    this.surface = surface; this.inspector = inspector; this.probe = probe; this.hiddenPages = hiddenPages.slice();
  }
}
class ApplicationProbe extends ApplicationStateChangeCallback {
  private runtime: DebugRuntime;
  constructor(runtime: DebugRuntime) { super(); this.runtime = runtime; }
  onApplicationForeground(): void {
    this.runtime.setForeground(true).catch((error: Error) => this.runtime.report(error));
  }
  onApplicationBackground(): void {
    this.runtime.setForeground(false).catch((error: Error) => this.runtime.report(error));
  }
}
class RuntimeCallbacks implements RuntimeWork {
  id: string;
  private begin: () => Promise<void>;
  private end: () => Promise<void>;
  private release: () => Promise<void>;
  constructor(id: string, begin: () => Promise<void>, end: () => Promise<void>, release: () => Promise<void>) {
    this.id = id; this.begin = begin; this.end = end; this.release = release;
  }
  async start(): Promise<void> { await this.begin(); }
  async stop(): Promise<void> { await this.end(); }
  async dispose(): Promise<void> { await this.release(); }
}
/** 扩展面板只读数据源；对象字面量在 ArkTS 中不作为接口实现，使用显式类。 */
class RuntimeExtensionSources implements ExtensionDataSources {
  private runtime: DebugRuntime;
  constructor(runtime: DebugRuntime) { this.runtime = runtime; }
  config(): ConfigSnapshot { return this.runtime.configuration.getCurrentConfig(); }
  logs(limit: number): RuntimeEvent[] { return this.runtime.events.logs().slice(-limit); }
  network(limit: number): NetworkRecord[] { return this.runtime.network.records().slice(-limit); }
  storage(): StorageDescriptor[] { return this.runtime.storage.list(); }
  performance(): string {
    return this.runtime.performance.status + ' · ' + this.runtime.performance.samples().length + ' 样本';
  }
  record(text: string): void { this.runtime.events.log('info', 'extension', text); }
}

export class DebugRuntime {
  readonly configuration: Configuration;
  readonly events: EventStore;
  readonly network: Network;
  readonly storage: StorageRegistry;
  readonly states: StateRegistry;
  readonly plugins: PluginRegistry;
  readonly performance: PerformanceMonitor;
  readonly journal: SessionJournal;
  readonly faults: SystemFaultCollector;
  readonly web: WebDebug;
  readonly info: RuntimeInfo;
  readonly exporter: IssueExport;
  readonly extensions: PanelExtensionRegistry;
  readonly identity: SessionIdentity;
  readonly lifecycle: RuntimeLifecycle;
  private context: common.UIAbilityContext;
  private files: SandboxFiles;
  private windows: Map<string, RuntimeWindow> = new Map();
  /** 有界资源事件缓存；仅调试构建采集，不自行判定泄漏。 */
  readonly resourceEvents: ResourceEventRecorder = new ResourceEventRecorder(500);
  private foreground: boolean = true;
  private disposed: boolean = false;
  private ready: boolean = false;
  private journalReady: boolean = false;
  private detachConsole: (() => void) | undefined = undefined;
  private unsubscribe: (() => void) | undefined = undefined;
  private appProbe: ApplicationProbe;
  private listeners: Map<number, () => void> = new Map();
  private listenerId: number = 0;
  private panelCount: number = 0;
  private timer: number = -1;
  private networkInfoPermission: boolean;
  private readonly faultLogExtension: boolean;
  infoSnapshot: RuntimeInfoSnapshot = new RuntimeInfoSnapshot();
  error: string = '';

  private constructor(context: common.UIAbilityContext, options: DebugRuntimeOptions, bundle: string) {
    this.context = context; this.networkInfoPermission = options.networkInfoPermission === true;
    this.faultLogExtension = options.faultLogExtension === true;
    this.identity = { session: 's-' + util.generateRandomUUID(true), bundle: bundle, build: options.buildId,
      module: options.scope, startedAt: options.startedAt };
    const uptime = (): number => systemDateTime.getUptime(systemDateTime.TimeType.ACTIVE);
    this.events = new EventStore(this.identity.session, () => Date.now(), 1000, 1048576, 60000, uptime);
    this.events.collecting = false;
    this.events.module = options.scope;
    this.configuration = new Configuration(options.defaultEnvironment, new PreferencesPersistence(context, options.scope));
    options.environments.forEach((env: EnvironmentDefinition) => this.configuration.registerEnvironment(env));
    options.flags.forEach((flag: FlagDefinition) => this.configuration.registerFlag(flag));
    for (const key of ['mock.enabled', 'mock.fallback']) {
      if (!options.flags.some((flag: FlagDefinition) => flag.key === key)) {
        this.configuration.registerFlag({ key: key, label: key === 'mock.enabled' ? '全局Mock' : '网络失败回退Mock',
          defaultValue: false, effect: 'hot' });
      }
    }
    this.files = new SandboxFiles(context.filesDir, options.scope);
    this.network = new Network(this.configuration, this.events, () => Date.now(), this.files, uptime);
    this.network.setCollecting(false);
    this.storage = new StorageRegistry(this.events); this.states = new StateRegistry(this.events);
    this.plugins = new PluginRegistry(this.configuration, this.events, 3000, this.network, false);
    this.journal = new SessionJournal(this.files, this.events, this.identity);
    // HiDebug writes to application files, whereas the journal belongs to this HAP's files.
    const heapFilesDir: string = context.getApplicationContext().filesDir;
    this.performance = new PerformanceMonitor(new SystemPerformanceAdapter(heapFilesDir, options.scope),
      this.events, () => Date.now(), uptime);
    this.faults = new SystemFaultCollector(this.journal, this.files, this.events, this.identity,
      context.cacheDir);
    this.web = new WebDebug(context, this.events, this.network.rules,
      (sample: WebResourceSample) => this.network.ingestWebResource(sample.url, sample.method, sample.status,
        sample.durationMs, sample.bytes), () => this.network.mockEnabled());
    this.info = new RuntimeInfo(context, this.identity, options.environmentAllowlist ?? []);
    this.exporter = new IssueExport(this.files, heapFilesDir, options.scope);
    this.extensions = new PanelExtensionRegistry(new RuntimeExtensionSources(this), 3000, false);
    this.lifecycle = new RuntimeLifecycle(true, this.events);
    this.appProbe = new ApplicationProbe(this);
    this.installWork();
  }
  private installWork(): void {
    this.lifecycle.register(new RuntimeCallbacks('info',
      async (): Promise<void> => {
        if (this.infoSnapshot.timestamp === 0) { await this.refreshInfo(); }
      }, async (): Promise<void> => {}, async (): Promise<void> => {}));
    this.lifecycle.register(new RuntimeCallbacks('journal',
      async (): Promise<void> => {
        this.events.collecting = true; this.network.setCollecting(true);
        if (!this.journalReady) { await this.journal.initialize(); this.journalReady = true; }
        this.journal.start(); this.events.record('lifecycle', 'collecting');
      },
      async (): Promise<void> => {
        this.journal.stop();
        this.events.record('lifecycle', 'stopped');
        this.events.collecting = false; this.network.setCollecting(false);
        if (this.journalReady) { await this.journal.flush(); }
      }, async (): Promise<void> => { if (this.journalReady) { await this.journal.dispose(); } }));
    this.lifecycle.register(new RuntimeCallbacks('console',
      async (): Promise<void> => {
        this.detachConsole = attachOptionalConsole((level: string, text: string) =>
          this.events.log(level === 'error' ? 'error' : level === 'warn' ? 'warn' :
            level === 'debug' ? 'debug' : 'info', 'console', text),
          (error: Error) => this.events.log('warn', 'console', '自动采集不可用：' + errorText(error)));
      }, async (): Promise<void> => {
        const detach = this.detachConsole;
        this.detachConsole = undefined;
        try { if (detach) { detach(); } } catch (error) {
          this.events.log('warn', 'console', errorText(error as Error));
        }
      },
      async (): Promise<void> => {}));
    this.lifecycle.register(new RuntimeCallbacks('faults', async (): Promise<void> => { await this.faults.start(); },
      async (): Promise<void> => { await this.faults.stop(); }, async (): Promise<void> => {}));
    this.lifecycle.register(new RuntimeCallbacks('performance', async (): Promise<void> => { this.performance.setActive(true); },
      async (): Promise<void> => { this.performance.setActive(false); }, async (): Promise<void> => { this.performance.dispose(); }));
    this.lifecycle.register(new RuntimeCallbacks('leaks', async (): Promise<void> => {
      const status: string = LeakWatch.start((files: string[]) => this.events.record('leak-watch', files.join(',')));
      if (status !== 'active') { this.events.log('info', 'leak-watch', status); }
    }, async (): Promise<void> => { LeakWatch.stop(); }, async (): Promise<void> => { LeakWatch.stop(); }));
    this.lifecycle.register(new RuntimeCallbacks('web', async (): Promise<void> => { await this.web.setActive(true); },
      async (): Promise<void> => { await this.web.setActive(false); }, async (): Promise<void> => { await this.web.dispose(); }));
    this.lifecycle.register(new RuntimeCallbacks('plugins', async (): Promise<void> => { await this.plugins.setActive(true); },
      async (): Promise<void> => { await this.plugins.setActive(false); }, async (): Promise<void> => { await this.plugins.dispose(); }));
    this.lifecycle.register(new RuntimeCallbacks('extensions', async (): Promise<void> => {
      await this.extensions.setActive(true);
    }, async (): Promise<void> => { await this.extensions.setActive(false); },
      async (): Promise<void> => { await this.extensions.dispose(); }));
    this.lifecycle.register(new RuntimeCallbacks('windows', async (): Promise<void> => {
      let frames = true;
      this.windows.forEach((slot: RuntimeWindow) => { slot.inspector.setActive(true); slot.probe.start(frames); frames = false; });
    }, async (): Promise<void> => {
      this.windows.forEach((slot: RuntimeWindow) => { slot.probe.stop(); slot.inspector.setActive(false); });
    }, async (): Promise<void> => {}));
  }
  static async create(context: common.UIAbilityContext, options: DebugRuntimeOptions): Promise<DebugRuntime | undefined> {
    if (!DEBUG || !QUALLENS_DEBUG_KIT || !options.allowed || options.buildMode !== 'debug') { return undefined; }
    if (!validId(options.scope) || !Number.isFinite(options.startedAt) || options.startedAt > Date.now() ||
      options.buildId.length === 0 || options.buildId.length > 256) { throw new Error('RUNTIME_IDENTITY'); }
    const bundle = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION);
    if (!bundle.appInfo.debug) { return undefined; }
    RuntimeOwners.reserve(options.scope);
    let runtime: DebugRuntime | undefined = undefined;
    try {
      runtime = new DebugRuntime(context, options, bundle.name);
      RuntimeOwners.assign(options.scope, runtime);
      await runtime.initialize(); return runtime;
    } catch (error) {
      if (runtime) { await runtime.dispose(); } else { RuntimeOwners.release(options.scope); }
      throw error as Error;
    }
  }
  async initialize(): Promise<void> {
    if (this.ready || this.disposed) { throw new Error('RUNTIME_LIFECYCLE'); }
    await this.configuration.initialize();
    await this.files.initialize();
    await this.network.initializeMocks();
    this.context.getApplicationContext().on('applicationStateChange', this.appProbe);
    this.unsubscribe = this.configuration.subscribe((snapshot: ConfigSnapshot) => {
      this.events.configVersion = snapshot.version;
      this.reconcile().catch((error: Error) => this.report(error)); this.notify();
    });
    this.ready = true;
    await this.reconcile();
  }
  async refreshInfo(): Promise<void> {
    if (this.disposed) { throw new Error('RUNTIME_DISPOSED'); }
    const latest = this.performance.samples().slice(-1)[0];
    const sampled = latest ? '已采样 ' + new Date(latest.timestamp).toISOString() : undefined;
    const snapshot = await this.info.capture(this.networkInfoPermission, { cpu: sampled, memory: sampled,
      trace: SystemTrace.isActive() || undefined, leakWatcher: LeakWatch.isActive() || undefined,
      faultLog: this.faults.delayedDeliveryProbe(),
      resourceEvents: this.resourceEvents.summary().total > 0 || undefined });
    if (this.disposed) { return; }
    this.infoSnapshot = snapshot; this.notify();
  }
  async setForeground(foreground: boolean): Promise<void> {
    if (this.disposed) { return; }
    this.foreground = foreground;
    await this.reconcile();
  }
  async setEnabled(enabled: boolean): Promise<void> {
    if (this.disposed) { throw new Error('RUNTIME_DISPOSED'); }
    await this.configuration.setEnabled(enabled);
    await this.reconcile();
  }
  private async reconcile(): Promise<void> {
    if (!this.ready || this.disposed) { return; }
    const enabled = this.configuration.getCurrentConfig().enabled;
    // 退到后台时暂停普通采集，但保留扩展需要的过滤条件，直到用户停用或运行时销毁。
    if (this.faultLogExtension) { this.faults.setDelayedSubscription(enabled); }
    const active = this.foreground && enabled;
    await this.lifecycle.setRunning(active);
    this.windows.forEach((slot: RuntimeWindow) => {
      const available = this.foreground && !slot.hiddenPages.includes(slot.page);
      slot.surface.visible(active && available, available);
      if (!active) { slot.surface.close(); }
    });
    this.notify();
  }
  registerWindow(id: string, ui: UIContext, rootId: string, surface: RuntimeSurface,
    hiddenPages: string[] = [], rootIds?: string[]): () => void {
    if (!this.ready || this.disposed || !validId(id) || this.windows.has(id) || this.windows.size >= 4) {
      throw new Error('WINDOW_REGISTRATION');
    }
    const inspector = new ComponentInspector(ui, id, rootId, this.events, this.states,
      (selected: ComponentRecord | undefined) => surface.highlight(selected), rootIds);
    const probe = new WindowProbe(ui, id, this.events, this.performance, (page: string) => this.pageChanged(id, page));
    const slot = new RuntimeWindow(surface, inspector, probe, hiddenPages);
    this.windows.set(id, slot);
    if (this.lifecycle.status === 'running') { inspector.setActive(true); probe.start(this.windows.size === 1); }
    surface.visible(this.foreground && this.configuration.getCurrentConfig().enabled, this.foreground);
    return () => {
      if (this.windows.get(id) !== slot) { return; }
      this.windows.delete(id); slot.probe.stop(); slot.inspector.dispose(); slot.surface.dispose();
      // A remaining window becomes the single frame source.
      let first = true;
      this.windows.forEach((entry: RuntimeWindow) => {
        entry.probe.stop();
        if (this.lifecycle.status === 'running') { entry.probe.start(first); first = false; }
      });
    };
  }
  windowIds(): string[] { return Array.from(this.windows.keys()); }
  inspector(id: string): ComponentInspector {
    const slot = this.windows.get(id);
    if (!slot) { throw new Error('WINDOW_MISSING'); }
    return slot.inspector;
  }
  pageChanged(windowId: string, page: string): void {
    const slot = this.windows.get(windowId);
    if (!slot || page.startsWith('quallens.')) { return; }
    slot.page = page;
    slot.probe.setPage(page);
    this.events.record('page', page, '', '', 'info', this.events.module, { windowId: windowId, page: page });
    const available = this.foreground && !slot.hiddenPages.includes(page);
    slot.surface.visible(available && this.configuration.getCurrentConfig().enabled, available);
  }
  /** 系统内存压力只记录回调事实，不自动触发 Heap dump 或泄漏判断。 */
  /** 按需启动/停止 HiDebug Trace；API 12 以下或缺少权限时明确返回不可用。 */
  startSystemTrace(limitBytes: number = 8 * 1024 * 1024): SystemTraceStartResult {
    if (this.disposed) { return { status: 'unavailable', note: '运行时已释放，不能启动 Trace' }; }
    return SystemTrace.start(limitBytes);
  }
  stopSystemTrace(): SystemTraceStopResult {
    return SystemTrace.stop();
  }
  recordMemoryLevel(level: number): void {
    if (this.disposed) { return; }
    const names: string[] = ['MODERATE', 'LOW', 'CRITICAL', 'UI_HIDDEN'];
    this.events.record('memory-pressure', 'level=' + (names[level] ?? String(level)) + ' (' + level + ')');
  }
  panelOpened(): void {
    if (++this.panelCount === 1) { this.timer = setInterval(() => this.notify(), 1000); }
  }
  panelClosed(): void {
    this.panelCount = Math.max(0, this.panelCount - 1);
    if (!this.panelCount && this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
  }
  subscribe(listener: () => void): () => void {
    if (this.listeners.size >= 32) { throw new Error('RUNTIME_SUBSCRIPTION_LIMIT'); }
    const id = ++this.listenerId; this.listeners.set(id, listener);
    return () => { this.listeners.delete(id); };
  }
  private notify(): void {
    this.listeners.forEach((listener: () => void) => {
      try { listener(); } catch (error) { this.error = redact(errorText(error as Error)); }
    });
  }
  report(error: Error): void {
    this.error = redact(errorText(error)).slice(0, 1024);
    this.events.log('warn', 'runtime', this.error); this.notify();
  }
  async dispose(): Promise<void> {
    if (this.disposed) { return; }
    this.disposed = true;
    if (this.faultLogExtension) { this.faults.setDelayedSubscription(false); }
    SystemTrace.stop();
    this.unsubscribe?.(); this.unsubscribe = undefined;
    try { this.context.getApplicationContext().off('applicationStateChange', this.appProbe); } catch (error) { this.report(error as Error); }
    if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
    this.windows.forEach((slot: RuntimeWindow) => { slot.probe.stop(); slot.inspector.dispose(); slot.surface.dispose(); });
    this.windows.clear();
    await this.lifecycle.dispose();
    await this.storage.dispose(); this.states.dispose();
    this.network.dispose(); await this.configuration.dispose(); this.events.dispose(); this.listeners.clear();
    RuntimeOwners.release(this.identity.module, this);
  }
}
class RuntimeOwners {
  private static scopes: Map<string, DebugRuntime | undefined> = new Map();
  static reserve(scope: string): void {
    if (RuntimeOwners.scopes.has(scope)) { throw new Error('RUNTIME_SCOPE_ALREADY_OWNED'); }
    RuntimeOwners.scopes.set(scope, undefined);
  }
  static assign(scope: string, runtime: DebugRuntime): void { RuntimeOwners.scopes.set(scope, runtime); }
  static release(scope: string, runtime?: DebugRuntime): void {
    if (RuntimeOwners.scopes.get(scope) === runtime) { RuntimeOwners.scopes.delete(scope); }
  }
}
export async function createDebugKit(context: common.UIAbilityContext, options: DebugRuntimeOptions): Promise<DebugRuntime | undefined> {
  return DebugRuntime.create(context, options);
}
