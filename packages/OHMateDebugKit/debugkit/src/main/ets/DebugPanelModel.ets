import { FrameCallback, UIContext } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import { DebugRuntime } from './DebugRuntime';
import { PanelFiles } from './PanelFiles';
import { ComponentTree } from './ComponentInspector';
import { ImportedIssue } from './IssueArchive';
import { PerformanceSample, CaptureRecord, TimingRecord } from './Performance';
import { CrashCase } from './PlatformDiagnostics';
import { WebDescriptor } from './WebDebug';
import { RuntimeInfoSnapshot } from './RuntimeInfo';
import { redact } from './EventStore';
import { parseRequestHeaders, filterTimeline } from './PanelLogic';
import {
  ConfigSnapshot, RuntimeEvent, BufferStats, NetworkRecord, NetworkCondition, MockDefinition,
  StorageDescriptor, StorageRow, StoragePlan,
  StorageOperation, StateSample, PluginDescriptor, HeaderEntry, NetworkRequest, errorText
} from './RuntimeTypes';

export interface PanelModule { id: string; title: string; subtitle: string; symbol: Resource }
export const PANEL_MODULES: PanelModule[] = [
  { id: 'overview', title: '设备与应用', subtitle: '查看当前设备和应用版本', symbol: $r('sys.symbol.info_circle') },
  { id: 'environment', title: '环境与配置', subtitle: '切换环境、开关和显示设置', symbol: $r('sys.symbol.gearshape') },
  { id: 'network', title: '网络与模拟', subtitle: '查看请求、模拟返回；需宿主网络适配器', symbol: $r('sys.symbol.ohos_wifi') },
  { id: 'data', title: '数据与状态', subtitle: '查看页面数据和组件结构；需宿主登记', symbol: $r('sys.symbol.square_stack_3d') },
  { id: 'logs', title: '日志', subtitle: '按级别筛选运行日志', symbol: $r('sys.symbol.doc_text') },
  { id: 'performance', title: '性能与内存', subtitle: '查看 FPS、卡顿和内存', symbol: $r('sys.symbol.waveform_path_circle') },
  { id: 'web', title: 'Web 调试', subtitle: '调试已授权的 Web 页面；需宿主注入', symbol: $r('sys.symbol.globe_badge_message') },
  { id: 'timeline', title: '轨迹与问题', subtitle: '回看事件和崩溃', symbol: $r('sys.symbol.clock') },
  { id: 'storage', title: '存储管理', subtitle: '查看和清理本地存储', symbol: $r('sys.symbol.trash') },
  { id: 'plugins', title: '扩展模块', subtitle: '管理调试插件；需宿主注册', symbol: $r('sys.symbol.puzzle') }
];

class PanelFrame extends FrameCallback {
  private action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_timestamp: number): void { this.action(); }
}

