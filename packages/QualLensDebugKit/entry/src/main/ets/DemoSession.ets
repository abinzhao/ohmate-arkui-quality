import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { accessibility } from '@kit.AccessibilityKit';
import { QUALLENS_APPLICATION_BUILD_ID } from 'BuildProfile';
import { UIContext, FrameCallback } from '@kit.ArkUI';
import lazy { preferences, relationalStore } from '@kit.ArkData';
import { webview } from '@kit.ArkWeb';
import { fileIo } from '@kit.CoreFileKit';
import { systemDateTime } from '@kit.BasicServicesKit';
import { process } from '@kit.ArkTS';
import { DemoState, DemoLaunch } from './DemoState';
import { createDemoHttpAdapter } from './DemoHttpAdapter';
import { triggerLabCrash, LAB_CRASH_IDS, LAB_WORK_IDS, createLabItems, durationLabel } from './utils/FaultCases';
import { Adapter, KitModule, Runtime, Overlay, Request, Response, Snapshot, ResetHook, Value, Mapping, Plugin, PluginContext, Extension,
  ExtensionContextPort, ExtensionSnapshotData, ExtensionSectionData,
  WebResourceSample, WebMockRequest, WebMockResponse, Record } from './HostContract';

const ORIGIN: string = 'http://127.0.0.1:18765';
const STAGING_ORIGIN: string = 'http://127.0.0.1:18766';
export const DEMO_WEB: string = ORIGIN + '/web';
function uptime(): number { return systemDateTime.getUptime(systemDateTime.TimeType.STARTUP); }

/** Mock 已关闭或失效时也不把演示动作降级为真实 HTTP。 */
class DemoMockOnlyAdapter implements Adapter {
  readonly id: string = 'demo.mock';
  readonly allowedOrigins: string[] = [ORIGIN, STAGING_ORIGIN];
  async send(_request: Request, _id: string): Promise<Response> { throw new Error('DEMO_MOCK_NO_NETWORK'); }
  cancel(_id?: string): void {}
}

/** 宿主自定义面板：由 entry 的 ArkUI Builder 渲染，验证任意 Builder 接入。 */
@Builder
function demoExtensionBuilder() {
  Column({ space: 8 }) {
    Text('宿主自定义面板').fontSize(16).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
    Text('此内容由 entry 模块的 @Builder 渲染；Kit 只提供固定容器与导航。')
      .fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
    Row({ space: 8 }) {
      Text('状态').fontSize(11).fontColor($r('sys.color.font_secondary'))
      Text('自定义 UI 已挂载').fontSize(11).fontColor($r('sys.color.font_emphasize'))
    }.width('100%')
  }.width('100%').padding(12).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
}
class DemoExtension implements Extension {
  id: string = 'demo.custom'; version: number = 1; title: string = '自定义面板';
  subtitle: string = '宿主 ArkUI Builder 示例'; group: 'custom' = 'custom'; order: number = 10;
  permissions: string[] = ['config', 'logs', 'network', 'record'];
  render: WrappedBuilder<[]> = wrapBuilder(demoExtensionBuilder);
}

/** 失败恢复演示：首次快照失败并被隔离，显式重试后恢复；失败演示记录持久化，重启后不再残留失败状态。 */
class DemoRetryExtension implements Extension {
  id: string = 'demo.retry'; version: number = 1; title: string = '失败恢复演示';
  subtitle: string = '首次快照失败，重试后恢复'; group: 'tools' = 'tools'; order: number = 20;
  permissions: string[] = ['record'];
  private context: common.UIAbilityContext;
  private prefs: preferences.Preferences | undefined;
  private failureShown: boolean = false;
  private attempts: number = 0;
  constructor(context: common.UIAbilityContext) { this.context = context; }
  async initialize(context: ExtensionContextPort): Promise<void> {
    this.attempts = 0;
    try {
      this.prefs = await preferences.getPreferences(this.context, { name: 'demo_preferences' });
      this.failureShown = this.prefs.getSync('extensionFailureShown', false) === true;
    } catch (_) {
      // 持久化不可用时仍允许本次进程演示失败与重试。
      this.failureShown = false;
    }
    context.record('失败恢复扩展已初始化；失败演示' + (this.failureShown ? '已' : '未') + '执行');
  }
  async snapshot(): Promise<ExtensionSnapshotData> {
    this.attempts++;
    if (!this.failureShown) {
      // 先落盘再抛错：重启后失败状态不残留，下一次启动直接返回正常快照。
      this.failureShown = true;
      await this.markShown();
      throw new Error('DEMO_EXPECTED_EXTENSION_FAILURE');
    }
    const sections: ExtensionSectionData[] = [
      { id: 'status', title: '恢复状态', kind: 'status', text: '扩展已恢复：第 ' + this.attempts + ' 次快照成功' },
      { id: 'detail', title: '验证信息', kind: 'fields', fields: [
        { key: 'failure', label: '失败注入', value: '仅首次快照抛错，之后保持可用' },
        { key: 'persist', label: '持久化键', value: 'extensionFailureShown' },
        { key: 'snapshot', label: '当前快照', value: '第 ' + this.attempts + ' 次调用' }
      ] }
    ];
    return { status: 'ready', subtitle: '失败隔离与显式重试', sections: sections, updatedAt: Date.now() };
  }
  private async markShown(): Promise<void> {
    try {
      if (!this.prefs) { this.prefs = await preferences.getPreferences(this.context, { name: 'demo_preferences' }); }
      await this.prefs.put('extensionFailureShown', true);
      await this.prefs.flush();
    } catch (_) { /* 持久化失败不阻断失败演示本身。 */ }
  }
  async dispose(): Promise<void> { this.attempts = 0; }
}

