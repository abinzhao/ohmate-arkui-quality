import { HdsNavigation, HdsNavDestination } from '@kit.UIDesignKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { KIT_VERSION } from './DebugKit';
import { DebugPanelModel, PANEL_MODULES, PanelModule, RELATED_PAGE_SIZE } from './DebugPanelModel';
import { PanelMetrics, PanelTheme, PanelPreference, panelPreference } from './PanelTheme';
import { PerformanceChart } from './PerformanceChart';
import { WebDescriptor } from './WebDebug';
import { CaptureRecord, TimingRecord } from './Performance';
import { metricText } from './MetricWindow';
import { CrashCase } from './PlatformDiagnostics';
import { InfoField } from './RuntimeInfo';
import { DesignField } from './DesignProbe';
import { timeText, sizeText, statusText, durationText, PanelListRow, panelHomeLayout, HomeLayout } from './PanelLogic';
import { redact } from './EventStore';
import { FieldFocusGesture } from './InputFocus';
import { PanelTabs } from './PanelTabs';
import { StructuredValue } from './StructuredValue';
import { DebugReadout } from './DebugReadout';
import { MockWorkbench } from './MockWorkbench';
import { ComponentTreeView } from './ComponentTreeView';
import { MemoryPanel } from './MemoryPanel';
import { ExtensionPanel } from './ExtensionPanel';
import { ExtensionDescriptor } from './PanelExtensions';
import {
  ConfigEntry, EnvironmentDefinition, FlagDefinition, RuntimeEvent, NetworkRecord,
  StorageDescriptor, StorageRow, StateSample, PluginDescriptor, LogLevel, HeaderEntry
} from './RuntimeTypes';

// API26 HAR navigation reads the compiler's shared module name before visiting
// component resources. Resolve this used resource first for deterministic output.
const PANEL_PRIMARY_TEXT: Resource = $r('sys.color.font_primary');

type PanelText = string | (() => string);
type PanelBoolean = boolean | (() => boolean);
type PanelChoices = string[] | (() => string[]);
type DeviceInfoRow = PanelListRow<InfoField>;
type StorageRecordRow = PanelListRow<StorageRow>;
type DeviceInfoItem = RepeatItem<DeviceInfoRow>;
type TimingItem = RepeatItem<TimingRecord>;
type StorageRecordItem = RepeatItem<StorageRecordRow>;
type WebPageItem = RepeatItem<WebDescriptor>;
type PluginItem = RepeatItem<PluginDescriptor>;
/** 请求对比的一行：数值只取自已记录的请求，不推断差异原因。 */
interface DiffRow { label: string; base: string; current: string }
function readText(value: PanelText): string { return typeof value === 'string' ? value : value(); }
function readBoolean(value: PanelBoolean): boolean { return typeof value === 'boolean' ? value : value(); }
function readChoices(value: PanelChoices): string[] { return typeof value === 'function' ? value() : value; }
function choiceLabel(model: DebugPanelModel, value: string): string {
  const labels: Record<string, string> = {
    '': '全部', 'system': '跟随系统', 'light': '浅色', 'dark': '深色', 'zh-CN': '中文', 'en': 'English',
    'resources': '本地资源', 'states': '页面数据', 'components': '组件结构', 'database': '数据库',
    'preferences': '首选项', 'appstorage-v1': 'V1 状态', 'appstorage-v2': 'V2 状态', 'cache': '缓存',
    'debug': '调试', 'info': '信息', 'warn': '警告', 'error': '错误',
    'mark': '标记', 'page': '页面', 'log': '日志', 'network': '网络', 'state': '状态', 'frame-gap': '绘制间隔'
  };
  const english: Record<string, string> = {
    '': 'All', 'system': 'Follow system', 'light': 'Light', 'dark': 'Dark', 'zh-CN': '中文', 'en': 'English',
    'resources': 'Local resources', 'states': 'Page data', 'components': 'Component tree', 'database': 'Database',
    'preferences': 'Preferences', 'appstorage-v1': 'V1 state', 'appstorage-v2': 'V2 state', 'cache': 'Cache',
    'debug': 'Debug', 'info': 'Info', 'warn': 'Warning', 'error': 'Error',
    'mark': 'Marker', 'page': 'Page', 'log': 'Log', 'network': 'Network', 'state': 'State', 'frame-gap': 'Draw gap'
  };
  return model.label(labels[value] ?? value, english[value] ?? value);
}

@Styles
function groupStyle() {
  .width('100%')
  .padding(PanelTheme.padding)
  .backgroundColor($r('sys.color.comp_background_primary'))
  .borderRadius(PanelTheme.cardRadius)
}

@ComponentV2
export struct DebugPanel {
  @Require @Param model: DebugPanelModel;
  @Local editingField: string = '';
  @Local logsFilterOpen: boolean = false;
  @Local networkFilterOpen: boolean = false;
  @Local timelineFilterOpen: boolean = false;
  @Local panelWidth: number = 0;
  @Local compare: NetworkRecord | undefined = undefined;
  @Local sheetMode: string = '';
  @Local sheetState: StateSample | undefined = undefined;
  @Local sheetCapture: CaptureRecord | undefined = undefined;
  @Local dialogRow: StorageRow | undefined = undefined;
  @Local perfTab: string = 'events';
  @Local flagEffect: string = 'hot';
  private dialogId: number = -1;
  private focusGesture: FieldFocusGesture = new FieldFocusGesture();
  private preference: PanelPreference = panelPreference();

