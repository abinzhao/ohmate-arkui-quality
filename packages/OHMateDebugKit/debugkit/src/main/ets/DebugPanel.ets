import { HdsNavigation, HdsNavDestination } from '@kit.UIDesignKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { DebugPanelModel, PANEL_MODULES, PanelModule } from './DebugPanelModel';
import { PanelMetrics, PanelTheme, PanelPreference, panelPreference } from './PanelTheme';
import { PerformanceChart } from './PerformanceChart';
import { ComponentRecord } from './ComponentInspector';
import { WebDescriptor } from './WebDebug';
import { CaptureRecord, PerformanceSample, TimingRecord } from './Performance';
import { CrashCase } from './PlatformDiagnostics';
import { InfoField } from './RuntimeInfo';
import { timeText, sizeText } from './PanelLogic';
import { redact } from './EventStore';
import { FieldFocusGesture } from './InputFocus';
import {
  ConfigEntry, EnvironmentDefinition, FlagDefinition, RuntimeEvent, NetworkRecord,
  StorageDescriptor, StorageRow, StateSample, PluginDescriptor, LogLevel, HeaderEntry, MockDefinition
} from './RuntimeTypes';

// API26 HAR navigation reads the compiler's shared module name before visiting
// component resources. Resolve this used resource first for deterministic output.
const PANEL_PRIMARY_TEXT: Resource = $r('sys.color.font_primary');

