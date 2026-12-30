import { ComponentContent, FrameCallback, UIContext } from '@kit.ArkUI';
import { accessibility } from '@kit.AccessibilityKit';
import { common } from '@kit.AbilityKit';
import { image } from '@kit.ImageKit';
import { i18n } from '@kit.LocalizationKit';
import { DebugRuntime } from './DebugRuntime';
import { PanelFiles } from './PanelFiles';
import { ComponentRecord, ComponentTree } from './ComponentInspector';
import { ComponentProjection, sameComponent } from './ComponentProjection';
import { ImportedIssue } from './IssueArchive';
import { PerformanceSample, CaptureRecord, TimingRecord } from './Performance';
import { MetricWindow, projectMetric } from './MetricWindow';
import { CrashCase } from './PlatformDiagnostics';
import { SessionRecord } from './SessionJournal';
import { WebDescriptor } from './WebDebug';
import { InfoField, RuntimeInfo, RuntimeInfoSnapshot } from './RuntimeInfo';
import { DesignProbe, DesignSnapshot } from './DesignProbe';
import { EVENT_TRACE_ID_LIMIT, redact } from './EventStore';
import { parseRequestHeaders, filterTimeline, PanelListRow, panelListRows } from './PanelLogic';
import { MockRule } from './MockRules';
import { ExtensionDescriptor } from './PanelExtensions';
import {
  ConfigSnapshot, ConfigEntry, ConfigValue, EnvironmentDefinition, FlagDefinition, RuntimeEvent, BufferStats, NetworkRecord, NetworkCondition, MockDefinition,
  StorageDescriptor, StorageRow, StoragePlan, HeaderEntry, WebPageInfo,
  StorageOperation, StateSample, PluginDescriptor, NetworkRequest, errorText
} from './RuntimeTypes';

export interface PanelModule {
  id: string; title: string; titleEn: string; subtitle: string; subtitleEn: string; symbol: Resource
}
export const PANEL_MODULES: PanelModule[] = [
  { id: 'overview', title: '设备与应用', titleEn: 'Device and app', subtitle: '查看当前设备和应用版本',
    subtitleEn: 'Inspect this device and app build', symbol: $r('sys.symbol.info_circle') },
  { id: 'environment', title: '环境与配置', titleEn: 'Environment and settings', subtitle: '切换环境、开关和显示设置',
    subtitleEn: 'Switch environment, flags and appearance', symbol: $r('sys.symbol.gearshape') },
  { id: 'design', title: '设计核验', titleEn: 'Design checks', subtitle: '窗口、断点、安全区与字体证据',
    subtitleEn: 'Window, breakpoints, safe areas and text', symbol: $r('sys.symbol.info_circle') },
  { id: 'network', title: '网络与模拟', titleEn: 'Network and mocks', subtitle: '查看请求、模拟返回；需宿主网络适配器',
    subtitleEn: 'Inspect and mock requests via a host adapter', symbol: $r('sys.symbol.ohos_wifi') },
  { id: 'data', title: '数据与状态', titleEn: 'Data and state', subtitle: '查看页面数据和组件结构；需宿主登记',
    subtitleEn: 'Inspect registered page data and components', symbol: $r('sys.symbol.square_stack_3d') },
  { id: 'logs', title: '日志', titleEn: 'Logs', subtitle: '按级别筛选运行日志',
    subtitleEn: 'Filter runtime logs by level', symbol: $r('sys.symbol.doc_text') },
  { id: 'performance', title: '性能与内存', titleEn: 'Performance and memory', subtitle: '查看 FPS、卡顿和内存',
    subtitleEn: 'Inspect FPS, stalls and memory', symbol: $r('sys.symbol.waveform_path_circle') },
  { id: 'web', title: 'Web 调试', titleEn: 'Web debugging', subtitle: '调试已授权的 Web 页面；需宿主注入',
    subtitleEn: 'Debug web pages authorized by the host', symbol: $r('sys.symbol.globe_badge_message') },
  { id: 'timeline', title: '轨迹与问题', titleEn: 'Timeline and issues', subtitle: '回看事件和崩溃',
    subtitleEn: 'Review events and crashes', symbol: $r('sys.symbol.clock') },
  { id: 'storage', title: '存储管理', titleEn: 'Storage', subtitle: '查看和清理本地存储',
    subtitleEn: 'Inspect and clear local storage', symbol: $r('sys.symbol.trash') },
  { id: 'plugins', title: '扩展模块', titleEn: 'Extensions', subtitle: '管理调试插件；需宿主注册',
    subtitleEn: 'Manage debugger extensions registered by the host', symbol: $r('sys.symbol.puzzle') }
];

class PanelFrame extends FrameCallback {
  private action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_timestamp: number): void { this.action(); }
}

type EvidenceKind = 'logs' | 'requests' | 'crash';
type EvidenceStatus = 'ready' | 'no-trace' | 'no-match' | 'expired' | 'har' | 'no-session' | 'no-events';
export const RELATED_PAGE_SIZE: number = 100;
const CRASH_LOOKBACK_MS: number = 120000;
const UNSAFE_TRACE: RegExp = new RegExp('\\s|[\\u0000-\\u001f\\u007f]|\\[(redacted|email|phone)\\]', 'i');

class RelatedEvidence {
  kind: EvidenceKind;
  status: EvidenceStatus = 'no-match';
  events: RuntimeEvent[] = [];
  requests: NetworkRecord[] = [];
  firstTimestamp: number = 0;
  lastTimestamp: number = 0;
  flushedAt: number = 0;
  windowMs: number = 0;
  previous: boolean = false;

  constructor(kind: EvidenceKind) { this.kind = kind; }
}

function safeTrace(trace: string): boolean {
  // A value exactly at the storage cap is indistinguishable from a clipped value.
  return trace.length > 0 && trace.length < EVENT_TRACE_ID_LIMIT && !UNSAFE_TRACE.test(trace) && redact(trace) === trace;
}

function crashIdentityMatches(record: SessionRecord, crash: CrashCase, end: number): boolean {
  const identity = record.identity;
  return identity.session === crash.session && identity.bundle === crash.bundle && identity.build === crash.build &&
    crash.timestamp >= identity.startedAt && crash.timestamp <= end;
}