  aboutToAppear(): void {
    // 旧版本只持久化密度；缺省字段按关闭处理，避免读取 undefined。
    if (typeof this.preference.webConsole !== 'boolean') { this.preference.webConsole = false; }
  }
  private metrics(): PanelMetrics { return new PanelMetrics(); }
  private wide(): boolean { return this.panelWidth >= PanelTheme.wideAt; }
  @Computed
  get homeLayout(): HomeLayout { return panelHomeLayout(this.panelWidth, this.model.fontScale, PanelTheme.padding); }
  private hostOf(url: string): string {
    const match: RegExpMatchArray | null = url.match(/^https?:\/\/([^/]+)/);
    return match && match[1] ? match[1] : url;
  }
  private pathOf(url: string): string {
    const match: RegExpMatchArray | null = url.match(/^https?:\/\/[^/]+(\/[^?#]*)?/);
    return match && match[1] ? match[1] : '/';
  }
  private curlText(record: NetworkRecord): string {
    let text: string = 'curl -X ' + record.request.method + " '" + record.request.url + "'";
    for (const entry of record.request.headers) {
      text += " -H '" + entry.key + ': ' + entry.value + "'";
    }
    if (record.request.body) { text += " --data '" + record.request.body.replace(/'/g, "'\\''") + "'"; }
    return text;
  }
  private async copyText(text: string): Promise<void> {
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
    await pasteboard.getSystemPasteboard().setData(data);
    this.model.notify(this.text('已复制到剪贴板', 'Copied to clipboard'));
  }
  private diffRows(record: NetworkRecord, base: NetworkRecord): DiffRow[] {
    return [
      { label: this.text('状态', 'Status'), base: statusText(base.response.status), current: statusText(record.response.status) },
      { label: this.text('耗时', 'Time'), base: durationText(base.durationMs), current: durationText(record.durationMs) },
      { label: this.text('请求头', 'Request headers'), base: String(base.request.headers.length), current: String(record.request.headers.length) },
      { label: this.text('响应头', 'Response headers'), base: String(base.response.headers.length), current: String(record.response.headers.length) },
      { label: this.text('请求体', 'Request body'), base: sizeText(base.request.body.length), current: sizeText(record.request.body.length) },
      { label: this.text('响应体', 'Response body'), base: sizeText(base.response.body.length), current: sizeText(record.response.body.length) }
    ];
  }
  private inputTouch(id: string, event: TouchEvent): void {
    const points: TouchObject[] = event.changedTouches.length ? event.changedTouches : event.touches;
    if (!points.length) {
      if (event.type === TouchType.Cancel) { this.focusGesture.cancel(); }
      return;
    }
    const point: TouchObject = points[0];
    if (event.type === TouchType.Down) {
      this.focusGesture.begin(id, point.windowX, point.windowY, this.editingField === id);
    } else if (event.type === TouchType.Move) {
      this.focusGesture.move(id, point.windowX, point.windowY);
    } else if (event.type === TouchType.Up) {
      const target: string = this.focusGesture.end(id, point.windowX, point.windowY);
      if (target) { this.model.prepareFieldFocus(target); }
    } else if (event.type === TouchType.Cancel) {
      this.focusGesture.cancel();
    }
  }
  private inputEditing(id: string, editing: boolean): void {
    if (editing) {
      this.editingField = id;
      this.focusGesture.cancel();
      this.model.cancelFieldFocus();
    } else if (this.editingField === id) {
      this.editingField = '';
    }
  }

  @Builder
  private note(text: PanelText) {
    Text(readText(text)).fontSize(this.metrics().bodySize - 1).fontColor($r('sys.color.font_secondary')).width('100%')
      .lineHeight(this.metrics().bodySize + 5).textAlign(TextAlign.Start)
  }
  @Builder
  private heading(text: PanelText) {
    Text(readText(text)).fontSize(this.metrics().titleSize).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
      .width('100%').textAlign(TextAlign.Start)
  }
  @Builder
  private code(text: PanelText, copyable: boolean = true) {
    Text(readText(text) || this.text('无内容', 'No content')).fontFamily('monospace').fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
      .lineHeight(19).width('100%').copyOption(copyable ? CopyOptions.LocalDevice : CopyOptions.None).textAlign(TextAlign.Start)
  }
  @Builder
  private action(label: PanelText, click: () => void, primary: PanelBoolean = false) {
    Button({ type: ButtonType.Normal }) {
      Text(readText(label)).fontSize(12).textAlign(TextAlign.Center)
        .fontColor(readBoolean(primary) ? Color.White : $r('sys.color.font_emphasize'))
    }.constraintSize({ minHeight: PanelTheme.chipHeight, maxWidth: '100%' })
      .padding({ left: 12, right: 12 }).borderRadius(8)
      .backgroundColor(readBoolean(primary) ? $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
      .enabled(!this.model.busy).onClick(click).margin({ right: 6, bottom: 6 })
      .accessibilityText(readText(label))
  }
  @Builder
  private evidenceAction(id: string, label: string, click: () => void) {
    Button({ type: ButtonType.Normal }) {
      Text(label).fontSize(this.metrics().bodySize).textAlign(TextAlign.Center)
        .fontColor($r('sys.color.font_emphasize'))
    }.id(id).constraintSize({ minHeight: 44, maxWidth: '100%' })
      .padding({ left: 12, right: 12, top: 6, bottom: 6 }).borderRadius(8)
      .backgroundColor($r('sys.color.comp_background_tertiary'))
      .enabled(!this.model.busy).onClick(click).margin({ right: 6, bottom: 6 }).accessibilityText(label)
  }
  @Builder
  private actionDanger(label: PanelText, click: () => void) {
    Button({ type: ButtonType.Normal }) {
      Text(readText(label)).fontSize(12).textAlign(TextAlign.Center).fontColor($r('sys.color.warning'))
    }.constraintSize({ minHeight: PanelTheme.chipHeight, maxWidth: '100%' })
      .padding({ left: 12, right: 12 }).borderRadius(8)
      .backgroundColor($r('sys.color.comp_background_tertiary'))
      .enabled(!this.model.busy).onClick(click).margin({ right: 6, bottom: 6 })
      .accessibilityText(this.text('危险操作，', 'Destructive action: ') + readText(label))
  }
  @Builder
  private field(id: string, label: string, value: PanelText, changed: (value: string) => void, max: number = 512) {
    Column({ space: 4 }) {
      Text(label).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary'))
        .width('100%').textAlign(TextAlign.Start)
      TextInput({ text: readText(value), placeholder: label }).maxLength(max)
        .constraintSize({ minHeight: this.metrics().controlHeight }).fontSize(15)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id(id).focusOnTouch(this.editingField === id)
        .onTouch((event: TouchEvent) => this.inputTouch(id, event))
        .onEditChange((editing: boolean) => this.inputEditing(id, editing))
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private compactField(id: string, label: string, placeholder: string, value: PanelText,
    changed: (value: string) => void, max: number = 512) {
    Row({ space: 8 }) {
      Text(label).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary')).width(64)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      TextInput({ text: readText(value), placeholder: placeholder }).maxLength(max).layoutWeight(1)
        .constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id(id).focusOnTouch(this.editingField === id)
        .onTouch((event: TouchEvent) => this.inputTouch(id, event))
        .onEditChange((editing: boolean) => this.inputEditing(id, editing))
        .onChange(changed).accessibilityText(label)
    }.width('100%')
  }
  @Builder
  private area(id: string, label: string, value: PanelText, changed: (value: string) => void, max: number, height: number) {
    Column({ space: 4 }) {
      Text(label).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary'))
        .width('100%').textAlign(TextAlign.Start)
      TextArea({ text: readText(value), placeholder: label }).maxLength(max).height(height).fontFamily('monospace')
        .id(id).focusOnTouch(this.editingField === id)
        .onTouch((event: TouchEvent) => this.inputTouch(id, event))
        .onEditChange((editing: boolean) => this.inputEditing(id, editing))
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private switchRow(label: PanelText, subtitle: PanelText, enabled: PanelBoolean, changed: (value: boolean) => void) {
    Row({ space: 10 }) {
      Column({ space: 1 }) { this.heading(label); this.note(subtitle) }.layoutWeight(1)
      PanelSwitch({ value: readBoolean(enabled), busy: this.model.busy, label: readText(label), changed: changed })
    }.width('100%').constraintSize({ minHeight: 48 })
  }
  @Builder
  private choices(values: PanelChoices, selected: PanelText, change: (value: string) => void) {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(readChoices(values), (value: string) => {
        this.action(choiceLabel(this.model, value), () => change(value), () => readText(selected) === value)
      }, (value: string) => value || 'all')
    }.width('100%')
  }
  /** 激活态必须按回调读取：@Builder 按值传参不会随状态刷新样式。 */
  @Builder
  private segment(label: string, active: PanelBoolean, click: () => void) {
    Text(label).fontSize(12).textAlign(TextAlign.Center).layoutWeight(1)
      .constraintSize({ minHeight: PanelTheme.chipHeight }).borderRadius(8)
      .fontColor(readBoolean(active) ? Color.White : PANEL_PRIMARY_TEXT)
      .backgroundColor(readBoolean(active) ? $r('sys.color.background_emphasize') : Color.Transparent)
      .onClick(click).accessibilityText(label).accessibilitySelected(readBoolean(active))
  }
  @Builder
  private rowDivider() {
    Divider().strokeWidth(PanelTheme.divider).color($r('sys.color.comp_background_tertiary')).width('100%')
  }
  @Builder
  private tableHeadCell(text: string, weight: number) {
    Text(text).fontSize(this.metrics().labelSize - 1).fontColor($r('sys.color.font_secondary'))
      .layoutWeight(weight).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
  }
  @Builder
  private tableHead(columns: string[], weights: number[]) {
    Row({ space: 8 }) {
      ForEach(columns, (column: string, index: number) => {
        this.tableHeadCell(column, weights[index] ?? 1)
      }, (column: string, index: number) => column + ':' + String(index))
    }.width('100%').height(28).padding({ left: 10, right: 10 })
      .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(6)
  }
  @Builder
  private pager(page: number, count: number, pageSize: number, go: (page: number) => void) {
    if (count > pageSize) {
      Row({ space: 8 }) {
        Button(this.text('上一页', 'Previous page')).constraintSize({ minHeight: PanelTheme.chipHeight })
          .enabled(page > 0).onClick(() => go(page - 1))
        Text(this.pageNumber(page, Math.ceil(count / pageSize)))
          .fontSize(12).fontColor($r('sys.color.font_secondary')).layoutWeight(1).textAlign(TextAlign.Center)
        Button(this.text('下一页', 'Next page')).constraintSize({ minHeight: PanelTheme.chipHeight })
          .enabled((page + 1) * pageSize < count).onClick(() => go(page + 1))
      }.width('100%')
    }
  }
  @Builder
  private emptyState(text: string) {
    Column({ space: 6 }) {
      Text('—').fontSize(22).fontColor($r('sys.color.font_tertiary'))
      Text(text).fontSize(12).fontColor($r('sys.color.font_secondary')).textAlign(TextAlign.Center).width('100%')
    }.width('100%').padding({ top: 24, bottom: 24 })
  }

  private moduleBadge(id: string): string {
    if (id === 'network' && this.model.requests.length) { return String(this.model.requests.length); }
    if (id === 'logs' && this.model.logs.length) { return String(this.model.logs.length); }
    if (id === 'timeline' && this.model.crashes.length) { return String(this.model.crashes.length); }
    if (id === 'plugins' && this.model.pluginCount) { return String(this.model.pluginCount); }
    return '';
  }
  private infoValue(label: string): string {
    const field = this.model.info.fields.find((item: InfoField) => item.label === label);
    return field && field.value ? field.value : '—';
  }
  private canGoBack(): boolean { return this.model.module.length > 0; }
  private moduleName(): string { return 'quallens.' + this.model.module; }
  private canFilter(): boolean { return !this.model.related && this.model.module.length > 0 && this.pageFilter(this.moduleName()); }
  private text(chinese: string, english: string): string { return this.model.label(chinese, english); }
  private environmentLabel(): string {
    return this.model.currentEnvironment()?.label ?? this.text('未选择环境', 'No environment selected');
  }
  private environmentKind(kind: string): string {
    if (kind === 'test') { return this.text('测试', 'Test'); }
    if (kind === 'staging') { return this.text('预发', 'Staging'); }
    if (kind === 'prod') { return this.text('线上', 'Production'); }
    return kind;
  }
  private statusLabel(status: string): string {
    switch (status) {
      case 'waiting': return this.text('等待页面', 'Waiting for page');
      case 'stopped': return this.text('已停止', 'Stopped');
      case 'starting': return this.text('正在启动', 'Starting');
      case 'mounted': return this.text('已接入', 'Connected');
      case 'out-of-scope': return this.text('不在授权范围内', 'Outside authorized scope');
      case 'error':
      case 'failed': return this.text('失败', 'Failed');
      case 'ready': return this.text('就绪', 'Ready');
      case 'registered': return this.text('已登记', 'Registered');
      case 'paused': return this.text('已暂停', 'Paused');
      case 'watching': return this.text('正在监听', 'Watching');
      default: return status;
    }
  }
  private pageNumber(page: number, pages: number): string {
    const fraction: string = (page + 1) + ' / ' + pages;
    return this.text('第 ' + fraction + ' 页', 'Page ' + fraction);
  }
  private configSourceLabel(key: string): string {
    const source = this.model.configSource(key);
    if (source === '环境覆盖') { return this.text(source, 'Environment override'); }
    if (source === '环境') { return this.text(source, 'Environment'); }
    if (source === '全局覆盖') { return this.text(source, 'Global override'); }
    return this.text(source, 'Default');
  }
  private requestNotice(record: NetworkRecord, prefix: string = ''): string {
    const labels: string[] = [];
    if (record.stale) { labels.push(this.text('旧配置结果', 'Previous configuration')); }
    if (record.truncated) { labels.push(this.text('正文截断', 'Body truncated')); }
    return labels.length ? prefix + labels.join(' · ') : '';
  }
  private headerTitle(): string {
    if (this.model.related) {
      const kind = this.model.related.kind;
      if (this.model.relatedDetailId) {
        return kind === 'requests' ? this.text('请求详情', 'Request details') :
          kind === 'logs' ? this.text('日志详情', 'Log details') : this.text('轨迹详情', 'Trace details');
      }
      return kind === 'logs' ? this.text('同 Trace 日志', 'Logs with the same trace') :
        kind === 'requests' ? this.text('同 Trace 请求', 'Requests with the same trace') : this.text('崩溃前轨迹', 'Trace before crash');
    }
    return this.model.module.length > 0 ? this.pageTitle(this.moduleName()) : this.text('调试面板', 'Debug panel');
  }
  private headerSubtitle(): string {
    if (this.model.related) {
      return this.model.related.kind === 'crash' ? this.text('时间相关 · 只读', 'Related by time · Read-only') :
        this.text('同会话精确匹配 · 只读', 'Exact session match · Read-only');
    }
    if (this.model.module.startsWith('ext:')) {
      const descriptor = this.model.extensionDescriptor();
      return descriptor ? descriptor.subtitle + ' · ' + this.statusLabel(descriptor.status) :
        this.text('扩展面板', 'Extension panel');
    }
    if (this.model.module.length === 0) { return 'QualLens · ' + this.environmentLabel(); }
    if (this.model.module === 'design') { return this.model.design.fields.length + this.text(' 项证据', ' evidence items'); }
    if (this.model.module === 'logs') {
      return this.model.logs.length + this.text(' 条 · ', ' records · ') + (this.model.paused ? this.text('已暂停', 'Paused') : this.text('实时', 'Live'));
    }
    if (this.model.module === 'network') {
      return this.model.requests.length + this.text(' 条请求 · ', ' requests · ') +
        this.model.runtime.network.adapterIds().length + this.text(' 个适配器', ' adapters');
    }
    if (this.model.module === 'performance') {
      return this.performanceStatus() + ' · ' + this.model.samples.length + this.text(' 样本', ' samples');
    }
    if (this.model.module === 'storage' || this.model.module === 'data') {
      return this.model.resourceId ?
        choiceLabel(this.model, this.selectedResourceKind()) + ' · ' +
          (this.canWrite() ? this.text('可受控修改', 'Controlled edits') : this.text('只读', 'Read-only')) :
        this.model.resources.length + this.text(' 个资源', ' resources');
    }
    if (this.model.module === 'web') { return this.model.webs.length + this.text(' 个已登记页面', ' registered pages'); }
    if (this.model.module === 'timeline') { return this.model.replay ? this.text('只读回放', 'Read-only replay') : this.text('当前会话', 'Current session'); }
    if (this.model.module === 'plugins') { return this.model.plugins.length + this.text(' 个模块', ' modules'); }
    return this.environmentLabel();
  }
  private resourceLabel(id: string): string {
    return this.model.resources.find((item: StorageDescriptor) => item.id === id)?.label ?? id;
  }

  @Builder
  private header() {
    Row({ space: 4 }) {
      if (this.canGoBack()) {
        Button({ type: ButtonType.Circle }) {
          SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(20)
            .fontColor([$r('sys.color.font_emphasize')]).rotate({ angle: 180 })
        }.width(44).height(44).backgroundColor(Color.Transparent)
          .id('quallens.page.back').onClick(() => this.model.back()).accessibilityText(this.text('返回', 'Back'))
      } else {
        Text('O').width(36).height(36).textAlign(TextAlign.Center).fontSize(20).fontWeight(FontWeight.Bold)
          .fontColor($r('sys.color.font_emphasize')).accessibilityText('QualLens')
      }
      Column({ space: 1 }) {
        Text(this.headerTitle()).fontSize(PanelTheme.headingSize).fontWeight(FontWeight.Medium)
          .fontColor(PANEL_PRIMARY_TEXT).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          .accessibilityText(this.headerTitle() + this.text('，', ', ') + this.headerSubtitle())
        if (this.panelWidth === 0 || this.panelWidth >= 320) {
          Text(this.headerSubtitle()).fontSize(11).fontColor($r('sys.color.font_secondary'))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            .accessibilityLevel('no')
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (this.model.busy) { LoadingProgress().width(18).height(18) }
      if (this.canFilter()) {
        Button({ type: ButtonType.Normal }) {
          Text(this.filterOpen(this.moduleName()) ? this.text('收起', 'Hide') : this.text('筛选', 'Filter')).fontSize(12)
            .fontColor($r('sys.color.font_emphasize'))
        }.constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(8)
          .backgroundColor(Color.Transparent)
          .id('quallens.page.filter')
          .onClick(() => this.flipFilter(this.moduleName()))
          .accessibilityText(this.filterOpen(this.moduleName()) ? this.text('收起筛选', 'Hide filters') :
            this.text('展开筛选', 'Show filters'))
      }
      if (!this.model.related && this.model.exportPath.length > 0) {
        Button({ type: ButtonType.Normal }) {
          Text(this.text('另存', 'Save as')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(() => this.model.saveExport()))
          .accessibilityText(this.text('另存导出文件', 'Save exported file as'))
      }
      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.xmark')).fontSize(20).fontColor([$r('sys.color.font_secondary')])
      }.width(44).height(44).backgroundColor(Color.Transparent)
        .id('quallens.close').onClick(() => this.model.close())
        .accessibilityText(this.text('关闭调试面板', 'Close debug panel'))
    }.width('100%').constraintSize({ minHeight: PanelTheme.headerHeight })
      .padding({ left: 4, right: 4, top: 4, bottom: 4 })
  }

  @Builder
  private moduleGroup(title: () => string, ids: string[]) {
    Column({ space: 1 }) {
      Text(title()).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary'))
        .width('100%').padding({ left: PanelTheme.padding, top: 6, bottom: 2 })
      ForEach(PANEL_MODULES.filter((item: PanelModule) => ids.includes(item.id)), (item: PanelModule) => {
        Button({ type: ButtonType.Normal }) {
          Row({ space: 10 }) {
            Stack() {
              SymbolGlyph(item.symbol).fontSize(19).fontColor([$r('sys.color.font_emphasize')])
            }.width(PanelTheme.tile).height(PanelTheme.tile)
              .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(PanelTheme.tileRadius)
            Column({ space: 1 }) {
              Text(this.text(item.title, item.titleEn)).fontSize(PanelTheme.titleSize).fontWeight(FontWeight.Medium)
                .fontColor(PANEL_PRIMARY_TEXT).width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(this.text(item.subtitle, item.subtitleEn)).fontSize(PanelTheme.subtitleSize).fontColor($r('sys.color.font_secondary'))
                .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            if (this.moduleBadge(item.id).length > 0) {
              Text(this.moduleBadge(item.id)).fontSize(PanelTheme.badgeSize)
                .fontColor($r('sys.color.font_secondary'))
                .padding({ left: 6, right: 6, top: 2, bottom: 2 })
                .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(7)
            }
            SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('sys.color.font_tertiary')])
          }.width('100%').padding({ left: PanelTheme.padding, right: PanelTheme.padding, top: 6, bottom: 6 })
        }.width('100%').constraintSize({ minHeight: PanelTheme.moduleHeight }).backgroundColor(Color.Transparent)
          .id('quallens.module.' + item.id).enabled(!this.model.busy)
          .onClick(() => this.model.navigate(item.id))
          .accessibilityText(this.text(item.title + '，' + item.subtitle, item.titleEn + ', ' + item.subtitleEn))
      }, (item: PanelModule) => item.id)
    }.width('100%').padding({ bottom: 4 }).borderRadius(PanelTheme.cardRadius)
      .backgroundColor($r('sys.color.comp_background_primary'))
  }
  @Builder
  private extensionGroup() {
    Column({ space: 1 }) {
      Text(this.text('自定义', 'Custom')).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary'))
        .width('100%').padding({ left: PanelTheme.padding, top: 6, bottom: 2 })
      ForEach(this.model.extensionList, (extension: ExtensionDescriptor) => {
        Button({ type: ButtonType.Normal }) {
          Row({ space: 10 }) {
            Stack() {
              SymbolGlyph(extension.symbol ?? $r('sys.symbol.puzzle')).fontSize(19)
                .fontColor([$r('sys.color.font_emphasize')])
            }.width(PanelTheme.tile).height(PanelTheme.tile)
              .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(PanelTheme.tileRadius)
            Column({ space: 1 }) {
              Text(extension.title).fontSize(PanelTheme.titleSize).fontWeight(FontWeight.Medium)
                .fontColor(PANEL_PRIMARY_TEXT).width('100%').wordBreak(WordBreak.BREAK_ALL)
              Text(extension.subtitle + (extension.customUi ? this.text(' · 自定义 UI', ' · Custom UI') : '')).fontSize(PanelTheme.subtitleSize)
                .fontColor($r('sys.color.font_secondary')).width('100%').wordBreak(WordBreak.BREAK_ALL)
              if (extension.status === 'failed') {
                Text(this.text('失败，可重试', 'Failed. Retry available.')).fontSize(12).fontColor($r('sys.color.warning')).width('100%')
              }
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('sys.color.font_tertiary')])
          }.width('100%').padding({ left: PanelTheme.padding, right: PanelTheme.padding, top: 6, bottom: 6 })
        }.width('100%').constraintSize({ minHeight: PanelTheme.moduleHeight }).backgroundColor(Color.Transparent)
          .id('quallens.extension.' + extension.id).enabled(!this.model.busy)
          .onClick(() => this.model.navigate('ext:' + extension.id))
          .accessibilityText(extension.title + '，' + extension.subtitle + (extension.status === 'failed' ? this.text('，失败，可重试', ', failed. Retry available.') : ''))
      }, (extension: ExtensionDescriptor) => extension.id + ':' + extension.status)
    }.width('100%').padding({ bottom: 4 }).borderRadius(PanelTheme.cardRadius)
      .backgroundColor($r('sys.color.comp_background_primary'))
  }
  @Builder
  private quickEntry(id: string, title: () => string, symbol: Resource, click: () => void) {
    Button({ type: ButtonType.Normal }) {
      Column({ space: 3 }) {
        SymbolGlyph(symbol).fontSize(18).fontColor([$r('sys.color.font_emphasize')])
        Text(title()).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).maxLines(2).textAlign(TextAlign.Center)
      }.width('100%').padding({ top: 5, bottom: 5 })
    }.width('100%').constraintSize({ minHeight: Math.max(52, this.model.touchTarget) }).borderRadius(10)
      .backgroundColor($r('sys.color.comp_background_primary'))
      .id('quallens.module.' + id).enabled(!this.model.busy)
      .onClick(click).accessibilityText(title())
  }
  @Builder
  private statusCell(label: () => string, value: () => string) {
    Column({ space: 2 }) {
      Text(label()).fontSize(10).fontColor(Color.White).opacity(0.92).width('100%')
      Text(value() || '—').fontSize(12).fontWeight(FontWeight.Medium).fontColor(Color.White).width('100%')
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
  }
  @Builder
  private metricCell(label: string, value: PanelText) {
    Column({ space: 2 }) {
      Text(label).fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
      Text(readText(value)).fontSize(13).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
  }
  @Builder
  private home() {
    Scroll(this.model.scroller('home')) {
      Column({ space: this.metrics().sectionGap }) {
        Column({ space: 6 }) {
          Row({ space: 6 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.model.runtime.events.collecting ? '#A9F0CC' : '#D9E0EA')
            Text(this.model.runtime.events.collecting ? this.text('调试会话进行中', 'Debug session active') : this.text('调试采集已暂停', 'Debug capture paused'))
              .fontSize(12).fontColor(Color.White)
            Blank()
            Text(this.text('已保留 ', 'Retained: ') + String(this.model.stats.count) + this.text(' 条 · ', ' records · ') + sizeText(this.model.stats.bytes))
              .fontSize(11).fontColor(Color.White).opacity(0.92)
          }.width('100%')
          Text(this.environmentLabel()).fontSize(18).fontWeight(FontWeight.Bold)
            .fontColor(Color.White).width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Row({ space: this.metrics().sectionGap }) {
            this.statusCell(() => this.text('会话', 'Session'), () => this.sessionClock())
            this.statusCell(() => this.text('构建', 'Build'), () => this.infoValue('构建'))
            this.statusCell(() => this.text('设备', 'Device'), () => this.infoValue('型号'))
          }.width('100%')
        }.width('100%').padding(this.metrics().pagePadding).borderRadius(PanelTheme.cardRadius)
          .backgroundColor($r('sys.color.background_emphasize'))
        GridRow({ columns: this.homeLayout.shortcuts, gutter: 8 }) {
          GridCol() {
            this.quickEntry('logs', () => this.text('日志', 'Logs'), $r('sys.symbol.doc_text'),
              () => this.model.navigate('logs'))
          }
          GridCol() {
            this.quickEntry('network', () => this.text('抓包', 'Network'), $r('sys.symbol.ohos_wifi'),
              () => this.model.navigate('network'))
          }
          GridCol() {
            this.quickEntry('performance', () => this.text('性能', 'Metrics'), $r('sys.symbol.waveform_path_circle'),
              () => this.model.navigate('performance'))
          }
          GridCol() {
            this.quickEntry('timeline', () => this.text('轨迹', 'Timeline'), $r('sys.symbol.clock'),
              () => this.model.navigate('timeline'))
          }
        }.width(this.homeLayout.shortcutWidth)
        GridRow({ columns: this.homeLayout.groups, gutter: 12 }) {
          GridCol() {
            this.moduleGroup(() => this.text('环境与数据', 'Environment and data'), ['overview', 'environment', 'design', 'data'])
          }
          GridCol() {
            this.moduleGroup(() => this.text('工具与资料', 'Tools and resources'), ['web', 'storage', 'plugins'])
          }
          if (this.model.extensionList.length) { GridCol() { this.extensionGroup() } }
        }.width('100%').alignItems(ItemAlign.Start)
      }.padding(this.metrics().pagePadding).width('100%').alignItems(HorizontalAlign.Start)
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto).id('quallens.home')
  }
  @Builder
  private overviewInfoRow(row: DeviceInfoItem) {
    Column({ space: 2 }) {
      Row({ space: 10 }) {
        Text(row.item.value.label).fontSize(this.metrics().bodySize).fontColor($r('sys.color.font_secondary'))
          .width(92).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(row.item.value.value || '—').fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT)
          .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .copyOption(CopyOptions.LocalDevice)
      }.width('100%').alignItems(VerticalAlign.Top)
      Text(row.item.value.source).fontSize(10).fontColor($r('sys.color.font_tertiary'))
        .width('100%').padding({ left: 102 })
    }.width('100%').padding({ top: 6, bottom: 6 })
      .border({ width: { bottom: row.index < this.model.infoRows.length - 1 ? PanelTheme.divider : 0 },
        color: $r('sys.color.comp_background_tertiary') })
  }
  @Builder
  private overview() {
    Column({ space: 8 }) {
      this.heading(this.text('本次调试会话', 'This debug session'))
      this.note('QualLens ' + KIT_VERSION + this.text(' · 允许调试的非生产构建\n', ' · Debug-enabled non-production build\n') +
        this.model.runtime.identity.build)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('刷新', 'Refresh'), () => this.model.run(async () => { await this.model.runtime.refreshInfo(); }))
        this.action(this.text('复制提单模板', 'Copy issue template'), () => this.model.run(async () => {
          await this.model.runtime.info.copy(this.model.info); this.model.notify(this.text('已复制提单模板', 'Issue template copied'));
        }))
        this.action(this.text('导出信息', 'Export info'), () => this.model.run(() => this.model.exportText('device')))
      }
      Column() {
        Repeat(this.model.infoRows).each((row: DeviceInfoItem) => {
          this.overviewInfoRow(row)
        }).key((field: DeviceInfoRow) => field.key)
      }.width('100%')
      this.note(() => this.model.info.missing.join('\n'))
    }.groupStyle()
  }
  @Builder
  private environment() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          this.heading(this.text('当前环境', 'Current environment'))
          this.note(this.text('切换环境会重建调试运行时；环境值按环境独立生效。', 'Switching rebuilds the debug runtime. Each environment has its own values.'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        this.action(this.text('恢复默认值', 'Restore defaults'), () => this.model.resetEnvValues())
      }.width('100%')
      Row({ space: 6 }) {
        ForEach(this.model.runtime.configuration.listEnvironments(), (env: EnvironmentDefinition) => {
          Column({ space: 2 }) {
            Row({ space: 4 }) {
              Text((env.id === this.model.config.environment ? '✓ ' : '') + env.label)
                .fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              if (env.kind) {
                Text(this.environmentKind(env.kind)).fontSize(10).fontColor($r('sys.color.font_secondary'))
                  .padding({ left: 4, right: 4, top: 1, bottom: 1 })
                  .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(4)
              }
            }.width('100%')
            Text(this.environmentHost(env)).fontSize(12).fontColor($r('sys.color.font_secondary'))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          }.layoutWeight(1).padding(8).borderRadius(8).constraintSize({ minHeight: PanelTheme.chipHeight })
            .backgroundColor(env.id === this.model.config.environment ?
              $r('sys.color.comp_background_tertiary') : $r('sys.color.comp_background_primary'))
            .border({ width: env.id === this.model.config.environment ? 1.5 : 0.5,
              color: env.id === this.model.config.environment ? $r('sys.color.background_emphasize') :
                $r('sys.color.comp_background_tertiary') })
            .onClick(() => this.model.run(async () => {
              if (env.id === this.model.config.environment) { return; }
              if (!await this.model.confirm(this.text('切换环境', 'Switch environment'),
                this.text('当前 ', 'Current: ') + this.environmentLabel() +
                ' → ' + env.label + this.text('。将重建调试运行时，未保存输入可能丢失。', '. This rebuilds the debug runtime and may discard unsaved input.'))) { return; }
              await this.model.runtime.configuration.switchEnvironment(env.id);
              this.model.notify(this.text('环境已切换', 'Environment switched'));
            })).accessibilityText(env.label + (env.id === this.model.config.environment ? this.text('，当前环境', ', current environment') : this.text('，点击切换', ', activate to switch')))
            .accessibilitySelected(env.id === this.model.config.environment)
        }, (env: EnvironmentDefinition) => env.id)
      }.width('100%')
    }.groupStyle()
    Column({ space: 2 }) {
      this.tableHead([this.text('配置项', 'Setting'), this.text('生效值', 'Effective value'), this.text('来源', 'Source')], [3, 4, 1.8])
      Column() {
        ForEach(this.model.config.values, (entry: ConfigEntry, index: number) => {
          Row({ space: 6 }) {
            Text(entry.key).fontSize(11).fontFamily('monospace').fontColor($r('sys.color.font_primary'))
              .layoutWeight(3).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.configValue(entry)).fontSize(11).fontFamily('monospace')
              .fontColor($r('sys.color.font_secondary')).layoutWeight(4).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.configSourceLabel(entry.key)).fontSize(12).fontColor(
              this.model.configSource(entry.key) === '默认' ? $r('sys.color.font_secondary') :
                this.model.configSource(entry.key) === '环境' ? $r('sys.color.font_emphasize') :
                  $r('sys.color.warning')).layoutWeight(1.8).maxLines(1)
          }.width('100%').constraintSize({ minHeight: PanelTheme.chipHeight }).padding({ left: 10, right: 10 })
            .onClick(() => {
              if (this.model.sensitiveKey(entry.key)) { this.model.notify(this.text('敏感配置只读', 'Sensitive settings are read-only')); return; }
              this.model.openEnvEditor(this.model.config.environment, entry.key, entry.value);
              this.sheetMode = 'env-edit';
            })
            .accessibilityText(entry.key + '，' + this.configValue(entry) + '，' +
              this.configSourceLabel(entry.key) + this.text('，点击编辑', ', activate to edit'))
          if (index < this.model.config.values.length - 1) { this.rowDivider() }
        }, (entry: ConfigEntry) => entry.key + ':' + this.model.config.version)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary')).borderRadius(PanelTheme.cardRadius)
        .clip(true)
    }.groupStyle()
    Column({ space: 6 }) {
      this.heading(this.text('功能开关', 'Feature flags'))
      Row({ space: 2 }) {
        this.segment(this.text('立即', 'Immediate'), () => this.flagEffect === 'hot', () => { this.flagEffect = 'hot'; })
        this.segment(this.text('重启', 'Restart'), () => this.flagEffect === 'restart', () => { this.flagEffect = 'restart'; })
        this.segment(this.text('下次启动', 'Next launch'), () => this.flagEffect === 'next-launch', () => { this.flagEffect = 'next-launch'; })
      }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
      ForEach(this.model.runtime.configuration.listFlags().filter((flag: FlagDefinition) =>
        flag.effect === this.flagEffect), (flag: FlagDefinition) => {
        if (this.isSensitive(flag.key)) {
          this.note(this.friendlyFlag(flag.label) + ' · [redacted]')
        } else if (typeof flag.defaultValue === 'boolean') {
          this.switchRow(this.friendlyFlag(flag.label), flag.effect,
            () => this.flagValue(flag.key) === 'true', (value: boolean) => this.model.run(async () => {
              await this.model.runtime.configuration.setFlag(flag.key, value);
            }))
        } else {
          FlagEditor({ model: this.model, flag: flag, value: this.flagValue(flag.key) })
        }
      }, (flag: FlagDefinition) => flag.key)
      if (!this.model.runtime.configuration.listFlags().some((flag: FlagDefinition) =>
        flag.effect === this.flagEffect)) { this.note(this.text('没有该生效时机的开关', 'No flags take effect at this time')) }
      if (this.model.config.restart.length) {
        this.note(() => this.text('等待重启 Ability：', 'Pending ability restart: ') + this.model.config.restart.map((entry: ConfigEntry) =>
          entry.key + '=' + this.configValue(entry)).join('，'))
      }
      if (this.model.config.pending.length) {
        this.note(() => this.text('等待下次启动：', 'Pending next launch: ') + this.model.config.pending.map((entry: ConfigEntry) =>
          entry.key + '=' + this.configValue(entry)).join('，'))
      }
    }.groupStyle()
    Column({ space: 8 }) {
      this.heading(this.text('显示设置', 'Appearance'))
      this.note(() => this.model.presentationScope || this.text(
        '由宿主提供主题与语言重置钩子；未注册时仅保存选择',
        'The host can apply theme and language. Without a reset hook, the panel saves the selection only.'))
      this.choices(['system', 'light', 'dark'], () => this.model.config.theme, (theme: string) => this.model.run(async () => {
        await this.model.runtime.configuration.setPresentation(theme, this.model.config.language);
      }))
      this.choices(['system', 'zh-CN', 'en'], () => this.model.config.language, (language: string) => this.model.run(async () => {
        await this.model.runtime.configuration.setPresentation(this.model.config.theme, language);
      }))
      this.note(() => this.model.runtime.configuration.notices.join('\n'))
    }.groupStyle()
  }
  @Builder
  private design() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          this.heading(this.text('运行时设计证据', 'Runtime design evidence'))
          this.note(this.text('只读取当前窗口和 UIContext；对比度、读屏顺序和真实渲染仍需在目标设备复核。', 'Reads the current window and UIContext. Verify contrast, reading order and rendering on the target device.'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        this.action(this.text('刷新', 'Refresh'), () => this.model.captureDesign())
      }.width('100%')
      Column() {
        ForEach(this.model.design.fields, (field: DesignField, index: number) => {
          Column({ space: 2 }) {
            Row({ space: 10 }) {
              Text(field.label).fontSize(this.metrics().bodySize).fontColor($r('sys.color.font_secondary'))
                .width(96).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(field.value || '—').fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT)
                .layoutWeight(1).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
                .copyOption(CopyOptions.LocalDevice)
            }.width('100%').alignItems(VerticalAlign.Top)
            Text(field.source).fontSize(10).fontColor($r('sys.color.font_tertiary'))
              .width('100%').padding({ left: 106 })
          }.width('100%').padding({ top: 6, bottom: 6 })
          if (index < this.model.design.fields.length - 1) { this.rowDivider() }
        }, (field: DesignField) => field.label + field.value)
      }.width('100%')
      this.note(() => this.model.design.missing.join('\n'))
    }.groupStyle()
  }
  private sessionClock(): string {
    const raw = this.infoValue('会话启动');
    const stamp = Date.parse(raw);
    return Number.isFinite(stamp) ? timeText(stamp) : raw;
  }

  private environmentHost(env: EnvironmentDefinition): string {
    const value = env.values.find((entry: ConfigEntry) => /url|host|domain|datasource/i.test(entry.key));
    return value ? String(value.value) : (env.description || this.text('未配置数据源', 'No data source configured'));
  }
  @Builder
  private environmentEditor() {
    Column({ space: 8 }) {
      this.heading(this.text('编辑环境配置', 'Edit environment settings'))
      this.note(this.text('环境：', 'Environment: ') + this.model.envEditEnvironment + this.text(' · 配置项：', ' · Setting: ') + this.model.envEditKey)
      this.field('quallens.input.env.value', this.text('新值', 'New value'), () => this.model.envEditValue,
        (value: string) => { this.model.envEditValue = value; }, 4096)
      this.note(this.text('保存会重建调试运行时；敏感键不会在面板中显示或编辑。', 'Saving rebuilds the debug runtime. Sensitive keys cannot be displayed or edited here.'))
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('保存', 'Save'), () => { this.sheetMode = ''; this.model.saveEnvValue(); }, true)
        this.action(this.text('取消', 'Cancel'), () => { this.sheetMode = ''; this.model.closeEnvEditor(); })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  private friendlyFlag(label: string): string {
    return this.text(label.replace('Mock', '模拟').replace('Heap', '内存'), label);
  }
  private flagValue(key: string): string {
    return String(this.model.config.pending.find((entry: ConfigEntry) => entry.key === key)?.value ??
      this.model.config.restart.find((entry: ConfigEntry) => entry.key === key)?.value ??
      this.model.config.values.find((entry: ConfigEntry) => entry.key === key)?.value ?? '');
  }
  private configValue(entry: ConfigEntry): string {
    return this.isSensitive(entry.key) ? '[redacted]' : redact(String(entry.value));
  }
  private isSensitive(key: string): boolean { return /credential|access[_-]?key(?:[_-]?id)?|secret[_-]?key|client[_-]?secret|private[_-]?key|id[_-]?(?:card|number)|identity[_-]?card|passport(?:[_-]?no)?|token|secret|password|cookie|authorization|api[_-]?key/i.test(key); }
  @Builder
  private headerTable(title: string, headers: HeaderEntry[]) {
    Column({ space: 3 }) {
      Text(title).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary')).width('100%')
      if (!headers.length) { this.note('—') }
      ForEach(headers, (entry: HeaderEntry, index: number) => {
        Row({ space: 8 }) {
          Text(entry.key).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT)
            .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.isSensitive(entry.key) ? '[redacted]' : entry.value)
            .fontSize(11).fontFamily('monospace').fontColor($r('sys.color.font_secondary'))
            .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).copyOption(CopyOptions.LocalDevice)
        }.width('100%')
      }, (entry: HeaderEntry, index: number) => entry.key + ':' + String(index))
    }.width('100%')
  }
  @Builder
  private comparison(record: NetworkRecord, base: NetworkRecord) {
    Column({ space: 3 }) {
      this.note(this.text('基线 ', 'Baseline ') + timeText(base.timestamp) +
        this.text(' → 当前；只展示已记录数值，不推断原因。', ' → Current. Only recorded values are shown.'))
      this.tableHead([this.text('项', 'Field'), this.text('基线', 'Baseline'), this.text('当前', 'Current')], [2, 2, 2])
      ForEach(this.diffRows(record, base), (row: DiffRow) => {
        Row({ space: 8 }) {
          Text(row.label).fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(2)
          Text(row.base).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT)
            .layoutWeight(2).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(row.current).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT)
            .layoutWeight(2).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.width('100%').constraintSize({ minHeight: 36 }).padding({ left: 6, right: 6 })
      }, (row: DiffRow) => row.label + row.base + row.current)
    }.width('100%').padding(8).borderRadius(8).backgroundColor($r('sys.color.comp_background_tertiary'))
  }
  @Builder
  private requestDetail(record: NetworkRecord, related: boolean = false) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text(record.request.method).fontSize(12).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
        Text(statusText(record.response.status)).fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
        Text(durationText(record.durationMs)).fontSize(11).fontColor($r('sys.color.font_secondary'))
        Blank()
        Text(timeText(record.timestamp)).fontSize(10).fontColor($r('sys.color.font_secondary'))
      }.width('100%')
      this.code(record.request.url)
      if (record.mockRuleId) {
        this.note((record.source === 'fallback' ? this.text('失败回退规则：', 'Fallback rule: ') :
          this.text('命中规则：', 'Matched rule: ')) + (record.mockName || this.text('未命名规则', 'Unnamed rule')))
      } else if (record.source === 'mock') {
        this.note(this.text('命中宿主场景：', 'Matched host scenario: ') + record.scenario)
      }
      if (!related) {
        Flex({ wrap: FlexWrap.Wrap }) {
          this.evidenceAction('quallens.related.logs', this.text('同 Trace 日志', 'Logs with the same trace'),
            () => this.model.openRelatedLogs())
          this.action(this.text('编辑并重放', 'Edit and replay'), () => this.model.draft(record), true)
          this.action(this.text('创建 Mock', 'Create mock'), () => {
            this.model.draftMockFromRequest(record);
            this.model.networkTab = 'mock';
          })
          this.action(this.text('复制 cURL', 'Copy cURL'), () => this.model.run(() => this.copyText(this.curlText(record))))
          this.action(() => this.compare ? this.text('收起对比', 'Hide comparison') : this.text('对比上一条', 'Compare previous'), () => {
            if (this.compare) { this.compare = undefined; return; }
            const base: NetworkRecord | undefined = this.model.previousRequest(record);
            this.compare = base;
            if (!base) { this.model.notify(this.text('没有同方法同路径的历史请求可对比', 'No earlier request with the same method and path')); }
          })
        }
      }
      if (record.stale || record.truncated) {
        this.note(this.requestNotice(record))
      }
      if (!related && this.compare) { this.comparison(record, this.compare) }
      this.headerTable(this.text('请求头', 'Request headers'), record.request.headers)
      this.note(this.text('请求体', 'Request body'))
      StructuredValue({ english: this.model.isEnglish(), text: record.request.body || this.text('（空）', '(empty)'),
        maxHeight: 240 })
      this.headerTable(this.text('响应头', 'Response headers'), record.response.headers)
      this.note(this.text('响应体', 'Response body'))
      StructuredValue({ english: this.model.isEnglish(), text: record.response.body || this.text('（空）', '(empty)'),
        maxHeight: 280 })
    }.groupStyle()
  }
  @Builder
  private requestEditor() {
    Column({ space: 8 }) {
      this.note(this.text('脱敏凭证已移除。鉴权由宿主客户端提供；仅可访问注册的来源。',
        'Redacted credentials were removed. The host client handles authentication. Only registered origins are allowed.'))
      this.field('quallens.input.network.adapter', this.text('适配器 ID', 'Adapter ID'), () => this.model.adapter, (value: string) => { this.model.adapter = value; })
      this.field('quallens.input.network.interface', this.text('接口 ID', 'Interface ID'), () => this.model.interfaceId, (value: string) => { this.model.interfaceId = value; })
      this.field('quallens.input.network.url', this.text('URL（含查询参数）', 'URL (with query parameters)'), () => this.model.requestUrl,
        (value: string) => { this.model.requestUrl = value; }, 2048)
      this.choices(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], () => this.model.requestMethod,
        (value: string) => { this.model.requestMethod = value; })
      this.area('quallens.input.network.headers', this.text('请求头 · 每行 Name: value', 'Request headers · One Name: value per line'), () => this.model.requestHeaders,
        (value: string) => { this.model.requestHeaders = value; }, 16384, 104)
      this.area('quallens.input.network.body', this.text('请求体', 'Request body'), () => this.model.requestBody,
        (value: string) => { this.model.requestBody = value; }, 65536, 132)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('确认并发送', 'Review and send'), () => this.model.run(() => this.model.send()), true)
      }
    }.groupStyle()
  }
  @Builder
  private network() {
    PanelTabs({ english: this.model.isEnglish(), target: this.model.touchTarget,
      labels: [this.text('请求', 'Requests'), this.text('模拟规则', 'Mock rules')], values: ['requests', 'mock'],
      counts: [this.model.requests.length, this.model.mockRules.length],
      active: this.model.networkTab, change: (value: string) => { this.model.networkTab = value; } })
    if (this.model.networkTab === 'mock') {
      MockWorkbench({ model: this.model })
    } else if (this.model.requestEditor) {
      this.requestEditor()
    } else if (this.wide() && this.model.selectedRequest) {
      Row({ space: this.metrics().sectionGap }) {
        Column() { this.networkList() }.layoutWeight(3)
        Column() { this.requestDetail(this.model.selectedRequest) }.layoutWeight(2)
      }.width('100%').alignItems(VerticalAlign.Top)
    } else if (this.model.selectedRequest) {
      this.requestDetail(this.model.selectedRequest)
    } else {
      this.networkList()
    }
  }
  @Builder
  private networkList() {
    Column({ space: this.metrics().itemGap }) {
      TextInput({ text: this.model.networkQuery, placeholder: this.text('搜索 URL / 请求体 / 响应体', 'Search URLs or bodies') })
        .maxLength(512).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(14)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id('quallens.input.network.query')
        .onChange((value: string) => { this.model.networkQuery = value; this.model.refreshNetwork(); })
        .accessibilityText(this.text('搜索请求', 'Search requests'))
      if (this.networkFilterOpen) {
        this.field('quallens.input.network.domain', this.text('域名（精确）', 'Exact domain'), () => this.model.domain,
          (value: string) => { this.model.domain = value; this.model.refreshNetwork(); })
        this.field('quallens.input.network.path', this.text('路径包含', 'Path contains'), () => this.model.requestPath,
          (value: string) => { this.model.requestPath = value; this.model.refreshNetwork(); })
        this.field('quallens.input.network.status', this.text('状态码', 'Status code'), () => this.model.status,
          (value: string) => { this.model.status = value; this.model.refreshNetwork(); }, 3)
      }
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('构造请求', 'New request'), () => this.model.draft(), true)
        this.action(this.text('导出 HAR', 'Export HAR'), () => this.model.run(() => this.model.exportText('network')))
        this.action(this.text('导入 HAR', 'Import HAR'), () => this.model.run(() => this.model.importHar()))
      }
      this.note(() => this.text('适配器：', 'Adapters: ') + (this.model.runtime.network.adapterIds().join(', ') ||
        this.text('尚未注册', 'None registered')) + this.text(' · 已记录 ', ' · Recorded: ') +
        this.model.requests.length + this.text(' · 丢弃 ', ' · Dropped: ') + this.model.runtime.network.dropped)
    }.groupStyle()
    this.requestRows(false)
    if (!this.model.requests.length) {
      this.emptyState(this.text('没有匹配的请求。请通过已注册客户端发起请求或导入 HAR。',
        'No matching requests. Use a registered client or import a HAR file.'))
    }
  }
  @Builder
  private requestRows(related: boolean) {
    if (related ? this.model.relatedRequestRows().length > 0 : this.model.requests.length > 0) {
      this.tableHead([this.text('方法', 'Method'), this.text('状态', 'Status'), this.text('路径', 'Path'), this.text('耗时', 'Time')], [1, 1, 4, 1])
    }
    Column() {
      ForEach(related ? this.model.relatedRequestRows() : this.model.requests.slice().reverse(),
        (request: NetworkRecord, index: number) => {
        Column() {
          Row({ space: 8 }) {
            Text(request.request.method).fontSize(11).fontColor($r('sys.color.font_emphasize')).width(42)
            Text(statusText(request.response.status)).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).width(30)
            Column({ space: 1 }) {
              Text(this.pathOf(request.request.url)).fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              Text((request.source === 'har' ? 'HAR · ' : '') + this.hostOf(request.request.url) + ' · ' +
                timeText(request.timestamp) + this.requestNotice(request, ' · '))
                .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            Text(durationText(request.durationMs)).fontSize(10).fontColor($r('sys.color.font_secondary'))
              .width(46).textAlign(TextAlign.End)
          }.width('100%').constraintSize({ minHeight: this.metrics().listRow })
            .padding({ left: 10, right: 10 })
            .id((related ? 'quallens.related.request.' : 'quallens.request.') + request.id)
            .onClick(() => {
              if (related) { this.model.selectRelated(request.id); }
              else { this.compare = undefined; this.model.showRequest(request); }
            })
            .accessibilityText(request.request.method + ' ' + this.pathOf(request.request.url) +
              this.text('，状态 ', ', status ') + statusText(request.response.status) +
              this.text('，耗时 ', ', duration ') + durationText(request.durationMs) + this.requestNotice(request, ' · '))
          if (index < (related ? this.model.relatedRequestRowCount() : this.model.requests.length) - 1) {
            this.rowDivider()
          }
        }.width('100%')
      }, (request: NetworkRecord) => request.id)
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
  }

  @Builder
  private logsToolbar() {
    Row({ space: 6 }) {
      TextInput({ text: this.model.logQuery, placeholder: this.text('搜索日志 / 模块 / TraceID', 'Search logs, modules or traces') })
        .maxLength(512).layoutWeight(1).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id('quallens.input.logs.query')
        .onChange((value: string) => { this.model.logQuery = value; this.model.logPage = 0; this.model.refreshLogs(); })
        .accessibilityText(this.text('搜索日志', 'Search logs'))
      Button({ type: ButtonType.Normal }) {
        Text(this.model.paused ? this.text('继续', 'Resume') : this.text('暂停', 'Pause'))
          .fontSize(12).fontColor($r('sys.color.font_emphasize'))
      }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
        .backgroundColor($r('sys.color.comp_background_tertiary'))
        .enabled(!this.model.busy)
        .onClick(() => {
          this.model.paused = !this.model.paused;
          if (!this.model.paused) { this.model.refreshLogs(); this.model.logPage = 0; }
        }).accessibilityText(this.model.paused ? this.text('恢复实时日志', 'Resume live logs') : this.text('暂停日志阅读', 'Pause live logs'))
      Button({ type: ButtonType.Normal }) {
        Text(this.text('更多', 'More')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
      }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
        .backgroundColor($r('sys.color.comp_background_tertiary'))
        .onClick(() => { this.sheetMode = 'logs-settings'; })
        .accessibilityText(this.text('日志缓冲与级别设置', 'Log buffer and level settings'))
    }.width('100%')
  }
  private logRows(): RuntimeEvent[] {
    return this.model.logs.slice().reverse().slice(this.model.logPage * 100, (this.model.logPage + 1) * 100);
  }
  private levelColor(level: string): ResourceColor {
    return level === 'error' || level === 'warn' ? $r('sys.color.warning') :
      level === 'debug' ? $r('sys.color.font_tertiary') : $r('sys.color.font_emphasize');
  }
  @Builder
  private eventDetail(event: RuntimeEvent) {
    Column({ space: 8 }) {
      this.note(timeText(event.timestamp) + ' · ' + event.level + ' · ' + event.kind + ' · ' + event.module)
      if (event.traceId) { this.note('Trace ' + event.traceId) }
      StructuredValue({ english: this.model.isEnglish(), record: event, maxHeight: 320 })
    }.groupStyle()
  }
  @Builder
  private eventRow(event: RuntimeEvent, related: boolean = false) {
    Column({ space: 3 }) {
      Row({ space: 6 }) {
        Text(timeText(event.timestamp)).fontSize(10).fontColor($r('sys.color.font_tertiary'))
        Text(event.level.toUpperCase()).fontSize(10).fontColor(this.levelColor(event.level))
          .padding({ left: 5, right: 5, top: 1, bottom: 1 })
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(4)
        Text(event.module || event.kind).fontSize(10).fontColor($r('sys.color.font_secondary'))
          .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        if (event.traceId) {
          SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(10).fontColor([$r('sys.color.font_tertiary')])
        }
      }.width('100%')
      Text(event.text).fontFamily('monospace').fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%').textAlign(TextAlign.Start)
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 6, bottom: 6 })
      .backgroundColor($r('sys.color.comp_background_primary'))
      .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
      .id((related ? 'quallens.related.event.' : 'quallens.event.') + event.id)
      .onClick(() => {
        if (related) { this.model.selectRelated(event.id); } else { this.model.detail = event; }
      })
      .accessibilityText(event.level + ' ' + event.module + ' ' + event.text)
  }
  @Builder
  private logs() {
    if (this.model.detail) {
      this.evidenceAction('quallens.related.requests', this.text('同 Trace 请求', 'Requests with the same trace'), () => this.model.openRelatedRequests())
      this.eventDetail(this.model.detail)
    } else {
      Column({ space: 6 }) {
        this.logsToolbar()
        if (this.logsFilterOpen) {
          this.choices(['', 'debug', 'info', 'warn', 'error'], () => this.model.logLevel, (value: string) => {
            this.model.logLevel = value; this.model.logPage = 0; this.model.refreshLogs();
          })
          this.compactField('quallens.input.logs.module', this.text('模块', 'Module'), this.text('精确匹配', 'Exact match'), () => this.model.logModule,
            (value: string) => { this.model.logModule = value; this.model.logPage = 0; this.model.refreshLogs(); })
          this.compactField('quallens.input.logs.trace', 'TraceID', this.text('精确匹配', 'Exact match'), () => this.model.traceId,
            (value: string) => { this.model.traceId = value; this.model.logPage = 0; this.model.refreshLogs(); })
        }
        Row({ space: 6 }) {
          Text(this.model.logs.length + this.text(' 条 · ', ' logs · ') +
            this.pageNumber(this.model.logPage, Math.max(1, Math.ceil(this.model.logs.length / 100))))
            .fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
          Text(this.text('覆盖 ', 'Overwritten: ') + this.model.stats.overwritten + this.text(' · 丢弃 ', ' · Dropped: ') + this.model.stats.dropped +
            this.text(' · 截断 ', ' · Truncated: ') + this.model.stats.truncated).fontSize(10).fontColor($r('sys.color.font_tertiary'))
        }.width('100%')
      }
      Column() {
        ForEach(this.logRows(), (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.logs.length) {
        this.emptyState(this.text('没有匹配的日志', 'No matching logs'))
      } else {
        this.pager(this.model.logPage, this.model.logs.length, 100, (page: number) => {
          this.model.paused = true; this.model.logPage = page;
        })
      }
    }
  }
  @Builder
  private logsSettings() {
    Column({ space: 8 }) {
      this.heading(this.text('日志缓冲', 'Log buffer'))
      this.note(() => (this.model.paused ? this.text('已暂停阅读，采集继续。', 'Display paused. Capture continues.') : this.text('实时刷新中。', 'Updating live.')) +
        ' 覆盖 ' + this.model.stats.overwritten + this.text(' · 丢弃 ', ' · Dropped: ') + this.model.stats.dropped +
        this.text(' · 截断 ', ' · Truncated: ') + this.model.stats.truncated)
      this.field('quallens.input.logs.count', this.text('条数上限（16–5000）', 'Record limit (16–5000)'), () => this.model.bufferCount,
        (value: string) => { this.model.bufferCount = value; }, 4)
      this.note(this.text('内存可保留 4 MiB；每份会话日志含元数据最多 2 MiB，优先保存最近轨迹。', 'Memory holds up to 4 MiB. Session logs keep the newest events, up to 2 MiB including metadata.'))
      this.field('quallens.input.logs.bytes', this.text('内存字节上限（4KiB–4MiB）', 'Memory limit (4 KiB–4 MiB)'), () => this.model.bufferBytes,
        (value: string) => { this.model.bufferBytes = value; }, 7)
      this.action(this.text('应用容量', 'Apply limits'), () => this.model.run(async () => {
        this.model.runtime.events.configure(Number(this.model.bufferCount), Number(this.model.bufferBytes));
        this.model.notify(this.text('日志容量已更新', 'Log limits updated'));
      }), true)
      this.heading(this.text('采集级别阈值', 'Minimum capture level'))
      this.choices(['debug', 'info', 'warn', 'error'], () => this.model.runtime.events.threshold, (value: string) => {
        this.model.runtime.events.threshold = value as LogLevel; this.model.refresh();
      })
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('导出日志', 'Export logs'), () => this.model.run(() => this.model.exportText('logs')))
      }.width('100%')
      this.rowDivider()
      this.heading(this.text('数据维护', 'Maintenance'))
      Flex({ wrap: FlexWrap.Wrap }) {
        this.actionDanger(this.text('清空日志', 'Clear logs'), () => this.model.run(async () => {
          if (await this.model.confirm(this.text('清空日志', 'Clear logs'), this.text('仅移除内存日志记录，其它事件保留。', 'Only in-memory logs are removed. Other events are kept.'))) {
            this.model.runtime.events.clearLogs(); this.model.refreshLogs();
          }
        }))
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  private performanceStatus(): string {
    const status: string = this.model.runtime.performance.status;
    return status === 'collecting' ? this.text('正在采样', 'Sampling') : status === 'degraded' ? this.text('已降低采集频率', 'Sampling reduced') :
      status === 'unavailable' ? this.text('采样暂不可用，将在下一周期重试', 'Sampling unavailable. Retrying next cycle.') : this.text('采样已停止', 'Sampling stopped');
  }
  private metricLabel(metric: string): string {
    return metric === 'cpu' ? 'CPU' : metric === 'pss' ? this.text('总内存', 'Total memory') : metric === 'heap' ? this.text('VM 堆', 'VM heap') :
      metric === 'native' ? this.text('Native 堆', 'Native heap') : metric === 'gfx' ? this.text('图形内存', 'Graphics memory') :
        metric === 'vss' ? 'VSS' : this.text('绘制回调', 'Draw callbacks');
  }
  private performanceEvents(): RuntimeEvent[] {
    return this.model.events.filter((event: RuntimeEvent) =>
      ['system-APP_LAUNCH', 'system-MAIN_THREAD_JANK', 'system-SCROLL_JANK',
        'system-CPU_USAGE_HIGH', 'system-BATTERY_USAGE', 'system-RESOURCE_OVERLIMIT'].includes(event.kind)).slice(-20).reverse();
  }
  @Builder
  private performanceTab(label: string, value: string) {
    this.segment(label, () => this.perfTab === value, () => { this.perfTab = value; })
  }
  @Builder
  private timingRow(row: TimingItem) {
    Row({ space: 8 }) {
      Text(row.item.name).fontSize(12).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(Math.round(row.item.durationMs) + 'ms').fontSize(11).fontColor($r('sys.color.font_secondary'))
    }.width('100%').constraintSize({ minHeight: 40 }).padding({ left: 4, right: 4 })
      .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
  }
  @Builder
  private performance() {
    if (this.model.detail) {
      this.eventDetail(this.model.detail)
    } else {
      Row({ space: 6 }) {
        Row().width(7).height(7).borderRadius(4)
          .backgroundColor(this.model.runtime.performance.status === 'collecting' ? $r('sys.color.font_emphasize') :
            this.model.runtime.performance.status === 'degraded' ? $r('sys.color.warning') : $r('sys.color.font_tertiary'))
        Text(this.performanceStatus()).fontSize(12).fontColor(PANEL_PRIMARY_TEXT).maxLines(1)
        Blank()
        Text(this.model.runtime.performance.intervalMs + 'ms · ' + this.model.samples.length + this.text(' 样本', ' samples'))
          .fontSize(10).fontColor($r('sys.color.font_secondary'))
      }.width('100%').padding({ top: 2, bottom: 2 })
      Column({ space: 8 }) {
        Row({ space: 2 }) {
          this.segment('CPU', () => this.model.chartMetric === 'cpu', () => { this.model.chartMetric = 'cpu'; })
          this.segment(this.text('总内存', 'Total memory'), () => this.model.chartMetric === 'pss', () => { this.model.chartMetric = 'pss'; })
          this.segment(this.text('VM堆', 'VM heap'), () => this.model.chartMetric === 'heap', () => { this.model.chartMetric = 'heap'; })
          this.segment(this.text('绘制回调', 'Draw callbacks'), () => this.model.chartMetric === 'fps', () => { this.model.chartMetric = 'fps'; })
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        Row({ space: 2 }) {
          this.segment(this.text('Native堆', 'Native heap'), () => this.model.chartMetric === 'native', () => { this.model.chartMetric = 'native'; })
          this.segment(this.text('图形', 'Graphics'), () => this.model.chartMetric === 'gfx', () => { this.model.chartMetric = 'gfx'; })
          this.segment('VSS', () => this.model.chartMetric === 'vss', () => { this.model.chartMetric = 'vss'; })
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        Row({ space: 2 }) {
          this.segment(this.text('30 秒', '30 s'), () => this.model.chartWindow === 30, () => { this.model.chartWindow = 30; })
          this.segment(this.text('60 秒', '60 s'), () => this.model.chartWindow === 60, () => { this.model.chartWindow = 60; })
          this.segment(this.text('5 分钟', '5 min'), () => this.model.chartWindow === 300, () => { this.model.chartWindow = 300; })
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        PerformanceChart({ series: this.model.metricWindow, metric: this.model.chartMetric,
          title: this.metricLabel(this.model.chartMetric), english: this.model.isEnglish(),
          fontScale: this.model.fontScale })
        Row({ space: 6 }) {
          this.metricCell(this.text('当前', 'Current'),
            () => metricText(this.model.chartMetric, this.model.metricWindow.current))
          this.metricCell(this.text('均值', 'Average'),
            () => metricText(this.model.chartMetric, this.model.metricWindow.average))
          this.metricCell(this.text('峰值', 'Peak'),
            () => metricText(this.model.chartMetric, this.model.metricWindow.peak))
          this.metricCell(this.text('有效样本', 'Valid samples'), () => String(this.model.metricWindow.count))
        }.width('100%')
        if (this.model.metricWindow.current < 0 && this.model.metricWindow.count > 0) {
          Text(this.text('最近有效采样：', 'Last valid sample: ') + timeText(this.model.metricWindow.lastValidAt))
            .fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
        }
        Text(this.text('橙点：指标有值，且本次绘制回调间隔 >50ms；缺测留白，不代表实际掉帧。',
          'Orange: valid metric with a draw gap >50 ms. Blanks are missing data, not measured frame drops.'))
          .fontSize(10).fontColor($r('sys.color.font_tertiary')).width('100%')
      }.groupStyle()
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('记录内存概要', 'Record memory summary'), () => this.model.run(async () => {
          const capture: CaptureRecord = await this.model.runtime.performance.capture('manual', false);
          this.model.captureDetail = capture; this.sheetCapture = capture; this.sheetMode = 'capture-view';
        }))
        this.action(this.text('采集原始内存快照', 'Capture raw heap'), () => this.model.run(async () => {
          if (await this.model.confirm(this.text('采集原始内存快照', 'Capture raw heap'), this.text('系统同步采集可能短暂阻塞应用，文件可能含业务值。冷却60秒，每份最多32MiB，最多保留3份。', 'The system may briefly block the app. Files may contain business data. Wait 60 seconds between captures. Keeps up to three files of 32 MiB each.'))) {
            const capture: CaptureRecord = await this.model.runtime.performance.capture('manual-raw', true, true);
            this.model.captureDetail = capture; this.sheetCapture = capture; this.sheetMode = 'capture-view';
          }
        }))
        this.action(this.text('阈值设置', 'Set thresholds'), () => { this.sheetMode = 'perf-settings'; })
      }.width('100%')
      Column({ space: 8 }) {
        Row({ space: 2 }) {
          this.performanceTab(this.text('系统事件', 'System events'), 'events')
          this.performanceTab(this.text('业务计时', 'App timings'), 'timings')
          this.performanceTab(this.text('内存快照', 'Memory snapshots'), 'captures')
          this.performanceTab(this.text('内存', 'Memory'), 'memory')
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        if (this.perfTab === 'memory') {
          MemoryPanel({ model: this.model })
        } else if (this.perfTab === 'events') {
          this.note(() => this.text('订阅状态：', 'Subscription: ') + this.model.runtime.faults.status + this.text('；系统事件可能延迟送达，时间为收到时间。', '. System events can arrive late. Times show receipt.'))
          if (!this.performanceEvents().length) { this.emptyState(this.text('尚未收到系统性能事件；请在真机复现场景后查看。', 'No system performance events. Reproduce the issue on a physical device and check again.')) }
          ForEach(this.performanceEvents(), (event: RuntimeEvent) => {
            Row({ space: 8 }) {
              Column({ space: 1 }) {
                Text(event.kind.replace('system-', '')).fontSize(12).fontColor(PANEL_PRIMARY_TEXT).maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
                Text(timeText(event.timestamp)).fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
              }.layoutWeight(1).alignItems(HorizontalAlign.Start)
              SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(12).fontColor([$r('sys.color.font_tertiary')])
            }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 4, right: 4 })
              .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
              .onClick(() => { this.model.detail = event; })
              .accessibilityText(event.kind + this.text('，查看详情', ', view details'))
          }, (event: RuntimeEvent) => event.id)
        } else if (this.perfTab === 'timings') {
          if (!this.model.timings.length) { this.emptyState(this.text('尚无宿主计时；接入方须提供明确起止点。', 'No app timings. The host must record start and end points.')) }
          Repeat(this.model.timings).each((row: TimingItem) => {
            this.timingRow(row)
          }).key((_timing: TimingRecord, index: number) => String(this.model.timingOffset + index))
          this.note(() => this.text('会话已运行 ', 'Session elapsed: ') + Math.round((Date.now() - this.model.runtime.identity.startedAt) / 1000) +
            this.text('s（不是冷启动耗时）· 网络 ', ' s (excludes cold start timing) · Requests: ') + this.model.requests.length + this.text(' 次', ''))
        } else {
          if (!this.model.captures.length) { this.emptyState(this.text('尚未记录内存快照。', 'No memory snapshots yet.')) }
          ForEach(this.model.captures, (capture: CaptureRecord) => {
            Row({ space: 8 }) {
              Column({ space: 1 }) {
                Text(timeText(capture.timestamp) + ' · ' + (capture.error ? this.text('失败', 'Failed') : capture.format))
                  .fontSize(12).fontColor(PANEL_PRIMARY_TEXT).maxLines(1).width('100%')
                Text(capture.reason + ' · ' + capture.durationMs + 'ms').fontSize(10)
                  .fontColor($r('sys.color.font_secondary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              }.layoutWeight(1).alignItems(HorizontalAlign.Start)
              SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(12).fontColor([$r('sys.color.font_tertiary')])
            }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 4, right: 4 })
              .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
              .onClick(() => { this.sheetCapture = capture; this.sheetMode = 'capture-view'; })
              .accessibilityText(this.text('内存快照 ', 'Memory snapshot ') + timeText(capture.timestamp) + this.text('，查看详情', ', view details'))
          }, (capture: CaptureRecord) => String(capture.timestamp))
          this.note(this.text('原始快照用于 Profiler 分析对象保留关系；问题包单附件最多 8MiB。', 'Use Profiler to inspect object retention in raw snapshots. Issue attachments are limited to 8 MiB each.'))
        }
      }.groupStyle()
    }
  }
  @Builder
  private performanceSettings() {
    Column({ space: 8 }) {
      this.heading(this.text('内存与采样', 'Memory and sampling'))
      this.note(this.text('自动概要阈值 0 表示关闭；原始快照冷却 60 秒，每份最多 32MiB。', 'A threshold of 0 disables summaries. Raw captures are limited to one per 60 seconds and 32 MiB each.'))
      this.field('quallens.input.performance.threshold', this.text('自动概要阈值 MiB（0关闭）', 'Auto summary threshold in MiB (0 disables)'), () => this.model.captureThreshold,
        (value: string) => { this.model.captureThreshold = value; }, 6)
      this.action(this.text('设置阈值', 'Apply threshold'), () => this.model.run(async () => {
        this.model.runtime.performance.setHeapThreshold(Number(this.model.captureThreshold) * 1048576);
        this.model.notify(this.text('内存阈值已更新', 'Memory threshold updated'));
      }), true)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private captureViewer() {
    if (this.sheetCapture) {
      Column({ space: 8 }) {
        this.heading(timeText(this.sheetCapture.timestamp) + ' · ' +
          (this.sheetCapture.error ? this.text('失败', 'Failed') : this.sheetCapture.format))
        this.note(this.sheetCapture.reason + ' · ' + this.sheetCapture.durationMs + 'ms')
        if (this.sheetCapture.raw && !this.sheetCapture.error) {
          this.action(this.text('另存原始内存快照', 'Save raw heap as'), () => this.model.run(async () => {
            const capture = this.sheetCapture;
            if (capture) { await this.model.saveRawHeap(capture); }
          }), true)
        }
        Scroll() {
          StructuredValue({ english: this.model.isEnglish(), record: this.sheetCapture, maxHeight: 300 })
        }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
  }

  @Builder
  private storageRecordRow(row: StorageRecordItem) {
    Column() {
      Row({ space: 8 }) {
        Text(row.item.value.key).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT)
          .layoutWeight(3)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(row.item.value.type).fontSize(10).fontColor($r('sys.color.font_secondary')).layoutWeight(1.4)
          .maxLines(1)
        Text(row.item.value.value || '—').fontSize(11).fontFamily('monospace')
          .fontColor($r('sys.color.font_secondary'))
          .layoutWeight(3.6).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.width('100%').constraintSize({ minHeight: this.metrics().controlHeight })
        .padding({ left: 10, right: 10 })
        .onClick(() => this.openRowDetail(row.item.value))
        .accessibilityText(this.text('记录 ', 'Record ') + row.item.value.key + this.text('，类型 ', ', type ') +
          row.item.value.type + this.text('，查看详情', ', view details'))
      if (row.index < this.model.storageRows.length - 1) { this.rowDivider() }
    }.width('100%')
  }
  @Builder
  private resourceDetail() {
    Column({ space: 6 }) {
      Row({ space: 6 }) {
        TextInput({ text: this.model.resourceFilter, placeholder: this.text('查询（数据库按主键等值）', 'Search (exact database primary key)') })
          .constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13).layoutWeight(1)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .id('quallens.input.data.filter')
          .onChange((value: string) => { this.model.resourceFilter = value; })
          .accessibilityText(this.text('查询数据资源', 'Search data resources'))
        Button({ type: ButtonType.Normal }) {
          Text(this.text('查询', 'Search')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(() => this.model.readResource(this.model.resourceId)))
        if (this.canWrite()) {
          Button({ type: ButtonType.Normal }) {
            Text(this.text('操作', 'Actions')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .enabled(!this.model.busy)
            .onClick(() => { this.sheetMode = 'storage-actions'; })
            .accessibilityText(this.text('资源操作', 'Resource actions'))
        }
      }.width('100%')
      if (this.model.loadingRows) { LoadingProgress().width(20).height(20) }
      if (this.model.schema.length) {
        Text(this.text('结构 ', 'Schema: ') + this.model.schema.length + this.text(' 列 · ', ' columns · ') +
          this.model.schema.map((row: StorageRow) => row.key + ' ' + row.type).join(' · '))
          .fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      this.tableHead(['Key', this.text('类型', 'Type'), this.text('值', 'Value')], [3, 1.4, 3.6])
      Column() {
        Repeat(this.model.storageRows).each((row: StorageRecordItem) => {
          this.storageRecordRow(row)
        }).key((row: StorageRecordRow) => row.key)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.rows.length && !this.model.loadingRows) { this.emptyState(this.text('没有匹配记录', 'No matching records')) }
      this.pager(this.model.offset / 50, this.model.offset + this.model.rows.length + (this.model.rows.length === 50 ? 1 : 0),
        50, (page: number) => this.model.run(() => this.model.readResource(this.model.resourceId, page * 50)))
      this.note(this.text('每页最多 50 条；点击记录查看详情。', 'Up to 50 rows per page. Select a row to view details.'))
    }
  }
  @Builder
  private resources() {
    if (this.wide() && this.model.resourceId) {
      Row({ space: this.metrics().sectionGap }) {
        Column() { this.resourceList() }.layoutWeight(3)
        Column() { this.resourceDetail() }.layoutWeight(2)
      }.width('100%').alignItems(VerticalAlign.Top)
    } else if (this.model.resourceId) {
      this.resourceDetail()
    } else {
      this.resourceList()
    }
  }
  @Builder
  private resourceList() {
    Column({ space: 6 }) {
      this.choices(['', 'database', 'preferences', 'appstorage-v1', 'appstorage-v2', 'cache'], () => this.model.resourceKind,
        (value: string) => { this.model.resourceKind = value; })
    }.groupStyle()
    Column() {
      ForEach(this.visibleResources(), (resource: StorageDescriptor, index: number) => {
        Column() {
          Row({ space: 8 }) {
            Column({ space: 2 }) {
              Text(resource.label).fontSize(this.metrics().bodySize).fontWeight(FontWeight.Medium)
                .fontColor(PANEL_PRIMARY_TEXT).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              Text(choiceLabel(this.model, resource.kind) + ' · ' + resource.scope + ' · ' + (resource.writable ? this.text('可受控修改', 'Controlled edits') : this.text('只读', 'Read-only')))
                .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(13).fontColor([$r('sys.color.font_tertiary')])
          }.width('100%').constraintSize({ minHeight: 54 }).padding({ left: 10, right: 10 })
            .onClick(() => this.model.run(() => this.model.readResource(resource.id)))
            .accessibilityText(resource.label + '，' + choiceLabel(this.model, resource.kind) + '，' +
              (resource.writable ? this.text('可受控修改', 'Controlled edits') : this.text('只读', 'Read-only')))
          if (index < this.visibleResources().length - 1) { this.rowDivider() }
        }.width('100%')
      }, (resource: StorageDescriptor) => resource.id)
      if (!this.visibleResources().length) {
        this.emptyState(this.text('尚未注册数据资源', 'No data resources registered'))
      }
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
  }
  private visibleResources(): StorageDescriptor[] {
    return this.model.resources.filter((resource: StorageDescriptor) =>
      !this.model.resourceKind || resource.kind === this.model.resourceKind);
  }
  private canWrite(): boolean { return this.model.resources.find((item: StorageDescriptor) => item.id === this.model.resourceId)?.writable === true; }
  private selectedResourceKind(): string { return this.model.resources.find((item: StorageDescriptor) => item.id === this.model.resourceId)?.kind ?? ''; }
  private openRowDetail(row: StorageRow): void {
    this.dialogRow = row;
    this.getUIContext().getPromptAction().openCustomDialog({
      builder: () => { this.storageDetailDialog() },
      width: '88%',
      alignment: DialogAlignment.Center,
      autoCancel: true,
      isModal: true,
      cornerRadius: 16,
      backgroundColor: $r('sys.color.background_secondary')
    }).then((id: number) => { this.dialogId = id; })
      .catch((error: Error) => { this.model.notifyError(error.message); });
  }
  private closeRowDetail(): void {
    this.dialogRow = undefined;
    if (this.dialogId >= 0) {
      try { this.getUIContext().getPromptAction().closeCustomDialog(this.dialogId); } catch (_) {}
      this.dialogId = -1;
    }
  }
  @Builder
  private storageDetailDialog() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 2 }) {
          Text(this.dialogRow?.key ?? this.text('记录详情', 'Record details')).fontSize(15).fontWeight(FontWeight.Medium)
            .fontColor(PANEL_PRIMARY_TEXT).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Text(this.dialogRow?.type ?? '').fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Button({ type: ButtonType.Normal }) {
          Text(this.text('复制', 'Copy')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(44).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .onClick(() => { if (this.dialogRow) { this.copyText(this.dialogRow.value); } })
          .accessibilityText(this.text('复制记录值', 'Copy record value'))
      }.width('100%')
      Scroll() {
        StructuredValue({ english: this.model.isEnglish(), text: this.dialogRow?.value || '—', maxHeight: 300 })
      }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      Row({ space: 6 }) {
        if (this.canWrite()) {
          this.action(this.text('编辑', 'Edit'), () => {
            const row = this.dialogRow;
            if (row) {
              this.model.editKey = row.key; this.model.editValue = row.value;
              this.closeRowDetail(); this.sheetMode = 'storage-edit';
            }
          }, true)
          this.actionDanger(this.text('删除', 'Delete'), () => {
            const row = this.dialogRow;
            if (row) {
              this.model.editKey = row.key;
              this.closeRowDetail();
              this.model.run(() => this.model.mutateStorage('delete'));
            }
          })
        }
        this.action(this.text('关闭', 'Close'), () => this.closeRowDetail())
      }.width('100%')
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
  }
  @Builder
  private storageActions() {
    Column({ space: 8 }) {
      this.heading(this.text('资源操作', 'Resource actions'))
      this.note(this.text('当前资源：', 'Current resource: ') + this.resourceLabel(this.model.resourceId) + this.text('；删除与清空需要确认。', '. Deleting and clearing require confirmation.'))
      this.switchRow(this.text('先备份', 'Back up first'), () => this.model.backup ? this.text('先生成脱敏快照', 'Create a redacted copy first') : this.text('不生成备份', 'Do not back up'),
        () => this.model.backup, (value: boolean) => { this.model.backup = value; })
      Flex({ wrap: FlexWrap.Wrap }) {
        this.actionDanger(this.text('删除记录', 'Delete record'), () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('delete')); })
        this.actionDanger(this.text('清空资源', 'Clear resource'), () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('clear')); })
        if (this.selectedResourceKind() === 'preferences') {
          this.actionDanger(this.text('删除文件', 'Delete file'), () => {
            this.sheetMode = '';
            this.model.run(() => this.model.mutateStorage('delete-resource'));
          })
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private backupViewer() {
    Column({ space: 8 }) {
      this.heading(this.text('最近清理备份', 'Latest cleanup backup'))
      this.note(this.text('脱敏快照仅用于检查，敏感字段无法恢复。', 'This redacted copy is for inspection. Sensitive fields cannot be restored.'))
      Scroll() {
        this.code(() => this.model.backupText)
      }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      this.action(this.text('导出备份', 'Export backup'), () => this.model.run(() => this.model.exportText('backup')), true)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private states() {
    this.note(this.text('宿主显式映射的状态。更新、布局与绘制分别计数；历史最多 50 条。', 'State registered by the host. Updates, layouts and draws are counted separately. Keeps up to 50 history entries.'))
    this.tableHead([this.text('状态', 'State'), this.text('模型', 'Model'), this.text('更新', 'Updates'), this.text('布局', 'Layouts'), this.text('绘制', 'Draws')], [4, 1, 1, 1, 1])
    Column() {
      ForEach(this.model.states, (state: StateSample, index: number) => {
        Column() {
          Row({ space: 8 }) {
            Column({ space: 1 }) {
              Text(state.label).fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              Text(state.componentId).fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(4).alignItems(HorizontalAlign.Start)
            Text(state.model).fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
            Text(String(state.updates)).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
            Text(String(state.layouts)).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
            Text(String(state.draws)).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
          }.width('100%').constraintSize({ minHeight: this.metrics().controlHeight })
            .padding({ left: 10, right: 10 })
            .onClick(() => { this.sheetState = state; this.sheetMode = 'state-view'; })
            .accessibilityText(this.text('状态 ', 'State ') + state.label + '，' + state.model + this.text('，可查看历史', ', view history'))
          if (index < this.model.states.length - 1) { this.rowDivider() }
        }.width('100%')
      }, (state: StateSample) => state.id + ':' + state.timestamp)
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
    if (!this.model.states.length) { this.emptyState(this.text('尚未注册页面数据，不能自动推断依赖关系。', 'No page state registered. Dependencies cannot be inferred.')) }
  }
  @Builder
  private data() {
    // 窄屏资源详情是独立子页，分段控件留给列表页，避免详情页重复占位。
    if (!(this.model.dataTab === 'resources' && this.model.resourceId && !this.wide())) {
      this.choices(['resources', 'states', 'components'], () => this.model.dataTab, (value: string) => { this.model.dataTab = value; })
    }
    if (this.model.dataTab === 'resources') { this.resources() }
    else if (this.model.dataTab === 'states') { this.states() }
    else { ComponentTreeView({ model: this.model }) }
  }
  @Builder
  private web() {
    if (this.model.webId) { this.webDetail() } else { this.webList() }
  }
  private webDescriptor(): WebDescriptor | undefined {
    return this.model.webs.find((item: WebDescriptor) => item.id === this.model.webId);
  }
  @Builder
  private webEntryRow(row: WebPageItem) {
    Column({ space: 6 }) {
      this.switchRow(() => row.item.label, () => this.statusLabel(row.item.status) +
        (row.item.enabled && !row.item.ready ? this.text(' · 页面未就绪', ' · Page not ready') : '') +
        (row.item.enabled && !row.item.active ? this.text(' · 采集未启用', ' · Capture off') : '') +
        (row.item.error ? ' · ' + row.item.error : '') +
        (!row.item.enabled ? this.text(' · 未启用日志转发', ' · Log forwarding off') : ''), () => row.item.enabled,
        (value: boolean) => this.model.run(async () => {
          await this.model.runtime.web.configure(row.item.id, value, row.item.selectedPage,
            this.preference.webConsole);
        }))
      if (row.item.enabled) {
        this.code(() => row.item.page || this.text('等待页面加载', 'Waiting for page load'))
        this.choices(() => [''].concat(this.model.runtime.web.pages(row.item.id)), () => row.item.selectedPage,
          (page: string) => this.model.run(async () => {
            await this.model.runtime.web.configure(row.item.id, row.item.enabled, page, this.preference.webConsole);
          }))
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action(this.text('详情', 'Details'), () => this.model.openWeb(row.item.id), true)
          this.action(this.text('重新注入', 'Inject again'), () => this.model.run(async () => {
            await this.model.runtime.web.configure(row.item.id, row.item.enabled, row.item.selectedPage,
              this.preference.webConsole);
            this.model.notify(this.text('已重新注入 Web 调试', 'Web debugger injected again'));
          }))
        }
      }
      if (row.item.error) { this.note(() => row.item.error) }
    }.groupStyle()
  }
  @Builder
  private webList() {
    Column({ space: 8 }) {
      this.switchRow(this.text('页面内 vConsole', 'In-page vConsole'), this.text('关闭时仅转发控制台日志，不加载控制台 UI', 'When off, console logs still forward without loading the console.'), () => this.preference.webConsole,
        (value: boolean) => this.setWebConsole(value))
      this.note(this.text('仅宿主登记的 HTTP(S) 顶层页面；点击页面进入专项调试。', 'Only HTTP(S) main pages registered by the host. Select a page to debug it.'))
    }.groupStyle()
    if (!this.model.webs.length) { this.note(this.text('尚未注册 ArkWeb。宿主需转发页面和 SPA 导航边界。', 'No ArkWeb registration. The host must report page and SPA navigation.')) }
    Repeat(this.model.webs).each((row: WebPageItem) => {
      this.webEntryRow(row)
    }).key((web: WebDescriptor) => web.id)
  }
  @Builder
  private webInfoRow(label: string, value: string) {
    DebugReadout({ label: label, value: value })
  }
  @Builder
  private webOverview() {
    Column({ space: 4 }) {
      this.webInfoRow('URL', this.model.webInfo.url)
      this.webInfoRow(this.text('标题', 'Title'), this.model.webInfo.title)
      this.webInfoRow(this.text('页面高度', 'Page height'), this.model.webInfo.pageHeight ? this.model.webInfo.pageHeight + ' px' : '')
      this.webInfoRow(this.text('滚动 Y', 'Scroll Y'), String(this.model.webInfo.scrollY))
      this.webInfoRow(this.text('安全级别', 'Security level'), this.model.webInfo.securityLevel)
      this.webInfoRow('UserAgent', this.model.webInfo.userAgent)
      this.webInfoRow(this.text('自定义 UA', 'Custom UA'), this.model.webInfo.customUserAgent)
      this.webInfoRow('Web ID', this.model.webInfo.webId >= 0 ? String(this.model.webInfo.webId) : '')
      if (this.model.webInfo.missing.length) { this.note(this.text('缺失：', 'Missing: ') + this.model.webInfo.missing.join('，')) }
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('刷新信息', 'Refresh info'), () => this.model.refreshWebInfo(), true)
        this.action(this.text('页面快照', 'Page snapshot'), () => this.model.snapshotWeb())
        this.action(this.text('重新注入', 'Inject again'), () => this.model.run(async () => {
          const web = this.webDescriptor();
          if (!web) { return; }
          await this.model.runtime.web.configure(web.id, web.enabled, web.selectedPage, this.preference.webConsole);
          this.model.notify(this.text('已重新注入 Web 调试', 'Web debugger injected again'));
        }))
      }
      if (this.model.webSnapshot) {
        Image(this.model.webSnapshot).width('100%').aspectRatio(1.5).objectFit(ImageFit.Contain)
          .accessibilityText(this.text('当前 Web 页面快照', 'Current web page snapshot'))
          .borderRadius(8).backgroundColor($r('sys.color.comp_background_tertiary'))
        this.action(this.text('放大页面快照', 'Enlarge page snapshot'), () => { this.sheetMode = 'web-snapshot'; })
      }
    }.groupStyle()
  }
  @Builder
  private webConsoleTab() {
    Column({ space: 6 }) {
      this.switchRow(this.text('页面内 vConsole', 'In-page vConsole'), this.text('关闭时仅转发控制台日志', 'When off, only console logs are forwarded.'), () => this.preference.webConsole,
        (value: boolean) => this.setWebConsole(value))
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('显示控制台', 'Show console'), () => this.model.webConsole(this.model.webId, 'show'))
        this.action(this.text('隐藏控制台', 'Hide console'), () => this.model.webConsole(this.model.webId, 'hide'))
        this.actionDanger(this.text('卸载注入', 'Remove injection'), () => this.model.webConsole(this.model.webId, 'destroy'))
      }
      if (this.webDescriptor()?.error) { this.note(this.text('最近错误：', 'Last error: ') + this.webDescriptor()?.error) }
      if (this.webDescriptor()?.scriptEval) {
        this.area('quallens.input.web.script', this.text('页面脚本（≤4KiB，执行前确认）', 'Page script (up to 4 KiB; confirmation required)'), () => this.model.webEvalScript,
          (value: string) => { this.model.webEvalScript = value; }, 4096, 100)
        this.action(this.text('执行脚本', 'Run script'), () => this.model.evaluateWeb())
        if (this.model.webEvalResult) {
          this.note(this.text('执行结果', 'Script output'))
          StructuredValue({ english: this.model.isEnglish(), text: this.model.webEvalResult, maxHeight: 200 })
        }
      } else {
        this.note(this.text('宿主未授权任意脚本执行；仅支持固定 DOM/存储读取。', 'The host permits predefined DOM and storage reads only.'))
      }
      this.note(this.text('控制台日志', 'Console logs'))
      Column() {
        ForEach(this.model.events.filter((event: RuntimeEvent) => event.module === 'web/' + this.model.webId)
          .slice(-30), (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.events.some((event: RuntimeEvent) => event.module === 'web/' + this.model.webId)) {
        this.emptyState(this.text('尚无 Web 日志；需宿主转发 onConsole', 'No web logs. The host must forward onConsole.'))
      }
    }.groupStyle()
  }
  @Builder
  private webDomTab() {
    Column({ space: 6 }) {
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('读取 DOM', 'Read DOM'), () => this.model.loadWebDom(), true)
      }
      if (!this.model.webDom.length) { this.emptyState(this.text('尚未读取 DOM；仅顶层同源页面', 'DOM not read yet. Supports same-origin main pages.')) }
      ForEach(this.model.webDom, (row: StorageRow) => {
        DebugReadout({ label: row.key, value: row.value, code: true })
      }, (row: StorageRow) => row.type + ':' + row.key)
    }.groupStyle()
  }
  @Builder
  private webStorageTab() {
    Column({ space: 6 }) {
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('localStorage', () => this.model.loadWebStorage('local'), true)
        this.action('sessionStorage', () => this.model.loadWebStorage('session'))
        this.action('Cookie', () => this.model.loadWebCookies())
      }
      if (!this.model.webStorage.length && !this.model.webCookies.length) {
        this.emptyState(this.text('尚未读取存储；值默认脱敏', 'Storage not read yet. Values are redacted by default.'))
      }
      ForEach(this.model.webStorage, (row: StorageRow) => {
        DebugReadout({ label: row.key, value: row.value, code: true })
      }, (row: StorageRow) => row.type + ':' + row.key)
      ForEach(this.model.webCookies, (row: HeaderEntry) => {
        DebugReadout({ label: 'Cookie · ' + row.key, value: row.value, code: true })
      }, (row: HeaderEntry) => 'cookie:' + row.key)
    }.groupStyle()
  }
  @Builder
  private webNetworkTab() {
    Column({ space: 6 }) {
      this.note(this.text('仅宿主转发 onResourceLoad/onInterceptRequest 的摘要；不含头与正文。', 'Summaries forwarded by the host from onResourceLoad or onInterceptRequest. Headers and bodies are excluded.'))
      ForEach(this.model.requests.filter((record: NetworkRecord) => record.source === 'web').slice(-50),
        (record: NetworkRecord) => {
          DebugReadout({ label: record.request.method + ' · ' + statusText(record.response.status) + ' · ' +
            durationText(record.durationMs), value: record.request.url, code: true })
        }, (record: NetworkRecord) => record.id)
      if (!this.model.requests.some((record: NetworkRecord) => record.source === 'web')) {
        this.emptyState(this.text('尚无 Web 资源摘要；需宿主转发事件', 'No web resource summaries. The host must forward events.'))
      }
    }.groupStyle()
  }
  @Builder
  private webDetail() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          Text(this.webDescriptor()?.label ?? this.model.webId).fontSize(16).fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.font_primary')).width('100%').wordBreak(WordBreak.BREAK_ALL)
          Text(this.statusLabel(this.webDescriptor()?.status ?? '') + (this.webDescriptor()?.page ?
            ' · ' + this.webDescriptor()?.page : '') + ((this.webDescriptor()?.injectionMs ?? -1) >= 0 ?
            this.text(' · 注入 ', ' · Injection: ') + this.webDescriptor()?.injectionMs + 'ms' : '')).fontSize(12)
            .fontColor($r('sys.color.font_secondary')).width('100%').wordBreak(WordBreak.BREAK_ALL)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        this.action(this.text('刷新', 'Refresh'), () => this.model.refreshWebInfo())
      }.width('100%')
      PanelTabs({ english: this.model.isEnglish(), target: this.model.touchTarget,
        labels: [this.text('概览', 'Overview'), this.text('控制台', 'Console'), 'DOM', this.text('存储', 'Storage'),
          this.text('网络', 'Network')],
        values: ['overview', 'console', 'dom', 'storage', 'network'], counts: [0, 0, this.model.webDom.length,
          this.model.webStorage.length + this.model.webCookies.length, 0],
        wrap: true, active: this.model.webTab, change: (value: string) => {
          this.model.webTab = value;
          if (value === 'console') { this.model.refreshWebInfo(); }
        } })
      if (this.model.webTab === 'overview') { this.webOverview() }
      else if (this.model.webTab === 'console') { this.webConsoleTab() }
      else if (this.model.webTab === 'dom') { this.webDomTab() }
      else if (this.model.webTab === 'storage') { this.webStorageTab() }
      else { this.webNetworkTab() }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  private setWebConsole(enabled: boolean): void {
    this.preference.webConsole = enabled;
    const targets: WebDescriptor[] = this.model.webs.filter((web: WebDescriptor) => web.enabled);
    if (!targets.length) {
      this.model.notify(enabled ? this.text('已开启页面内控制台；启用页面后注入', 'Console on. It will be injected when the page is enabled.') : this.text('已关闭页面内控制台', 'In-page console off'));
      return;
    }
    this.model.run(async () => {
      for (const web of targets) {
        await this.model.runtime.web.configure(web.id, true, web.selectedPage, enabled);
      }
      this.model.notify(enabled ? this.text('已注入页面内控制台', 'In-page console injected') : this.text('已关闭控制台，保留日志转发', 'Console off. Logs are still forwarded.'));
    });
  }
  @Builder
  private crashCard(crash: CrashCase) {
    Column({ space: 6 }) {
      this.note(timeText(crash.timestamp) + ' · ' + crash.type + '\n' + crash.missing.join('\n'))
      this.note(this.text('会话 ', 'Session ') + (crash.session || this.text('未关联', 'Unlinked')) + this.text('\n最后落盘 ', '\nLast flush ') + timeText(crash.lastFlushedAt))
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('查看堆栈', 'View stack'), () => this.model.showCrash(crash))
        this.action(crash.session ? this.text('导出关联会话', 'Export linked session') : this.text('导出故障包', 'Export fault bundle'), () => this.model.run(() => this.model.exportIssue(false, crash.id)))
      }
    }.groupStyle().id('quallens.crash.' + crash.id)
  }
  @Builder
  private timeline() {
    if (this.model.detail) { this.eventDetail(this.model.detail) }
    else if (this.model.crashDetail) {
      Column({ space: 8 }) {
        this.note(() => timeText(this.model.crashDetail?.timestamp ?? 0) + ' · ' + this.model.crashDetail?.type)
        this.note(() => this.text('会话 ', 'Session ') + (this.model.crashDetail?.session || this.text('未关联', 'Unlinked')) + this.text('\n缺失：', '\nMissing: ') +
          (this.model.crashDetail?.missing.join('，') || this.text('无', 'None')))
        Flex({ wrap: FlexWrap.Wrap }) {
          this.evidenceAction('quallens.related.crash', this.text('查看崩溃前轨迹', 'View trace before crash'), () => this.model.openCrashTrail())
          this.action(this.model.crashDetail?.session ? this.text('导出关联会话', 'Export linked session') : this.text('导出故障包', 'Export fault bundle'), () => this.model.run(() =>
            this.model.exportIssue(false, this.model.crashDetail?.id ?? '')))
        }
        this.code(() => this.model.crashDetail?.stack ?? '')
      }.groupStyle()
    } else {
      Column({ space: 6 }) {
        PanelTabs({ english: this.model.isEnglish(), target: this.model.touchTarget,
          labels: [this.text('轨迹', 'Trace'), this.text('系统 Crash', 'System crashes')], values: ['trace', 'crash'],
          counts: [this.model.timeline().length, this.model.replay ? (this.model.replay.faultText ? 1 : 0) : this.model.crashes.length],
          active: this.model.timelineTab, change: (value: string) => { this.model.timelineTab = value; } })
        if (this.model.timelineTab === 'trace') { this.traceTab() } else { this.crashTab() }
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
  }
  private relatedEmptyText(): string {
    switch (this.model.related?.status) {
      case 'har': return this.text('HAR 导入记录没有本会话 Trace 证据', 'Imported HAR records have no trace evidence for this session.');
      case 'no-trace': return this.text('没有可用的完整 TraceID', 'No complete trace ID available.');
      case 'expired': return this.text('请求、日志或关联事件已淘汰，或未留存', 'The request, logs or related events were not retained or have been evicted.');
      case 'no-session': return this.text('无可关联会话：身份不匹配或会话已被置换', 'No linked session. The identity differs or the session was replaced.');
      case 'no-events': return this.text('该时间窗没有留存事件', 'No retained events in this time window.');
      default: return this.text('本会话没有留存的同 Trace 记录', 'No records with this trace were retained for this session.');
    }
  }
  private crashCoverage(): string {
    const source = this.model.related;
    if (!source || source.status === 'no-session') { return ''; }
    const coverage = source.events.length ? timeText(source.firstTimestamp) + this.text(' 至 ', ' to ') + timeText(source.lastTimestamp) : this.text('无留存事件', 'No retained events');
    return (source.previous ? this.text('上一会话 · 仅落盘片段', 'Previous session · Saved events only') : this.text('当前会话', 'Current session')) + this.text('\n实际事件覆盖：', '\nActual event coverage: ') + coverage +
      this.text('\n缓冲区窗口：', '\nBuffer window: ') + (source.windowMs > 0 ? String(source.windowMs / 1000) + this.text(' 秒', ' s') : this.text('未知', 'Unknown')) +
      this.text('；最后落盘：', '; last flush: ') + timeText(source.flushedAt);
  }
  @Builder
  private relatedEventDetail(event: RuntimeEvent) {
    if (this.model.related?.kind === 'crash' && event.kind === 'network') {
      Column({ space: 8 }) {
        this.note(this.text('仅显示当时留存的网络摘要，不补入当前请求详情。', 'Shows only network summaries retained at the time. Current request details are excluded.'))
        this.note(timeText(event.timestamp))
        this.code(event.text)
      }.groupStyle()
    } else {
      this.eventDetail(event)
    }
  }
  @Builder
  private relatedDetail() {
    // Read tracked state in this Builder so a refresh can replace a selected row with the empty state.
    if (this.model.relatedRequest()) { this.requestDetail(this.model.relatedRequest() as NetworkRecord, true) }
    else if (this.model.relatedEvent()) { this.relatedEventDetail(this.model.relatedEvent() as RuntimeEvent) }
    else { this.emptyState(this.text('所选记录已淘汰或未留存，返回查看其余记录', 'This record was evicted or never saved. Go back to see remaining records.')) }
  }
  @Builder
  private relatedEvidence() {
    if (this.model.related?.kind === 'crash') {
      Column({ space: 6 }) {
        this.heading(this.text('轨迹有限 · 时间相关', 'Partial trace · Related by time'))
        this.note(this.text('只查看发生前最多 120 秒的留存事件，不能据此认定崩溃原因。', 'Shows up to 120 seconds of retained events before the crash. Timing alone does not identify the cause.'))
        if (this.model.related?.status !== 'no-session') { this.note(() => this.crashCoverage()) }
      }.groupStyle().id('quallens.related.coverage')
    }
    if (this.model.relatedDetailId) {
      this.relatedDetail()
    } else if (!this.model.relatedCount()) {
      this.emptyState(this.relatedEmptyText())
    } else {
      this.note(() => this.model.relatedCount() + this.text(' 条留存记录', ' retained records'))
      if (this.model.related?.kind === 'requests') {
        this.requestRows(true)
      } else {
        Column() {
          ForEach(this.model.relatedEventRows(), (event: RuntimeEvent) => { this.eventRow(event, true) },
            (event: RuntimeEvent) => event.id)
        }.width('100%').borderRadius(PanelTheme.cardRadius).clip(true)
      }
      this.pager(this.model.relatedPage, this.model.relatedCount(), RELATED_PAGE_SIZE,
        (page: number) => this.model.showRelatedPage(page))
    }
  }
  @Builder
  private traceTab() {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          Text(this.model.replay ? this.text('只读回放', 'Read-only replay') : this.text('当前轨迹', 'Current trace')).fontSize(this.metrics().titleSize)
            .fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
          Text(this.model.replay ? this.text('导入的问题包，不写入当前会话', 'Imported issue bundle. Current session is unchanged.') : this.model.journalFlushedAt > 0 ?
            this.text('最后成功落盘 ', 'Last saved: ') + timeText(this.model.journalFlushedAt) : this.text('尚无成功落盘', 'No successful save yet'))
            .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%')
      if (!this.model.replay && this.model.journalError) { this.note(this.model.journalError) }
      if (!this.model.replay || this.model.replay.manifest.scope !== 'device-faultlog') {
        this.note(this.text('快照因容量或时间窗覆盖的轨迹：', 'Trace entries evicted by time or size: ') +
          (this.model.replay ? this.model.replay.session.stats.overwritten : this.model.journalOverwritten))
      }
      TextInput({ text: this.model.timelineQuery, placeholder: this.text('搜索事件 / Trace / 页面', 'Search events, traces or pages') })
        .maxLength(512).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id('quallens.input.timeline.query')
        .onChange((value: string) => { this.model.timelineQuery = value; this.model.timelinePage = 0; })
        .accessibilityText(this.text('搜索轨迹事件', 'Search trace events'))
      if (this.timelineFilterOpen) {
        this.choices(['', 'mark', 'page', 'log', 'network', 'state', 'frame-gap'], () => this.model.timelineKind,
          (value: string) => { this.model.timelineKind = value; this.model.timelinePage = 0; })
        if (!this.model.replay) {
          this.compactField('quallens.input.timeline.mark', this.text('手动标记', 'Manual marker'), this.text('输入后记录标记', 'Enter marker text'), () => this.model.markText,
            (value: string) => { this.model.markText = value; })
          this.action(this.text('记录标记', 'Record marker'), () => {
            if (this.model.markText.trim()) {
              this.model.runtime.events.mark(this.model.markText); this.model.markText = ''; this.model.refresh();
            }
          })
        }
      }
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('导入问题包', 'Import issue bundle'), () => this.model.run(() => this.model.importIssue()))
        if (this.model.replay) {
          this.action(this.text('返回当前会话', 'Back to current session'), () => { this.model.replay = undefined; this.model.timelinePage = 0; })
        } else {
          this.action(this.text('导出问题包', 'Export issue bundle'), () => this.model.run(() => this.model.exportIssue()), true)
          this.action(this.text('附内存快照导出', 'Export with memory snapshot'), () => this.model.run(() => this.model.exportIssue(true)))
        }
      }
    }.groupStyle()
    Column() {
      ForEach(this.model.timeline().slice(this.model.timelinePage * 100, (this.model.timelinePage + 1) * 100),
        (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
    if (!this.model.timeline().length) { this.emptyState(this.text('没有匹配的轨迹事件', 'No matching trace events')) }
    this.pager(this.model.timelinePage, this.model.timeline().length, 100,
      (page: number) => { this.model.timelinePage = page; })
  }
  @Builder
  private crashTab() {
    Column({ space: 8 }) {
      if (this.model.replay) {
        this.note(this.text('问题包 · ', 'Issue bundle · ') + this.model.replay.manifest.bundle)
        this.note(this.model.replay.manifest.scope === 'device-faultlog' ?
          this.text('设备故障日志 · 无应用会话。请在同一构建中手动复现；导入不会执行操作。', 'Device fault log · No app session. Reproduce in the same build. Importing does not replay actions.') :
          this.text('请按包中轨迹手动复现；导入不会执行操作。', 'Follow the trace to reproduce manually. Importing does not replay actions.'))
        if (this.model.replay.manifest.missing.length) {
          this.note(this.model.replay.manifest.missing.slice(0, 6).join('\n').slice(0, 1500))
        }
        if (this.model.replay.faultText) {
          this.code(this.model.replay.faultText.slice(0, 32768))
          if (this.model.replay.faultText.length > 32768) { this.note(this.text('预览仅显示前 32768 字符；原件仍在包内。', 'Preview shows the first 32,768 characters. The bundle contains the original.')) }
        } else { this.emptyState(this.text('问题包没有关联的系统故障日志', 'No linked system fault log in this bundle')) }
      } else {
        Row({ space: 8 }) {
          Text(this.text('系统 Crash · ', 'System crashes · ') + this.model.runtime.faults.status).fontSize(this.metrics().titleSize)
            .fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
          Text(this.model.crashes.length + this.text(' 条', ' records')).fontSize(11).fontColor($r('sys.color.font_secondary'))
        }.width('100%')
        this.note(this.text('仅展示实际取得的系统事件；缺少会话身份的条目不推断关联。', 'Shows captured system events only. An event without a session identity is not linked.'))
        if (!this.model.crashes.length) {
          this.emptyState(this.text('暂无可关联的 Crash；', 'No linked crash; ') + this.model.runtime.faults.status)
        } else {
          ForEach(this.model.crashes, (crash: CrashCase) => { this.crashCard(crash) },
            (crash: CrashCase) => crash.id)
        }
      }
    }.groupStyle()
  }
  @Builder
  private storage() {
    this.resources()
    if (!this.model.resourceId && this.model.backupText) {
      Row({ space: 8 }) {
        Text(this.text('最近清理备份', 'Latest cleanup backup')).fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
        Button({ type: ButtonType.Normal }) {
          Text(this.text('查看', 'View')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .onClick(() => { this.sheetMode = 'backup-view'; })
          .accessibilityText(this.text('查看最近清理备份', 'View latest cleanup backup'))
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 4 })
        .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(PanelTheme.cardRadius)
    }
    if (!this.model.resourceId) {
      Row({ space: 8 }) {
        Text(this.text('恢复默认调试态', 'Restore debug defaults')).fontSize(this.metrics().bodySize).fontColor($r('sys.color.warning')).layoutWeight(1)
        Button({ type: ButtonType.Normal }) {
          Text(this.text('执行', 'Run')).fontSize(12).fontColor($r('sys.color.warning'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(async () => {
            if (await this.model.confirm(this.text('恢复默认调试态', 'Restore debug defaults'), this.text('恢复宿主定义的安全默认配置，并执行其资源重置钩子。不会删除未授权业务数据。', 'Restores safe host defaults and runs the host reset hooks. Unauthorized data will not be removed.'))) {
              await this.model.runtime.configuration.restoreDefaults();
            }
          })).accessibilityText(this.text('恢复默认调试态', 'Restore debug defaults'))
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 4 })
        .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(PanelTheme.cardRadius)
    }
  }
  @Builder
  private pluginEntryRow(row: PluginItem) {
    Column({ space: 6 }) {
      this.heading(() => row.item.label)
      this.note(() => row.item.id + ' · ' + row.item.status + this.text('\n权限：', '\nPermissions: ') +
        row.item.permissions.join(', '))
      if (row.item.error) { this.code(() => row.item.error) }
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action(this.text('打开', 'Open'), () => this.model.run(() => this.model.showPlugin(row.item.id)), true)
        if (row.item.status === 'failed') {
          this.action(this.text('重试初始化', 'Retry initialization'),
            () => this.model.run(() => this.model.runtime.plugins.retry(row.item.id)))
        }
        this.actionDanger(this.text('停用', 'Disable'), () => this.model.run(async () => {
          const plugin = row.item;
          const reason = this.text('注销 ', 'Unregister ') + plugin.label + this.text(' 并释放其资源；下次启动由宿主重新注册。',
            ' and release its resources. The host registers it at the next launch.');
          if (await this.model.confirm(this.text('停用模块', 'Disable extension'), reason)) {
            await this.model.runtime.plugins.unregister(plugin.id);
          }
        }))
      }
    }.groupStyle()
  }
  @Builder
  private plugins() {
    if (this.model.selectedPlugin) {
      Column({ space: 8 }) {
        StructuredValue({ english: this.model.isEnglish(), maxHeight: 400,
          text: this.model.pluginContent || this.text('模块未返回内容，检查模块状态', 'No content. Check the extension status.') })
      }.groupStyle()
    } else {
      this.note(this.text('进程内接口隔离；异常模块可重试，同步死循环与进程崩溃不在隔离范围内。', 'Failed extensions can be retried. The in-process API cannot isolate synchronous infinite loops or process crashes.'))
      Repeat(this.model.plugins).each((row: PluginItem) => {
        this.pluginEntryRow(row)
      }).key((plugin: PluginDescriptor) => plugin.id)
      if (!this.model.plugins.length) { this.emptyState(this.text('暂无注册扩展', 'No extensions registered')) }
    }
  }
  @Builder
  private storageEditor() {
    Column({ space: 8 }) {
      this.heading(this.text('编辑记录', 'Edit record'))
      this.note(this.text('值按原始类型写入；删除与清空在确认后执行。', 'Writes preserve the value type. Deleting and clearing require confirmation.'))
      this.field('quallens.input.data.key', this.text('记录 Key', 'Record key'), () => this.model.editKey,
        (value: string) => { this.model.editKey = value; })
      this.field('quallens.input.data.value', this.text('新值（保持原类型）', 'New value (keep original type)'), () => this.model.editValue,
        (value: string) => { this.model.editValue = value; }, 16384)
      this.switchRow(this.text('先备份', 'Back up first'), this.text('最多 64KiB；失败则不执行清理', 'Up to 64 KiB. Cleanup stops if backup fails.'), () => this.model.backup,
        (value: boolean) => { this.model.backup = value; })
      Flex({ wrap: FlexWrap.Wrap }) {
        if (this.selectedResourceKind() !== 'database' && this.selectedResourceKind() !== 'cache') {
          this.action(this.text('保存修改', 'Save changes'), () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('set')); }, true)
        }
        this.actionDanger(this.text('删除记录', 'Delete record'), () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('delete')); })
        this.action(this.text('取消', 'Cancel'), () => { this.sheetMode = ''; })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private stateViewer() {
    if (this.sheetState) {
      Column({ space: 8 }) {
        this.heading(this.sheetState.label + ' · ' + this.sheetState.model)
        this.note(this.text('组件 ', 'Component ') + this.sheetState.componentId + this.text('\n更新 ', '\nUpdates: ') + this.sheetState.updates +
          this.text(' · 布局 ', ' · Layouts: ') + this.sheetState.layouts + this.text(' · 绘制 ', ' · Draws: ') + this.sheetState.draws +
          this.text('\n历史 ', '\nHistory: ') + this.sheetState.history.length + this.text(' 条', ' records') +
          (this.sheetState.canApply ? this.text(' · 可回放', ' · Can replay') : this.text(' · 宿主未提供写回', ' · Host does not support applying history')) +
          this.text('\n影响：', '\nAffected: ') + this.sheetState.affectedComponents.join('，'))
        this.code(this.sheetState.value || '—')
        Flex({ wrap: FlexWrap.Wrap }) {
          if (this.sheetState.canApply && this.sheetState.history.length > 1) {
            this.action(this.text('回放上一条', 'Replay previous state'), () => {
              const id: string = this.sheetState?.id ?? '';
              const index: number = (this.sheetState?.history.length ?? 1) - 2;
              this.sheetMode = ''; this.model.travelState(id, index);
            })
            this.action(this.text('回到最初', 'Restore initial state'), () => {
              const id: string = this.sheetState?.id ?? '';
              this.sheetMode = ''; this.model.travelState(id, 0);
            })
          }
          this.action(this.text('关闭', 'Close'), () => { this.sheetMode = ''; })
        }
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
  }
  @Builder
  private panelSheet() {
    if (this.sheetMode === 'web-snapshot') {
      Column({ space: 8 }) {
        this.heading(this.text('Web 页面快照', 'Web page snapshot'))
        if (this.model.webSnapshot) {
          Image(this.model.webSnapshot).width('100%').layoutWeight(1).objectFit(ImageFit.Contain)
            .accessibilityText(this.text('已放大的 Web 页面快照', 'Enlarged web page snapshot'))
        }
        this.action(this.text('关闭快照', 'Close snapshot'), () => { this.sheetMode = ''; })
      }.width('100%').height('100%').padding(12)
    } else {
    Scroll() {
      Column({ space: 10 }) {
        if (this.sheetMode === 'storage-edit') { this.storageEditor() }
        else if (this.sheetMode === 'env-edit') { this.environmentEditor() }
        else if (this.sheetMode === 'state-view') { this.stateViewer() }
        else if (this.sheetMode === 'logs-settings') { this.logsSettings() }
        else if (this.sheetMode === 'perf-settings') { this.performanceSettings() }
        else if (this.sheetMode === 'capture-view') { this.captureViewer() }
        else if (this.sheetMode === 'storage-actions') { this.storageActions() }
        else if (this.sheetMode === 'backup-view') { this.backupViewer() }
      }.padding(16).width('100%')
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
    }
  }
  private pageTitle(name: string): string {
    if (name === 'quallens.network') {
      if (this.model.requestEditor) { return this.model.selectedRequest ? this.text('编辑并重放', 'Edit and replay') : this.text('构造请求', 'New request'); }
      if (this.model.selectedRequest && !this.wide()) { return this.text('请求详情', 'Request details'); }
      return this.text('网络与模拟', 'Network and mocks');
    } else if (name === 'quallens.logs' && this.model.detail) {
      return this.text('日志详情', 'Log details');
    } else if (name === 'quallens.timeline') {
      if (this.model.detail) { return this.text('轨迹详情', 'Trace details'); }
      if (this.model.crashDetail) { return this.text('Crash 详情', 'Crash details'); }
    } else if (name === 'quallens.performance' && this.model.detail) {
      return this.text('性能事件详情', 'Performance event details');
    } else if ((name === 'quallens.storage' || name === 'quallens.data') && this.model.resourceId && !this.wide()) {
      return this.resourceLabel(this.model.resourceId);
    } else if (name === 'quallens.plugins' && this.model.selectedPlugin) {
      return this.model.plugins.find((plugin: PluginDescriptor) => plugin.id === this.model.selectedPlugin)?.label ??
        this.text('扩展模块', 'Extension');
    } else if (name.startsWith('quallens.ext:')) {
      return this.model.extensionDescriptor()?.title ?? this.text('扩展面板', 'Extension panel');
    }
    return this.title(name);
  }
  private pageFilter(name: string): boolean {
    if (name === 'quallens.network') {
      return !this.model.requestEditor && (this.wide() || !this.model.selectedRequest);
    }
    if (name === 'quallens.logs') { return !this.model.detail; }
    if (name === 'quallens.timeline') { return !this.model.detail && !this.model.crashDetail; }
    return false;
  }
  /** 页头筛选开关直接读 @Local，避免嵌套 Builder 按值传参缓存导致文案不刷新。 */
  private filterOpen(name: string): boolean {
    if (name === 'quallens.network') { return this.networkFilterOpen; }
    if (name === 'quallens.logs') { return this.logsFilterOpen; }
    return this.timelineFilterOpen;
  }
  private flipFilter(name: string): void {
    if (name === 'quallens.network') { this.networkFilterOpen = !this.networkFilterOpen; }
    else if (name === 'quallens.logs') { this.logsFilterOpen = !this.logsFilterOpen; }
    else { this.timelineFilterOpen = !this.timelineFilterOpen; }
  }
  @Builder
  private destination(name: string) {
    HdsNavDestination() {
      if (name.startsWith('quallens.ext:')) {
        ExtensionPanel({ registry: this.model.runtime.extensions,
          language: this.text('zh-CN', 'en'),
          descriptor: this.model.extensionDescriptorOrEmpty(name.slice('quallens.ext:'.length)),
          extensionId: name.slice('quallens.ext:'.length) })
          .id('quallens.page.' + name)
      } else {
      Scroll(this.model.scroller(name)) {
        Column({ space: this.metrics().itemGap }) {
          if (name === 'quallens.overview') { this.overview() }
          else if (name === 'quallens.environment') { this.environment() }
          else if (name === 'quallens.design') { this.design() }
          else if (name === 'quallens.network') { this.network() }
          else if (name === 'quallens.data') { this.data() }
          else if (name === 'quallens.logs') { this.logs() }
          else if (name === 'quallens.performance') { this.performance() }
          else if (name === 'quallens.web') { this.web() }
          else if (name === 'quallens.timeline') { this.timeline() }
          else if (name === 'quallens.related') { this.relatedEvidence() }
          else if (name === 'quallens.storage') { this.storage() }
          else if (name === 'quallens.plugins') { this.plugins() }
        }.padding(this.metrics().pagePadding).width('100%').id('quallens.page.' + name)
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
        .id('quallens.scroll.' + name)
      }
    }.hideTitleBar(true)
      .onBackPressed(() => this.model.back())
  }
  private title(name: string): string {
    const item = PANEL_MODULES.find((module: PanelModule) => 'quallens.' + module.id === name);
    return item ? this.text(item.title, item.titleEn) : this.text('调试面板', 'Debug panel');
  }
  build() {
    Column() {
      this.header()
      Divider().strokeWidth(PanelTheme.divider).color($r('sys.color.comp_background_tertiary'))
      if (this.model.error && !this.model.mockEditorOpen) {
        Text(this.text('操作未完成：', 'Action failed: ') + this.model.error)
          .fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT).width('100%')
          .padding({ left: this.metrics().pagePadding, right: this.metrics().pagePadding, top: 6, bottom: 6 })
          .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
          .accessibilityText(this.text('操作未完成：', 'Action failed: ') + this.model.error)
      }
      HdsNavigation(this.model.paths) { this.home() }
        .hideTitleBar(true).mode(NavigationMode.Stack).navDestination(this.destination)
        .width('100%').layoutWeight(1).id('quallens.navigation')
    }.width('100%').height('100%').backgroundColor($r('sys.color.background_secondary'))
      .borderRadius({ topLeft: PanelTheme.sheetRadius, topRight: PanelTheme.sheetRadius }).clip(true)
      .onAreaChange((_previous: Area, current: Area) => {
        const width: number = typeof current.width === 'number' ? current.width : 0;
        const next: number = Math.round(width);
        if (next > 0 && next !== this.panelWidth) { this.panelWidth = next; }
      })
      .bindSheet(this.sheetMode.length > 0, this.panelSheet(), {
        height: this.sheetMode === 'logs-settings' ? SheetSize.MEDIUM : SheetSize.LARGE, dragBar: true, showClose: true,
        onDisappear: () => {
          this.sheetMode = ''; this.sheetState = undefined;
          this.sheetCapture = undefined; this.model.captureDetail = undefined;
          this.model.closeEnvEditor();
        }
      })
  }
}

@ComponentV2
struct PanelSwitch {
  @Param value: boolean = false;
  @Param busy: boolean = false;
  @Param label: string = '';
  @Event changed: (value: boolean) => void = () => {};
  @Local draft: boolean = false;
  private live: boolean = false;
  aboutToAppear(): void { this.draft = this.value; this.live = true; }
  aboutToDisappear(): void { this.live = false; }
  @Monitor('value', 'busy')
  synchronize(): void {
    if (!this.busy) { this.draft = this.value; }
  }
  build() {
    Toggle({ type: ToggleType.Switch, isOn: this.draft }).enabled(!this.busy)
      .onChange((value: boolean) => {
        // Native value reconciliation also emits onChange. Only a new user value starts work.
        if (!this.live || this.busy || value === this.draft) { return; }
        this.draft = value;
        this.changed(value);
      }).accessibilityText(this.label).constraintSize({ minWidth: 48, minHeight: 48 })
  }
}

@ComponentV2
struct FlagEditor {
  @Require @Param model: DebugPanelModel;
  @Require @Param flag: FlagDefinition;
  @Param value: string = '';
  @Local draft: string = '';
  @Local editing: boolean = false;
  private focusGesture: FieldFocusGesture = new FieldFocusGesture();
  private inputId(): string { return 'quallens.input.flag.' + this.flag.key; }
  private inputTouch(event: TouchEvent): void {
    const points: TouchObject[] = event.changedTouches.length ? event.changedTouches : event.touches;
    if (!points.length) {
      if (event.type === TouchType.Cancel) { this.focusGesture.cancel(); }
      return;
    }
    const point: TouchObject = points[0];
    const id: string = this.inputId();
    if (event.type === TouchType.Down) {
      this.focusGesture.begin(id, point.windowX, point.windowY, this.editing);
    } else if (event.type === TouchType.Move) {
      this.focusGesture.move(id, point.windowX, point.windowY);
    } else if (event.type === TouchType.Up) {
      const target: string = this.focusGesture.end(id, point.windowX, point.windowY);
      if (target) { this.model.prepareFieldFocus(target); }
    } else if (event.type === TouchType.Cancel) {
      this.focusGesture.cancel();
    }
  }
  aboutToAppear(): void { this.draft = this.value; }
  build() {
    Column({ space: 6 }) {
      Text(this.flag.label + ' · ' + this.flag.effect).fontSize(14).fontColor(PANEL_PRIMARY_TEXT)
      Text(this.model.label('有效/待生效值：', 'Effective or pending value: ') + this.value).fontSize(12).fontColor($r('sys.color.font_secondary'))
      TextInput({ text: this.draft }).constraintSize({ minHeight: 44 }).fontSize(15).maxLength(4096)
        .id(this.inputId()).focusOnTouch(this.editing)
        .onTouch((event: TouchEvent) => this.inputTouch(event))
        .onEditChange((editing: boolean) => {
          this.editing = editing;
          if (editing) { this.focusGesture.cancel(); this.model.cancelFieldFocus(); }
        })
        .onChange((value: string) => { this.draft = value; })
        .accessibilityText(this.flag.label)
      Button(this.model.label('应用', 'Apply')).constraintSize({ minHeight: 40 }).enabled(!this.model.busy).onClick(() => this.model.run(async () => {
        await this.model.runtime.configuration.setFlag(this.flag.key,
          typeof this.flag.defaultValue === 'number' ? Number(this.draft) : this.draft);
      }))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