@ObservedV2
export class DebugPanelModel {
  readonly runtime: DebugRuntime;
  readonly windowId: string;
  readonly paths: NavPathStack = new NavPathStack();
  private files: PanelFiles;
  private ui: UIContext;
  private unsubscribe: (() => void) | undefined;
  private generation: number = 0;
  private resourceGeneration: number = 0;
  private activePlugin: string = '';
  private pluginOperation: Promise<void> = Promise.resolve();
  private scrollers: Map<string, Scroller> = new Map();
  private focusGeneration: number = 0;
  private disposed: boolean = false;
  @Trace opened: boolean = false;
  @Trace mounted: boolean = false;
  @Trace module: string = '';
  @Trace busy: boolean = false;
  @Trace message: string = '';
  @Trace error: string = '';
  @Trace config: ConfigSnapshot = new ConfigSnapshot();
  @Trace stats: BufferStats = new BufferStats();
  @Trace logs: RuntimeEvent[] = [];
  @Trace events: RuntimeEvent[] = [];
  @Trace requests: NetworkRecord[] = [];
  @Trace samples: PerformanceSample[] = [];
  @Trace captures: CaptureRecord[] = [];
  @Trace timings: TimingRecord[] = [];
  @Trace resources: StorageDescriptor[] = [];
  @Trace rows: StorageRow[] = [];
  @Trace schema: StorageRow[] = [];
  @Trace states: StateSample[] = [];
  @Trace tree: ComponentTree = new ComponentTree();
  @Trace webs: WebDescriptor[] = [];
  @Trace plugins: PluginDescriptor[] = [];
  @Trace crashes: CrashCase[] = [];
  @Trace crashDetail: CrashCase | undefined = undefined;
  @Trace info: RuntimeInfoSnapshot = new RuntimeInfoSnapshot();
  @Trace logQuery: string = '';
  @Trace logLevel: string = '';
  @Trace logModule: string = '';
  @Trace traceId: string = '';
  @Trace paused: boolean = false;
  @Trace networkQuery: string = '';
  @Trace domain: string = '';
  @Trace requestPath: string = '';
  @Trace status: string = '';
  @Trace selectedRequest: NetworkRecord | undefined = undefined;
  @Trace requestEditor: boolean = false;
  @Trace requestUrl: string = '';
  @Trace requestMethod: string = 'GET';
  @Trace requestHeaders: string = '';
  @Trace requestBody: string = '';
  @Trace adapter: string = '';
  @Trace interfaceId: string = '';
  @Trace resourceId: string = '';
  @Trace resourceFilter: string = '';
  @Trace resourceKind: string = '';
  @Trace offset: number = 0;
  @Trace loadingRows: boolean = false;
  @Trace editKey: string = '';
  @Trace editValue: string = '';
  @Trace backup: boolean = true;
  @Trace storagePlan: StoragePlan | undefined = undefined;
  @Trace backupText: string = '';
  @Trace detail: RuntimeEvent | undefined = undefined;
  @Trace timelineQuery: string = '';
  @Trace timelineKind: string = '';
  @Trace markText: string = '';
  @Trace replay: ImportedIssue | undefined = undefined;
  @Trace pluginContent: string = '';
  @Trace selectedPlugin: string = '';
  @Trace dataTab: string = 'resources';
  @Trace chartWindow: number = 60;
  @Trace chartMetric: string = 'cpu';
  @Trace exportPath: string = '';
  @Trace logPage: number = 0;
  @Trace timelinePage: number = 0;
  @Trace captureDetail: CaptureRecord | undefined = undefined;
  @Trace bufferCount: string = '1000';
  @Trace bufferBytes: string = '1048576';
  @Trace captureThreshold: string = '0';
  @Trace presentationScope: string = '由宿主提供主题与语言重置钩子；未注册时仅保存选择';