@ObservedV2
export class DebugPanelModel {
  readonly runtime: DebugRuntime;
  readonly windowId: string;
  readonly paths: NavPathStack = new NavPathStack();
  private files: PanelFiles;
  private ui: UIContext;
  private context: common.UIAbilityContext;
  private unsubscribe: (() => void) | undefined;
  private generation: number = 0;
  private refreshQueued: boolean = false;
  private resourceGeneration: number = 0;
  private activePlugin: string = '';
  private pluginOperation: Promise<void> = Promise.resolve();
  private scrollers: Map<string, Scroller> = new Map();
  private focusGeneration: number = 0;
  private disposed: boolean = false;
  private designLoading: boolean = false;
  private designProbe: DesignProbe = new DesignProbe();
  private logsRevision: number = -1;
  private timelineRevision: number = -1;
  private networkRevision: number = -1;
  private faultsRevision: number = -1;
  private relatedTimelineRevision: number = -1;
  private relatedNetworkRevision: number = -1;
  @Trace opened: boolean = false;
  @Trace mounted: boolean = false;
  @Trace module: string = '';
  @Trace busy: boolean = false;
  @Trace message: string = '';
  @Trace error: string = '';
  @Trace config: ConfigSnapshot = new ConfigSnapshot();
  @Trace stats: BufferStats = new BufferStats();
  @Trace journalFlushedAt: number = 0;
  @Trace journalOverwritten: number = 0;
  @Trace journalError: string = '';
  @Trace logs: RuntimeEvent[] = [];
  @Trace events: RuntimeEvent[] = [];
  @Trace requests: NetworkRecord[] = [];
  @Trace samples: PerformanceSample[] = [];
  @Trace captures: CaptureRecord[] = [];
  @Trace timings: TimingRecord[] = [];
  @Trace timingOffset: number = 0;
  @Trace resources: StorageDescriptor[] = [];
  @Trace rows: StorageRow[] = [];
  @Trace schema: StorageRow[] = [];
  @Trace states: StateSample[] = [];
  @Trace tree: ComponentTree = new ComponentTree();
  private indexedTree?: ComponentTree;
  private projection: ComponentProjection = new ComponentProjection([]);
  private inspected: boolean = false;
  private detailSheet?: ComponentContent<DebugPanelModel>;
  private detailSheetClosing: boolean = false;
  private highlightAfterDismiss?: ComponentRecord;
  @Trace webs: WebDescriptor[] = [];
  @Trace plugins: PluginDescriptor[] = [];
  @Trace pluginCount: number = 0;
  @Trace crashes: CrashCase[] = [];
  @Trace crashDetail: CrashCase | undefined = undefined;
  @Trace related: RelatedEvidence | undefined = undefined;
  @Trace relatedPage: number = 0;
  @Trace relatedDetailId: string = '';
  @Trace info: RuntimeInfoSnapshot = new RuntimeInfoSnapshot();
  private baseInfo?: RuntimeInfoSnapshot;
  private windowInfo?: InfoField;
  setWindowDisplay(id: number | undefined): void {
    const next = RuntimeInfo.windowField(id);
    if (this.windowInfo?.value === next.value) { return; }
    this.windowInfo = next;
    this.updateWindowInfo();
  }
  private updateWindowInfo(): void {
    const base = this.runtime.infoSnapshot;
    this.baseInfo = base;
    if (!this.windowInfo) { this.info = base; return; }
    const info = new RuntimeInfoSnapshot();
    info.timestamp = base.timestamp; info.missing = base.missing;
    info.fields = base.fields.concat([this.windowInfo]);
    this.info = info;
  }
  @Trace fontScale: number = 1;
  @Trace touchTarget: number = 48;
  @Trace systemLanguage: string = '';
  @Computed
  get infoRows(): PanelListRow<InfoField>[] {
    return panelListRows(this.info.fields, (f: InfoField) => f.source.length + ':' + f.source + f.label);
  }
  @Computed
  get storageRows(): PanelListRow<StorageRow>[] {
    const resource = this.resourceId;
    return panelListRows(this.rows, (r: StorageRow) => resource.length + ':' + resource + r.key);
  }
  @Trace design: DesignSnapshot = new DesignSnapshot();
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
  @Computed
  get metricWindow(): MetricWindow { return projectMetric(this.samples, this.chartMetric, this.chartWindow); }
  @Trace exportPath: string = '';
  @Trace logPage: number = 0;
  @Trace timelinePage: number = 0;
  @Trace captureDetail: CaptureRecord | undefined = undefined;
  @Trace bufferCount: string = '1000';
  @Trace bufferBytes: string = '1048576';
  @Trace captureThreshold: string = '0';
  @Trace presentationScope: string = '';
  // 扩展面板
  @Trace extensionList: ExtensionDescriptor[] = [];
  @Trace extensionId: string = '';
  // 轨迹/问题页
  @Trace timelineTab: string = 'trace';
  // 网络页分段与 Mock 规则
  @Trace networkTab: string = 'requests';
  @Trace networkCondition: NetworkCondition = 'normal';
  @Trace mockRules: MockRule[] = [];
  @Trace mockSearch: string = '';
  @Trace mockEditorOpen: boolean = false;
  @Trace mockRuleId: string = '';
  @Trace mockRuleName: string = '';
  @Trace mockRulePriority: string = '0';
  @Trace mockRuleEnabled: boolean = true;
  @Trace mockRuleInterface: string = '';
  @Trace mockRuleMethod: string = '';
  @Trace mockRuleUrl: string = '';
  @Trace mockRuleQuery: string = '';
  @Trace mockRuleBody: string = '';
  @Trace mockRuleStatus: string = '200';
  @Trace mockRuleHeaders: string = '';
  @Trace mockRuleResponseBody: string = '{}';
  @Trace mockRuleDelay: string = '0';
  @Trace mockRuleError: string = '';
  @Trace mockRuleMaxHits: string = '';
  @Trace mockRuleFallback: string = '';
  // 环境配置编辑
  @Trace envEditorOpen: boolean = false;
  @Trace envEditEnvironment: string = '';
  @Trace envEditKey: string = '';
  @Trace envEditValue: string = '';
  // 组件结构
  @Trace componentProfile: string = 'fast';
  @Trace componentQuery: string = '';
  @Trace componentOnlyVisible: boolean = false;
  @Trace componentExpanded: number[] = [];
  @Trace componentDetail: ComponentRecord | undefined = undefined;
  @Trace componentDetailTab: string = 'attrs';
  @Trace componentWatched: number[] = [];
  // 性能与内存
  @Trace perfTab: string = 'events';
  @Trace memoryTab: string = 'composition';
  @Trace perfHeavyMetrics: boolean = true;
  @Trace perfGcMetrics: boolean = true;
  @Trace perfGraphicsMetrics: boolean = true;
  @Trace perfBatteryMetrics: boolean = true;
  // Web 详情
  @Trace webId: string = '';
  @Trace webTab: string = 'overview';
  @Trace webInfo: WebPageInfo = new WebPageInfo();
  @Trace webDom: StorageRow[] = [];
  @Trace webStorage: StorageRow[] = [];
  @Trace webCookies: HeaderEntry[] = [];
  @Trace webEvalScript: string = '';
  @Trace webEvalResult: string = '';
  @Trace webSnapshot: image.PixelMap | undefined = undefined;