class CounterMapping implements Mapping {
  key: string = 'counter';
  private state: DemoState;
  private change: (value: number) => void;
  constructor(state: DemoState, change: (value: number) => void) { this.state = state; this.change = change; }
  read(): Value { return this.state.counter; }
  write(value: Value): void {
    if (typeof value !== 'number') { throw new Error('DEMO_COUNTER_TYPE'); }
    this.change(value);
  }
  remove(): void { this.change(0); }
}
class PresentationReset implements ResetHook {
  id: string = 'demo.presentation';
  private previous: Snapshot | undefined;
  private next: Snapshot | undefined;
  private context: common.UIAbilityContext;
  private state: DemoState;
  private ui: UIContext;
  constructor(context: common.UIAbilityContext, state: DemoState, ui: UIContext) {
    this.context = context; this.state = state; this.ui = ui;
  }
  async prepare(previous: Snapshot, next: Snapshot): Promise<void> { this.previous = previous; this.next = next; }
  apply(snapshot: Snapshot, clearCache: boolean = true): void {
    const app = this.context.getApplicationContext();
    app.setColorMode(snapshot.theme === 'dark' ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK :
      snapshot.theme === 'light' ? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT :
        ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
    app.setLanguage(snapshot.language === 'system' ? '' : snapshot.language);
    this.ui.runScopedTask(() => {
      this.state.english = snapshot.language === 'en';
      this.state.environment = snapshot.environment;
      if (clearCache) {
        this.state.repositoryValue = '';
        this.state.repositoryOrigin = '';
      }
    });
  }
  // Mock 开关也会触发热重置。只有缓存所属环境或地址变化，才清空旧响应。
  private dataSourceChanged(): boolean {
    const previous = this.previous;
    const next = this.next;
    if (!previous || !next || previous.environment !== next.environment) { return true; }
    return previous.values.find(item => item.key === 'apiBaseUrl')?.value !==
      next.values.find(item => item.key === 'apiBaseUrl')?.value;
  }
  async commit(): Promise<void> { if (this.next) { this.apply(this.next, this.dataSourceChanged()); } }
  async rollback(): Promise<void> { if (this.previous) { this.apply(this.previous, this.dataSourceChanged()); } }
}
class SummaryPlugin implements Plugin {
  id: string = 'demo.summary'; version: number = 1; label: string = 'Demo 请求概览'; order: number = 1;
  permissions: string[] = ['config', 'logs', 'network', 'record'];
  private context: PluginContext | undefined;
  async initialize(context: PluginContext): Promise<void> { this.context = context; }
  async open(): Promise<void> { this.context?.record('演示扩展已打开'); }
  async close(): Promise<void> {}
  async dispose(): Promise<void> { this.context = undefined; }
  async content(): Promise<string> {
    if (!this.context) { throw new Error('DEMO_PLUGIN_CLOSED'); }
    return '环境：' + this.context.config().environment + '\n日志：' + this.context.logs().length +
      '\n已采集请求：' + this.context.network().length;
  }
}
class FailurePlugin implements Plugin {
  id: string = 'demo.failure'; version: number = 1; label: string = '异常隔离演示'; order: number = 2;
  permissions: string[] = [];
  async initialize(_context: PluginContext): Promise<void> {}
  async open(): Promise<void> { throw new Error('DEMO_EXPECTED_PLUGIN_FAILURE'); }
  async close(): Promise<void> {}
  async dispose(): Promise<void> {}
  async content(): Promise<string> { return ''; }
}
class FirstFrame extends FrameCallback {
  private complete: () => void;
  constructor(complete: () => void) { super(); this.complete = complete; }
  onFrame(_timestamp: number): void { this.complete(); }
}

export class DemoSession {
  private runtime: Runtime | undefined;
  private overlay: Overlay | undefined;
  private database: relationalStore.RdbStore | undefined;
  private unsubscribe: (() => void) | undefined;
  private disposed: boolean = false;
  private firstFrameAt: number = 0;
  private firstFrameRecorded: boolean = false;
  private pageStarted: number = 0;
  private initialSetup: Promise<void> = Promise.resolve();
  private storageSetup: Promise<void> | undefined;
  private kit: KitModule | undefined;
  private crashPending: boolean = false;
  private crashTimer: number = -1;
  private labTimer: number = -1;
  private labBuffers: ArrayBuffer[] = [];
  private runtimeGeneration: number = 1;
  private requestSequence: number = 0;
  private lastRequestFailed: boolean = false;
  private state: DemoState;
  private ui: UIContext;
  private context: common.UIAbilityContext;
  constructor(state: DemoState, ui: UIContext, context: common.UIAbilityContext) {
    this.state = state; this.ui = ui; this.context = context;
    ui.postFrameCallback(new FirstFrame(() => { this.firstFrameAt = uptime(); this.recordFirstFrame(); }));
  }
  start(kit: KitModule): Promise<void> {
    this.kit = kit;
    this.clearRequestCache();
    this.initialSetup = this.initialize(kit);
    return this.initialSetup;
  }
  /** 同进程重建调试运行时：restart 队列应在此后应用，next-launch 仍保留。 */
  async restartRuntime(): Promise<void> {
    if (!this.kit || this.disposed) { return; }
    const kit = this.kit;
    this.runtimeGeneration++;
    this.lastRequestFailed = false;
    this.clearRequestCache();
    this.unsubscribe?.(); this.unsubscribe = undefined;
    this.overlay?.dispose(); this.overlay = undefined;
    const runtime = this.runtime; this.runtime = undefined;
    if (runtime) { await runtime.dispose(); }
    this.storageSetup = undefined;
    await this.initialize(kit);
  }
  private clearRequestCache(): void {
    this.ui.runScopedTask(() => {
      this.state.repositoryValue = '';
      this.state.repositoryOrigin = '';
      this.state.requestReceipt = '';
    });
  }
  private async initialize(kit: KitModule): Promise<void> {
    const runtime = await kit.createDebugKit(this.context, {
      scope: 'entry', buildMode: 'debug', buildId: QUALLENS_APPLICATION_BUILD_ID, allowed: true, startedAt: DemoLaunch.wallTime,
      networkInfoPermission: true,
      faultLogExtension: true,
      defaultEnvironment: 'test',
      environmentAllowlist: ['LANG'],
      environments: [
        { id: 'test', label: '测试', kind: 'test', description: '本地测试服务',
          values: [{ key: 'apiBaseUrl', value: ORIGIN }], editableKeys: ['apiBaseUrl'] },
        { id: 'staging', label: '预发', kind: 'staging', description: '预发验证地址',
          values: [{ key: 'apiBaseUrl', value: 'http://127.0.0.1:18766' }], editableKeys: ['apiBaseUrl'] },
        { id: 'prod', label: '线上', kind: 'prod', description: '线上地址，只读展示',
          values: [{ key: 'apiBaseUrl', value: 'https://example.com' }], editableKeys: [] }
      ],
      flags: [
        { key: 'demo.banner', label: '演示提示', defaultValue: true, effect: 'hot' },
        { key: 'demo.label', label: '演示标签', defaultValue: 'validation', effect: 'hot' },
        { key: 'demo.limit', label: '演示阈值', defaultValue: 3, effect: 'next-launch' },
        { key: 'demo.restartLimit', label: '重建后阈值', defaultValue: 7, effect: 'restart' }
      ]
    });
    if (!runtime) { this.state.status = '构建策略未允许运行'; return; }
    this.runtime = runtime;
    if (this.disposed) { return; }
    const reset = new PresentationReset(this.context, this.state, this.ui);
    reset.apply(runtime.configuration.getCurrentConfig());
    runtime.configuration.onReset(reset);
    this.unsubscribe = runtime.configuration.subscribe((snapshot: Snapshot) => this.ui.runScopedTask(() => {
      this.state.environment = snapshot.environment; this.state.enabled = snapshot.enabled;
      if (!snapshot.enabled) { this.stopLab(); }
      // Retain demo controls after first activation so collection toggles do not rebuild them.
      if (snapshot.enabled) { this.state.testingReady = true; }
    }));
    runtime.network.registerAdapter(createDemoHttpAdapter(kit, [ORIGIN, STAGING_ORIGIN]));
    runtime.network.registerAdapter(new DemoMockOnlyAdapter());
    for (const scenario of ['success', 'empty', 'error', 'timeout']) {
      runtime.network.registerMock({
        interfaceId: 'demo.items', scenario: scenario,
        response: { status: scenario === 'error' ? 503 : 200, headers: [],
          body: scenario === 'empty' ? '[]' : scenario === 'success' ? '[{"id":1,"name":"本地示例"}]' : '{"error":"demo"}' },
        fallbackErrors: ['NETWORK_OFFLINE', 'NETWORK_TIMEOUT'],
        error: scenario === 'timeout' ? 'NETWORK_TIMEOUT' : undefined, delayMs: scenario === 'timeout' ? 250 : 0
      });
    }
    // Slow success mock used to demonstrate that a response landing after a config
    // version change is marked stale and never written back to the repository.
    runtime.network.registerMock({
      interfaceId: 'demo.items', scenario: 'slow',
      response: { status: 200, headers: [], body: '[{"id":2,"name":"迟到响应"}]' },
      fallbackErrors: [], delayMs: 600
    });
    runtime.network.selectScenario('demo.items', 'success');
    const mapping = new CounterMapping(this.state, (value: number) => this.setCount(value));
    runtime.storage.register(kit.createMappedStorageResource('demo.v2', 'appstorage-v2', 'entry', [mapping], true));
    runtime.states.register({ id: 'demo.counter', label: '点击计数（@ObservedV2/@Trace）', componentId: 'demo-counter', model: 'V2',
      value: String(this.state.counter), affectedComponents: ['demo-counter', 'demo-count-button'],
      apply: (value: string) => { const next = Number(value); if (Number.isFinite(next)) { this.setCount(next); } } });
    await runtime.plugins.register(new SummaryPlugin()); await runtime.plugins.register(new FailurePlugin());
    await runtime.extensions.register(new DemoExtension());
    await runtime.extensions.register(new DemoRetryExtension(this.context));
    let storageError: string = '';
    if (runtime.configuration.getCurrentConfig().enabled) {
      try { await this.prepareStorage(kit, runtime); }
      catch (error) { storageError = (error as Error).message; }
    }
    if (this.disposed) { return; }
    this.overlay = await kit.attachDebugOverlay(runtime, this.ui, this.context, {
      windowId: 'main', rootId: 'demo-root', hiddenPages: ['PrivateDemo'],
      presentationScope: 'Demo：主题使用应用ColorMode，语言使用应用setLanguage与V2文案；切换重置演示缓存'
    });
    this.ui.runScopedTask(() => {
      this.state.ready = true; this.state.enabled = runtime.configuration.getCurrentConfig().enabled;
      if (this.state.enabled) { this.state.testingReady = true; }
      this.state.status = storageError
        ? this.requestText('存储示例不可用，可停用后重新启用：', 'Storage unavailable; stop and enable again: ') + storageError
        : this.requestText('运行时已连接；首次启用时准备存储示例', 'Runtime connected; storage is prepared when debug is first enabled');
      this.state.requestReceipt = this.runtimeGeneration === 1
        ? this.requestText('本次启动尚无请求回执', 'No request receipt since launch')
        : this.requestText('运行时已重建；内存缓存已清空', 'Runtime rebuilt; memory cache cleared') +
          ' · #' + this.runtimeGeneration;
    });
    this.recordFirstFrame();
  }
  private prepareStorage(kit: KitModule, runtime: Runtime): Promise<void> {
    if (!this.storageSetup) {
      this.storageSetup = this.initializeStorage(kit, runtime).catch((error: Error) => {
        this.storageSetup = undefined;
        throw error;
      });
    }
    return this.storageSetup;
  }
  private async initializeStorage(kit: KitModule, runtime: Runtime): Promise<void> {
    const prefs = await preferences.getPreferences(this.context, { name: 'demo_preferences' });
    if (!await prefs.has('visitCount')) { await prefs.put('visitCount', 1); await prefs.put('greeting', 'Hello HarmonyOS'); await prefs.flush(); }
    const database = this.database ?? await relationalStore.getRdbStore(this.context,
      { name: 'demo.db', securityLevel: relationalStore.SecurityLevel.S1 });
    this.database = database;
    await database.executeSql('CREATE TABLE IF NOT EXISTS demo_notes (id INTEGER PRIMARY KEY, title TEXT)');
    await database.executeSql('INSERT OR IGNORE INTO demo_notes (id, title) VALUES (1, ?)', ['本地记录']);
    const cache = this.context.cacheDir + '/demo_cache';
    if (!await fileIo.access(cache)) { await fileIo.mkdir(cache); }
    const sample = cache + '/sample.txt';
    if (!await fileIo.access(sample)) {
      const file = await fileIo.open(sample, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
      try { await fileIo.write(file.fd, 'Demo cache'); } finally { await fileIo.close(file); }
    }
    // 先备齐数据，再登记；失败时撤销已登记的条目，下一次启用可以重新尝试。
    const release: Array<() => Promise<void>> = [];
    try {
      release.push(runtime.storage.register(kit.createPreferencesResource('demo.prefs', 'demo_preferences', 'entry',
        prefs, this.context, true, true)));
      release.push(runtime.storage.register(kit.createDatabaseTableResource(database, {
        id: 'demo.notes', database: 'demo.db', table: 'demo_notes', primaryKey: 'id', module: 'entry', writable: true
      })));
      release.push(runtime.storage.register(kit.createCacheDirectoryResource('demo.cache', this.context.cacheDir, 'demo_cache', true)));
    } catch (error) {
      for (let index = release.length - 1; index >= 0; index--) {
        try {
          const released: Promise<void> = release[index]();
          await released;
        } catch (cleanup) {
          this.report(cleanup as Error);
        }
      }
      throw error as Error;
    }
  }
  private recordFirstFrame(): void {
    if (!this.runtime || !this.state.enabled || !this.firstFrameAt || this.firstFrameRecorded || this.disposed) { return; }
    this.firstFrameRecorded = true;
    this.runtime.performance.recordTiming('首屏构建帧', this.firstFrameAt - DemoLaunch.uptime,
      'UIAbility.onCreate（单调时钟）', 'Index 首次 FrameCallback；含应用初始化，不代表系统冷启动');
  }
  setCount(value: number): void {
    this.ui.runScopedTask(() => { this.state.counter = value; });
    this.runtime?.states.update('demo.counter', String(value));
    this.runtime?.events.mark('点击计数=' + value);
  }
  async enable(): Promise<void> {
    const runtime = this.runtime, kit = this.kit;
    if (!runtime || !kit || this.disposed) { return; }
    const enable = !this.state.enabled;
    try {
      if (enable) { await this.prepareStorage(kit, runtime); }
      if (this.disposed || this.runtime !== runtime) { return; }
      await runtime.setEnabled(enable);
    } catch (error) {
      if (!this.disposed && this.runtime === runtime) {
        this.report(error as Error, enable ? this.requestText('未能启用调试，可重试。', 'Debug could not be enabled. Try again.') :
          this.requestText('未能停用采集，可重试。', 'Collection could not be stopped. Try again.'));
      }
      return;
    }
    if (this.disposed || this.runtime !== runtime) { return; }
    this.ui.runScopedTask(() => {
      this.state.status = enable ? this.requestText('调试已启用，可以打开面板', 'Debug is enabled; the panel is available') :
        this.requestText('采集已停用', 'Collection stopped');
    });
    this.recordFirstFrame();
  }
  open(): void { this.overlay?.open(); }
  back(): boolean { return this.overlay?.handleBack() ?? false; }
  requestCrash(kind: string = 'js'): void {
    if (!this.runtime || this.disposed || this.crashPending || !this.state.enabled) { return; }
    if (!['js', 'native'].includes(kind) && !LAB_CRASH_IDS.includes(kind)) { this.report(new Error('LAB_UNKNOWN_CRASH')); return; }
    this.ui.showAlertDialog({
      title: kind === 'native' ? (this.state.english ? 'Trigger Native Crash?' : '触发 Native Crash？') :
        (this.state.english ? 'Trigger test crash?' : '触发测试崩溃？'),
      message: this.state.english ? 'The demo will exit after saving a marker. Reopen it to inspect the system crash and previous session.' :
        '将先保存测试标记，再让此Demo退出。重新打开后，可检查系统Crash和上一会话。',
      buttons: [
        { value: this.state.english ? 'Cancel' : '取消', action: () => {} },
        { value: this.state.english ? 'Trigger and exit' : '触发并退出', action: () => {
          this.prepareCrash(kind).catch((error: Error) => { this.crashPending = false; this.report(error); });
        } }
      ]
    });
  }
  private async prepareCrash(kind: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.disposed || this.crashPending || !this.state.enabled) { return; }
    this.stopLab();
    this.crashPending = true;
    if (kind === 'js' || kind === 'native') {
      runtime.events.mark('即将触发 ' + (kind === 'native' ?
        'QUALLENS_DEMO_EXPECTED_NATIVE_CRASH' : 'QUALLENS_DEMO_EXPECTED_JS_CRASH'));
    }
    runtime.events.mark('development fault lab: ' + kind);
    await runtime.journal.flush();
    if (this.disposed || !this.state.enabled) { this.crashPending = false; return; }
    // Throw from a separate event turn so Promise error handling cannot consume the system fault.
    this.crashTimer = setTimeout(() => {
      this.crashTimer = -1; this.crashPending = false;
      if (!this.disposed && this.state.enabled) {
        // Explicit demo-only diagnostic: abort the current process to exercise APP_CRASH delivery.
        if (kind === 'native') { process.abort(); return; }
        if (kind !== 'js') { triggerLabCrash(kind); return; }
        throw new Error('QUALLENS_DEMO_EXPECTED_JS_CRASH');
      }
    }, 100);
  }
  blockMainThread(mode: 'input' | 'watchdog' | 'exit-check' = 'input'): void {
    if (!this.runtime || this.disposed || !this.state.enabled || this.state.labRunning) { return; }
    const duration: number = mode === 'exit-check' ? 15000 : (mode === 'watchdog' ? 11000 : 7000);
    this.runtime.events.mark('development fault lab: main-thread-block-' + duration + 'ms');
    const until: number = Date.now() + duration;
    let checksum: number = 0;
    while (Date.now() < until) { checksum += Math.sqrt(checksum + 1); }
    this.state.labResultKind = 'main-thread-block';
    this.state.labStatus = durationLabel(duration) + ' (' + Math.floor(checksum) + ')';
    this.runtime.journal.flush().catch((error: Error) => this.report(error));
  }
  runLab(id: string): void {
    if (!this.runtime || this.disposed || !this.state.enabled || this.state.labRunning) { return; }
    if (!LAB_WORK_IDS.includes(id)) { this.report(new Error('LAB_UNKNOWN_WORK')); return; }
    this.stopLab();
    this.state.labRunning = true;
    const start: number = uptime();
    this.runtime.events.mark('development performance start: ' + id);
    this.labTimer = setTimeout(() => {
      this.labTimer = -1;
      if (this.disposed || !this.state.enabled || !this.state.labRunning) { this.stopLab(); return; }
      try {
        if (id === 'state') { this.pulseLab(start, 0); return; }
        if (id === 'cpu') {
          let checksum: number = 0;
          const until: number = uptime() + 60;
          for (let i: number = 0; i < 5000000 && uptime() < until; i++) { checksum += Math.sqrt(i); }
          this.state.labTick = Math.floor(checksum);
        } else if (id === 'allocation' || id === 'retention') {
          // Deliberate bounded pressure, never an unbounded OOM workload.
          for (let i: number = 0; i < 8; i++) { this.labBuffers.push(new ArrayBuffer(512 * 1024)); }
          if (id === 'allocation') { this.labBuffers = []; }
        } else if (id === 'serialization') {
          const items = createLabItems(500);
          for (let i: number = 0; i < 20; i++) { this.state.labTick = JSON.stringify(items).length; }
        } else if (id === 'logging') {
          for (let i: number = 0; i < 100; i++) { console.info('development log burst ' + i); }
        }
        this.finishLab(id, start);
        if (id === 'retention') {
          this.labTimer = setTimeout(() => { this.labTimer = -1; this.labBuffers = []; }, 3000);
        }
      } catch (error) { this.stopLab(); this.report(error as Error); }
    }, 100);
  }
  private pulseLab(start: number, count: number): void {
    if (this.disposed || !this.state.enabled || !this.state.labRunning) { this.stopLab(); return; }
    this.ui.runScopedTask(() => { this.state.labTick = count; });
    if (count >= 90) { this.finishLab('state', start); return; }
    this.labTimer = setTimeout(() => { this.labTimer = -1; this.pulseLab(start, count + 1); }, 33);
  }
  private finishLab(id: string, start: number): void {
    const duration: number = uptime() - start;
    this.runtime?.performance.recordTiming('development lab ' + id, duration, 'explicit lab start',
      'work completed; includes scheduling, not exclusive Kit overhead');
    this.runtime?.events.mark('development performance complete: ' + id);
    this.ui.runScopedTask(() => {
      this.state.labRunning = false;
      this.state.labResultKind = id;
      this.state.labStatus = durationLabel(duration);
    });
  }
  stopLab(): void {
    if (this.labTimer >= 0) { clearTimeout(this.labTimer); this.labTimer = -1; }
    if (this.crashTimer >= 0) { clearTimeout(this.crashTimer); this.crashTimer = -1; }
    this.crashPending = false;
    this.labBuffers = [];
    this.ui.runScopedTask(() => { this.state.labRunning = false; });
  }
  private requestText(zh: string, en: string): string { return this.state.english ? en : zh; }
  async request(scenario: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.disposed) { return; }
    const actionId = ++this.requestSequence;
    const traceId = 'demo-request-' + actionId;
    let snapshot = runtime.configuration.getCurrentConfig();
    let record: Record | undefined;
    let body: string | undefined;
    let status: string = '';
    let source = this.requestText('未确认来源', 'Source unconfirmed');
    let switching = -1;
    this.ui.runScopedTask(() => {
      this.state.requestReceipt = this.requestText('正在处理', 'In progress') + ' #' + actionId;
    });
    try {
      if (scenario === 'local') {
        source = this.requestText('本地样本（未联网）', 'Local sample (offline)');
        body = '[{"id":0,"name":"离线样本"}]';
        status = this.requestText('读取成功', 'Read completed');
      } else if (scenario === 'cache') {
        source = this.requestText('内存缓存', 'Memory cache');
        status = this.state.repositoryOrigin ? this.requestText('命中 #' + this.state.repositoryOrigin,
          'Hit #' + this.state.repositoryOrigin) : this.requestText('未命中', 'Miss');
      } else {
        await runtime.configuration.setFlag('mock.enabled', scenario !== 'network');
        if (scenario !== 'network') { runtime.network.selectScenario('demo.items', scenario === 'stale' ? 'slow' : scenario); }
        snapshot = runtime.configuration.getCurrentConfig();
        if (scenario === 'stale') {
          // 在慢响应完成前切换修订。运行时本身决定响应是否过期。
          switching = setTimeout(() => {
            if (this.runtime === runtime && !this.disposed) {
              runtime.configuration.setFlag('mock.fallback', runtime.configuration.get('mock.fallback') !== true)
                .catch(() => {});
            }
          }, 120);
        }
        record = await runtime.network.request({
          adapterId: scenario === 'network' ? 'demo.http' : 'demo.mock', interfaceId: 'demo.items',
          url: String(runtime.configuration.get('apiBaseUrl')) + '/items', method: 'GET',
          headers: [{ key: 'Accept', value: 'application/json' }], body: '', traceId
        });
        status = 'HTTP ' + record.response.status;
        if (record.response.status >= 200 && record.response.status < 300) { body = record.response.body; }
      }
    } catch (error) {
      const timeout = (error as Error).message === 'NETWORK_TIMEOUT';
      status = timeout ? this.requestText('请求超时', 'Request timed out') : this.requestText('请求失败', 'Request failed');
      record = runtime.network.records().find((item: Record) => item.request.traceId === traceId);
    } finally {
      if (switching >= 0) { clearTimeout(switching); }
    }
    if (this.disposed || this.runtime !== runtime || this.requestSequence !== actionId) { return; }
    const revision = record?.configVersion ?? snapshot.version;
    const current = runtime.configuration.getCurrentConfig().version;
    const stale = record?.stale === true || current !== revision;
    if (record) {
      if (record.source === 'network' && record.response.status > 0) {
        source = this.requestText('真实回环', 'Loopback HTTP');
      } else if (record.source === 'mock' || record.source === 'rule' || record.source === 'fallback') {
        source = record.source === 'fallback'
          ? this.requestText('模拟兜底', 'Mock fallback') : this.requestText('模拟响应', 'Mock response');
      }
    }
    const wrote = scenario !== 'stale' && !stale && body !== undefined;
    const recovered = wrote && this.lastRequestFailed && scenario !== 'local';
    if (scenario !== 'local' && scenario !== 'cache') { this.lastRequestFailed = !wrote; }
    const summary = '#' + actionId + ' · ' + source + ' · ' + status +
      '\n' + this.state.environmentLabel(record?.environment ?? snapshot.environment) + ' · ' + this.requestText('配置修订 ', 'Revision ') +
      revision + (revision !== current ? ' → ' + current : '') +
      ' · ' + this.requestText('运行时 #', 'Runtime #') + this.runtimeGeneration +
      '\n' + (stale ? this.requestText('迟到结果', 'Late result') + ' · ' : '') +
      (wrote ? this.requestText('已写缓存', 'Cache updated') : this.requestText('未写缓存', 'Cache unchanged')) +
      (recovered ? ' · ' + this.requestText('请求已恢复', 'Request recovered') : '');
    runtime.events.log('info', 'DemoSession', summary.replaceAll('\n', ' · '), traceId);
    this.ui.runScopedTask(() => {
      if (wrote && body !== undefined) {
        this.state.repositoryValue = body;
        this.state.repositoryOrigin = String(actionId);
      }
      if (scenario !== 'local' && scenario !== 'cache') {
        this.state.status = source + ' · ' + status +
          (stale ? this.requestText(' · 已过期，未写缓存', ' · Expired; cache unchanged') : '');
      }
      this.state.requestReceipt = summary;
    });
  }
  attachWeb(controller: webview.WebviewController): () => Promise<void> {
    return this.runtime?.web.register({ id: 'demo.web', label: '本机演示页面', controller: controller,
      authorizedPages: [DEMO_WEB], traceId: 'demo-web' }) ?? (async (): Promise<void> => {});
  }
  webBegin(): void { this.runtime?.web.pageBegin('demo.web'); }
  async webEnd(): Promise<void> { await this.runtime?.web.pageEnd('demo.web'); }
  webConsole(message: string): void { this.runtime?.web.ingestPageEvent('demo.web', 'console', message); }
  webError(url: string, code: number, description: string): void {
    this.runtime?.web.ingestPageEvent('demo.web', 'error', url + ' · ' + code + ' · ' + description);
  }
  webHttpError(url: string, status: number): void {
    this.runtime?.web.ingestPageEvent('demo.web', 'http-error', url + ' · HTTP ' + status);
  }
  webSslError(url: string, error: number): void {
    this.runtime?.web.ingestPageEvent('demo.web', 'ssl-error', url + ' · SSL ' + error);
  }
  webResource(sample: WebResourceSample): void { this.runtime?.web.ingestResource('demo.web', sample); }
  webIntercept(url: string, method: string): WebMockResponse | undefined {
    const runtime = this.runtime;
    if (!runtime) { return undefined; }
    const request: WebMockRequest = { url: url, method: method };
    return runtime.web.intercept('demo.web', request);
  }
  pageStart(): void { this.pageStarted = uptime(); }
  pageReady(): void {
    this.runtime?.performance.recordTiming('详情页构建', uptime() - this.pageStarted,
      '用户点击详情', 'NavDestination.onReady（非屏幕呈现完成）');
  }
  report(error: Error, publicMessage?: string): void {
    this.runtime?.report(error);
    if (this.disposed) { return; }
    const message = publicMessage ?? error.message;
    this.ui.runScopedTask(() => { this.state.status = message; });
    if (publicMessage) { this.announceFailure(message); }
  }
  private async announceFailure(message: string): Promise<void> {
    // 文档依据：无障碍与适老化.md L764-L816；只主动播报用户触发的启停失败。
    try {
      if (!canIUse('SystemCapability.BarrierFree.Accessibility.Core')) { return; }
      const event: accessibility.EventInfo = {
        type: 'announceForAccessibility', triggerAction: 'common', bundleName: this.context.abilityInfo.bundleName,
        textAnnouncedForAccessibility: message
      };
      await accessibility.sendAccessibilityEvent(event);
    } catch (_) { /* 可见反馈已更新，播报失败不覆盖原操作结果。 */ }
  }
  async dispose(): Promise<void> {
    if (this.disposed) { return; }
    this.disposed = true;
    this.stopLab();
    if (this.crashTimer >= 0) { clearTimeout(this.crashTimer); this.crashTimer = -1; }
    await this.initialSetup.catch(() => {});
    await this.storageSetup?.catch(() => {});
    this.unsubscribe?.(); this.overlay?.dispose(); this.overlay = undefined;
    try { await this.runtime?.dispose(); }
    finally { this.runtime = undefined; if (this.database) { await this.database.close(); this.database = undefined; } }
  }
}