  constructor(runtime: DebugRuntime, ui: UIContext, context: common.UIAbilityContext, windowId: string) {
    this.runtime = runtime; this.ui = ui; this.files = new PanelFiles(context); this.windowId = windowId;
    this.config = runtime.configuration.getCurrentConfig();
    this.module = this.config.panel === 'overview' ? '' : this.config.panel;
    if (this.module) { this.paths.pushPath({ name: 'ohmate.' + this.module }); }
  }
  scroller(id: string): Scroller {
    let value = this.scrollers.get(id);
    if (!value) { value = new Scroller(); this.scrollers.set(id, value); }
    return value;
  }
  prepareFieldFocus(id: string): void {
    if (!this.opened || this.disposed || id.length === 0) { return; }
    const generation: number = ++this.focusGeneration;
    const page: string = this.module ? 'ohmate.' + this.module : 'home';
    this.ui.postFrameCallback(new PanelFrame(() => {
      if (!this.focusCurrent(generation)) { return; }
      const field = this.ui.getFrameNodeById(id);
      const viewport = this.ui.getFrameNodeById('ohmate.scroll.' + page);
      if (!field || !viewport) { return; }
      const fieldPosition = field.getPositionToWindowWithTransform();
      const viewportPosition = viewport.getPositionToWindowWithTransform();
      const delta: number = fieldPosition.y - viewportPosition.y - 16;
      if (Math.abs(delta) >= 1) { this.scroller(page).scrollBy(0, delta); }
      this.ui.postFrameCallback(new PanelFrame(() => {
        if (!this.focusCurrent(generation) || !this.ui.getFrameNodeById(id)) { return; }
        try { this.ui.getFocusController().requestFocus(id); } catch (_) {}
      }));
    }));
  }
  cancelFieldFocus(): void { this.focusGeneration++; }
  private focusCurrent(generation: number): boolean {
    return generation === this.focusGeneration && this.opened && !this.disposed;
  }
  open(): void {
    if (this.disposed || this.opened) { return; }
    this.mounted = true; this.opened = true; this.generation++;
    this.unsubscribe = this.runtime.subscribe(() => this.ui.runScopedTask(() => this.refresh()));
    this.runtime.panelOpened(); this.refresh();
  }
  close(): void {
    if (!this.opened) { return; }
    this.opened = false; this.generation++; this.resourceGeneration++; this.cancelFieldFocus();
    this.loadingRows = false;
    this.unsubscribe?.(); this.unsubscribe = undefined;
    this.runtime.panelClosed(); this.storagePlan = undefined;
    this.requestHeaders = ''; this.requestBody = ''; this.requestUrl = redact(this.requestUrl);
    this.closePlugin();
  }
  dispose(): void { this.close(); this.disposed = true; this.cancelFieldFocus(); this.scrollers.clear(); }
  navigate(id: string): void {
    if (this.busy || !PANEL_MODULES.some((item: PanelModule) => item.id === id)) { return; }
    this.cancelFieldFocus();
    this.closePlugin(); this.module = id; this.message = ''; this.error = ''; this.detail = undefined; this.crashDetail = undefined;
    this.requestEditor = false; this.selectedRequest = undefined; this.captureDetail = undefined;
    this.requestHeaders = ''; this.requestBody = ''; this.closeResource();
    this.paths.clear(); this.paths.pushPath({ name: 'ohmate.' + id });
    this.run(async () => { await this.runtime.configuration.setPanel(id); });
  }
  back(): boolean {
    if (!this.opened) { return false; }
    this.cancelFieldFocus();
    if (this.requestEditor) { this.requestEditor = false; return true; }
    if (this.selectedRequest) { this.selectedRequest = undefined; return true; }
    if (this.detail) { this.detail = undefined; return true; }
    if (this.crashDetail) { this.showCrash(undefined); return true; }
    if (this.captureDetail) { this.captureDetail = undefined; return true; }
    if (this.resourceId) { this.closeResource(); return true; }
    if (this.selectedPlugin) { this.closePlugin(); return true; }
    if (this.module) { this.module = ''; this.paths.clear(); return true; }
    this.close(); return true;
  }
  run(work: () => Promise<void>): void {
    if (this.busy || this.disposed) { return; }
    this.busy = true; this.error = ''; this.message = '';
    const generation = this.generation;
    work().catch((error: Error) => {
      if (generation === this.generation) { this.notifyError(redact(errorText(error))); }
      this.runtime.report(error);
    }).finally(() => {
      // 先刷新数据再释放 busy，确保开关等受控组件对齐到新状态而不是旧快照。
      if (generation === this.generation && this.opened) { this.refresh(); }
      this.busy = false;
    });
  }
  /** 统一提示出口：成功信息走 Toast，不再占用面板布局。 */
  notify(message: string): void {
    this.message = message; this.error = '';
    if (!message) { return; }
    try {
      this.ui.getPromptAction().showToast({ message: message.length > 200 ? message.slice(0, 200) + '…' : message,
        duration: 2000 });
    } catch (_) { /* 模型回归没有 UIContext，提示静默即可。 */ }
  }
  notifyError(message: string): void {
    this.error = message; this.message = '';
    if (!message) { return; }
    const text: string = '操作未完成：' + message;
    try {
      this.ui.getPromptAction().showToast({ message: text.length > 200 ? text.slice(0, 200) + '…' : text,
        duration: 2500 });
    } catch (_) { /* 同上。 */ }
  }
  setNetworkCondition(condition: NetworkCondition): void {
    this.run(async () => {
      this.runtime.network.setCondition(condition);
      this.notify('网络条件：' + condition);
    });
  }
  /** 新增或覆盖一条模拟；覆盖只影响同一 interfaceId+scenario。 */
  saveMock(interfaceId: string, scenario: string, status: string, body: string, delay: string): void {
    this.run(async () => {
      const definition: MockDefinition = {
        interfaceId: interfaceId.trim(), scenario: scenario.trim(),
        response: { status: Number(status) || 200, headers: [], body: body },
        fallbackErrors: [], delayMs: Math.max(0, Math.min(10000, Number(delay) || 0))
      };
      this.runtime.network.upsertMock(definition);
      this.notify('已保存模拟：' + definition.interfaceId + ':' + definition.scenario);
    });
  }
  removeMock(interfaceId: string, scenario: string): void {
    this.run(async () => {
      this.runtime.network.removeMock(interfaceId.trim(), scenario.trim());
      this.notify('已删除模拟：' + interfaceId + ':' + scenario);
    });
  }
  /** 时间旅行需要宿主提供写回函数，并且每次执行前确认。 */
  travelState(id: string, index: number): void {
    this.run(async () => {
      const confirmed = await this.confirm('回放状态', '将把历史值写回宿主，并记录一次状态更新。');
      if (confirmed) { this.runtime.states.travel(id, index, true); }
    });
  }
  async confirm(title: string, message: string): Promise<boolean> {
    const generation = this.generation;
    const answer = await this.ui.getPromptAction().showDialog({
      title: title, message: message,
      buttons: [{ text: '取消', color: $r('sys.color.font_secondary') },
        { text: '确认', color: $r('sys.color.font_emphasize') }]
    });
    return answer.index === 1 && generation === this.generation && this.opened && !this.disposed;
  }
  refresh(): void {
    if (!this.opened || this.disposed) { return; }
    this.config = this.runtime.configuration.getCurrentConfig();
    this.stats = this.runtime.events.stats();
    if (!this.paused) { this.refreshLogs(); }
    this.refreshNetwork();
    this.events = this.runtime.events.timeline();
    this.samples = this.runtime.performance.samples(); this.captures = this.runtime.performance.snapshots();
    this.timings = this.runtime.performance.timings();
    this.resources = this.runtime.storage.list(); this.states = this.runtime.states.list();
    this.webs = this.runtime.web.list(); this.plugins = this.runtime.plugins.list();
    if (this.activePlugin && !this.plugins.some((plugin: PluginDescriptor) => plugin.id === this.activePlugin)) {
      // Unregister already releases the plugin; only discard the panel's stale presentation.
      this.activePlugin = ''; this.selectedPlugin = ''; this.pluginContent = '';
    }
    this.crashes = this.runtime.faults.list(); this.info = this.runtime.infoSnapshot;
  }
  refreshLogs(): void {
    this.logs = this.runtime.events.logs({ query: this.logQuery, level: this.logLevel, module: this.logModule, traceId: this.traceId });
  }
  refreshNetwork(): void {
    this.requests = this.runtime.network.records({ query: this.networkQuery, domain: this.domain,
      path: this.requestPath, status: this.status.trim() ? Number(this.status) : undefined });
  }
  mocks(): MockDefinition[] { return this.runtime.network.listMockDefinitions(); }
  /** 同方法同路径（忽略查询串）的上一条记录，用于请求对比。 */
  previousRequest(record: NetworkRecord): NetworkRecord | undefined {
    const endpoint = this.endpointOf(record.request.url);
    let found: NetworkRecord | undefined = undefined;
    for (const item of this.runtime.network.records()) {
      if (item.id === record.id) { break; }
      if (item.request.method === record.request.method && this.endpointOf(item.request.url) === endpoint) {
        found = item;
      }
    }
    return found;
  }
  private endpointOf(url: string): string {
    const cut = url.indexOf('?');
    return cut < 0 ? url : url.slice(0, cut);
  }
  async importHar(): Promise<void> {
    const text = await this.files.readHar();
    if (text === undefined) { this.notify('已取消导入'); return; }
    const count = this.runtime.network.importHar(text);
    this.refreshNetwork();
    this.notify(count ? '已导入 ' + count + ' 条请求' : '没有可导入的有效请求');
  }
  /** vConsole 控制只支持已注入页面；结果按能力探测显式回报。 */
  webConsole(id: string, action: string): void {
    this.run(async () => {
      const result = await this.runtime.web.console(id, action);
      const label = action === 'show' ? '显示控制台' : action === 'hide' ? '隐藏控制台' : '卸载注入';
      const reason: string = result.startsWith('rejected:') ? '：' + result.slice(9) :
        result.startsWith('error:') ? '：' + result.slice(6) : '';
      this.notify(result === 'ok' ? '已' + label :
        result === 'unavailable' ? label + '失败：页面尚未注入，或页面内控制台未开启' :
        result === 'unsupported' ? label + '失败：当前 vConsole 不支持该操作，可尝试重新注入' : label + '失败' + reason);
    });
  }
  timeline(): RuntimeEvent[] {
    return filterTimeline(this.replay ? this.replay.session.events : this.events, this.timelineQuery, this.timelineKind);
  }
  closeResource(): void {
    // A dismissed read must not publish into a different resource or module.
    this.resourceGeneration++; this.resourceId = ''; this.loadingRows = false;
    this.rows = []; this.schema = []; this.offset = 0; this.resourceFilter = '';
    this.editKey = ''; this.editValue = ''; this.storagePlan = undefined;
  }
  async readResource(id: string, offset: number = 0): Promise<void> {
    if (id !== this.resourceId) { this.closeResource(); }
    const generation = ++this.resourceGeneration;
    this.resourceId = id; this.offset = offset; this.loadingRows = true; this.rows = []; this.schema = [];
    try {
      const rows = await this.runtime.storage.read(id, { offset: offset, limit: 50, filter: this.resourceFilter });
      const schema = await this.runtime.storage.schema(id);
      if (generation === this.resourceGeneration && this.opened) { this.rows = rows; this.schema = schema; }
    } finally { if (generation === this.resourceGeneration) { this.loadingRows = false; } }
  }
  async mutateStorage(operation: StorageOperation): Promise<void> {
    const plan = await this.runtime.storage.prepare(this.resourceId, operation, this.editKey, this.editValue, this.backup);
    this.storagePlan = plan;
    if (!await this.confirm('确认存储操作', plan.operation + '\n目标：' + plan.resourceId + '\n范围：' +
      plan.scope + '\n键：' + (plan.key || '整个注册资源') + '\n备份：' + (plan.backup ? '先生成脱敏快照' : '不备份'))) {
      this.storagePlan = undefined; return;
    }
    const result = await this.runtime.storage.execute(plan.id, true, async (backup: string) => {
      this.exportPath = await this.runtime.exporter.writeText('backup', backup);
    });
    this.storagePlan = undefined; this.backupText = result.backup;
    this.notify('操作完成' + (result.backup ? '；脱敏备份可另存，不含已移除的敏感值' : ''));
    if (operation === 'delete-resource') { this.closeResource(); return; }
    await this.readResource(result.resourceId);
  }
  private resetRequestScroll(): void {
    if (this.opened && this.module === 'network') {
      this.scroller('ohmate.network').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
    }
  }
  showRequest(record: NetworkRecord): void {
    this.resetRequestScroll(); this.selectedRequest = record;
  }
  showCrash(record: CrashCase | undefined): void {
    if (this.opened && this.module === 'timeline') {
      this.scroller('ohmate.timeline').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
    }
    this.crashDetail = record;
  }
  draft(record?: NetworkRecord): void {
    this.resetRequestScroll();
    this.selectedRequest = record; this.requestEditor = true;
    this.adapter = record?.request.adapterId ?? this.runtime.network.adapterIds()[0] ?? '';
    this.interfaceId = record?.request.interfaceId ?? '';
    this.requestUrl = record?.request.url ?? '';
    this.requestMethod = record?.request.method ?? 'GET';
    this.requestBody = record?.request.body.includes('[redacted]') ? '' : record?.request.body ?? '';
    this.requestHeaders = record?.request.headers.filter((entry: HeaderEntry) => !entry.value.includes('[redacted]'))
      .map((entry: HeaderEntry) => entry.key + ': ' + entry.value).join('\n') ?? '';
  }
  async send(): Promise<void> {
    const request: NetworkRequest = { adapterId: this.adapter, interfaceId: this.interfaceId, url: this.requestUrl,
      method: this.requestMethod.toUpperCase(), body: this.requestBody, headers: parseRequestHeaders(this.requestHeaders),
      traceId: 'panel-' + Date.now() };
    if (request.url.includes('[redacted]') || request.body.includes('[redacted]')) { throw new Error('请替换脱敏占位值'); }
    if (!await this.confirm('发送请求', request.method + ' ' + redact(request.url) +
      '\n当前环境：' + this.config.environment + '\n请求通过已注册客户端发送，可能改变服务端数据。')) { return; }
    const result = this.selectedRequest ?
      await this.runtime.network.replay(this.selectedRequest.id, request, true) : await this.runtime.network.request(request);
    this.resetRequestScroll();
    this.requestEditor = false; this.selectedRequest = result;
    this.requestHeaders = ''; this.requestBody = '';
  }
  async showPlugin(id: string): Promise<void> {
    this.closePlugin();
    await this.pluginOperation;
    const generation = this.generation;
    const text = await this.runtime.plugins.open(id);
    if (!this.opened || generation !== this.generation) { await this.runtime.plugins.close(id); return; }
    this.activePlugin = id; this.selectedPlugin = id; this.pluginContent = text;
  }
  private closePlugin(): void {
    const id = this.activePlugin;
    this.activePlugin = ''; this.selectedPlugin = ''; this.pluginContent = '';
    if (id) {
      this.pluginOperation = this.pluginOperation.then(() => this.runtime.plugins.close(id))
        .catch((error: Error) => this.runtime.report(error));
    }
  }
  async exportIssue(raw: boolean = false, crashId: string = ''): Promise<void> {
    if (raw && !await this.confirm('导出原始 Heap', '原始 Heap 可能包含业务数据和凭证，无法保证脱敏。仅在明确授权的本地分析中使用。')) { return; }
    await this.runtime.journal.flush();
    this.exportPath = await this.runtime.exporter.create(this.runtime.journal, this.runtime.events, this.runtime.network,
      this.runtime.performance, this.runtime.faults, this.runtime.infoSnapshot, raw, raw, crashId);
    this.notify('问题包已生成，可点页头“另存”保存');
  }
  async exportText(kind: string): Promise<void> {
    const text = kind === 'logs' ? this.runtime.events.exportLogs() : kind === 'network' ? this.runtime.network.exportHar() :
      kind === 'backup' ? this.backupText : this.runtime.info.template(this.runtime.infoSnapshot);
    this.exportPath = await this.runtime.exporter.writeText(kind, text);
    this.notify('文件已生成，可点页头“另存”保存');
  }
  async saveExport(): Promise<void> {
    const saved: boolean = await this.files.save(this.exportPath);
    if (saved) { this.exportPath = ''; }
    this.notify(saved ? '已保存到选定位置' : '已取消保存');
  }
  async saveRawHeap(capture: CaptureRecord): Promise<void> {
    if (!capture.raw || capture.error || capture.format !== 'heapsnapshot' ||
      !this.runtime.performance.snapshots().some((item: CaptureRecord) =>
        item.timestamp === capture.timestamp && item.path === capture.path && item.raw && !item.error)) {
      throw new Error('HEAP_CAPTURE_UNAVAILABLE');
    }
    if (!await this.confirm('另存原始 Heap', '原始 Heap 可能含业务值和凭证，无法保证脱敏。仅供明确授权的本地分析；请选择保存位置。')) { return; }
    this.notify(await this.files.saveRawHeap(capture.path, this.runtime.identity.module, true) ?
      '原始 Heap 已保存，可在 Profiler 中打开' : '已取消保存原始 Heap');
  }
  async importIssue(): Promise<void> {
    const generation = this.generation;
    const bytes = await this.files.readIssue();
    if (!bytes || generation !== this.generation || !this.opened) { return; }
    const value = await this.runtime.exporter.open(bytes);
    if (generation !== this.generation || !this.opened) { return; }
    this.replay = value; this.detail = undefined; this.notify('已校验：只读回放');
  }
  inspect(): void { this.tree = this.runtime.inspector(this.windowId).snapshot(); }
}