  constructor(runtime: DebugRuntime, ui: UIContext, context: common.UIAbilityContext, windowId: string) {
    this.runtime = runtime; this.ui = ui; this.context = context; this.files = new PanelFiles(context); this.windowId = windowId;
    this.config = runtime.configuration.getCurrentConfig();
    this.updatePresentation(context.config?.fontSizeScale);
    this.module = this.config.panel === 'overview' ? '' : this.config.panel;
    if (this.module) { this.paths.pushPath({ name: 'quallens.' + this.module }); }
  }
  scroller(id: string): Scroller {
    let value = this.scrollers.get(id);
    if (!value) { value = new Scroller(); this.scrollers.set(id, value); }
    return value;
  }
  prepareFieldFocus(id: string): void {
    if (!this.opened || this.disposed || id.length === 0) { return; }
    const generation: number = ++this.focusGeneration;
    const page: string = this.module ? 'quallens.' + this.module : 'home';
    this.ui.postFrameCallback(new PanelFrame(() => {
      if (!this.focusCurrent(generation)) { return; }
      const field = this.ui.getFrameNodeById(id);
      const viewport = this.ui.getFrameNodeById('quallens.scroll.' + page);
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
    const generation: number = this.generation;
    this.unsubscribe = this.runtime.subscribe(() => {
      if (!this.opened || generation !== this.generation || this.refreshQueued) { return; }
      this.refreshQueued = true;
      this.ui.runScopedTask(() => {
        if (!this.opened || generation !== this.generation) { return; }
        this.ui.postFrameCallback(new PanelFrame(() => {
          if (!this.opened || generation !== this.generation) { return; }
          this.refreshQueued = false;
          this.refresh();
        }));
      });
    });
    this.runtime.panelOpened();
    this.refresh();
    if (this.module === 'design') {
      this.ui.postFrameCallback(new PanelFrame(() => {
        if (this.opened && this.module === 'design' && generation === this.generation) { this.captureDesign(); }
      }));
    }
  }
  close(): void {
    if (!this.opened) { return; }
    if (this.related) { this.closeRelated(); }
    this.closeComponentDetail();
    this.opened = false; this.generation++; this.resourceGeneration++; this.cancelFieldFocus();
    this.loadingRows = false;
    this.refreshQueued = false;
    this.designLoading = false;
    this.unsubscribe?.(); this.unsubscribe = undefined;
    this.runtime.panelClosed(); this.storagePlan = undefined;
    this.requestHeaders = ''; this.requestBody = ''; this.requestUrl = redact(this.requestUrl);
    this.mockEditorOpen = false; this.envEditorOpen = false;
    this.closeWeb();
    this.closePlugin();
  }
  dispose(): void { this.close(); this.disposed = true; this.cancelFieldFocus(); this.scrollers.clear(); }
  navigate(id: string): void {
    const isExtension: boolean = id.startsWith('ext:') &&
      this.extensionList.some((item: ExtensionDescriptor) => 'ext:' + item.id === id);
    if (this.busy || (!isExtension && !PANEL_MODULES.some((item: PanelModule) => item.id === id))) { return; }
    this.cancelFieldFocus();
    if (this.related) { this.closeRelated(); }
    this.closePlugin(); this.module = id; this.message = ''; this.error = ''; this.detail = undefined; this.crashDetail = undefined;
    this.requestEditor = false; this.selectedRequest = undefined; this.captureDetail = undefined;
    this.requestHeaders = ''; this.requestBody = ''; this.closeResource();
    this.mockEditorOpen = false; this.envEditorOpen = false; this.closeWeb(); this.extensionId = isExtension ? id.slice(4) : '';
    this.paths.clear(); this.paths.pushPath({ name: 'quallens.' + id });
    this.refresh();
    this.run(async () => { await this.runtime.configuration.setPanel(id); });
    if (id === 'design') { this.captureDesign(); }
  }
  back(): boolean {
    if (!this.opened) { return false; }
    this.cancelFieldFocus();
    if (this.related) {
      if (this.relatedDetailId) { this.relatedDetailId = ''; }
      else { this.closeRelated(); }
      return true;
    }
    if (this.mockEditorOpen) { this.mockEditorOpen = false; return true; }
    if (this.envEditorOpen) { this.envEditorOpen = false; return true; }
    if (this.requestEditor) { this.requestEditor = false; return true; }
    if (this.selectedRequest) { this.selectedRequest = undefined; return true; }
    if (this.detail) {
      this.detail = undefined;
      if (this.module === 'timeline') { this.timelineTab = 'trace'; }
      return true;
    }
    if (this.crashDetail) { this.showCrash(undefined); this.timelineTab = 'crash'; return true; }
    if (this.componentDetail) { this.closeComponentDetail(); return true; }
    if (this.webId) { this.closeWeb(); return true; }
    if (this.module === 'timeline' && this.timelineTab === 'crash') { this.timelineTab = 'trace'; return true; }
    if (this.captureDetail) { this.captureDetail = undefined; return true; }
    if (this.resourceId) { this.closeResource(); return true; }
    if (this.selectedPlugin) { this.closePlugin(); return true; }
    if (this.module) {
      this.module = '';
      this.extensionId = '';
      this.paths.clear();
      this.refresh();
      return true;
    }
    this.close(); return true;
  }
  run(work: () => Promise<void>): void {
    if (this.busy || this.disposed) { return; }
    this.busy = true; this.error = ''; this.message = '';
    const generation = this.generation;
    work().catch((error: Error) => {
      if (generation === this.generation) { this.notifyError(this.networkActionError(redact(errorText(error)))); }
      this.runtime.report(error);
    }).finally(() => {
      // 先刷新数据再释放 busy，确保开关等受控组件对齐到新状态而不是旧快照。
      if (generation === this.generation && this.opened) { this.refresh(); }
      this.busy = false;
    });
  }
  label(chinese: string, english: string): string {
    return this.isEnglish() ? english : chinese;
  }
  updatePresentation(scale?: number): void {
    if (scale !== undefined && Number.isFinite(scale) && scale > 0) { this.fontScale = scale; }
    // 应用配置可能仍带有宿主显式语言，不能用它推断系统语言。
    if (this.config.language === 'system') { this.systemLanguage = i18n.System.getSystemLanguage(); }
  }
  isEnglish(): boolean {
    if (this.config.language !== 'system') { return this.config.language === 'en'; }
    return /^en(?:[-_]|$)/i.test(this.systemLanguage);
  }
  private networkActionError(message: string): string {
    switch (message) {
      case 'COMPONENT_STALE':
      case 'WINDOW_MISSING':
        return this.label('组件已变化或不可用，请重新读取组件树。', 'The component changed. Read the component tree again.');
      case 'MOCK_RULE_FILE_FORMAT': return this.label('模拟规则文件格式错误。', 'The mock rules file is not valid.');
      case 'MOCK_RULE_FILE_LIMIT': return this.label('模拟规则文件超出大小或条数限制。', 'The mock rules file exceeds the size or rule limit.');
      case 'MOCK_RULE_INVALID': return this.label('模拟规则无效，请检查输入。', 'Check the fields in the mock rule.');
      case 'MOCK_RULE_LIMIT': return this.label('已达到规则数量上限。', 'The mock rule limit has been reached.');
      case 'MOCK_RULE_MISSING': return this.label('模拟规则已不存在。', 'This mock rule no longer exists.');
      case 'MOCK_HOST_RULE_READONLY': return this.label('宿主规则只读。', 'Host rules are read-only.');
      case 'MOCK_SCENARIO': return this.label('该旧场景不可用。', 'This legacy scenario is unavailable.');
      case 'HAR_FORMAT': return this.label('HAR 文件格式错误。', 'The HAR file is not valid.');
      case 'HAR_LIMIT':
      case 'HAR 大小须为2B–8MiB': return this.label('HAR 大小须为 2 B–8 MiB。', 'A HAR file must be 2 B–8 MiB.');
      case 'HAR 读取不完整': return this.label('HAR 读取不完整。', 'The HAR file could not be read in full.');
      case '文件大小须为2B–256KiB': return this.label('规则文件大小须为 2 B–256 KiB。', 'A rules file must be 2 B–256 KiB.');
      case '文件读取不完整': return this.label('规则文件读取不完整。', 'The rules file could not be read in full.');
      case 'NETWORK_ADAPTER_MISSING': return this.label('请求没有已注册的网络适配器。', 'No registered adapter can send this request.');
      case 'NETWORK_ORIGIN_DENIED': return this.label('目标地址不在宿主允许范围内。', 'The host does not allow this destination.');
      case 'NETWORK_REQUEST_INVALID': return this.label('请求格式无效，请检查输入。', 'Check the request fields.');
      case 'NETWORK_OFFLINE': return this.label('当前模拟为断网。', 'The simulated network is offline.');
      case 'REPLAY_RECORD_MISSING': return this.label('这条请求已不在记录中。', 'This request is no longer in the log.');
      default: return message;
    }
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
    const safeMessage = redact(message);
    this.error = safeMessage; this.message = '';
    if (!safeMessage) { return; }
    const text: string = this.label('操作未完成：', 'Action failed: ') + safeMessage;
    const brief = text.length > 200 ? text.slice(0, 200) + '…' : text;
    const generation = this.generation;
    try {
      if (accessibility.isScreenReaderOpenSync()) {
        const event: accessibility.EventInfo = {
          type: 'announceForAccessibilityNotInterrupt',
          bundleName: this.runtime.identity.bundle,
          triggerAction: 'common',
          textAnnouncedForAccessibility: brief
        };
        accessibility.sendAccessibilityEvent(event).catch(() => {
          if (generation === this.generation && this.error === safeMessage) { this.showErrorToast(brief); }
        });
        return;
      }
    } catch (_) { /* 不支持读屏查询或事件发送时，仍提供系统提示。 */ }
    this.showErrorToast(brief);
  }
  private showErrorToast(text: string): void {
    try {
      this.ui.getPromptAction().showToast({ message: text, duration: 2500 });
    } catch (_) { /* 同上。 */ }
  }
  setNetworkCondition(condition: NetworkCondition): void {
    this.run(async () => {
      this.runtime.network.setCondition(condition);
      this.networkCondition = condition;
      this.notify(this.label('网络条件：', 'Network condition: ') + this.networkConditionLabel(condition));
    });
  }
  networkConditionLabel(condition: NetworkCondition): string {
    if (condition === 'slow') { return this.label('慢速', 'Slow'); }
    if (condition === 'offline') { return this.label('断网', 'Offline'); }
    return this.label('正常', 'Normal');
  }
  selectLegacyScenario(value: string): void {
    this.run(async () => {
      const divider = value.indexOf(':');
      this.runtime.network.selectScenario(value.slice(0, divider), value.slice(divider + 1));
      this.notify(this.label('已选择：', 'Selected: ') + value);
    });
  }
  /** 时间旅行需要宿主提供写回函数，并且每次执行前确认。 */
  travelState(id: string, index: number): void {
    this.run(async () => {
      const confirmed = await this.confirm(this.label('回放状态', 'Replay state'), this.label('将把历史值写回宿主，并记录一次状态更新。', 'Writes the historical value back to the host and records a state update.'));
      if (confirmed) { this.runtime.states.travel(id, index, true); }
    });
  }
  async confirm(title: string, message: string): Promise<boolean> {
    const generation = this.generation;
    const answer = await this.ui.getPromptAction().showDialog({
      title: title, message: message,
      buttons: [{ text: this.label('取消', 'Cancel'), color: $r('sys.color.font_secondary') },
        { text: this.label('确认', 'Confirm'), color: $r('sys.color.font_emphasize') }]
    });
    return answer.index === 1 && generation === this.generation && this.opened && !this.disposed;
  }
  refresh(): void {
    if (!this.opened || this.disposed) { return; }
    const previousLanguage = this.config.language;
    this.config = this.runtime.configuration.getCurrentConfig();
    if (previousLanguage !== 'system' && this.config.language === 'system') { this.updatePresentation(); }
    const page = this.module;
    if (!page || page === 'logs') { this.stats = this.runtime.events.stats(); }
    if (page === 'timeline') {
      this.journalFlushedAt = this.runtime.journal.lastFlushedAt;
      this.journalOverwritten = this.runtime.journal.lastOverwritten;
      this.journalError = this.runtime.journal.lastError;
    }
    this.refreshEvidence();
    if (page === 'performance') {
      this.samples = this.runtime.performance.samples();
      this.captures = this.runtime.performance.snapshots();
      this.timings = this.runtime.performance.timings();
      this.timingOffset = this.runtime.performance.timingOffset;
    }
    if (page === 'storage' || page === 'data') { this.resources = this.runtime.storage.list(); }
    if (page === 'data') { this.states = this.runtime.states.list(); }
    if (page === 'web') { this.webs = this.runtime.web.list(); }
    if (!page) { this.pluginCount = this.runtime.plugins.count; }
    if (!page || page.startsWith('ext:')) { this.extensionList = this.runtime.extensions.list(); }
    if (page === 'network') {
      this.mockRules = this.runtime.network.listMockRules();
      this.networkCondition = this.runtime.network.currentCondition();
    }
    if (page === 'plugins') {
      this.plugins = this.runtime.plugins.list();
      if (this.activePlugin && !this.plugins.some((plugin: PluginDescriptor) => plugin.id === this.activePlugin)) {
        // Unregister already released it. Discard only the stale presentation.
        this.activePlugin = '';
        this.selectedPlugin = '';
        this.pluginContent = '';
      }
    }
    if (this.baseInfo !== this.runtime.infoSnapshot) { this.updateWindowInfo(); }
  }
  private refreshEvidence(): void {
    const page = this.module;
    const related = this.related?.kind;
    const linked = related === 'logs' || related === 'requests';
    const stream = page === 'performance' || page === 'timeline' || page === 'web' || linked;
    const requests = page === 'performance' || page === 'network' || page === 'web';
    const eventsRevision = stream || page === 'logs' ? this.runtime.events.snapshotRevision() : -1;
    const networkRevision = requests || linked ? this.runtime.network.snapshotRevision() : -1;
    if (page === 'logs' && !this.paused && eventsRevision !== this.logsRevision) { this.refreshLogs(); }
    if (stream && eventsRevision !== this.timelineRevision) {
      this.events = this.runtime.events.timeline();
      this.timelineRevision = eventsRevision;
    }
    if (requests && networkRevision !== this.networkRevision) { this.refreshNetwork(); }
    if (page === 'timeline') {
      const revision = this.runtime.faults.snapshotRevision();
      if (revision !== this.faultsRevision) {
        this.crashes = this.runtime.faults.list().sort((a: CrashCase, b: CrashCase): number =>
          b.timestamp - a.timestamp);
        this.faultsRevision = revision;
      }
    }
    if ((related === 'logs' || related === 'requests') &&
      (eventsRevision !== this.relatedTimelineRevision || networkRevision !== this.relatedNetworkRevision)) {
      this.updateRelatedTrace(related, this.events);
      this.relatedTimelineRevision = eventsRevision;
      this.relatedNetworkRevision = networkRevision;
    }
  }
  captureDesign(): void {
    if (this.designLoading || !this.opened || this.disposed) { return; }
    const generation: number = this.generation;
    this.designLoading = true;
    let tree: ComponentTree | undefined;
    try { tree = this.runtime.inspector(this.windowId).snapshot('fast'); } catch (_) { tree = undefined; }
    this.designProbe.capture(this.context, this.ui, tree).then((snapshot: DesignSnapshot) => {
      if (this.opened && generation === this.generation) { this.design = snapshot; }
    }).catch((error: Error) => {
      if (this.opened && generation === this.generation) {
        this.notifyError(this.label('设计证据采集失败：', 'Could not collect design evidence: ') + errorText(error));
      }
    }).finally(() => {
      if (generation === this.generation) { this.designLoading = false; }
    });
  }
  refreshLogs(): void {
    const revision = this.runtime.events.snapshotRevision();
    this.logs = this.runtime.events.logs({ query: this.logQuery, level: this.logLevel,
      module: this.logModule, traceId: this.traceId });
    this.logsRevision = revision;
  }
  refreshNetwork(): void {
    const revision = this.runtime.network.snapshotRevision();
    this.requests = this.runtime.network.records({ query: this.networkQuery, domain: this.domain,
      path: this.requestPath, status: this.status.trim() ? Number(this.status) : undefined });
    this.networkRevision = revision;
  }
  mocks(): MockDefinition[] { return this.runtime.network.listMockDefinitions(); }
  mockRuleList(): MockRule[] {
    const term = this.mockSearch.trim().toLowerCase();
    return this.mockRules.filter((rule: MockRule) => !term ||
      (rule.name + ' ' + rule.id + ' ' + (rule.match.interfaceId ?? '') + ' ' +
        (rule.match.urlPattern ?? '')).toLowerCase().includes(term));
  }
  mockRuleSummary(rule: MockRule): string {
    const method = rule.match.method || 'ANY';
    const target = rule.match.urlPattern ||
      (rule.match.interfaceId ? 'interface=' + rule.match.interfaceId : this.label('全部请求', 'All requests'));
    return method + ' ' + target + ' · ' + rule.response.status +
      (rule.response.delayMs ? ' · ' + rule.response.delayMs + 'ms' : '') +
      this.label(' · 命中 ', ' · Hits ') + rule.hits + (rule.maxHits ? '/' + rule.maxHits : '');
  }
  openMockRule(rule?: MockRule): void {
    this.error = '';
    if (rule) {
      this.mockRuleId = rule.id; this.mockRuleName = rule.name;
      this.mockRulePriority = String(rule.priority); this.mockRuleEnabled = rule.enabled;
      this.mockRuleInterface = rule.match.interfaceId ?? ''; this.mockRuleMethod = rule.match.method ?? '';
      this.mockRuleUrl = rule.match.urlPattern ?? ''; this.mockRuleQuery = rule.match.queryContains ?? '';
      this.mockRuleBody = rule.match.bodyContains ?? '';
      this.mockRuleStatus = String(rule.response.status);
      this.mockRuleHeaders = rule.response.headers.map((entry: HeaderEntry) => entry.key + ': ' + entry.value).join('\n');
      this.mockRuleResponseBody = rule.response.body; this.mockRuleDelay = String(rule.response.delayMs ?? 0);
      this.mockRuleError = rule.response.error ?? ''; this.mockRuleMaxHits = rule.maxHits ? String(rule.maxHits) : '';
      this.mockRuleFallback = rule.fallbackErrors.join(',');
    } else {
      this.mockRuleId = ''; this.mockRuleName = ''; this.mockRulePriority = '0'; this.mockRuleEnabled = true;
      this.mockRuleInterface = ''; this.mockRuleMethod = ''; this.mockRuleUrl = ''; this.mockRuleQuery = '';
      this.mockRuleBody = ''; this.mockRuleStatus = '200'; this.mockRuleHeaders = '';
      this.mockRuleResponseBody = '{}'; this.mockRuleDelay = '0'; this.mockRuleError = '';
      this.mockRuleMaxHits = ''; this.mockRuleFallback = '';
    }
    this.mockEditorOpen = true;
  }
  closeMockRule(): void { this.mockEditorOpen = false; }
  saveMockRule(): void {
    this.run(async () => {
      const headers = this.mockRuleHeaders.trim() ? parseRequestHeaders(this.mockRuleHeaders, this.isEnglish()) : [];
      const rule = new MockRule();
      rule.id = this.mockRuleId || 'mock-' + Date.now();
      rule.name = this.mockRuleName.trim() || ((this.mockRuleMethod || 'ANY') + ' ' +
        (this.mockRuleUrl || this.label('全部请求', 'All requests')));
      rule.enabled = this.mockRuleEnabled;
      rule.priority = Number(this.mockRulePriority) || 0;
      rule.match = {
        interfaceId: this.mockRuleInterface.trim() || undefined,
        method: this.mockRuleMethod.trim().toUpperCase() || undefined,
        urlPattern: this.mockRuleUrl.trim() || undefined,
        queryContains: this.mockRuleQuery.trim() || undefined,
        bodyContains: this.mockRuleBody.trim() || undefined
      };
      rule.response = {
        status: Number(this.mockRuleStatus) || 200, headers: headers,
        body: this.mockRuleResponseBody,
        delayMs: Math.max(0, Math.min(10000, Number(this.mockRuleDelay) || 0)),
        error: this.mockRuleError.trim() || undefined
      };
      rule.maxHits = this.mockRuleMaxHits.trim() ? Number(this.mockRuleMaxHits) : undefined;
      rule.fallbackErrors = this.mockRuleFallback.split(',').map((value: string) => value.trim())
        .filter((value: string) => value.length > 0).slice(0, 16);
      rule.source = 'panel';
      this.runtime.network.upsertMockRule(rule);
      this.mockRuleId = rule.id;
      const saved = await this.flushMockRuleChanges();
      this.mockEditorOpen = false;
      this.mockRules = this.runtime.network.listMockRules();
      this.notify((saved ? this.label('已保存模拟规则：', 'Mock rule saved: ') :
        this.label('仅在当前会话应用：', 'Applied for this session only: ')) + rule.name);
    });
  }
  async flushMockRuleChanges(): Promise<boolean> {
    try {
      return await this.runtime.network.flushMockRules();
    } catch (error) {
      throw new Error(this.label('当前会话已更新，写入失败：', 'Session updated, but saving failed: ') + errorText(error as Error));
    }
  }
  removeMockRule(id?: string): void {
    this.run(async () => {
      const target = id || this.mockRuleId;
      if (!target) { throw new Error(this.label('未选择规则', 'No mock rule selected')); }
      this.runtime.network.removeMockRule(target);
      this.mockEditorOpen = false;
      this.mockRules = this.runtime.network.listMockRules();
      this.notify(await this.flushMockRuleChanges() ? this.label('已删除模拟规则', 'Mock rule deleted') :
        this.label('仅从当前会话删除规则', 'Rule deleted for this session only'));
    });
  }
  toggleMockRule(id: string, enabled: boolean): void {
    this.run(async () => {
      this.runtime.network.setMockRuleEnabled(id, enabled);
      this.mockRules = this.runtime.network.listMockRules();
      if (!await this.flushMockRuleChanges()) {
        this.notify(this.label('仅在当前会话更新规则', 'Rule updated for this session only'));
      }
    });
  }
  draftMockFromRequest(record: NetworkRecord): void {
    this.openMockRule();
    this.mockRuleName = record.request.method + ' ' + this.pathOf(record.request.url);
    this.mockRuleInterface = record.request.interfaceId;
    this.mockRuleMethod = record.request.method;
    this.mockRuleUrl = this.pathOf(record.request.url);
    this.mockRuleStatus = '200';
    this.mockRuleResponseBody = record.response.body || '{}';
  }
  async importMockRules(): Promise<void> {
    const text = await this.files.readTextFile(['JSON|.json']);
    if (text === undefined) { this.notify(this.label('已取消导入', 'Import canceled')); return; }
    const count = this.runtime.network.importMockRules(text);
    this.mockRules = this.runtime.network.listMockRules();
    const saved = await this.flushMockRuleChanges();
    this.notify(saved ? this.label('已导入 ' + count + ' 条规则', 'Imported rules: ' + count) :
      this.label('仅导入当前会话 ' + count + ' 条规则', 'Rules imported for this session only: ' + count));
  }
  async exportMockRules(): Promise<void> {
    this.exportPath = await this.runtime.exporter.writeText('mock', this.runtime.network.exportMockRules());
    this.notify(this.label('规则文件已生成，可点页头“另存”保存', 'Rules file ready. Choose Save as in the header.'));
  }
  clearPanelMockRules(): void {
    this.run(async () => {
      if (!await this.confirm(this.label('清空模拟规则', 'Clear mock rules'),
        this.label('只删除面板创建的规则；宿主注册的规则保留。', 'Only panel rules will be deleted. Host rules will be kept.'))) {
        return;
      }
      this.runtime.network.clearPanelMockRules();
      this.mockRules = this.runtime.network.listMockRules();
      this.notify(await this.flushMockRuleChanges() ? this.label('已清空面板规则，宿主规则保留',
        'Panel rules cleared. Host rules were kept.') : this.label('仅清空当前会话的面板规则',
        'Panel rules cleared for this session only.'));
    });
  }
  mockRestoreNotice(): string {
    const notice = this.runtime.network.mockRestoreNotice();
    const prefix = '规则恢复失败：';
    return notice.startsWith(prefix) ? this.label(prefix, 'Mock rules could not be restored: ') +
      this.networkActionError(notice.slice(prefix.length)) : notice;
  }
  extensionDescriptor(id: string = this.module.slice('ext:'.length)): ExtensionDescriptor | undefined {
    return this.extensionList.find((item: ExtensionDescriptor) => item.id === id);
  }
  extensionDescriptorOrEmpty(id: string): ExtensionDescriptor {
    return this.extensionDescriptor(id) ?? new ExtensionDescriptor();
  }
  currentEnvironment(): EnvironmentDefinition | undefined {
    return this.runtime.configuration.listEnvironments().find((item: EnvironmentDefinition) =>
      item.id === this.config.environment);
  }
  configSource(key: string): string {
    const environment = this.currentEnvironment();
    const override = this.config.environmentOverrides.find((item) =>
      item.environmentId === this.config.environment && item.values.some((entry: ConfigEntry) => entry.key === key));
    if (override) { return '环境覆盖'; }
    if (environment?.values.some((entry: ConfigEntry) => entry.key === key)) { return '环境'; }
    if (this.config.overrides.some((entry: ConfigEntry) => entry.key === key)) { return '全局覆盖'; }
    return '默认';
  }
  sensitiveKey(key: string): boolean {
    return /credential|access[_-]?key(?:[_-]?id)?|secret[_-]?key|client[_-]?secret|private[_-]?key|id[_-]?(?:card|number)|identity[_-]?card|passport(?:[_-]?no)?|token|secret|password|cookie|authorization|api[_-]?key/i.test(key);
  }
  openEnvEditor(environmentId: string, key: string, value: ConfigValue): void {
    if (this.sensitiveKey(key)) { this.notify(this.label('敏感配置只读，不在面板编辑', 'Sensitive settings are read-only in this panel')); return; }
    this.envEditEnvironment = environmentId; this.envEditKey = key; this.envEditValue = String(value);
    this.envEditorOpen = true;
  }
  closeEnvEditor(): void { this.envEditorOpen = false; }
  saveEnvValue(): void {
    this.run(async () => {
      const environmentId = this.envEditEnvironment, key = this.envEditKey;
      const environment = this.runtime.configuration.listEnvironments().find((item: EnvironmentDefinition) =>
        item.id === environmentId);
      if (!environment) { throw new Error(this.label('环境不存在', 'Environment does not exist')); }
      const flag = this.runtime.configuration.listFlags().find((item: FlagDefinition) => item.key === key);
      const base = environment.values.find((entry: ConfigEntry) => entry.key === key);
      const expected: ConfigValue | undefined = flag?.defaultValue ?? base?.value;
      if (expected === undefined) { throw new Error(this.label('配置项不存在', 'Setting does not exist')); }
      let parsed: ConfigValue = this.envEditValue;
      if (typeof expected === 'number') {
        const numberValue = Number(this.envEditValue);
        if (!this.envEditValue.trim() || !Number.isFinite(numberValue)) { throw new Error(this.label('请输入有效数字', 'Enter a valid number')); }
        parsed = numberValue;
      } else if (typeof expected === 'boolean') {
        if (!['true', 'false'].includes(this.envEditValue)) { throw new Error(this.label('请输入 true 或 false', 'Enter true or false')); }
        parsed = this.envEditValue === 'true';
      }
      if (!await this.confirm(this.label('保存环境配置', 'Save environment settings'), this.label('将重建调试运行时以应用新的数据源/域名。未保存的输入可能丢失。', 'This rebuilds the runtime to apply the new data source or domain. Unsaved input may be lost.'))) { return; }
      await this.runtime.configuration.setEnvironmentValue(environmentId, key, parsed);
      this.envEditorOpen = false;
      this.notify(this.label('环境配置已保存', 'Environment settings saved'));
    });
  }
  resetEnvValues(): void {
    this.run(async () => {
      if (!await this.confirm(this.label('恢复环境默认值', 'Restore environment defaults'), this.label('只清除当前环境的用户覆盖，恢复宿主注册值。', 'Clears overrides for this environment and restores the values registered by the host.'))) { return; }
      await this.runtime.configuration.resetEnvironmentValues(this.config.environment);
      this.notify(this.label('已恢复当前环境默认值', 'Defaults restored for this environment'));
    });
  }
  private pathOf(url: string): string {
    const match: RegExpMatchArray | null = url.match(/^https?:\/\/[^/]+(\/[^?#]*)?/);
    return match && match[1] ? match[1] : '/';
  }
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
    if (text === undefined) { this.notify(this.label('已取消导入', 'Import canceled')); return; }
    const count = this.runtime.network.importHar(text);
    this.refreshNetwork();
    this.notify(count ? this.label('已导入 ' + count + ' 条请求', 'Requests imported: ' + count) :
      this.label('没有可导入的有效请求', 'No valid requests to import'));
  }
  /** vConsole 控制只支持已注入页面；结果按能力探测显式回报。 */
  webConsole(id: string, action: string): void {
    this.run(async () => {
      const result = await this.runtime.web.console(id, action);
      const label = action === 'show' ? this.label('显示控制台', 'Show console') :
        action === 'hide' ? this.label('隐藏控制台', 'Hide console') : this.label('卸载注入', 'Remove injection');
      const separator = this.label('：', ': ');
      const reason: string = result.startsWith('rejected:') ? separator + result.slice(9) :
        result.startsWith('error:') ? separator + result.slice(6) : '';
      this.notify(result === 'ok' ? this.label('已' + label, label + ' completed.') :
        result === 'unavailable' ? label + this.label('失败：页面尚未注入，或页面内控制台未开启',
          ' failed: The page has no injection or its console is disabled.') :
        result === 'unsupported' ? label + this.label('失败：当前 vConsole 不支持该操作，可尝试重新注入',
          ' failed: vConsole does not support this action. Try injecting again.') :
          label + this.label('失败', ' failed') + reason);
    });
  }
  openWeb(id: string): void {
    this.closeWeb();
    this.webId = id;
    this.refreshWebInfo();
  }
  private webRevision: number = 0;
  closeWeb(): void {
    this.webRevision++;
    this.webId = ''; this.webTab = 'overview'; this.webEvalResult = '';
    this.webInfo = new WebPageInfo();
    this.webDom = []; this.webStorage = []; this.webCookies = [];
    this.releaseWebSnapshot();
  }
  private releaseWebSnapshot(): void {
    const snapshot = this.webSnapshot;
    this.webSnapshot = undefined;
    if (snapshot) { snapshot.release().catch(() => {}); }
  }
  refreshWebInfo(): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision;
    this.run(async () => {
      const value = await this.runtime.web.info(id);
      if (revision === this.webRevision) { this.webInfo = value; }
    });
  }
  loadWebDom(): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision;
    this.run(async () => {
      const value = await this.runtime.web.dom(id);
      if (revision === this.webRevision) { this.webDom = value; }
    });
  }
  loadWebStorage(kind: string): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision;
    this.run(async () => {
      const value = await this.runtime.web.storage(id, kind);
      if (revision === this.webRevision) { this.webStorage = value; }
    });
  }
  loadWebCookies(): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision;
    this.run(async () => {
      const value = await this.runtime.web.cookies(id);
      if (revision === this.webRevision) { this.webCookies = value; }
    });
  }
  evaluateWeb(): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision, script = this.webEvalScript;
    this.run(async () => {
      if (!script.trim()) { throw new Error(this.label('脚本为空', 'Enter a script')); }
      if (!await this.confirm(this.label('执行页面脚本', 'Run page script'), this.label('脚本将在已授权页面上下文执行，可能修改页面状态。仅限本地调试。', 'Runs the script on the authorized page and may change its state. For local debugging only.')) ||
        revision !== this.webRevision) { return; }
      const result = await this.runtime.web.evaluate(id, script, true);
      if (revision !== this.webRevision) { return; }
      this.webEvalResult = result;
      this.notify(this.webEvalResult.startsWith('rejected:') || this.webEvalResult.startsWith('error:') ||
        this.webEvalResult === 'unsupported' || this.webEvalResult === 'unavailable' ?
        this.label('脚本未执行：', 'Script did not run: ') + this.webEvalResult :
        this.label('脚本已执行', 'Script executed'));
    });
  }
  snapshotWeb(): void {
    if (!this.webId) { return; }
    const id = this.webId, revision = this.webRevision;
    this.run(async () => {
      if (!await this.confirm(this.label('页面快照', 'Page snapshot'), this.label('页面截图可能包含敏感信息，仅在本地调试使用。', 'The screenshot may contain sensitive information. Use it for local debugging only.')) ||
        revision !== this.webRevision) { return; }
      this.releaseWebSnapshot();
      const snapshot = await this.runtime.web.snapshot(id);
      if (!snapshot) {
        if (revision === this.webRevision) { this.notify(this.label('页面未返回可用快照', 'The page returned no usable snapshot')); }
        return;
      }
      if (revision !== this.webRevision) { await snapshot.release(); return; }
      this.webSnapshot = snapshot;
      this.notify(this.label('页面快照已生成', 'Page snapshot ready'));
    });
  }
  timeline(): RuntimeEvent[] {
    return filterTimeline(this.replay ? this.replay.session.events : this.events, this.timelineQuery, this.timelineKind);
  }
  openRelatedLogs(): void {
    if (!this.opened || this.busy || this.related || this.module !== 'network' || !this.selectedRequest) { return; }
    this.updateRelatedTrace('logs', this.runtime.events.timeline());
    this.pushRelated();
  }
  openRelatedRequests(): void {
    if (!this.opened || this.busy || this.related || this.module !== 'logs' || this.detail?.kind !== 'log') { return; }
    this.updateRelatedTrace('requests', this.runtime.events.timeline());
    this.pushRelated();
  }
  private updateRelatedTrace(kind: EvidenceKind, events: RuntimeEvent[]): void {
    const result = new RelatedEvidence(kind);
    if (kind === 'logs') {
      const request = this.selectedRequest;
      const event = events.find((item: RuntimeEvent) => item.kind === 'network' && item.relatedId === request?.id);
      if (request?.source === 'har') { result.status = 'har'; }
      else if (!event || !this.runtime.network.records().some((item: NetworkRecord) => item.id === request?.id)) {
        result.status = 'expired';
      } else if (!safeTrace(event.traceId)) { result.status = 'no-trace'; }
      else {
        result.events = events.filter((item: RuntimeEvent) => item.kind === 'log' && item.traceId === event.traceId)
          .reverse();
        if (result.events.length) { result.status = 'ready'; }
      }
    } else {
      const log = events.find((item: RuntimeEvent) => item.kind === 'log' && item.id === this.detail?.id);
      if (!log) { result.status = 'expired'; }
      else if (!safeTrace(log.traceId)) { result.status = 'no-trace'; }
      else {
        const ids = new Set<string>();
        events.forEach((item: RuntimeEvent) => {
          if (item.kind === 'network' && item.relatedId && item.traceId === log.traceId) { ids.add(item.relatedId); }
        });
        if (ids.size) {
          const records = this.runtime.network.records();
          result.requests = records.filter((item: NetworkRecord) => item.source !== 'har' && ids.has(item.id)).reverse();
          if (result.requests.length) { result.status = 'ready'; }
          else if (records.filter((item: NetworkRecord) => item.source === 'har' && ids.has(item.id)).length < ids.size) {
            result.status = 'expired';
          }
        }
      }
    }
    this.related = result;
    this.relatedPage = Math.min(this.relatedPage, Math.max(0, Math.ceil(this.relatedCount() / RELATED_PAGE_SIZE) - 1));
  }
  openCrashTrail(): void {
    const crash = this.crashDetail;
    if (!this.opened || this.busy || this.related || this.module !== 'timeline' || this.replay || !crash) { return; }
    const result = new RelatedEvidence('crash');
    result.status = 'no-session';
    if (crash.session && crash.build && crash.bundle && Number.isFinite(crash.timestamp)) {
      const current = this.runtime.journal.snapshot();
      if (crashIdentityMatches(current, crash, current.closedAt || current.flushedAt)) {
        this.fillCrashTrail(result, current, crash.timestamp, this.runtime.journal.lastFlushedAt);
      } else {
        const previous = this.runtime.journal.previous();
        if (previous && crashIdentityMatches(previous, crash, previous.closedAt || current.identity.startedAt)) {
          result.previous = true;
          this.fillCrashTrail(result, previous, crash.timestamp, previous.flushedAt);
        }
      }
    }
    this.related = result;
    this.pushRelated();
  }
  private fillCrashTrail(result: RelatedEvidence, record: SessionRecord, timestamp: number, flushedAt: number): void {
    const lower = Math.max(timestamp - CRASH_LOOKBACK_MS, record.identity.startedAt);
    result.events = record.events.filter((event: RuntimeEvent) => event.timestamp >= lower && event.timestamp < timestamp &&
      (!result.previous || event.timestamp <= flushedAt));
    result.windowMs = record.stats.windowMs;
    result.flushedAt = flushedAt;
    result.status = result.events.length ? 'ready' : 'no-events';
    if (result.events.length) {
      result.firstTimestamp = result.events[0].timestamp;
      result.lastTimestamp = result.firstTimestamp;
      result.events.forEach((event: RuntimeEvent) => {
        result.firstTimestamp = Math.min(result.firstTimestamp, event.timestamp);
        result.lastTimestamp = Math.max(result.lastTimestamp, event.timestamp);
      });
    }
  }
  private pushRelated(): void {
    this.cancelFieldFocus();
    this.relatedPage = 0; this.relatedDetailId = '';
    this.paths.pushPath({ name: 'quallens.related' });
  }
  private closeRelated(): void {
    this.related = undefined; this.relatedPage = 0; this.relatedDetailId = '';
    this.paths.pop();
  }
  relatedCount(): number {
    return this.related?.kind === 'requests' ? this.related.requests.length : this.related?.events.length ?? 0;
  }
  relatedEventRows(): RuntimeEvent[] {
    return this.related?.events.slice(this.relatedPage * RELATED_PAGE_SIZE, (this.relatedPage + 1) * RELATED_PAGE_SIZE) ?? [];
  }
  relatedRequestRows(): NetworkRecord[] {
    return this.related?.requests.slice(this.relatedPage * RELATED_PAGE_SIZE, (this.relatedPage + 1) * RELATED_PAGE_SIZE) ?? [];
  }
  relatedRequestRowCount(): number {
    return Math.min(RELATED_PAGE_SIZE, Math.max(0, (this.related?.requests.length ?? 0) - this.relatedPage * RELATED_PAGE_SIZE));
  }
  showRelatedPage(page: number): void {
    this.relatedPage = page;
    this.scroller('quallens.related').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
  }
  selectRelated(id: string): void {
    const kind = this.related?.kind;
    if (!kind) { return; }
    if (kind !== 'crash') { this.updateRelatedTrace(kind, this.runtime.events.timeline()); }
    this.scroller('quallens.related').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
    this.relatedDetailId = id;
  }
  relatedEvent(): RuntimeEvent | undefined {
    return this.related?.events.find((event: RuntimeEvent) => event.id === this.relatedDetailId);
  }
  relatedRequest(): NetworkRecord | undefined {
    return this.related?.requests.find((request: NetworkRecord) => request.id === this.relatedDetailId);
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
    const action = plan.operation === 'set' ? this.label('修改记录', 'Edit record') :
      plan.operation === 'delete' ? this.label('删除记录', 'Delete record') :
        plan.operation === 'clear' ? this.label('清空资源', 'Clear resource') : this.label('删除资源', 'Delete resource');
    const target = this.resources.find((item: StorageDescriptor) => item.id === plan.resourceId)?.label ?? plan.resourceId;
    const backupHint = plan.backup ? this.label('先生成脱敏快照', 'Create a redacted copy first') :
      this.label('不备份', 'No backup');
    if (!await this.confirm(this.label('确认存储操作', 'Confirm storage action'),
      action + this.label('\n目标：', '\nTarget: ') + target + ' (' + plan.resourceId + ')' +
      this.label('\n范围：', '\nScope: ') + plan.scope + this.label('\n键：', '\nKey: ') +
      (plan.key || this.label('整个注册资源', 'Entire registered resource')) +
      this.label('\n备份：', '\nBackup: ') + backupHint)) {
      this.storagePlan = undefined; return;
    }
    const result = await this.runtime.storage.execute(plan.id, true, async (backup: string) => {
      this.exportPath = await this.runtime.exporter.writeText('backup', backup);
    });
    this.storagePlan = undefined; this.backupText = result.backup;
    this.notify(this.label('操作完成', 'Action complete') + (result.backup ? this.label('；脱敏备份可另存，不含已移除的敏感值', '. A redacted backup can be saved separately; removed sensitive values are excluded.') : ''));
    if (operation === 'delete-resource') { this.closeResource(); return; }
    await this.readResource(result.resourceId);
  }
  private resetRequestScroll(): void {
    if (this.opened && this.module === 'network') {
      this.scroller('quallens.network').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
    }
  }
  showRequest(record: NetworkRecord): void {
    this.resetRequestScroll(); this.selectedRequest = record;
  }
  showCrash(record: CrashCase | undefined): void {
    if (this.opened && this.module === 'timeline') {
      this.scroller('quallens.timeline').scrollTo({ xOffset: 0, yOffset: 0, animation: false });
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
      method: this.requestMethod.toUpperCase(), body: this.requestBody,
      headers: parseRequestHeaders(this.requestHeaders, this.isEnglish()),
      traceId: 'panel-' + Date.now() };
    if (request.url.includes('[redacted]') || request.body.includes('[redacted]')) {
      throw new Error(this.label('请替换脱敏占位值', 'Replace the redacted placeholders'));
    }
    if (!await this.confirm(this.label('发送请求', 'Send request'), request.method + ' ' + redact(request.url) +
      this.label('\n当前环境：', '\nEnvironment: ') + this.config.environment +
      this.label('\n请求通过已注册客户端发送，可能改变服务端数据。',
        '\nThe registered client will send this request. It may change server data.'))) { return; }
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
    const preview = this.runtime.exporter.preview(this.runtime.journal, this.runtime.events, this.runtime.performance,
      this.runtime.faults, raw, crashId);
    if (!await this.confirm(this.label('导出证据清单', 'Export evidence list'), preview)) { return; }
    if (raw && !await this.confirm(this.label('导出原始 Heap', 'Export raw heap'), this.label('原始 Heap 可能包含业务数据和凭证，无法保证脱敏。仅在明确授权的本地分析中使用。', 'The raw heap may contain private or credential data and cannot be guaranteed redacted. Use only for authorized local analysis.'))) { return; }
    this.exportPath = await this.runtime.exporter.create(this.runtime.journal, this.runtime.events, this.runtime.network,
      this.runtime.performance, this.runtime.faults, this.info, raw, raw, crashId);
    this.notify(this.label('问题包已生成，可点页头“另存”保存', 'Issue bundle ready. Choose Save as in the header.'));
  }
  async exportText(kind: string): Promise<void> {
    const text = kind === 'logs' ? this.runtime.events.exportLogs() : kind === 'network' ? this.runtime.network.exportHar() :
      kind === 'mock' ? this.runtime.network.exportMockRules() :
      kind === 'performance' ? JSON.stringify({ samples: this.runtime.performance.samples(),
        timings: this.runtime.performance.timings(), captures: this.runtime.performance.snapshots() }) :
      kind === 'backup' ? this.backupText : this.runtime.info.template(this.info);
    this.exportPath = await this.runtime.exporter.writeText(kind, text);
    this.notify(this.label('文件已生成，可点页头“另存”保存', 'File ready. Choose Save as in the header.'));
  }
  setPerformanceOptions(): void {
    this.runtime.performance.setOptions({ heavy: this.perfHeavyMetrics, gc: this.perfGcMetrics,
      graphics: this.perfGraphicsMetrics, battery: this.perfBatteryMetrics });
    this.notify(this.label('性能指标选项已更新', 'Performance metrics updated'));
  }
  async saveExport(): Promise<void> {
    const path: string = this.exportPath;
    const generation: number = this.generation;
    if (path.endsWith('/last-issue.zip')) {
      // Verify the staged archive and its attachment digests before opening the system picker.
      await this.runtime.exporter.openLast();
      if (generation !== this.generation || !this.opened || this.exportPath !== path) { return; }
    }
    const saved: boolean = await this.files.save(path);
    if (saved && this.exportPath === path) { this.exportPath = ''; }
    if (generation !== this.generation || !this.opened) { return; }
    this.notify(saved ? this.label('已保存到选定位置', 'Saved to the selected location') : this.label('已取消保存', 'Save canceled'));
  }
  async saveRawHeap(capture: CaptureRecord): Promise<void> {
    if (!capture.raw || capture.error || capture.format !== 'heapsnapshot' ||
      !this.runtime.performance.snapshots().some((item: CaptureRecord) =>
        item.timestamp === capture.timestamp && item.path === capture.path && item.raw && !item.error)) {
      throw new Error('HEAP_CAPTURE_UNAVAILABLE');
    }
    if (!await this.confirm(this.label('另存原始 Heap', 'Save raw heap as'), this.label('原始 Heap 可能含业务值和凭证，无法保证脱敏。仅供明确授权的本地分析；请选择保存位置。', 'The raw heap may contain private or credential data and cannot be guaranteed redacted. Choose a save location for authorized local analysis.'))) { return; }
    this.notify(await this.files.saveRawHeap(capture.path, this.runtime.identity.module, true) ?
      this.label('原始 Heap 已保存，可在 Profiler 中打开', 'Raw heap saved. Open it in Profiler.') : this.label('已取消保存原始 Heap', 'Raw heap save canceled'));
  }
  async importIssue(): Promise<void> {
    const generation = this.generation;
    const bytes = await this.files.readIssue();
    if (!bytes || generation !== this.generation || !this.opened) { return; }
    const value = await this.runtime.exporter.open(bytes);
    if (generation !== this.generation || !this.opened) { return; }
    this.replay = value; this.detail = undefined; this.crashDetail = undefined; this.timelinePage = 0;
    this.timelineTab = value.faultText ? 'crash' : 'trace'; this.notify(this.label('已校验：只读回放', 'Verified: read-only replay'));
  }
  private treeIndex(): ComponentProjection {
    if (this.indexedTree !== this.tree) {
      this.projection = new ComponentProjection(this.tree.nodes);
      this.indexedTree = this.tree;
    }
    return this.projection;
  }
  inspect(): void {
    const old = this.treeIndex();
    this.tree = this.runtime.inspector(this.windowId).snapshot(this.componentProfile);
    const index = this.treeIndex();
    if (this.inspected) {
      this.componentExpanded = this.componentExpanded.filter((id: number) =>
        sameComponent(old.byId.get(id), index.byId.get(id)));
    } else if (this.tree.nodes.length) {
      this.componentExpanded = this.tree.nodes.filter((node: ComponentRecord) => node.depth <= 1)
        .map((node: ComponentRecord) => node.uniqueId);
      this.inspected = true;
    }
    const detail = this.componentDetail;
    if (detail && !sameComponent(detail, index.byId.get(detail.uniqueId))) { this.closeComponentDetail(); }
    this.componentWatched = this.tree.nodes.filter((node: ComponentRecord) => node.watched)
      .map((node: ComponentRecord) => node.uniqueId);
  }
  componentRows(): ComponentRecord[] {
    return this.treeIndex().project(this.componentExpanded, this.componentQuery, this.componentOnlyVisible);
  }
  toggleComponent(id: number): void {
    this.componentExpanded = this.componentExpanded.includes(id) ?
      this.componentExpanded.filter((value: number) => value !== id) : this.componentExpanded.concat([id]);
  }
  openComponentDetail(node: ComponentRecord, builder: WrappedBuilder<[DebugPanelModel]>): void {
    this.run(async () => {
      if (this.detailSheet) { return; }
      const detail = this.runtime.inspector(this.windowId).detail(node.uniqueId, node);
      const content = new ComponentContent(this.ui, builder, this);
      this.detailSheet = content;
      this.componentDetail = detail;
      this.componentDetailTab = 'attrs';
      try {
        await this.ui.openBindSheet(content, {
          height: SheetSize.LARGE, dragBar: true, showClose: true,
          onDisappear: () => this.componentDetailDisappeared(content)
        });
      } catch (error) {
        if (this.detailSheet === content) {
          this.highlightAfterDismiss = undefined;
          this.componentDetailDisappeared(content);
        }
        throw error as Error;
      }
    });
  }
  closeComponentDetail(): void {
    this.highlightAfterDismiss = undefined;
    this.dismissComponentSheet().catch((error: Error) => {
      if (this.opened && !this.disposed) { this.notifyError(errorText(error)); }
      this.runtime.report(error);
    });
  }
  private async dismissComponentSheet(): Promise<void> {
    const content = this.detailSheet;
    if (!content) { this.componentDetail = undefined; return; }
    if (this.detailSheetClosing) { return; }
    this.detailSheetClosing = true;
    try {
      // 关闭原生容器必须使用打开时的内容实例；清空 ArkTS 详情只会移除内部控件。
      await this.ui.closeBindSheet(content);
    } catch (error) {
      if (this.detailSheet === content) {
        this.detailSheetClosing = false;
        this.highlightAfterDismiss = undefined;
        throw error as Error;
      }
    }
  }
  private componentDetailDisappeared(content: ComponentContent<DebugPanelModel>): void {
    if (this.detailSheet !== content) { return; }
    const node = this.highlightAfterDismiss;
    this.detailSheet = undefined;
    this.detailSheetClosing = false;
    this.highlightAfterDismiss = undefined;
    this.componentDetail = undefined;
    content.dispose();
    if (!node || !this.opened || this.disposed) { return; }
    try {
      this.runtime.inspector(this.windowId).select(node.uniqueId, node);
      this.close();
    } catch (error) {
      this.notifyError(this.networkActionError(redact(errorText(error as Error))));
      this.runtime.report(error as Error);
    }
  }
  toggleComponentWatch(node: ComponentRecord, enabled: boolean): void {
    this.run(async () => {
      this.runtime.inspector(this.windowId).watch(node.uniqueId, enabled, node);
      this.inspect();
    });
  }
  highlightComponent(node: ComponentRecord): void {
    this.run(async () => {
      if (!sameComponent(this.componentDetail, node)) { throw new Error('COMPONENT_STALE'); }
      this.runtime.inspector(this.windowId).assertCurrent(node);
      if (!this.detailSheet || this.detailSheetClosing) { return; }
      this.highlightAfterDismiss = node;
      await this.dismissComponentSheet();
    });
  }
  statesForComponent(node: ComponentRecord): StateSample[] {
    return this.states.filter((state: StateSample) => state.componentId === node.componentId ||
      state.affectedComponents.includes(node.componentId));
  }
  parentChain(node: ComponentRecord): ComponentRecord[] {
    return this.treeIndex().parents(node.uniqueId);
  }
}
