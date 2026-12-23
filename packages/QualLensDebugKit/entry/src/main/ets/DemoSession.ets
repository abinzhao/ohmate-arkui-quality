import { common, ConfigurationConstant } from '@kit.AbilityKit';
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
import { KitModule, Runtime, Overlay, Snapshot, ResetHook, Value, Mapping, Plugin, PluginContext, Extension,
  ExtensionContextPort, ExtensionSnapshotData, ExtensionSectionData,
  WebResourceSample, WebMockRequest, WebMockResponse } from './HostContract';

const ORIGIN: string = 'http://127.0.0.1:18765';
export const DEMO_WEB: string = ORIGIN + '/web';
function uptime(): number { return systemDateTime.getUptime(systemDateTime.TimeType.STARTUP); }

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
  apply(snapshot: Snapshot): void {
    const app = this.context.getApplicationContext();
    app.setColorMode(snapshot.theme === 'dark' ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK :
      snapshot.theme === 'light' ? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT :
        ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
    app.setLanguage(snapshot.language === 'system' ? '' : snapshot.language);
    this.ui.runScopedTask(() => {
      this.state.english = snapshot.language === 'en';
      this.state.environment = snapshot.environment;
      this.state.repositoryValue = '';
    });
  }
  async commit(): Promise<void> { if (this.next) { this.apply(this.next); } }
  async rollback(): Promise<void> { if (this.previous) { this.apply(this.previous); } }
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
  private state: DemoState;
  private ui: UIContext;
  private context: common.UIAbilityContext;
  constructor(state: DemoState, ui: UIContext, context: common.UIAbilityContext) {
    this.state = state; this.ui = ui; this.context = context;
    ui.postFrameCallback(new FirstFrame(() => { this.firstFrameAt = uptime(); this.recordFirstFrame(); }));
  }
  start(kit: KitModule): Promise<void> {
    this.kit = kit;
    this.initialSetup = this.initialize(kit);
    return this.initialSetup;
  }
  /** 同进程重建调试运行时：restart 队列应在此后应用，next-launch 仍保留。 */
  async restartRuntime(): Promise<void> {
    if (!this.kit || this.disposed) { return; }
    const kit = this.kit;
    this.unsubscribe?.(); this.unsubscribe = undefined;
    this.overlay?.dispose(); this.overlay = undefined;
    const runtime = this.runtime; this.runtime = undefined;
    if (runtime) { await runtime.dispose(); }
    this.storageSetup = undefined;
    await this.initialize(kit);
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
    runtime.network.registerAdapter(createDemoHttpAdapter(kit, [ORIGIN, 'http://127.0.0.1:18766']));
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
    if (runtime.configuration.getCurrentConfig().enabled) { await this.prepareStorage(kit, runtime); }
    if (this.disposed) { return; }
    this.overlay = await kit.attachDebugOverlay(runtime, this.ui, this.context, {
      windowId: 'main', rootId: 'demo-root', hiddenPages: ['PrivateDemo'],
      presentationScope: 'Demo：主题使用应用ColorMode，语言使用应用setLanguage与V2文案；切换重置演示缓存'
    });
    this.ui.runScopedTask(() => {
      this.state.ready = true; this.state.enabled = runtime.configuration.getCurrentConfig().enabled;
      if (this.state.enabled) { this.state.testingReady = true; }
      this.state.status = '运行时已连接；首次启用时准备存储示例';
    });
    this.recordFirstFrame();
  }
  private prepareStorage(kit: KitModule, runtime: Runtime): Promise<void> {
    if (!this.storageSetup) { this.storageSetup = this.initializeStorage(kit, runtime); }
    return this.storageSetup;
  }
  private async initializeStorage(kit: KitModule, runtime: Runtime): Promise<void> {
    const prefs = await preferences.getPreferences(this.context, { name: 'demo_preferences' });
    if (!await prefs.has('visitCount')) { await prefs.put('visitCount', 1); await prefs.put('greeting', 'Hello HarmonyOS'); await prefs.flush(); }
    runtime.storage.register(kit.createPreferencesResource('demo.prefs', 'demo_preferences', 'entry',
      prefs, this.context, true, true));
    this.database = await relationalStore.getRdbStore(this.context,
      { name: 'demo.db', securityLevel: relationalStore.SecurityLevel.S1 });
    await this.database.executeSql('CREATE TABLE IF NOT EXISTS demo_notes (id INTEGER PRIMARY KEY, title TEXT)');
    await this.database.executeSql('INSERT OR IGNORE INTO demo_notes (id, title) VALUES (1, ?)', ['本地记录']);
    runtime.storage.register(kit.createDatabaseTableResource(this.database, {
      id: 'demo.notes', database: 'demo.db', table: 'demo_notes', primaryKey: 'id', module: 'entry', writable: true
    }));
    const cache = this.context.cacheDir + '/demo_cache';
    if (!await fileIo.access(cache)) { await fileIo.mkdir(cache); }
    const sample = cache + '/sample.txt';
    if (!await fileIo.access(sample)) {
      const file = await fileIo.open(sample, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
      try { await fileIo.write(file.fd, 'Demo cache'); } finally { await fileIo.close(file); }
    }
    runtime.storage.register(kit.createCacheDirectoryResource('demo.cache', this.context.cacheDir, 'demo_cache', true));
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
    if (!this.runtime || !this.kit || this.disposed) { return; }
    if (!this.state.enabled) { await this.prepareStorage(this.kit, this.runtime); }
    if (this.disposed) { return; }
    await this.runtime.setEnabled(!this.state.enabled);
    if (this.disposed) { return; }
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
    this.state.labStatus = 'main-thread-block: ' + duration + 'ms (' + Math.floor(checksum) + ')';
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
    this.ui.runScopedTask(() => { this.state.labRunning = false; this.state.labStatus = id + ': ' + durationLabel(duration); });
  }
  stopLab(): void {
    if (this.labTimer >= 0) { clearTimeout(this.labTimer); this.labTimer = -1; }
    if (this.crashTimer >= 0) { clearTimeout(this.crashTimer); this.crashTimer = -1; }
    this.crashPending = false;
    this.labBuffers = [];
    this.ui.runScopedTask(() => { this.state.labRunning = false; });
  }
  async request(scenario: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.disposed) { return; }
    await runtime.configuration.setFlag('mock.enabled', scenario !== 'network');
    if (scenario !== 'network') { runtime.network.selectScenario('demo.items', scenario); }
    const traceId: string = 'demo-request';
    const record = await runtime.network.request({
      adapterId: 'demo.http', interfaceId: 'demo.items',
      url: String(runtime.configuration.get('apiBaseUrl')) + '/items', method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }], body: '', traceId
    });
    if (!this.disposed) {
      runtime.events.log('info', 'DemoSession', 'Demo request completed: ' + record.response.status, traceId);
      this.ui.runScopedTask(() => {
        this.state.status = record.source + ' · ' + record.response.status + (record.stale ? ' · 已过期，未写缓存' : '');
        if (!record.stale) { this.state.repositoryValue = record.response.body; }
      });
    }
  }
  async requestStale(): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.disposed) { return; }
    await runtime.configuration.setFlag('mock.enabled', true);
    runtime.network.selectScenario('demo.items', 'slow');
    // Change the config version while the delayed mock is still in flight.
    const switching = new Promise<void>((resolve: () => void) => {
      setTimeout(() => {
        const fallback: boolean = runtime.configuration.get('mock.fallback') === true;
        runtime.configuration.setFlag('mock.fallback', !fallback).then(() => resolve(), () => resolve());
      }, 120);
    });
    const record = await runtime.network.request({
      adapterId: 'demo.http', interfaceId: 'demo.items',
      url: String(runtime.configuration.get('apiBaseUrl')) + '/items', method: 'GET',
      headers: [{ key: 'Accept', value: 'application/json' }], body: '', traceId: 'demo-stale'
    });
    await switching;
    if (!this.disposed) {
      this.ui.runScopedTask(() => {
        this.state.status = record.source + ' · ' + record.response.status + (record.stale ? ' · 已过期，未写缓存' : '');
        if (!record.stale) { this.state.repositoryValue = record.response.body; }
      });
    }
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
  report(error: Error): void {
    this.runtime?.report(error);
    if (!this.disposed) { this.ui.runScopedTask(() => { this.state.status = error.message; }); }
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