type PanelText = string | (() => string);
type PanelBoolean = boolean | (() => boolean);
type PanelChoices = string[] | (() => string[]);
/** 请求对比的一行：数值只取自已记录的请求，不推断差异原因。 */
interface DiffRow { label: string; base: string; current: string }
interface MetricStats { current: number; average: number; peak: number; count: number }
function readText(value: PanelText): string { return typeof value === 'string' ? value : value(); }
function readBoolean(value: PanelBoolean): boolean { return typeof value === 'boolean' ? value : value(); }
function readChoices(value: PanelChoices): string[] { return typeof value === 'function' ? value() : value; }
function choiceLabel(value: string): string {
  const labels: Record<string, string> = {
    '': '全部', 'system': '跟随系统', 'light': '浅色', 'dark': '深色', 'zh-CN': '中文', 'en': 'English',
    'resources': '本地资源', 'states': '页面数据', 'components': '组件结构', 'database': '数据库',
    'preferences': '首选项', 'appstorage-v1': 'V1 状态', 'appstorage-v2': 'V2 状态', 'cache': '缓存',
    'debug': '调试', 'info': '信息', 'warn': '警告', 'error': '错误',
    'mark': '标记', 'page': '页面', 'log': '日志', 'network': '网络', 'state': '状态', 'frame-gap': '绘制间隔'
  };
  return labels[value] ?? value;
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
  @Local mockOpen: boolean = false;
  @Local panelWidth: number = 0;
  @Local compare: NetworkRecord | undefined = undefined;
  @Local sheetMode: string = '';
  @Local sheetState: StateSample | undefined = undefined;
  @Local sheetCapture: CaptureRecord | undefined = undefined;
  @Local dialogRow: StorageRow | undefined = undefined;
  @Local perfTab: string = 'events';
  @Local mockInterface: string = '';
  @Local mockScenario: string = '';
  @Local mockStatus: string = '200';
  @Local mockBody: string = '{}';
  @Local mockDelay: string = '0';
  private dialogId: number = -1;
  private focusGesture: FieldFocusGesture = new FieldFocusGesture();
  private preference: PanelPreference = panelPreference();

  aboutToAppear(): void {
    // 旧版本只持久化密度；缺省字段按关闭处理，避免读取 undefined。
    if (typeof this.preference.webConsole !== 'boolean') { this.preference.webConsole = false; }
  }
  private metrics(): PanelMetrics { return new PanelMetrics(); }
  private wide(): boolean { return this.panelWidth >= 640; }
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
    this.model.notify('已复制到剪贴板');
  }
  private diffRows(record: NetworkRecord, base: NetworkRecord): DiffRow[] {
    return [
      { label: '状态', base: String(base.response.status), current: String(record.response.status) },
      { label: '耗时', base: base.durationMs + 'ms', current: record.durationMs + 'ms' },
      { label: '请求头', base: String(base.request.headers.length), current: String(record.request.headers.length) },
      { label: '响应头', base: String(base.response.headers.length), current: String(record.response.headers.length) },
      { label: '请求体', base: sizeText(base.request.body.length), current: sizeText(record.request.body.length) },
      { label: '响应体', base: sizeText(base.response.body.length), current: sizeText(record.response.body.length) }
    ];
  }
  private mockCount(): number { return this.model.mocks().length; }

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
    Text(readText(text) || '无内容').fontFamily('monospace').fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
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
  private actionDanger(label: PanelText, click: () => void) {
    Button({ type: ButtonType.Normal }) {
      Text(readText(label)).fontSize(12).textAlign(TextAlign.Center).fontColor($r('sys.color.warning'))
    }.constraintSize({ minHeight: PanelTheme.chipHeight, maxWidth: '100%' })
      .padding({ left: 12, right: 12 }).borderRadius(8)
      .backgroundColor($r('sys.color.comp_background_tertiary'))
      .enabled(!this.model.busy).onClick(click).margin({ right: 6, bottom: 6 })
      .accessibilityText('危险操作，' + readText(label))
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
  private switchRow(label: string, subtitle: PanelText, enabled: PanelBoolean, changed: (value: boolean) => void) {
    Row({ space: 10 }) {
      Column({ space: 1 }) { this.heading(label); this.note(subtitle) }.layoutWeight(1)
      PanelSwitch({ value: readBoolean(enabled), busy: this.model.busy, label: label, changed: changed })
    }.width('100%').constraintSize({ minHeight: 48 })
  }
  @Builder
  private choices(values: PanelChoices, selected: PanelText, change: (value: string) => void) {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(readChoices(values), (value: string) => {
        this.action(choiceLabel(value), () => change(value), () => readText(selected) === value)
      }, (value: string) => value || 'all')
    }.width('100%')
  }
  /** 激活态必须按回调读取：@Builder 按值传参不会随状态刷新样式。 */
  @Builder
  private segment(label: string, active: PanelBoolean, click: () => void) {
    Text(label).fontSize(12).textAlign(TextAlign.Center).layoutWeight(1).height(28).borderRadius(6)
      .fontColor(readBoolean(active) ? Color.White : PANEL_PRIMARY_TEXT)
      .backgroundColor(readBoolean(active) ? $r('sys.color.background_emphasize') : Color.Transparent)
      .onClick(click).accessibilityText(label)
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
    Row({ space: 6 }) {
      if (page > 0) { this.action('上一页', () => go(page - 1)) }
      Text('第 ' + String(page + 1) + ' / ' + String(Math.max(1, Math.ceil(count / pageSize))) + ' 页')
        .fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1).textAlign(TextAlign.Center)
      if ((page + 1) * pageSize < count) { this.action('下一页', () => go(page + 1)) }
    }.width('100%')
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
    if (id === 'plugins' && this.model.plugins.length) { return String(this.model.plugins.length); }
    return '';
  }
  private infoValue(label: string): string {
    const field = this.model.info.fields.find((item: InfoField) => item.label === label);
    return field && field.value ? field.value : '—';
  }
  private canGoBack(): boolean { return this.model.module.length > 0; }
  private moduleName(): string { return 'ohmate.' + this.model.module; }
  private canFilter(): boolean { return this.model.module.length > 0 && this.pageFilter(this.moduleName()); }
  private headerTitle(): string {
    return this.model.module.length > 0 ? this.pageTitle(this.moduleName()) : '调试面板';
  }
  private headerSubtitle(): string {
    if (this.model.module.length === 0) { return 'OHMate · ' + (this.model.config.environment || 'HarmonyOS'); }
    if (this.model.module === 'logs') {
      return this.model.logs.length + ' 条 · ' + (this.model.paused ? '已暂停' : '实时');
    }
    if (this.model.module === 'network') {
      return this.model.requests.length + ' 条请求 · ' + this.model.runtime.network.adapterIds().length + ' 个适配器';
    }
    if (this.model.module === 'performance') {
      return this.performanceStatus() + ' · ' + this.model.samples.length + ' 样本';
    }
    if (this.model.module === 'storage' || this.model.module === 'data') {
      return this.model.resourceId ?
        this.selectedResourceKind() + ' · ' + (this.canWrite() ? '可受控修改' : '只读') :
        this.model.resources.length + ' 个资源';
    }
    if (this.model.module === 'web') { return this.model.webs.length + ' 个已登记页面'; }
    if (this.model.module === 'timeline') { return this.model.timeline().length + ' 条轨迹'; }
    if (this.model.module === 'plugins') { return this.model.plugins.length + ' 个模块'; }
    return this.model.config.environment || 'HarmonyOS';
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
        }.width(40).height(40).backgroundColor(Color.Transparent)
          .id('ohmate.page.back').onClick(() => this.model.back()).accessibilityText('返回')
      } else {
        Text('O').width(32).height(32).textAlign(TextAlign.Center).fontSize(20).fontWeight(FontWeight.Bold)
          .fontColor($r('sys.color.font_emphasize')).accessibilityText('OHMate')
      }
      Column({ space: 1 }) {
        Text(this.headerTitle()).fontSize(PanelTheme.headingSize).fontWeight(FontWeight.Medium)
          .fontColor(PANEL_PRIMARY_TEXT).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        Text(this.headerSubtitle()).fontSize(11).fontColor($r('sys.color.font_secondary'))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (this.model.busy) { LoadingProgress().width(18).height(18) }
      if (this.canFilter()) {
        Button({ type: ButtonType.Normal }) {
          Text(this.filterOpen(this.moduleName()) ? '收起' : '筛选').fontSize(12)
            .fontColor($r('sys.color.font_emphasize'))
        }.height(32).padding({ left: 10, right: 10 }).borderRadius(8).backgroundColor(Color.Transparent)
          .id('ohmate.page.filter')
          .onClick(() => this.flipFilter(this.moduleName()))
          .accessibilityText(this.filterOpen(this.moduleName()) ? '收起筛选' : '展开筛选')
      }
      if (this.model.exportPath.length > 0) {
        Button({ type: ButtonType.Normal }) {
          Text('另存').fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(32).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(() => this.model.saveExport()))
          .accessibilityText('另存导出文件')
      }
      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.xmark')).fontSize(20).fontColor([$r('sys.color.font_secondary')])
      }.width(40).height(40).backgroundColor(Color.Transparent)
        .id('ohmate.close').onClick(() => this.model.close()).accessibilityText('关闭调试面板')
    }.width('100%').height(PanelTheme.headerHeight).padding({ left: 4, right: 4 })
  }

  @Builder
  private moduleGroup(title: string, ids: string[]) {
    Column({ space: 1 }) {
      Text(title).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary'))
        .width('100%').padding({ left: PanelTheme.padding, top: 6, bottom: 2 })
      ForEach(PANEL_MODULES.filter((item: PanelModule) => ids.includes(item.id)), (item: PanelModule) => {
        Button({ type: ButtonType.Normal }) {
          Row({ space: 10 }) {
            Stack() {
              SymbolGlyph(item.symbol).fontSize(19).fontColor([$r('sys.color.font_emphasize')])
            }.width(PanelTheme.tile).height(PanelTheme.tile)
              .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(PanelTheme.tileRadius)
            Column({ space: 1 }) {
              Text(item.title).fontSize(PanelTheme.titleSize).fontWeight(FontWeight.Medium)
                .fontColor(PANEL_PRIMARY_TEXT).width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(item.subtitle).fontSize(PanelTheme.subtitleSize).fontColor($r('sys.color.font_secondary'))
                .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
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
          .id('ohmate.module.' + item.id).enabled(!this.model.busy)
          .onClick(() => this.model.navigate(item.id)).accessibilityText(item.title + '，' + item.subtitle)
      }, (item: PanelModule) => item.id)
    }.width('100%').padding({ bottom: 4 }).borderRadius(PanelTheme.cardRadius)
      .backgroundColor($r('sys.color.comp_background_primary'))
  }
  @Builder
  private quickEntry(id: string, title: string, symbol: Resource, click: () => void) {
    Button({ type: ButtonType.Normal }) {
      Column({ space: 3 }) {
        SymbolGlyph(symbol).fontSize(18).fontColor([$r('sys.color.font_emphasize')])
        Text(title).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).maxLines(1)
      }.width('100%').padding({ top: 5, bottom: 5 })
    }.layoutWeight(1).constraintSize({ minHeight: 52 }).borderRadius(10)
      .backgroundColor($r('sys.color.comp_background_primary'))
      .id('ohmate.quick.' + id).enabled(!this.model.busy)
      .onClick(click).accessibilityText(title)
  }
  @Builder
  private statusCell(label: string, value: string) {
    Column({ space: 2 }) {
      Text(label).fontSize(10).fontColor(Color.White).opacity(0.92).width('100%')
      Text(value || '—').fontSize(12).fontWeight(FontWeight.Medium).fontColor(Color.White).width('100%')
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
            Text(this.model.runtime.events.collecting ? '调试会话进行中' : '调试采集已暂停')
              .fontSize(12).fontColor(Color.White)
            Blank()
            Text('已保留 ' + String(this.model.stats.count) + ' 条 · ' + sizeText(this.model.stats.bytes))
              .fontSize(11).fontColor(Color.White).opacity(0.92)
          }.width('100%')
          Text(this.model.config.environment || '未选择环境').fontSize(18).fontWeight(FontWeight.Bold)
            .fontColor(Color.White).width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Row({ space: this.metrics().sectionGap }) {
            this.statusCell('会话', this.infoValue('会话启动'))
            this.statusCell('构建', this.infoValue('构建'))
            this.statusCell('设备', this.infoValue('型号'))
          }.width('100%')
        }.width('100%').padding(this.metrics().pagePadding).borderRadius(PanelTheme.cardRadius)
          .backgroundColor($r('sys.color.background_emphasize'))
        Row({ space: 8 }) {
          this.quickEntry('logs', '日志', $r('sys.symbol.doc_text'), () => this.model.navigate('logs'))
          this.quickEntry('network', '抓包', $r('sys.symbol.ohos_wifi'), () => this.model.navigate('network'))
          this.quickEntry('performance', '性能', $r('sys.symbol.waveform_path_circle'), () => this.model.navigate('performance'))
          this.quickEntry('timeline', '轨迹', $r('sys.symbol.clock'), () => this.model.navigate('timeline'))
        }.width('100%')
        this.moduleGroup('环境与请求', ['overview', 'environment', 'network', 'data'])
        this.moduleGroup('运行观察', ['logs', 'performance', 'timeline'])
        this.moduleGroup('工具与资料', ['web', 'storage', 'plugins'])
      }.padding(this.metrics().pagePadding).width('100%')
    }.width('100%').height('100%').scrollBar(BarState.Auto).id('ohmate.home')
  }
  @Builder
  private overview() {
    Column({ space: 8 }) {
      this.heading('本次调试会话')
      this.note('OHMate 0.1.0 · 允许调试的非生产构建\n' + this.model.runtime.identity.build)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('刷新', () => this.model.run(async () => { await this.model.runtime.refreshInfo(); }))
        this.action('复制提单模板', () => this.model.run(async () => {
          await this.model.runtime.info.copy(this.model.info); this.model.notify('已复制提单模板');
        }))
        this.action('导出信息', () => this.model.run(() => this.model.exportText('device')))
      }
      Column() {
        ForEach(this.model.info.fields, (field: InfoField, index: number) => {
          Column({ space: 2 }) {
            Row({ space: 10 }) {
              Text(field.label).fontSize(this.metrics().bodySize).fontColor($r('sys.color.font_secondary'))
                .width(92).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(field.value || '—').fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT)
                .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .copyOption(CopyOptions.LocalDevice)
            }.width('100%').alignItems(VerticalAlign.Top)
            Text(field.source).fontSize(10).fontColor($r('sys.color.font_tertiary'))
              .width('100%').padding({ left: 102 })
          }.width('100%').padding({ top: 6, bottom: 6 })
          if (index < this.model.info.fields.length - 1) { this.rowDivider() }
        }, (field: InfoField) => JSON.stringify(field))
      }.width('100%')
      this.note(() => this.model.info.missing.join('\n'))
    }.groupStyle()
  }
  @Builder
  private environment() {
    Column({ space: 8 }) {
      this.note(() => '当前 ' + this.model.config.environment + '。切换环境会重启应用，正在填写的页面可能会丢失。')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.model.runtime.configuration.listEnvironments(), (env: EnvironmentDefinition) => {
          this.action(env.label, () => this.model.run(async () => {
            await this.model.runtime.configuration.switchEnvironment(env.id);
            this.model.notify('环境已切换');
          }), () => env.id === this.model.config.environment)
        }, (env: EnvironmentDefinition) => env.id)
      }
      ForEach(this.model.config.values, (entry: ConfigEntry) => {
        this.code(entry.key + ' = ' + this.configValue(entry) + ' · ' +
          (this.model.config.overrides.some((value: ConfigEntry) => value.key === entry.key) ? '用户覆盖' : '注册默认值'))
      }, (entry: ConfigEntry) => entry.key + ':' + this.model.config.version)
    }.groupStyle()
    Column({ space: 8 }) {
      this.heading('功能开关')
      ForEach(this.model.runtime.configuration.listFlags(), (flag: FlagDefinition) => {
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
      if (this.model.config.restart.length) {
        this.note(() => '等待重启 Ability：' + this.model.config.restart.map((entry: ConfigEntry) =>
          entry.key + '=' + this.configValue(entry)).join('，'))
      }
      if (this.model.config.pending.length) {
        this.note(() => '等待下次启动：' + this.model.config.pending.map((entry: ConfigEntry) =>
          entry.key + '=' + this.configValue(entry)).join('，'))
      }
    }.groupStyle()
    Column({ space: 8 }) {
      this.heading('显示设置')
      this.note(() => this.model.presentationScope)
      this.choices(['system', 'light', 'dark'], () => this.model.config.theme, (theme: string) => this.model.run(async () => {
        await this.model.runtime.configuration.setPresentation(theme, this.model.config.language);
      }))
      this.choices(['system', 'zh-CN', 'en'], () => this.model.config.language, (language: string) => this.model.run(async () => {
        await this.model.runtime.configuration.setPresentation(this.model.config.theme, language);
      }))
      this.note(() => this.model.runtime.configuration.notices.join('\n'))
    }.groupStyle()
  }
  private friendlyFlag(label: string): string {
    return label.replace('Mock', '模拟').replace('Heap', '内存');
  }
  private flagValue(key: string): string {
    return String(this.model.config.pending.find((entry: ConfigEntry) => entry.key === key)?.value ??
      this.model.config.restart.find((entry: ConfigEntry) => entry.key === key)?.value ??
      this.model.config.values.find((entry: ConfigEntry) => entry.key === key)?.value ?? '');
  }
  private configValue(entry: ConfigEntry): string {
    return this.isSensitive(entry.key) ? '[redacted]' : redact(String(entry.value));
  }
  private isSensitive(key: string): boolean { return /token|secret|password|cookie|authorization|api[_-]?key/i.test(key); }
  @Builder
  private headerTable(title: string, headers: HeaderEntry[]) {
    Column({ space: 3 }) {
      Text(title).fontSize(this.metrics().labelSize).fontColor($r('sys.color.font_secondary')).width('100%')
      if (!headers.length) { this.note('—') }
      ForEach(headers, (entry: HeaderEntry, index: number) => {
        Row({ space: 8 }) {
          Text(entry.key).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT)
            .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(entry.value).fontSize(11).fontFamily('monospace').fontColor($r('sys.color.font_secondary'))
            .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.width('100%')
      }, (entry: HeaderEntry, index: number) => entry.key + ':' + String(index))
    }.width('100%')
  }
  @Builder
  private comparison(record: NetworkRecord, base: NetworkRecord) {
    Column({ space: 3 }) {
      this.note('基线 ' + timeText(base.timestamp) + ' → 当前；只展示已记录数值，不推断原因。')
      this.tableHead(['项', '基线', '当前'], [2, 2, 2])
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
  private requestDetail(record: NetworkRecord) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text(record.request.method).fontSize(12).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
        Text(String(record.response.status)).fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
        Text(record.durationMs + 'ms').fontSize(11).fontColor($r('sys.color.font_secondary'))
        Blank()
        Text(timeText(record.timestamp)).fontSize(10).fontColor($r('sys.color.font_secondary'))
      }.width('100%')
      this.code(record.request.url)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('编辑并重放', () => this.model.draft(record), true)
        this.action('复制 cURL', () => this.model.run(() => this.copyText(this.curlText(record))))
        this.action(() => this.compare ? '收起对比' : '对比上一条', () => {
          if (this.compare) { this.compare = undefined; return; }
          const base: NetworkRecord | undefined = this.model.previousRequest(record);
          this.compare = base;
          if (!base) { this.model.notify('没有同方法同路径的历史请求可对比'); }
        })
      }
      if (record.stale || record.truncated) {
        this.note((record.stale ? '旧配置结果' : '') + (record.truncated ? ' · 正文截断' : ''))
      }
      if (this.compare) { this.comparison(record, this.compare) }
      this.headerTable('请求头', record.request.headers)
      this.note('请求体')
      this.code(record.request.body || '（空）')
      this.headerTable('响应头', record.response.headers)
      this.note('响应体')
      this.code(record.response.body || '（空）')
    }.groupStyle()
  }
  @Builder
  private requestEditor() {
    Column({ space: 8 }) {
      this.note('脱敏凭证已移除。鉴权由宿主客户端提供；仅可访问注册的来源。')
      this.field('ohmate.input.network.adapter', '适配器 ID', () => this.model.adapter, (value: string) => { this.model.adapter = value; })
      this.field('ohmate.input.network.interface', '接口 ID', () => this.model.interfaceId, (value: string) => { this.model.interfaceId = value; })
      this.field('ohmate.input.network.url', 'URL（含查询参数）', () => this.model.requestUrl,
        (value: string) => { this.model.requestUrl = value; }, 2048)
      this.choices(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], () => this.model.requestMethod,
        (value: string) => { this.model.requestMethod = value; })
      this.area('ohmate.input.network.headers', '请求头 · 每行 Name: value', () => this.model.requestHeaders,
        (value: string) => { this.model.requestHeaders = value; }, 16384, 104)
      this.area('ohmate.input.network.body', '请求体', () => this.model.requestBody,
        (value: string) => { this.model.requestBody = value; }, 65536, 132)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('确认并发送', () => this.model.run(() => this.model.send()), true)
      }
    }.groupStyle()
  }
  @Builder
  private network() {
    if (this.model.requestEditor) {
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
      TextInput({ text: this.model.networkQuery, placeholder: '搜索 URL / 请求体 / 响应体' })
        .maxLength(512).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(14)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id('ohmate.input.network.query')
        .onChange((value: string) => { this.model.networkQuery = value; this.model.refreshNetwork(); })
        .accessibilityText('搜索请求')
      if (this.networkFilterOpen) {
        this.field('ohmate.input.network.domain', '域名（精确）', () => this.model.domain,
          (value: string) => { this.model.domain = value; this.model.refreshNetwork(); })
        this.field('ohmate.input.network.path', '路径包含', () => this.model.requestPath,
          (value: string) => { this.model.requestPath = value; this.model.refreshNetwork(); })
        this.field('ohmate.input.network.status', '状态码', () => this.model.status,
          (value: string) => { this.model.status = value; this.model.refreshNetwork(); }, 3)
      }
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('构造请求', () => this.model.draft(), true)
        this.action('导出 HAR', () => this.model.run(() => this.model.exportText('network')))
        this.action('导入 HAR', () => this.model.run(() => this.model.importHar()))
      }
      this.note(() => '适配器：' + (this.model.runtime.network.adapterIds().join('，') || '尚未注册') +
        ' · 已记录 ' + this.model.requests.length + ' 条 · 丢弃 ' + this.model.runtime.network.dropped)
    }.groupStyle()
    this.tableHead(['方法', '状态', '路径', '耗时'], [1, 1, 4, 1])
    Column() {
      ForEach(this.model.requests.slice().reverse(), (request: NetworkRecord, index: number) => {
        Column() {
          Row({ space: 8 }) {
            Text(request.request.method).fontSize(11).fontColor($r('sys.color.font_emphasize')).width(42)
            Text(String(request.response.status)).fontSize(11).fontColor(PANEL_PRIMARY_TEXT).width(30)
            Column({ space: 1 }) {
              Text(this.pathOf(request.request.url)).fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              Text((request.source === 'har' ? 'HAR · ' : '') + this.hostOf(request.request.url) + ' · ' +
                timeText(request.timestamp) + (request.stale ? ' · 旧配置' : '') + (request.truncated ? ' · 截断' : ''))
                .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            Text(request.durationMs + 'ms').fontSize(10).fontColor($r('sys.color.font_secondary'))
              .width(46).textAlign(TextAlign.End)
          }.width('100%').constraintSize({ minHeight: this.metrics().listRow })
            .padding({ left: 10, right: 10 })
            .onClick(() => { this.compare = undefined; this.model.showRequest(request); })
            .accessibilityText(request.request.method + ' ' + this.pathOf(request.request.url) +
              '，状态 ' + request.response.status + '，耗时 ' + request.durationMs + ' 毫秒')
          if (index < this.model.requests.length - 1) { this.rowDivider() }
        }.width('100%')
      }, (request: NetworkRecord) => request.id)
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
    if (!this.model.requests.length) { this.emptyState('没有匹配的请求。请通过已注册客户端发起请求或导入 HAR。') }
    Column({ space: this.metrics().itemGap }) {
        Row({ space: 8 }) {
          Text('模拟返回').fontSize(this.metrics().titleSize).fontWeight(FontWeight.Medium)
            .fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
          Text(String(this.mockCount()) + ' 条').fontSize(11).fontColor($r('sys.color.font_secondary'))
          Button({ type: ButtonType.Normal }) {
            Text(this.mockOpen ? '收起' : '展开').fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.height(32).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .onClick(() => { this.mockOpen = !this.mockOpen; })
        }.width('100%')
        if (this.mockOpen) {
          this.switchRow('全局模拟', '只影响之后的请求', () => this.flagValue('mock.enabled') === 'true',
            (value: boolean) => this.model.run(async () => { await this.model.runtime.configuration.setFlag('mock.enabled', value); }))
          this.switchRow('失败时使用模拟', '记录原始失败与模拟来源', () => this.flagValue('mock.fallback') === 'true',
            (value: boolean) => this.model.run(async () => { await this.model.runtime.configuration.setFlag('mock.fallback', value); }))
          this.note(() => '网络条件：' + this.model.runtime.network.currentCondition() + '；只影响已注册适配器。')
          Flex({ wrap: FlexWrap.Wrap }) {
            this.action('正常', () => this.model.setNetworkCondition('normal'))
            this.action('慢速 800ms', () => this.model.setNetworkCondition('slow'))
            this.action('断网', () => this.model.setNetworkCondition('offline'))
          }
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.model.runtime.network.listScenarios(), (scenario: string) => {
              this.action(scenario, () => this.model.run(async () => {
                const parts = scenario.split(':'); this.model.runtime.network.selectScenario(parts[0], parts[1]);
                this.model.notify('已选择 ' + scenario);
              }))
            }, (scenario: string) => scenario)
          }
          if (this.mockCount() === 0) { this.note('尚未保存模拟规则。') }
          ForEach(this.model.mocks(), (mock: MockDefinition) => {
            Row({ space: 8 }) {
              Column({ space: 1 }) {
                Text(mock.interfaceId + ':' + mock.scenario).fontSize(this.metrics().bodySize)
                  .fontColor(PANEL_PRIMARY_TEXT).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
                Text('状态 ' + mock.response.status + ' · 延迟 ' + (mock.delayMs ?? 0) + 'ms · ' +
                  sizeText(mock.response.body.length)).fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
              }.layoutWeight(1).alignItems(HorizontalAlign.Start)
              Button({ type: ButtonType.Normal }) {
                Text('编辑').fontSize(11).fontColor($r('sys.color.font_emphasize'))
              }.height(32).padding({ left: 10, right: 10 }).borderRadius(8)
                .backgroundColor($r('sys.color.comp_background_tertiary'))
                .onClick(() => {
                  this.mockInterface = mock.interfaceId; this.mockScenario = mock.scenario;
                  this.mockStatus = String(mock.response.status); this.mockBody = mock.response.body;
                  this.mockDelay = String(mock.delayMs ?? 0); this.sheetMode = 'mock-edit';
                })
            }.width('100%').padding({ left: 8, right: 8, top: 4, bottom: 4 })
              .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(6)
          }, (mock: MockDefinition) => mock.interfaceId + ':' + mock.scenario)
          this.action('新建模拟', () => {
            this.mockInterface = ''; this.mockScenario = ''; this.mockStatus = '200';
            this.mockBody = '{}'; this.mockDelay = '0'; this.sheetMode = 'mock-edit';
          }, true)
        }
      }.groupStyle()
  }

  @Builder
  private logsToolbar() {
    Row({ space: 6 }) {
      TextInput({ text: this.model.logQuery, placeholder: '搜索日志 / 模块 / TraceID' })
        .maxLength(512).layoutWeight(1).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .id('ohmate.input.logs.query')
        .onChange((value: string) => { this.model.logQuery = value; this.model.logPage = 0; this.model.refreshLogs(); })
        .accessibilityText('搜索日志')
      Button({ type: ButtonType.Normal }) {
        Text(this.model.paused ? '继续' : '暂停').fontSize(12).fontColor($r('sys.color.font_emphasize'))
      }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
        .backgroundColor($r('sys.color.comp_background_tertiary'))
        .enabled(!this.model.busy)
        .onClick(() => {
          this.model.paused = !this.model.paused;
          if (!this.model.paused) { this.model.refreshLogs(); this.model.logPage = 0; }
        }).accessibilityText(this.model.paused ? '恢复实时日志' : '暂停日志阅读')
      Button({ type: ButtonType.Normal }) {
        Text('更多').fontSize(12).fontColor($r('sys.color.font_emphasize'))
      }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
        .backgroundColor($r('sys.color.comp_background_tertiary'))
        .onClick(() => { this.sheetMode = 'logs-settings'; })
        .accessibilityText('日志缓冲与级别设置')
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
      this.code(JSON.stringify(event, null, 2))
    }.groupStyle()
  }
  @Builder
  private eventRow(event: RuntimeEvent) {
    Column({ space: 3 }) {
      Row({ space: 6 }) {
        Text(timeText(event.timestamp)).fontSize(10).fontColor($r('sys.color.font_tertiary'))
        Text(event.level.toUpperCase()).fontSize(9).fontColor(this.levelColor(event.level))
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
    }.width('100%').padding({ left: 10, right: 10, top: 6, bottom: 6 })
      .backgroundColor($r('sys.color.comp_background_primary'))
      .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
      .onClick(() => { this.model.detail = event; })
      .accessibilityText(event.level + ' ' + event.module + ' ' + event.text)
  }
  @Builder
  private logs() {
    if (this.model.detail) {
      this.eventDetail(this.model.detail)
    } else {
      Column({ space: 6 }) {
        this.logsToolbar()
        if (this.logsFilterOpen) {
          this.choices(['', 'debug', 'info', 'warn', 'error'], () => this.model.logLevel, (value: string) => {
            this.model.logLevel = value; this.model.logPage = 0; this.model.refreshLogs();
          })
          this.compactField('ohmate.input.logs.module', '模块', '精确匹配', () => this.model.logModule,
            (value: string) => { this.model.logModule = value; this.model.logPage = 0; this.model.refreshLogs(); })
          this.compactField('ohmate.input.logs.trace', 'TraceID', '精确匹配', () => this.model.traceId,
            (value: string) => { this.model.traceId = value; this.model.logPage = 0; this.model.refreshLogs(); })
        }
        Row({ space: 6 }) {
          Text(this.model.logs.length + ' 条 · 第 ' + String(this.model.logPage + 1) + ' / ' +
            String(Math.max(1, Math.ceil(this.model.logs.length / 100))) + ' 页')
            .fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
          Text('覆盖 ' + this.model.stats.overwritten + ' · 丢弃 ' + this.model.stats.dropped +
            ' · 截断 ' + this.model.stats.truncated).fontSize(10).fontColor($r('sys.color.font_tertiary'))
        }.width('100%')
      }
      Column() {
        ForEach(this.logRows(), (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.logs.length) {
        this.emptyState('没有匹配的日志')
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
      this.heading('日志缓冲')
      this.note(() => (this.model.paused ? '已暂停阅读，采集继续。' : '实时刷新中。') +
        ' 覆盖 ' + this.model.stats.overwritten + ' · 丢弃 ' + this.model.stats.dropped +
        ' · 截断 ' + this.model.stats.truncated)
      this.field('ohmate.input.logs.count', '条数上限（16–5000）', () => this.model.bufferCount,
        (value: string) => { this.model.bufferCount = value; }, 4)
      this.field('ohmate.input.logs.bytes', '字节上限（4KiB–4MiB）', () => this.model.bufferBytes,
        (value: string) => { this.model.bufferBytes = value; }, 7)
      this.action('应用容量', () => this.model.run(async () => {
        this.model.runtime.events.configure(Number(this.model.bufferCount), Number(this.model.bufferBytes));
        this.model.notify('日志容量已更新');
      }), true)
      this.heading('采集级别阈值')
      this.choices(['debug', 'info', 'warn', 'error'], () => this.model.runtime.events.threshold, (value: string) => {
        this.model.runtime.events.threshold = value as LogLevel; this.model.refresh();
      })
      Flex({ wrap: FlexWrap.Wrap }) {
        this.actionDanger('清空日志', () => this.model.run(async () => {
          if (await this.model.confirm('清空日志', '仅移除内存日志记录，其它事件保留。')) {
            this.model.runtime.events.clearLogs(); this.model.refreshLogs();
          }
        }))
        this.action('导出日志', () => this.model.run(() => this.model.exportText('logs')))
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  private performanceStatus(): string {
    const status: string = this.model.runtime.performance.status;
    return status === 'collecting' ? '正在采样' : status === 'degraded' ? '已降低采集频率' :
      status === 'unavailable' ? '采样暂不可用，将在下一周期重试' : '采样已停止';
  }
  private metricLabel(metric: string): string {
    return metric === 'cpu' ? 'CPU' : metric === 'pss' ? '进程内存' : metric === 'heap' ? 'VM 堆' : '绘制回调';
  }
  private metricValue(sample: PerformanceSample): number {
    return this.model.chartMetric === 'cpu' ? sample.cpuPercent : this.model.chartMetric === 'pss' ? sample.pssBytes :
      this.model.chartMetric === 'heap' ? sample.heapBytes : sample.fps;
  }
  private metricText(value: number): string {
    if (value < 0) { return '—'; }
    if (this.model.chartMetric === 'cpu') { return value.toFixed(1) + '%'; }
    if (this.model.chartMetric === 'fps') { return value.toFixed(1); }
    return sizeText(value);
  }
  private metricStats(): MetricStats {
    const latest: PerformanceSample | undefined = this.model.samples[this.model.samples.length - 1];
    if (!latest) { return { current: -1, average: -1, peak: -1, count: 0 }; }
    const start: number = latest.timestamp - this.model.chartWindow * 1000;
    const values: number[] = this.model.samples
      .filter((sample: PerformanceSample) => sample.timestamp >= start)
      .map((sample: PerformanceSample) => this.metricValue(sample))
      .filter((value: number) => value >= 0);
    if (!values.length) { return { current: -1, average: -1, peak: -1, count: 0 }; }
    let sum: number = 0;
    for (const value of values) { sum += value; }
    return { current: values[values.length - 1], average: sum / values.length,
      peak: Math.max(...values), count: values.length };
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
        Text(this.model.runtime.performance.intervalMs + 'ms · ' + this.model.samples.length + ' 样本')
          .fontSize(10).fontColor($r('sys.color.font_secondary'))
      }.width('100%').padding({ top: 2, bottom: 2 })
      Column({ space: 8 }) {
        Row({ space: 2 }) {
          this.segment('CPU', () => this.model.chartMetric === 'cpu', () => { this.model.chartMetric = 'cpu'; })
          this.segment('内存', () => this.model.chartMetric === 'pss', () => { this.model.chartMetric = 'pss'; })
          this.segment('堆', () => this.model.chartMetric === 'heap', () => { this.model.chartMetric = 'heap'; })
          this.segment('绘制回调', () => this.model.chartMetric === 'fps', () => { this.model.chartMetric = 'fps'; })
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        Row({ space: 2 }) {
          this.segment('30 秒', () => this.model.chartWindow === 30, () => { this.model.chartWindow = 30; })
          this.segment('60 秒', () => this.model.chartWindow === 60, () => { this.model.chartWindow = 60; })
          this.segment('5 分钟', () => this.model.chartWindow === 300, () => { this.model.chartWindow = 300; })
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        PerformanceChart({ samples: this.model.samples, metric: this.model.chartMetric, seconds: this.model.chartWindow })
        Row({ space: 6 }) {
          this.metricCell('当前', () => this.metricText(this.metricStats().current))
          this.metricCell('均值', () => this.metricText(this.metricStats().average))
          this.metricCell('峰值', () => this.metricText(this.metricStats().peak))
          this.metricCell('样本', () => String(this.metricStats().count))
        }.width('100%')
        Text('橙色点：采样窗口内绘制回调间隔 >50ms；曲线缺失不填零，不等同系统掉帧结论。')
          .fontSize(10).fontColor($r('sys.color.font_tertiary')).width('100%')
      }.groupStyle()
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('记录内存概要', () => this.model.run(async () => {
          const capture: CaptureRecord = await this.model.runtime.performance.capture('manual', false);
          this.model.captureDetail = capture; this.sheetCapture = capture; this.sheetMode = 'capture-view';
        }))
        this.action('采集原始内存快照', () => this.model.run(async () => {
          if (await this.model.confirm('采集原始内存快照', '系统同步采集可能短暂阻塞应用，文件可能含业务值。冷却60秒，每份最多32MiB，最多保留3份。')) {
            const capture: CaptureRecord = await this.model.runtime.performance.capture('manual-raw', true, true);
            this.model.captureDetail = capture; this.sheetCapture = capture; this.sheetMode = 'capture-view';
          }
        }))
        this.action('阈值设置', () => { this.sheetMode = 'perf-settings'; })
      }.width('100%')
      Column({ space: 8 }) {
        Row({ space: 2 }) {
          this.performanceTab('系统事件', 'events')
          this.performanceTab('业务计时', 'timings')
          this.performanceTab('内存快照', 'captures')
        }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        if (this.perfTab === 'events') {
          this.note(() => '订阅状态：' + this.model.runtime.faults.status + '；系统事件可能延迟送达，时间为收到时间。')
          if (!this.performanceEvents().length) { this.emptyState('尚未收到系统性能事件；请在真机复现场景后查看。') }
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
              .accessibilityText(event.kind + '，查看详情')
          }, (event: RuntimeEvent) => event.id)
        } else if (this.perfTab === 'timings') {
          if (!this.model.timings.length) { this.emptyState('尚无宿主计时；接入方须提供明确起止点。') }
          ForEach(this.model.timings, (timing: TimingRecord) => {
            Row({ space: 8 }) {
              Text(timing.name).fontSize(12).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(Math.round(timing.durationMs) + 'ms').fontSize(11).fontColor($r('sys.color.font_secondary'))
            }.width('100%').constraintSize({ minHeight: 40 }).padding({ left: 4, right: 4 })
              .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
          }, (timing: TimingRecord, index: number) => JSON.stringify(timing) + ':' + index)
          this.note(() => '会话已运行 ' + Math.round((Date.now() - this.model.runtime.identity.startedAt) / 1000) +
            's（不是冷启动耗时）· 网络 ' + this.model.requests.length + ' 次')
        } else {
          if (!this.model.captures.length) { this.emptyState('尚未记录内存快照。') }
          ForEach(this.model.captures, (capture: CaptureRecord) => {
            Row({ space: 8 }) {
              Column({ space: 1 }) {
                Text(timeText(capture.timestamp) + ' · ' + (capture.error ? '失败' : capture.format))
                  .fontSize(12).fontColor(PANEL_PRIMARY_TEXT).maxLines(1).width('100%')
                Text(capture.reason + ' · ' + capture.durationMs + 'ms').fontSize(10)
                  .fontColor($r('sys.color.font_secondary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              }.layoutWeight(1).alignItems(HorizontalAlign.Start)
              SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(12).fontColor([$r('sys.color.font_tertiary')])
            }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 4, right: 4 })
              .border({ width: { bottom: PanelTheme.divider }, color: $r('sys.color.comp_background_tertiary') })
              .onClick(() => { this.sheetCapture = capture; this.sheetMode = 'capture-view'; })
              .accessibilityText('内存快照 ' + timeText(capture.timestamp) + '，查看详情')
          }, (capture: CaptureRecord) => String(capture.timestamp))
          this.note('原始快照用于 Profiler 分析对象保留关系；问题包单附件最多 8MiB。')
        }
      }.groupStyle()
    }
  }
  @Builder
  private performanceSettings() {
    Column({ space: 8 }) {
      this.heading('内存与采样')
      this.note('自动概要阈值 0 表示关闭；原始快照冷却 60 秒，每份最多 32MiB。')
      this.field('ohmate.input.performance.threshold', '自动概要阈值 MiB（0关闭）', () => this.model.captureThreshold,
        (value: string) => { this.model.captureThreshold = value; }, 6)
      this.action('设置阈值', () => this.model.run(async () => {
        this.model.runtime.performance.setHeapThreshold(Number(this.model.captureThreshold) * 1048576);
        this.model.notify('内存阈值已更新');
      }), true)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private captureViewer() {
    if (this.sheetCapture) {
      Column({ space: 8 }) {
        this.heading(timeText(this.sheetCapture.timestamp) + ' · ' +
          (this.sheetCapture.error ? '失败' : this.sheetCapture.format))
        this.note(this.sheetCapture.reason + ' · ' + this.sheetCapture.durationMs + 'ms')
        if (this.sheetCapture.raw && !this.sheetCapture.error) {
          this.action('另存原始内存快照', () => this.model.run(async () => {
            const capture = this.sheetCapture;
            if (capture) { await this.model.saveRawHeap(capture); }
          }), true)
        }
        Scroll() {
          this.code(() => JSON.stringify(this.sheetCapture, null, 2))
        }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
  }

  @Builder
  private resourceDetail() {
    Column({ space: 6 }) {
      Row({ space: 6 }) {
        TextInput({ text: this.model.resourceFilter, placeholder: '查询（数据库按主键等值）' })
          .constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13).layoutWeight(1)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .id('ohmate.input.data.filter')
          .onChange((value: string) => { this.model.resourceFilter = value; })
          .accessibilityText('查询数据资源')
        Button({ type: ButtonType.Normal }) {
          Text('查询').fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(() => this.model.readResource(this.model.resourceId)))
        if (this.canWrite()) {
          Button({ type: ButtonType.Normal }) {
            Text('操作').fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .enabled(!this.model.busy)
            .onClick(() => { this.sheetMode = 'storage-actions'; })
            .accessibilityText('资源操作')
        }
      }.width('100%')
      if (this.model.loadingRows) { LoadingProgress().width(20).height(20) }
      if (this.model.schema.length) {
        Text('结构 ' + this.model.schema.length + ' 列 · ' +
          this.model.schema.map((row: StorageRow) => row.key + ' ' + row.type).join(' · '))
          .fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      this.tableHead(['Key', '类型', '值'], [3, 1.4, 3.6])
      Column() {
        ForEach(this.model.rows, (row: StorageRow, index: number) => {
          Column() {
            Row({ space: 8 }) {
              Text(row.key).fontSize(11).fontFamily('monospace').fontColor(PANEL_PRIMARY_TEXT).layoutWeight(3)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(row.type).fontSize(10).fontColor($r('sys.color.font_secondary')).layoutWeight(1.4).maxLines(1)
              Text(row.value || '—').fontSize(11).fontFamily('monospace').fontColor($r('sys.color.font_secondary'))
                .layoutWeight(3.6).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            }.width('100%').constraintSize({ minHeight: this.metrics().controlHeight })
              .padding({ left: 10, right: 10 })
              .onClick(() => this.openRowDetail(row))
              .accessibilityText('记录 ' + row.key + '，类型 ' + row.type + '，查看详情')
            if (index < this.model.rows.length - 1) { this.rowDivider() }
          }.width('100%')
        }, (row: StorageRow) => JSON.stringify(row))
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.rows.length && !this.model.loadingRows) { this.emptyState('没有匹配记录') }
      this.pager(this.model.offset / 50, this.model.offset + this.model.rows.length + (this.model.rows.length === 50 ? 1 : 0),
        50, (page: number) => this.model.run(() => this.model.readResource(this.model.resourceId, page * 50)))
      this.note('每页最多 50 条；点击记录查看详情。')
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
              Text(resource.kind + ' · ' + resource.scope + ' · ' + (resource.writable ? '可受控修改' : '只读'))
                .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(13).fontColor([$r('sys.color.font_tertiary')])
          }.width('100%').constraintSize({ minHeight: 54 }).padding({ left: 10, right: 10 })
            .onClick(() => this.model.run(() => this.model.readResource(resource.id)))
            .accessibilityText(resource.label + '，' + resource.kind + '，' +
              (resource.writable ? '可受控修改' : '只读'))
          if (index < this.visibleResources().length - 1) { this.rowDivider() }
        }.width('100%')
      }, (resource: StorageDescriptor) => resource.id)
      if (!this.visibleResources().length) {
        this.emptyState('尚未注册数据资源')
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
          Text(this.dialogRow?.key ?? '记录详情').fontSize(15).fontWeight(FontWeight.Medium)
            .fontColor(PANEL_PRIMARY_TEXT).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Text(this.dialogRow?.type ?? '').fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Button({ type: ButtonType.Normal }) {
          Text('复制').fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(32).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .onClick(() => { if (this.dialogRow) { this.copyText(this.dialogRow.value); } })
          .accessibilityText('复制记录值')
      }.width('100%')
      Scroll() {
        Text(this.dialogRow?.value || '—').fontFamily('monospace').fontSize(12).fontColor(PANEL_PRIMARY_TEXT)
          .lineHeight(19).width('100%').textAlign(TextAlign.Start).copyOption(CopyOptions.LocalDevice)
      }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      Row({ space: 6 }) {
        if (this.canWrite()) {
          this.action('编辑', () => {
            const row = this.dialogRow;
            if (row) {
              this.model.editKey = row.key; this.model.editValue = row.value;
              this.closeRowDetail(); this.sheetMode = 'storage-edit';
            }
          }, true)
          this.actionDanger('删除', () => {
            const row = this.dialogRow;
            if (row) {
              this.model.editKey = row.key;
              this.closeRowDetail();
              this.model.run(() => this.model.mutateStorage('delete'));
            }
          })
        }
        this.action('关闭', () => this.closeRowDetail())
      }.width('100%')
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
  }
  @Builder
  private storageActions() {
    Column({ space: 8 }) {
      this.heading('资源操作')
      this.note('当前资源：' + this.resourceLabel(this.model.resourceId) + '；删除与清空需要确认。')
      this.switchRow('先备份', () => this.model.backup ? '先生成脱敏快照' : '不生成备份',
        () => this.model.backup, (value: boolean) => { this.model.backup = value; })
      Flex({ wrap: FlexWrap.Wrap }) {
        this.actionDanger('删除记录', () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('delete')); })
        this.actionDanger('清空资源', () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('clear')); })
        if (this.selectedResourceKind() === 'preferences') {
          this.actionDanger('删除文件', () => {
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
      this.heading('最近清理备份')
      this.note('脱敏快照仅用于检查，敏感字段无法恢复。')
      Scroll() {
        this.code(() => this.model.backupText)
      }.width('100%').constraintSize({ maxHeight: 300 }).scrollBar(BarState.Auto)
      this.action('导出备份', () => this.model.run(() => this.model.exportText('backup')), true)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private states() {
    this.note('宿主显式映射的状态。更新、布局与绘制分别计数；历史最多 50 条。')
    this.tableHead(['状态', '模型', '更新', '布局', '绘制'], [4, 1, 1, 1, 1])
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
            .accessibilityText('状态 ' + state.label + '，' + state.model + '，可查看历史')
          if (index < this.model.states.length - 1) { this.rowDivider() }
        }.width('100%')
      }, (state: StateSample) => state.id + ':' + state.timestamp)
    }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(PanelTheme.cardRadius).clip(true)
    if (!this.model.states.length) { this.emptyState('尚未注册页面数据，不能自动推断依赖关系。') }
  }
  @Builder
  private data() {
    // 窄屏资源详情是独立子页，分段控件留给列表页，避免详情页重复占位。
    if (!(this.model.dataTab === 'resources' && this.model.resourceId && !this.wide())) {
      this.choices(['resources', 'states', 'components'], () => this.model.dataTab, (value: string) => { this.model.dataTab = value; })
    }
    if (this.model.dataTab === 'resources') { this.resources() }
    else if (this.model.dataTab === 'states') { this.states() }
    else {
      Column({ space: 8 }) {
        this.heading('组件结构')
        this.note('窗口 ' + this.model.windowId + ' · 仅注册根节点')
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('读取组件结构', () => this.model.run(async () => this.model.inspect()), true)
          this.action('结束观测', () => this.model.run(async () => {
            this.model.runtime.inspector(this.model.windowId).clear(); this.model.inspect();
          }))
        }
        this.note(() => this.model.tree.missing.join('\n'))
      }.groupStyle()
      ForEach(this.model.tree.nodes, (node: ComponentRecord) => {
        Column({ space: 4 }) {
          this.heading('· '.repeat(Math.min(node.depth, 8)) + node.type + ' #' + node.uniqueId)
          this.note(node.componentId + '\n位置 ' + node.x.toFixed(1) + ', ' + node.y.toFixed(1) +
            ' · 尺寸 ' + node.width.toFixed(1) + ' × ' + node.height.toFixed(1) + ' vp\nopacity=' +
            node.opacity + ' visible=' + node.visible + ' clip=' + node.clipped +
            '\n布局 ' + node.layouts + ' · 绘制 ' + node.draws)
          Flex({ wrap: FlexWrap.Wrap }) {
            this.action('高亮', () => this.model.run(async () => {
              this.model.runtime.inspector(this.model.windowId).select(node.uniqueId);
              this.model.close();
            }))
            this.action('观测刷新', () => this.model.run(async () => {
              this.model.runtime.inspector(this.model.windowId).watch(node.uniqueId, true); this.model.inspect();
            }))
            this.action('停止', () => this.model.run(async () => {
              this.model.runtime.inspector(this.model.windowId).watch(node.uniqueId, false); this.model.inspect();
            }))
          }
        }.groupStyle()
      }, (node: ComponentRecord) => JSON.stringify(node))
    }
  }
  @Builder
  private web() {
    Column({ space: 8 }) {
      this.switchRow('页面内 vConsole', '关闭时仅转发控制台日志，不加载控制台 UI', () => this.preference.webConsole,
        (value: boolean) => this.setWebConsole(value))
      this.note('仅宿主登记的 HTTP(S) 顶层页面；启用页面后，开关变化会重新注入该页面。')
    }.groupStyle()
    if (!this.model.webs.length) { this.note('尚未注册 ArkWeb。宿主需转发页面和 SPA 导航边界。') }
    ForEach(this.model.webs, (web: WebDescriptor) => {
      Column({ space: 6 }) {
        this.switchRow(web.label, web.status +
          (web.enabled && !web.ready ? ' · 页面未就绪' : '') +
          (web.enabled && !web.active ? ' · 采集未启用' : '') +
          (web.error ? ' · ' + web.error : '') +
          (!web.enabled ? ' · 未启用日志转发' : ''), web.enabled,
          (value: boolean) => this.model.run(async () => {
            await this.model.runtime.web.configure(web.id, value, web.selectedPage, this.preference.webConsole);
          }))
        if (web.enabled) {
          this.code(web.page || '等待页面加载')
          this.choices([''].concat(this.model.runtime.web.pages(web.id)), () => web.selectedPage,
            (page: string) => this.model.run(async () => {
              await this.model.runtime.web.configure(web.id, web.enabled, page, this.preference.webConsole);
            }))
          Flex({ wrap: FlexWrap.Wrap }) {
            this.action('重新注入', () => this.model.run(async () => {
              await this.model.runtime.web.configure(web.id, web.enabled, web.selectedPage, this.preference.webConsole);
              this.model.notify('已重新注入 Web 调试');
            }))
          }
        }
        if (web.error) { this.note(web.error) }
      }.groupStyle()
      // ForEach 复用同 key 的旧节点而不刷新数据，key 必须包含状态字段。
    }, (web: WebDescriptor) => JSON.stringify(web))
  }
  private setWebConsole(enabled: boolean): void {
    this.preference.webConsole = enabled;
    const targets: WebDescriptor[] = this.model.webs.filter((web: WebDescriptor) => web.enabled);
    if (!targets.length) {
      this.model.notify(enabled ? '已开启页面内控制台；启用页面后注入' : '已关闭页面内控制台');
      return;
    }
    this.model.run(async () => {
      for (const web of targets) {
        await this.model.runtime.web.configure(web.id, true, web.selectedPage, enabled);
      }
      this.model.notify(enabled ? '已注入页面内控制台' : '已关闭控制台，保留日志转发');
    });
  }
  @Builder
  private crashCard(crash: CrashCase) {
    Column({ space: 6 }) {
      this.note(timeText(crash.timestamp) + ' · ' + crash.type + '\n' + crash.missing.join('\n'))
      this.note('会话 ' + (crash.session || '未关联') + '\n最后落盘 ' + timeText(crash.lastFlushedAt))
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('查看堆栈', () => this.model.showCrash(crash))
        this.action('导出关联会话', () => this.model.run(() => this.model.exportIssue(false, crash.id)))
      }
    }.groupStyle().id('ohmate.crash.' + crash.id)
  }
  @Builder
  private timeline() {
    if (this.model.detail) { this.eventDetail(this.model.detail) }
    else if (this.model.crashDetail) {
      Column({ space: 8 }) {
        this.note(() => timeText(this.model.crashDetail?.timestamp ?? 0) + ' · ' + this.model.crashDetail?.type)
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('导出关联会话', () => this.model.run(() =>
            this.model.exportIssue(false, this.model.crashDetail?.id ?? '')))
        }
        this.code(() => this.model.crashDetail?.stack ?? '')
      }.groupStyle()
    } else {
      Column({ space: 6 }) {
        Row({ space: 8 }) {
          Column({ space: 1 }) {
            Text(this.model.replay ? '只读回放' : '当前轨迹').fontSize(this.metrics().titleSize)
              .fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
            Text(this.model.replay ? '导入的问题包，不写入当前会话' : '最后落盘 ' +
              timeText(this.model.runtime.journal.snapshot().flushedAt))
              .fontSize(10).fontColor($r('sys.color.font_secondary')).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Text(this.model.timeline().length + ' 条').fontSize(11).fontColor($r('sys.color.font_secondary'))
        }.width('100%')
        TextInput({ text: this.model.timelineQuery, placeholder: '搜索事件 / Trace / 页面' })
          .maxLength(512).constraintSize({ minHeight: PanelTheme.toolbarHeight }).fontSize(13)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .id('ohmate.input.timeline.query')
          .onChange((value: string) => { this.model.timelineQuery = value; this.model.timelinePage = 0; })
          .accessibilityText('搜索轨迹事件')
        if (this.timelineFilterOpen) {
          this.choices(['', 'mark', 'page', 'log', 'network', 'state', 'frame-gap'], () => this.model.timelineKind,
            (value: string) => { this.model.timelineKind = value; this.model.timelinePage = 0; })
          if (!this.model.replay) {
            this.compactField('ohmate.input.timeline.mark', '手动标记', '输入后记录标记', () => this.model.markText,
              (value: string) => { this.model.markText = value; })
            this.action('记录标记', () => {
              if (this.model.markText.trim()) {
                this.model.runtime.events.mark(this.model.markText); this.model.markText = ''; this.model.refresh();
              }
            })
          }
        }
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('导入问题包', () => this.model.run(() => this.model.importIssue()))
          if (this.model.replay) {
            this.action('返回当前会话', () => { this.model.replay = undefined; this.model.timelinePage = 0; })
          } else {
            this.action('导出问题包', () => this.model.run(() => this.model.exportIssue()), true)
            this.action('附内存快照导出', () => this.model.run(() => this.model.exportIssue(true)))
          }
        }
      }.groupStyle()
      Column() {
        ForEach(this.model.timeline().slice(this.model.timelinePage * 100, (this.model.timelinePage + 1) * 100),
          (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
        .borderRadius(PanelTheme.cardRadius).clip(true)
      if (!this.model.timeline().length) { this.emptyState('没有匹配的轨迹事件') }
      this.pager(this.model.timelinePage, this.model.timeline().length, 100,
        (page: number) => { this.model.timelinePage = page; })
      if (!this.model.replay && this.model.crashes.length) {
        Column({ space: 8 }) {
          this.heading('系统 Crash · ' + this.model.runtime.faults.status)
          this.note('仅展示实际取得的系统事件；缺少会话身份的条目不推断关联。')
          ForEach(this.model.crashes, (crash: CrashCase) => { this.crashCard(crash) },
            (crash: CrashCase) => crash.id)
        }
      } else if (!this.model.replay) {
        this.note('暂无可关联的 Crash；' + this.model.runtime.faults.status)
      }
    }
  }
  @Builder
  private storage() {
    this.resources()
    if (!this.model.resourceId && this.model.backupText) {
      Row({ space: 8 }) {
        Text('最近清理备份').fontSize(this.metrics().bodySize).fontColor(PANEL_PRIMARY_TEXT).layoutWeight(1)
        Button({ type: ButtonType.Normal }) {
          Text('查看').fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .onClick(() => { this.sheetMode = 'backup-view'; })
          .accessibilityText('查看最近清理备份')
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 4 })
        .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(PanelTheme.cardRadius)
    }
    if (!this.model.resourceId) {
      Row({ space: 8 }) {
        Text('恢复默认调试态').fontSize(this.metrics().bodySize).fontColor($r('sys.color.warning')).layoutWeight(1)
        Button({ type: ButtonType.Normal }) {
          Text('执行').fontSize(12).fontColor($r('sys.color.warning'))
        }.height(PanelTheme.toolbarHeight).padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.run(async () => {
            if (await this.model.confirm('恢复默认调试态', '恢复宿主定义的安全默认配置，并执行其资源重置钩子。不会删除未授权业务数据。')) {
              await this.model.runtime.configuration.restoreDefaults();
            }
          })).accessibilityText('恢复默认调试态')
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 4 })
        .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(PanelTheme.cardRadius)
    }
  }
  @Builder
  private plugins() {
    if (this.model.selectedPlugin) {
      Column({ space: 8 }) {
        this.code(() => this.model.pluginContent || '模块未返回内容，检查模块状态')
      }.groupStyle()
    } else {
      this.note('进程内接口隔离；异常模块可重试，同步死循环与进程崩溃不在隔离范围内。')
      ForEach(this.model.plugins, (plugin: PluginDescriptor) => {
        Column({ space: 6 }) {
          this.heading(plugin.label)
          this.note(plugin.id + ' · ' + plugin.status + '\n权限：' + plugin.permissions.join('，'))
          if (plugin.error) { this.code(plugin.error) }
          Flex({ wrap: FlexWrap.Wrap }) {
            this.action('打开', () => this.model.run(() => this.model.showPlugin(plugin.id)), true)
            if (plugin.status === 'failed') {
              this.action('重试初始化', () => this.model.run(async () => { await this.model.runtime.plugins.retry(plugin.id); }))
            }
            this.actionDanger('停用', () => this.model.run(async () => {
              if (await this.model.confirm('停用模块', '注销 ' + plugin.label + ' 并释放其资源；下次启动由宿主重新注册。')) {
                await this.model.runtime.plugins.unregister(plugin.id);
              }
            }))
          }
        }.groupStyle()
      }, (plugin: PluginDescriptor) => JSON.stringify(plugin))
      if (!this.model.plugins.length) { this.emptyState('暂无注册扩展') }
    }
  }
  @Builder
  private storageEditor() {
    Column({ space: 8 }) {
      this.heading('编辑记录')
      this.note('值按原始类型写入；删除与清空在确认后执行。')
      this.field('ohmate.input.data.key', '记录 Key', () => this.model.editKey,
        (value: string) => { this.model.editKey = value; })
      this.field('ohmate.input.data.value', '新值（保持原类型）', () => this.model.editValue,
        (value: string) => { this.model.editValue = value; }, 16384)
      this.switchRow('先备份', '最多 64KiB；失败则不执行清理', () => this.model.backup,
        (value: boolean) => { this.model.backup = value; })
      Flex({ wrap: FlexWrap.Wrap }) {
        if (this.selectedResourceKind() !== 'database' && this.selectedResourceKind() !== 'cache') {
          this.action('保存修改', () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('set')); }, true)
        }
        this.actionDanger('删除记录', () => { this.sheetMode = ''; this.model.run(() => this.model.mutateStorage('delete')); })
        this.action('取消', () => { this.sheetMode = ''; })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private stateViewer() {
    if (this.sheetState) {
      Column({ space: 8 }) {
        this.heading(this.sheetState.label + ' · ' + this.sheetState.model)
        this.note('组件 ' + this.sheetState.componentId + '\n更新 ' + this.sheetState.updates +
          ' · 布局 ' + this.sheetState.layouts + ' · 绘制 ' + this.sheetState.draws +
          '\n历史 ' + this.sheetState.history.length + ' 条' +
          (this.sheetState.canApply ? ' · 可回放' : ' · 宿主未提供写回') +
          '\n影响：' + this.sheetState.affectedComponents.join('，'))
        this.code(this.sheetState.value || '—')
        Flex({ wrap: FlexWrap.Wrap }) {
          if (this.sheetState.canApply && this.sheetState.history.length > 1) {
            this.action('回放上一条', () => {
              const id: string = this.sheetState?.id ?? '';
              const index: number = (this.sheetState?.history.length ?? 1) - 2;
              this.sheetMode = ''; this.model.travelState(id, index);
            })
            this.action('回到最初', () => {
              const id: string = this.sheetState?.id ?? '';
              this.sheetMode = ''; this.model.travelState(id, 0);
            })
          }
          this.action('关闭', () => { this.sheetMode = ''; })
        }
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
  }
  @Builder
  private mockEditor() {
    Column({ space: 8 }) {
      this.heading('模拟规则')
      this.note('同一 interfaceId + scenario 会被覆盖；正文最多 64KiB，延迟 0–10000ms。')
      this.field('ohmate.input.mock.interface', 'interfaceId', () => this.mockInterface,
        (value: string) => { this.mockInterface = value; })
      this.field('ohmate.input.mock.scenario', 'scenario', () => this.mockScenario,
        (value: string) => { this.mockScenario = value; })
      this.field('ohmate.input.mock.status', 'HTTP 状态', () => this.mockStatus,
        (value: string) => { this.mockStatus = value; }, 3)
      this.field('ohmate.input.mock.delay', '延迟毫秒（0–10000）', () => this.mockDelay,
        (value: string) => { this.mockDelay = value; }, 5)
      this.area('ohmate.input.mock.body', '响应正文', () => this.mockBody,
        (value: string) => { this.mockBody = value; }, 65536, 140)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('保存模拟', () => {
          this.sheetMode = '';
          this.model.saveMock(this.mockInterface, this.mockScenario, this.mockStatus, this.mockBody, this.mockDelay);
        }, true)
        this.actionDanger('删除模拟', () => {
          this.sheetMode = '';
          this.model.removeMock(this.mockInterface, this.mockScenario);
        })
        this.action('取消', () => { this.sheetMode = ''; })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private panelSheet() {
    Scroll() {
      Column({ space: 10 }) {
        if (this.sheetMode === 'storage-edit') { this.storageEditor() }
        else if (this.sheetMode === 'state-view') { this.stateViewer() }
        else if (this.sheetMode === 'mock-edit') { this.mockEditor() }
        else if (this.sheetMode === 'logs-settings') { this.logsSettings() }
        else if (this.sheetMode === 'perf-settings') { this.performanceSettings() }
        else if (this.sheetMode === 'capture-view') { this.captureViewer() }
        else if (this.sheetMode === 'storage-actions') { this.storageActions() }
        else if (this.sheetMode === 'backup-view') { this.backupViewer() }
      }.padding(16).width('100%')
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
  }
  private pageTitle(name: string): string {
    if (name === 'ohmate.network') {
      if (this.model.requestEditor) { return this.model.selectedRequest ? '编辑并重放' : '构造请求'; }
      if (this.model.selectedRequest && !this.wide()) { return '请求详情'; }
    } else if (name === 'ohmate.logs' && this.model.detail) {
      return '日志详情';
    } else if (name === 'ohmate.timeline') {
      if (this.model.detail) { return '轨迹详情'; }
      if (this.model.crashDetail) { return 'Crash 详情'; }
    } else if (name === 'ohmate.performance' && this.model.detail) {
      return '性能事件详情';
    } else if ((name === 'ohmate.storage' || name === 'ohmate.data') && this.model.resourceId && !this.wide()) {
      return this.resourceLabel(this.model.resourceId);
    } else if (name === 'ohmate.plugins' && this.model.selectedPlugin) {
      return this.model.selectedPlugin;
    }
    return this.title(name);
  }
  private pageFilter(name: string): boolean {
    if (name === 'ohmate.network') {
      return !this.model.requestEditor && (this.wide() || !this.model.selectedRequest);
    }
    if (name === 'ohmate.logs') { return !this.model.detail; }
    if (name === 'ohmate.timeline') { return !this.model.detail && !this.model.crashDetail; }
    return false;
  }
  /** 页头筛选开关直接读 @Local，避免嵌套 Builder 按值传参缓存导致文案不刷新。 */
  private filterOpen(name: string): boolean {
    if (name === 'ohmate.network') { return this.networkFilterOpen; }
    if (name === 'ohmate.logs') { return this.logsFilterOpen; }
    return this.timelineFilterOpen;
  }
  private flipFilter(name: string): void {
    if (name === 'ohmate.network') { this.networkFilterOpen = !this.networkFilterOpen; }
    else if (name === 'ohmate.logs') { this.logsFilterOpen = !this.logsFilterOpen; }
    else { this.timelineFilterOpen = !this.timelineFilterOpen; }
  }
  @Builder
  private destination(name: string) {
    HdsNavDestination() {
      Scroll(this.model.scroller(name)) {
        Column({ space: this.metrics().itemGap }) {
          if (name === 'ohmate.overview') { this.overview() }
          else if (name === 'ohmate.environment') { this.environment() }
          else if (name === 'ohmate.network') { this.network() }
          else if (name === 'ohmate.data') { this.data() }
          else if (name === 'ohmate.logs') { this.logs() }
          else if (name === 'ohmate.performance') { this.performance() }
          else if (name === 'ohmate.web') { this.web() }
          else if (name === 'ohmate.timeline') { this.timeline() }
          else if (name === 'ohmate.storage') { this.storage() }
          else if (name === 'ohmate.plugins') { this.plugins() }
        }.padding(this.metrics().pagePadding).width('100%').id('ohmate.page.' + name)
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
        .id('ohmate.scroll.' + name)
    }.hideTitleBar(true)
      .onBackPressed(() => this.model.back())
  }
  private title(name: string): string { return PANEL_MODULES.find((item: PanelModule) => 'ohmate.' + item.id === name)?.title ?? '调试面板'; }
  build() {
    Column() {
      this.header()
      Divider().strokeWidth(PanelTheme.divider).color($r('sys.color.comp_background_tertiary'))
      HdsNavigation(this.model.paths) { this.home() }
        .hideTitleBar(true).mode(NavigationMode.Stack).navDestination(this.destination)
        .width('100%').layoutWeight(1).id('ohmate.navigation')
    }.width('100%').height('100%').backgroundColor($r('sys.color.background_secondary'))
      .borderRadius({ topLeft: PanelTheme.sheetRadius, topRight: PanelTheme.sheetRadius }).clip(true)
      .onAreaChange((_previous: Area, current: Area) => {
        const width: number = typeof current.width === 'number' ? current.width : 0;
        const next: number = Math.round(width);
        if (next > 0 && Math.abs(next - this.panelWidth) >= 8) { this.panelWidth = next; }
      })
      .bindSheet(this.sheetMode.length > 0, this.panelSheet(), {
        height: SheetSize.LARGE, dragBar: true, showClose: true,
        onDisappear: () => {
          this.sheetMode = ''; this.sheetState = undefined;
          this.sheetCapture = undefined; this.model.captureDetail = undefined;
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
      }).accessibilityText(this.label).constraintSize({ minWidth: 44, minHeight: 44 })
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
  private inputId(): string { return 'ohmate.input.flag.' + this.flag.key; }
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
      Text('有效/待生效值：' + this.value).fontSize(12).fontColor($r('sys.color.font_secondary'))
      TextInput({ text: this.draft }).constraintSize({ minHeight: 44 }).fontSize(15).maxLength(4096)
        .id(this.inputId()).focusOnTouch(this.editing)
        .onTouch((event: TouchEvent) => this.inputTouch(event))
        .onEditChange((editing: boolean) => {
          this.editing = editing;
          if (editing) { this.focusGesture.cancel(); this.model.cancelFieldFocus(); }
        })
        .onChange((value: string) => { this.draft = value; })
        .accessibilityText(this.flag.label)
      Button('应用').constraintSize({ minHeight: 40 }).enabled(!this.model.busy).onClick(() => this.model.run(async () => {
        await this.model.runtime.configuration.setFlag(this.flag.key,
          typeof this.flag.defaultValue === 'number' ? Number(this.draft) : this.draft);
      }))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
