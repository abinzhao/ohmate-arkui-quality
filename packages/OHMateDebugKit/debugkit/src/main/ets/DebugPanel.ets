import { HdsNavigation, HdsNavDestination } from '@kit.UIDesignKit';
import { DebugPanelModel, PANEL_MODULES, PanelModule } from './DebugPanelModel';
import { PanelTheme } from './PanelTheme';
import { PerformanceChart } from './PerformanceChart';
import { ComponentRecord } from './ComponentInspector';
import { WebDescriptor } from './WebDebug';
import { CaptureRecord, TimingRecord } from './Performance';
import { CrashCase } from './PlatformDiagnostics';
import { InfoField } from './RuntimeInfo';
import { timeText, sizeText } from './PanelLogic';
import { redact } from './EventStore';
import { FieldFocusGesture } from './InputFocus';
import {
  ConfigEntry, EnvironmentDefinition, FlagDefinition, RuntimeEvent, NetworkRecord,
  StorageDescriptor, StorageRow, StateSample, PluginDescriptor, LogLevel
} from './RuntimeTypes';

// API26 HAR navigation reads the compiler's shared module name before visiting
// component resources. Resolve this used resource first for deterministic output.
const PANEL_PRIMARY_TEXT: Resource = $r('sys.color.font_primary');

type PanelText = string | (() => string);
type PanelBoolean = boolean | (() => boolean);
type PanelChoices = string[] | (() => string[]);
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
  @Local mockInterface: string = '';
  @Local mockScenario: string = '';
  @Local mockStatus: string = '200';
  @Local mockBody: string = '{}';
  @Local mockDelay: string = '0';
  private focusGesture: FieldFocusGesture = new FieldFocusGesture();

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
    Text(readText(text)).fontSize(14).fontColor($r('sys.color.font_secondary')).width('100%')
      .lineHeight(22).textAlign(TextAlign.Start)
  }
  @Builder
  private heading(text: PanelText) {
    Text(readText(text)).fontSize(18).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
      .width('100%').textAlign(TextAlign.Start)
  }
  @Builder
  private code(text: PanelText, copyable: boolean = true) {
    Text(readText(text) || '无内容').fontFamily('monospace').fontSize(13).fontColor(PANEL_PRIMARY_TEXT)
      .lineHeight(21).width('100%').copyOption(copyable ? CopyOptions.LocalDevice : CopyOptions.None).textAlign(TextAlign.Start)
  }
  @Builder
  private action(label: PanelText, click: () => void, primary: PanelBoolean = false) {
    Button({ type: ButtonType.Normal }) {
      Text(readText(label)).fontSize(14).textAlign(TextAlign.Center)
        .fontColor(readBoolean(primary) ? Color.White : $r('sys.color.font_emphasize'))
    }.constraintSize({ minHeight: 48, maxWidth: '100%' })
      .padding({ left: 16, right: 16, top: 12, bottom: 12 }).borderRadius(20)
      .backgroundColor(readBoolean(primary) ? $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
      .enabled(!this.model.busy).onClick(click).margin({ right: 8, bottom: 8 })
      .accessibilityText(readText(label))
  }
  @Builder
  private field(id: string, label: string, value: PanelText, changed: (value: string) => void, max: number = 512) {
    Column({ space: 6 }) {
      this.note(label)
      TextInput({ text: readText(value), placeholder: label }).maxLength(max).constraintSize({ minHeight: 48 }).fontSize(16)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(10)
        .id(id).focusOnTouch(this.editingField === id)
        .onTouch((event: TouchEvent) => this.inputTouch(id, event))
        .onEditChange((editing: boolean) => this.inputEditing(id, editing))
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private area(id: string, label: string, value: PanelText, changed: (value: string) => void, max: number, height: number) {
    Column({ space: 6 }) {
      this.note(label)
      TextArea({ text: readText(value), placeholder: label }).maxLength(max).height(height).fontFamily('monospace')
        .id(id).focusOnTouch(this.editingField === id)
        .onTouch((event: TouchEvent) => this.inputTouch(id, event))
        .onEditChange((editing: boolean) => this.inputEditing(id, editing))
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private switchRow(label: string, subtitle: PanelText, enabled: PanelBoolean, changed: (value: boolean) => void) {
    Row({ space: 12 }) {
      Column({ space: 4 }) { this.heading(label); this.note(subtitle) }.layoutWeight(1)
      PanelSwitch({ value: readBoolean(enabled), busy: this.model.busy, label: label, changed: changed })
    }.width('100%').constraintSize({ minHeight: 52 })
  }
  @Builder
  private choices(values: PanelChoices, selected: PanelText, change: (value: string) => void) {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(readChoices(values), (value: string) => {
        this.action(choiceLabel(value), () => change(value), () => readText(selected) === value)
      }, (value: string) => value || 'all')
    }.width('100%')
  }
  @Builder
  private feedback() {
    if (this.model.error || this.model.message) {
      // Keep the result visible after an action anywhere in a long destination.
      // Long errors remain readable by scrolling without consuming the navigation height.
      Scroll() {
        Text(this.model.error || this.model.message).fontSize(14).fontColor(PANEL_PRIMARY_TEXT)
          .width('100%').textAlign(TextAlign.Start)
          .accessibilityText((this.model.error ? '操作未完成，' : '操作结果，') + (this.model.error || this.model.message))
      }.height(this.model.error ? 72 : 48).width('100%').scrollBar(BarState.Auto)
        .padding({ left: 20, right: 20 }).id('ohmate.feedback')
    }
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
  @Builder
  private moduleGroup(title: string, ids: string[]) {
    Column({ space: 2 }) {
      Text(title).fontSize(PanelTheme.smallSize + 2).fontColor($r('sys.color.font_secondary'))
        .width('100%').padding({ left: PanelTheme.padding, top: 10, bottom: 4 })
      ForEach(PANEL_MODULES.filter((item: PanelModule) => ids.includes(item.id)), (item: PanelModule) => {
        Button({ type: ButtonType.Normal }) {
          Row({ space: 10 }) {
            Stack() {
              SymbolGlyph(item.symbol).fontSize(19).fontColor([$r('sys.color.font_emphasize')])
            }.width(PanelTheme.tile).height(PanelTheme.tile)
              .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(PanelTheme.tileRadius)
            Column({ space: 2 }) {
              Text(item.title).fontSize(PanelTheme.titleSize).fontWeight(FontWeight.Medium)
                .fontColor(PANEL_PRIMARY_TEXT).width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(item.subtitle).fontSize(PanelTheme.subtitleSize).fontColor($r('sys.color.font_secondary'))
                .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
            if (this.moduleBadge(item.id).length > 0) {
              Text(this.moduleBadge(item.id)).fontSize(PanelTheme.badgeSize)
                .fontColor($r('sys.color.font_secondary'))
                .padding({ left: 6, right: 6, top: 2, bottom: 2 })
                .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
            }
            SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('sys.color.font_tertiary')])
          }.width('100%').padding({ left: PanelTheme.padding, right: PanelTheme.padding, top: 9, bottom: 9 })
        }.width('100%').constraintSize({ minHeight: PanelTheme.moduleHeight }).backgroundColor(Color.Transparent)
          .id('ohmate.module.' + item.id).enabled(!this.model.busy)
          .onClick(() => this.model.navigate(item.id)).accessibilityText(item.title + '，' + item.subtitle)
      }, (item: PanelModule) => item.id)
    }.width('100%').padding({ bottom: 4 }).borderRadius(PanelTheme.cardRadius)
      .backgroundColor($r('sys.color.comp_background_primary'))
  }
  @Builder
  private statusCell(label: string, value: string) {
    Column({ space: 3 }) {
      Text(label).fontSize(PanelTheme.smallSize).fontColor('#D8E4FF').width('100%')
      Text(value || '—').fontSize(13).fontWeight(FontWeight.Medium).fontColor(Color.White).width('100%')
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
    }.layoutWeight(1).alignItems(HorizontalAlign.Start)
  }
  @Builder
  private home() {
    Scroll(this.model.scroller('home')) {
      Column({ space: PanelTheme.gap }) {
        Column({ space: 10 }) {
          Row({ space: 6 }) {
            Row().width(7).height(7).borderRadius(4)
              .backgroundColor(this.model.runtime.events.collecting ? '#7CE3B1' : '#B8C4D9')
            Text(this.model.runtime.events.collecting ? '调试会话进行中' : '调试采集已暂停')
              .fontSize(PanelTheme.smallSize + 1).fontColor('#EAF1FF')
            Blank()
            Text('调试面板').fontSize(PanelTheme.smallSize).fontColor('#D8E4FF')
          }.width('100%')
          Text(this.model.config.environment || '未选择环境').fontSize(20).fontWeight(FontWeight.Bold)
            .fontColor(Color.White).width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text('已保留 ' + String(this.model.stats.count) + ' 条事件 · ' + sizeText(this.model.stats.bytes))
            .fontSize(PanelTheme.smallSize + 1).fontColor('#D8E4FF').width('100%')
          Row({ space: PanelTheme.gap }) {
            this.statusCell('会话', this.infoValue('会话启动'))
            this.statusCell('构建', this.infoValue('构建'))
            this.statusCell('设备', this.infoValue('型号'))
          }.width('100%')
        }.width('100%').padding(PanelTheme.padding).borderRadius(PanelTheme.cardRadius)
          .backgroundColor($r('sys.color.background_emphasize'))
        this.moduleGroup('环境与请求', ['overview', 'environment', 'network', 'data'])
        this.moduleGroup('运行观察', ['logs', 'performance', 'timeline'])
        this.moduleGroup('工具与资料', ['web', 'storage', 'plugins'])
      }.padding(PanelTheme.padding).width('100%')
    }.width('100%').height('100%').scrollBar(BarState.Auto).id('ohmate.home')
  }
  @Builder
  private overview() {
    Column({ space: 12 }) {
      this.heading('本次调试会话')
      this.note('OHMate 0.1.0 · 允许调试的非生产构建\n' + this.model.runtime.identity.build)
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('刷新', () => this.model.run(async () => { await this.model.runtime.refreshInfo(); }))
        this.action('复制提单模板', () => this.model.run(async () => {
          await this.model.runtime.info.copy(this.model.info); this.model.message = '已复制提单模板';
        }))
        this.action('导出信息', () => this.model.run(() => this.model.exportText('device')))
      }
      ForEach(this.model.info.fields, (field: InfoField) => {
        Column({ space: 4 }) { this.note(field.label + ' · ' + field.source); this.code(field.value) }
          .width('100%').padding({ top: 4, bottom: 8 })
      }, (field: InfoField) => JSON.stringify(field))
      this.note(() => this.model.info.missing.join('\n'))
    }.groupStyle()
  }
  @Builder
  private environment() {
    Column({ space: 12 }) {
      this.heading('环境与配置')
      this.note(() => '当前 ' + this.model.config.environment + '。切换环境会重启应用，正在填写的页面可能会丢失。')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.model.runtime.configuration.listEnvironments(), (env: EnvironmentDefinition) => {
          this.action(env.label, () => this.model.run(async () => {
            await this.model.runtime.configuration.switchEnvironment(env.id);
            this.model.message = '环境已切换';
          }), () => env.id === this.model.config.environment)
        }, (env: EnvironmentDefinition) => env.id)
      }
      ForEach(this.model.config.values, (entry: ConfigEntry) => {
        this.code(entry.key + ' = ' + this.configValue(entry) + ' · ' +
          (this.model.config.overrides.some((value: ConfigEntry) => value.key === entry.key) ? '用户覆盖' : '注册默认值'))
      }, (entry: ConfigEntry) => entry.key + ':' + this.model.config.version)
    }.groupStyle()
    Column({ space: 12 }) {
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
    Column({ space: 12 }) {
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
  private network() {
    if (this.model.requestEditor) {
      Column({ space: 12 }) {
        this.heading(() => this.model.selectedRequest ? '从记录重放' : '构造请求')
        this.note('脱敏凭证已移除。鉴权由宿主客户端提供；仅可访问注册的来源。')
        this.field('ohmate.input.network.adapter', '适配器 ID', () => this.model.adapter, (value: string) => { this.model.adapter = value; })
        this.field('ohmate.input.network.interface', '接口 ID', () => this.model.interfaceId, (value: string) => { this.model.interfaceId = value; })
        this.field('ohmate.input.network.url', 'URL（含查询参数）', () => this.model.requestUrl,
          (value: string) => { this.model.requestUrl = value; }, 2048)
        this.choices(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], () => this.model.requestMethod,
          (value: string) => { this.model.requestMethod = value; })
        this.area('ohmate.input.network.headers', '请求头 · 每行 Name: value', () => this.model.requestHeaders,
          (value: string) => { this.model.requestHeaders = value; }, 16384, 120)
        this.area('ohmate.input.network.body', '请求体', () => this.model.requestBody,
          (value: string) => { this.model.requestBody = value; }, 65536, 160)
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('确认并发送', () => this.model.run(() => this.model.send()), true)
          this.action('取消编辑', () => { this.model.requestEditor = false; })
        }
      }.groupStyle()
    } else if (this.model.selectedRequest) {
      Column({ space: 12 }) {
        this.heading('请求详情')
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('返回列表', () => { this.model.selectedRequest = undefined; })
          this.action('编辑并重放', () => this.model.draft(this.model.selectedRequest), true)
        }
        this.code(() => JSON.stringify(this.model.selectedRequest, null, 2))
      }.groupStyle()
    } else {
      Column({ space: 12 }) {
        this.field('ohmate.input.network.query', '搜索请求', () => this.model.networkQuery, (value: string) => {
          this.model.networkQuery = value; this.model.refreshNetwork();
        })
        this.field('ohmate.input.network.domain', '域名', () => this.model.domain,
          (value: string) => { this.model.domain = value; this.model.refreshNetwork(); })
        this.field('ohmate.input.network.path', '路径', () => this.model.requestPath,
          (value: string) => { this.model.requestPath = value; this.model.refreshNetwork(); })
        this.field('ohmate.input.network.status', '状态码', () => this.model.status,
          (value: string) => { this.model.status = value; this.model.refreshNetwork(); }, 3)
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('构造请求', () => this.model.draft(), true)
          this.action('导出 HAR', () => this.model.run(() => this.model.exportText('network')))
        }
        this.note(() => '适配器：' + (this.model.runtime.network.adapterIds().join('，') || '尚未注册') +
          ' · 丢弃 ' + this.model.runtime.network.dropped)
      }.groupStyle()
      Column({ space: 10 }) {
        this.heading('模拟返回')
        this.switchRow('全局模拟', '只影响之后的请求', () => this.flagValue('mock.enabled') === 'true',
          (value: boolean) => this.model.run(async () => { await this.model.runtime.configuration.setFlag('mock.enabled', value); }))
        this.switchRow('失败时使用模拟', '记录原始失败与模拟来源', () => this.flagValue('mock.fallback') === 'true',
          (value: boolean) => this.model.run(async () => { await this.model.runtime.configuration.setFlag('mock.fallback', value); }))
        this.heading('网络条件')
        this.note(() => '当前：' + this.model.runtime.network.currentCondition() + '；只影响已注册适配器。')
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('正常', () => this.model.setNetworkCondition('normal'))
          this.action('慢速 800ms', () => this.model.setNetworkCondition('slow'))
          this.action('断网', () => this.model.setNetworkCondition('offline'))
        }
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.model.runtime.network.listScenarios(), (scenario: string) => {
            this.action(scenario, () => this.model.run(async () => {
              const parts = scenario.split(':'); this.model.runtime.network.selectScenario(parts[0], parts[1]);
              this.model.message = '已选择 ' + scenario;
            }))
          }, (scenario: string) => scenario)
        }
        this.heading('新增或覆盖模拟')
        this.note('同一 interfaceId + scenario 会被替换；正文最多 64KiB，延迟 0–10000ms。')
        TextInput({ text: this.mockInterface, placeholder: 'interfaceId' }).width('100%')
          .onChange((value: string) => { this.mockInterface = value; })
        TextInput({ text: this.mockScenario, placeholder: 'scenario' }).width('100%')
          .onChange((value: string) => { this.mockScenario = value; })
        TextInput({ text: this.mockStatus, placeholder: 'HTTP 状态' }).width('100%')
          .onChange((value: string) => { this.mockStatus = value; })
        TextInput({ text: this.mockBody, placeholder: '响应正文' }).width('100%')
          .onChange((value: string) => { this.mockBody = value; })
        TextInput({ text: this.mockDelay, placeholder: '延迟毫秒（0–10000）' }).width('100%')
          .onChange((value: string) => { this.mockDelay = value; })
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('保存模拟', () => this.model.saveMock(this.mockInterface, this.mockScenario,
            this.mockStatus, this.mockBody, this.mockDelay))
          this.action('删除模拟', () => this.model.removeMock(this.mockInterface, this.mockScenario))
        }
      }.groupStyle()
      if (!this.model.requests.length) { this.note('没有匹配的请求。请通过已注册客户端发起请求。') }
      ForEach(this.model.requests.slice().reverse(), (request: NetworkRecord) => {
        Button({ type: ButtonType.Normal }) {
          Column({ space: 8 }) {
            this.heading(request.request.method + ' · ' + request.response.status + ' · ' + request.durationMs + 'ms')
            // The whole summary opens details; selectable text would consume the card's center tap.
            this.code(request.request.url, false)
            this.note(timeText(request.timestamp) + ' · ' + request.source +
              (request.stale ? ' · 旧配置结果' : '') + (request.truncated ? ' · 正文截断' : ''))
          }.groupStyle()
        }.backgroundColor(Color.Transparent).width('100%').onClick(() => this.model.showRequest(request))
      }, (request: NetworkRecord) => request.id)
    }
  }
  @Builder
  private resources() {
    if (this.model.resourceId) {
      Column({ space: 12 }) {
        this.heading(() => this.model.resourceId)
        this.action('返回资源', () => this.model.closeResource())
        this.field('ohmate.input.data.filter', '查询（数据库按已注册主键等值）', () => this.model.resourceFilter,
          (value: string) => { this.model.resourceFilter = value; })
        this.action('查询 / 刷新', () => this.model.run(() => this.model.readResource(this.model.resourceId)))
        if (this.model.loadingRows) { LoadingProgress().width(28).height(28) }
        ForEach(this.model.schema, (row: StorageRow) => { this.note(row.key + ' · ' + row.type + ' · ' + row.value) },
          (row: StorageRow) => JSON.stringify(row))
        ForEach(this.model.rows, (row: StorageRow) => {
          Column({ space: 8 }) {
            this.note(row.key + ' · ' + row.type)
            this.code(row.value)
            if (this.canWrite()) {
              this.action('选择此记录', () => { this.model.editKey = row.key; this.model.editValue = row.value; })
            }
          }.width('100%').padding({ top: 8, bottom: 8 })
        }, (row: StorageRow) => JSON.stringify(row))
        if (!this.model.rows.length && !this.model.loadingRows) { this.note('没有匹配记录') }
        Flex({ wrap: FlexWrap.Wrap }) {
          if (this.model.offset > 0) {
            this.action('上一页', () => this.model.run(() => this.model.readResource(this.model.resourceId, this.model.offset - 50)))
          }
          if (this.model.rows.length === 50) {
            this.action('下一页', () => this.model.run(() => this.model.readResource(this.model.resourceId, this.model.offset + 50)))
          }
        }
        this.note(() => '偏移 ' + this.model.offset + ' · 每页最多50条')
      }.groupStyle()
      if (this.canWrite()) {
        Column({ space: 12 }) {
          this.heading('受控修改')
          this.field('ohmate.input.data.key', '记录 Key', () => this.model.editKey,
            (value: string) => { this.model.editKey = value; })
          this.field('ohmate.input.data.value', '新值（保持原类型）', () => this.model.editValue,
            (value: string) => { this.model.editValue = value; }, 16384)
          this.switchRow('先备份', '最多64KiB；失败则不执行清理', () => this.model.backup, (value: boolean) => { this.model.backup = value; })
          Flex({ wrap: FlexWrap.Wrap }) {
            if (this.selectedResourceKind() !== 'database' && this.selectedResourceKind() !== 'cache') {
              this.action('修改', () => this.model.run(() => this.model.mutateStorage('set')))
            }
            this.action('删除记录', () => this.model.run(() => this.model.mutateStorage('delete')))
            this.action('清空资源', () => this.model.run(() => this.model.mutateStorage('clear')))
            if (this.selectedResourceKind() === 'preferences') {
              this.action('删除文件', () => this.model.run(() => this.model.mutateStorage('delete-resource')))
            }
          }
        }.groupStyle()
      }
    } else {
      Column({ space: 12 }) {
        this.note('仅列出宿主注册且允许读取的资源，未知资源不反射读取。')
        this.choices(['', 'database', 'preferences', 'appstorage-v1', 'appstorage-v2', 'cache'], () => this.model.resourceKind,
          (value: string) => { this.model.resourceKind = value; })
      }.groupStyle()
      ForEach(this.model.resources.filter((resource: StorageDescriptor) =>
        !this.model.resourceKind || resource.kind === this.model.resourceKind), (resource: StorageDescriptor) => {
        Column({ space: 8 }) {
          this.heading(resource.label)
          this.note(resource.kind + ' · ' + resource.scope + ' · ' + (resource.writable ? '可受控修改' : '只读'))
          this.action('查看', () => this.model.run(() => this.model.readResource(resource.id)))
        }.groupStyle()
      }, (resource: StorageDescriptor) => resource.id)
      if (!this.model.resources.length) { this.note('尚未注册数据资源') }
    }
  }
  private canWrite(): boolean { return this.model.resources.find((item: StorageDescriptor) => item.id === this.model.resourceId)?.writable === true; }
  private selectedResourceKind(): string { return this.model.resources.find((item: StorageDescriptor) => item.id === this.model.resourceId)?.kind ?? ''; }
  @Builder
  private data() {
    this.choices(['resources', 'states', 'components'], () => this.model.dataTab, (value: string) => { this.model.dataTab = value; })
    if (this.model.dataTab === 'resources') { this.resources() }
    else if (this.model.dataTab === 'states') {
      this.note('宿主显式映射的状态。状态更新、布局与绘制分别计数。')
      ForEach(this.model.states, (state: StateSample) => {
        Column({ space: 8 }) {
          this.heading(state.label + ' · ' + state.model)
          this.code(state.value)
          this.note('组件 ' + state.componentId + '\n更新 ' + state.updates + ' · 布局 ' + state.layouts + ' · 绘制 ' + state.draws +
            '\n历史 ' + state.history.length + ' 条' + (state.canApply ? ' · 可回放' : ' · 宿主未提供写回') +
            '\n影响：' + state.affectedComponents.join('，'))
          if (state.canApply && state.history.length > 1) {
            Flex({ wrap: FlexWrap.Wrap }) {
              this.action('回放上一条', () => this.model.travelState(state.id, state.history.length - 2))
              this.action('回到最初', () => this.model.travelState(state.id, 0))
            }
          }
        }.groupStyle()
      }, (state: StateSample) => state.id + ':' + state.timestamp)
      if (!this.model.states.length) { this.note('尚未注册页面数据，不能自动推断依赖关系。') }
    } else {
      Column({ space: 12 }) {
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
        Column({ space: 8 }) {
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
  private eventDetail(event: RuntimeEvent) {
    Column({ space: 12 }) {
      this.heading('事件详情')
      this.action('返回列表', () => { this.model.detail = undefined; })
      this.code(JSON.stringify(event, null, 2))
    }.groupStyle()
  }
  @Builder
  private eventRow(event: RuntimeEvent) {
    Button({ type: ButtonType.Normal }) {
      Column({ space: 6 }) {
        this.note(timeText(event.timestamp) + ' · ' + event.level + ' · ' + event.kind + ' · ' + event.module)
        Text(event.text).fontFamily('monospace').fontSize(13).fontColor(PANEL_PRIMARY_TEXT)
          .maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%').textAlign(TextAlign.Start)
        if (event.traceId) { this.note('Trace ' + event.traceId) }
      }.groupStyle()
    }.width('100%').backgroundColor(Color.Transparent).onClick(() => { this.model.detail = event; })
  }
  @Builder
  private logs() {
    if (this.model.detail) { this.eventDetail(this.model.detail) }
    else {
      Column({ space: 12 }) {
        this.field('ohmate.input.logs.query', '搜索日志', () => this.model.logQuery,
          (value: string) => { this.model.logQuery = value; this.model.logPage = 0; this.model.refreshLogs(); })
        this.choices(['', 'debug', 'info', 'warn', 'error'], () => this.model.logLevel, (value: string) => {
          this.model.logLevel = value; this.model.logPage = 0; this.model.refreshLogs();
        })
        this.field('ohmate.input.logs.module', '模块（精确）', () => this.model.logModule,
          (value: string) => { this.model.logModule = value; this.model.logPage = 0; this.model.refreshLogs(); })
        this.field('ohmate.input.logs.trace', 'TraceID（精确）', () => this.model.traceId,
          (value: string) => { this.model.traceId = value; this.model.logPage = 0; this.model.refreshLogs(); })
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action(() => this.model.paused ? '恢复实时' : '暂停阅读', () => {
            this.model.paused = !this.model.paused; if (!this.model.paused) { this.model.refreshLogs(); this.model.logPage = 0; }
          }, () => this.model.paused)
          this.action('清空日志', () => this.model.run(async () => {
            if (await this.model.confirm('清空日志', '仅移除内存日志记录，其它事件保留。')) {
              this.model.runtime.events.clearLogs(); this.model.refreshLogs();
            }
          }))
          this.action('导出日志', () => this.model.run(() => this.model.exportText('logs')))
        }
        this.note(() => (this.model.paused ? '已暂停接收，现有日志保留。' : '最多保留 1000 条或 1 MiB；没有日志不代表没有问题。') + ' 覆盖 ' + this.model.stats.overwritten +
          ' · 丢弃 ' + this.model.stats.dropped + ' · 截断 ' + this.model.stats.truncated)
      }.groupStyle()
      ForEach(this.model.logs.slice().reverse().slice(this.model.logPage * 100, (this.model.logPage + 1) * 100),
        (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      if (!this.model.logs.length) { this.note('没有匹配的日志') }
      this.choices(() => this.pages(this.model.logs.length), () => String(this.model.logPage + 1),
        (value: string) => { this.model.paused = true; this.model.logPage = Number(value) - 1; })
      Column({ space: 12 }) {
        this.heading('缓冲区策略')
        this.field('ohmate.input.logs.count', '条数上限（16–5000）', () => this.model.bufferCount,
          (value: string) => { this.model.bufferCount = value; }, 4)
        this.field('ohmate.input.logs.bytes', '字节上限（4KiB–4MiB）', () => this.model.bufferBytes,
          (value: string) => { this.model.bufferBytes = value; }, 7)
        this.action('应用容量', () => this.model.run(async () => {
          this.model.runtime.events.configure(Number(this.model.bufferCount), Number(this.model.bufferBytes));
        }))
        this.note('采集级别阈值')
        this.choices(['debug', 'info', 'warn', 'error'], () => this.model.runtime.events.threshold, (value: string) => {
          this.model.runtime.events.threshold = value as LogLevel; this.model.refresh();
        })
      }.groupStyle()
    }
  }
  private pages(count: number): string[] {
    const result: string[] = [];
    for (let page = 1; page <= Math.max(1, Math.ceil(count / 100)); page++) { result.push(String(page)); }
    return result;
  }
  private performanceStatus(): string {
    const status: string = this.model.runtime.performance.status;
    return status === 'collecting' ? '正在采样' : status === 'degraded' ? '已降低采集频率' :
      status === 'unavailable' ? '采样暂不可用，将在下一周期重试' : '采样已停止';
  }
  private metricLabel(metric: string): string {
    return metric === 'cpu' ? 'CPU' : metric === 'pss' ? '进程内存' : metric === 'heap' ? 'VM 堆' : '绘制回调';
  }
  private performanceEvents(): RuntimeEvent[] {
    return this.model.events.filter((event: RuntimeEvent) =>
      ['system-APP_LAUNCH', 'system-MAIN_THREAD_JANK', 'system-SCROLL_JANK',
        'system-CPU_USAGE_HIGH', 'system-BATTERY_USAGE', 'system-RESOURCE_OVERLIMIT'].includes(event.kind)).slice(-20).reverse();
  }
  @Builder
  private performance() {
    if (this.model.detail) {
      this.eventDetail(this.model.detail)
    } else {
    Column({ space: 12 }) {
      this.heading(() => this.performanceStatus())
      this.note(() => '采样间隔 ' + this.model.runtime.performance.intervalMs + 'ms · ' + this.model.samples.length + ' 个样本')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(['cpu', 'pss', 'heap', 'fps'], (metric: string) => {
          this.action(this.metricLabel(metric), () => { this.model.chartMetric = metric; }, () => this.model.chartMetric === metric)
        }, (metric: string) => metric)
      }.width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach([30, 60, 300], (seconds: number) => {
          this.action(seconds + '秒', () => { this.model.chartWindow = seconds; }, () => this.model.chartWindow === seconds)
        }, (seconds: number) => String(seconds))
      }.width('100%')
      PerformanceChart({ samples: this.model.samples, metric: this.model.chartMetric, seconds: this.model.chartWindow })
      this.note('橙色标记：采样窗口内绘制回调间隔 >50ms；不等同系统掉帧结论。曲线缺失不填零。')
      this.note('CPU/PSS 为应用进程，VM 为当前应用虚拟机。绘制回调/s 是单窗口观察值。')
      this.note(() => this.model.runtime.performance.heapGrowthHint())
    }.groupStyle()
    Column({ space: 12 }) {
      this.heading('系统性能事件')
      this.note(() => '订阅状态：' + this.model.runtime.faults.status)
      this.note('系统事件可能延迟送达；下列时间为收到时间，发生时间以事件字段为准。模拟器不支持功耗和性能事件检测。')
      if (!this.performanceEvents().length) { this.note('尚未收到系统性能事件；请在真机复现场景后查看，不代表没有问题。') }
      ForEach(this.performanceEvents(), (event: RuntimeEvent) => {
        this.action(event.kind.replace('system-', '') + ' · ' + timeText(event.timestamp), () => { this.model.detail = event; })
      }, (event: RuntimeEvent) => event.id)
    }.groupStyle()
    Column({ space: 12 }) {
      this.heading('业务计时')
      if (!this.model.timings.length) { this.note('尚无宿主计时；接入方须提供单调时钟与明确起止点。') }
      ForEach(this.model.timings, (timing: TimingRecord) => {
        Column({ space: 4 }) {
          this.heading(timing.name + ' · ' + Math.round(timing.durationMs) + 'ms')
          this.note(timing.start + ' → ' + timing.end)
        }.width('100%').padding({ top: 4, bottom: 8 })
      }, (timing: TimingRecord, index: number) => JSON.stringify(timing) + ':' + index)
      this.note(() => '会话已运行 ' + Math.round((Date.now() - this.model.runtime.identity.startedAt) / 1000) +
        's（不是冷启动耗时）。网络 ' + this.model.requests.length + ' 次；合计 ' +
        this.model.requests.reduce((sum: number, request: NetworkRecord) => sum + request.durationMs, 0) + 'ms。')
    }.groupStyle()
    Column({ space: 12 }) {
      this.heading('内存快照')
      this.note('概要适合观察趋势；原始快照用于在 Profiler 中分析对象保留关系。')
      Flex({ wrap: FlexWrap.Wrap }) {
        this.action('记录内存概要', () => this.model.run(async () => {
          this.model.captureDetail = await this.model.runtime.performance.capture('manual', false);
        }))
        this.action('采集原始内存快照', () => this.model.run(async () => {
          if (await this.model.confirm('采集原始内存快照', '系统同步采集可能短暂阻塞应用，文件可能含业务值。冷却60秒，每份最多32MiB，最多保留3份。')) {
            this.model.captureDetail = await this.model.runtime.performance.capture('manual-raw', true, true);
          }
        }))
      }
      this.field('ohmate.input.performance.threshold', '自动概要阈值 MiB（0关闭）', () => this.model.captureThreshold,
        (value: string) => { this.model.captureThreshold = value; }, 6)
      this.action('设置阈值', () => this.model.run(async () => {
        this.model.runtime.performance.setHeapThreshold(Number(this.model.captureThreshold) * 1048576);
      }))
    }.groupStyle()
    if (this.model.captureDetail) {
      Column({ space: 12 }) {
        this.heading('快照详情')
        this.action('收起快照详情', () => { this.model.captureDetail = undefined; })
        if (this.model.captureDetail.raw && !this.model.captureDetail.error) {
          this.action('另存原始内存快照', () => this.model.run(async () => {
            const capture = this.model.captureDetail;
            if (capture) { await this.model.saveRawHeap(capture); }
          }))
          this.note('保存标准 heapsnapshot 文件供 Profiler 使用。问题包单附件最多8MiB，大快照请单独另存。')
        }
        this.code(() => JSON.stringify(this.model.captureDetail, null, 2))
      }.groupStyle()
    }
    ForEach(this.model.captures, (capture: CaptureRecord) => {
      Column({ space: 8 }) {
        this.heading(timeText(capture.timestamp) + ' · ' + (capture.error ? '失败' : capture.format))
        this.note(capture.reason + ' · ' + capture.durationMs + 'ms')
        this.action('详情', () => { this.model.captureDetail = capture; })
      }.groupStyle()
    }, (capture: CaptureRecord) => String(capture.timestamp))
    }
  }
  @Builder
  private web() {
    this.note('仅宿主登记的 HTTP(S) 顶层页面。Web 日志桥接支持 system、network、element；不启用 storage 插件。')
    if (!this.model.webs.length) { this.note('尚未注册 ArkWeb。宿主需转发页面和 SPA 导航边界。') }
    ForEach(this.model.webs, (web: WebDescriptor) => {
      Column({ space: 12 }) {
        this.switchRow(web.label, web.status, web.enabled, (value: boolean) => this.model.run(async () => {
          await this.model.runtime.web.configure(web.id, value, web.selectedPage);
        }))
        this.code(web.page || '等待页面加载')
        this.note(web.error)
        this.choices([''].concat(this.model.runtime.web.pages(web.id)), web.selectedPage,
          (page: string) => this.model.run(async () => { await this.model.runtime.web.configure(web.id, web.enabled, page); }))
      }.groupStyle()
    }, (web: WebDescriptor) => JSON.stringify(web))
  }
  @Builder
  private timeline() {
    if (this.model.detail) { this.eventDetail(this.model.detail) }
    else if (this.model.crashDetail) {
      Column({ space: 12 }) {
        this.heading('Crash 详情')
        this.note(() => timeText(this.model.crashDetail?.timestamp ?? 0) + ' · ' + this.model.crashDetail?.type)
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('返回 Crash 列表', () => this.model.showCrash(undefined))
          this.action('导出关联会话', () => this.model.run(() =>
            this.model.exportIssue(false, this.model.crashDetail?.id ?? '')))
        }
        this.code(() => this.model.crashDetail?.stack ?? '')
      }.groupStyle()
    }
    else {
      // Live events expire and arrive while scrolling; keep Crash actions before that changing list.
      if (!this.model.replay) {
        Column({ space: 12 }) {
          this.heading('系统 Crash')
          this.note(() => this.model.runtime.faults.status + ' · 仅展示实际取得的系统事件')
          if (!this.model.crashes.length) { this.note('暂无可关联的 Crash') }
          ForEach(this.model.crashes, (crash: CrashCase) => {
            Column({ space: 12 }) {
              this.note(timeText(crash.timestamp) + ' · ' + crash.type + '\n' + crash.missing.join('\n'))
              this.note('会话 ' + (crash.session || '未关联') + '\n最后落盘 ' + timeText(crash.lastFlushedAt))
              Flex({ wrap: FlexWrap.Wrap }) {
                this.action('查看堆栈', () => this.model.showCrash(crash))
                this.action('导出关联会话', () => this.model.run(() => this.model.exportIssue(false, crash.id)))
              }
            }.width('100%').id('ohmate.crash.' + crash.id)
          }, (crash: CrashCase) => crash.id)
        }.groupStyle()
      }
      Column({ space: 12 }) {
        this.heading(() => this.model.replay ? '只读回放' : '当前轨迹')
        this.note(() => this.model.replay ? this.model.replay.manifest.bundle + ' · ' + this.model.replay.manifest.build +
          '\n' + this.model.replay.manifest.missing.join('\n') :
          '最后落盘 ' + timeText(this.model.runtime.journal.snapshot().flushedAt) +
          ' · 进程终止前未落盘的尾部可能缺失')
        this.field('ohmate.input.timeline.query', '搜索事件 / Trace / 页面', () => this.model.timelineQuery,
          (value: string) => { this.model.timelineQuery = value; this.model.timelinePage = 0; })
        this.choices(['', 'mark', 'page', 'log', 'network', 'state', 'frame-gap'], () => this.model.timelineKind,
          (value: string) => { this.model.timelineKind = value; this.model.timelinePage = 0; })
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('导入问题包', () => this.model.run(() => this.model.importIssue()))
          if (this.model.replay) {
            this.action('返回当前会话', () => { this.model.replay = undefined; this.model.timelinePage = 0; })
          } else {
            this.action('导出问题包', () => this.model.run(() => this.model.exportIssue()), true)
            this.action('附内存快照导出', () => this.model.run(() => this.model.exportIssue(true)))
          }
        }
        if (!this.model.replay) {
          this.field('ohmate.input.timeline.mark', '手动标记', () => this.model.markText,
            (value: string) => { this.model.markText = value; })
          this.action('记录标记', () => {
            if (this.model.markText.trim()) {
              this.model.runtime.events.mark(this.model.markText); this.model.markText = ''; this.model.refresh();
            }
          })
        }
      }.groupStyle()
      ForEach(this.model.timeline().slice(this.model.timelinePage * 100, (this.model.timelinePage + 1) * 100),
        (event: RuntimeEvent) => { this.eventRow(event) }, (event: RuntimeEvent) => event.id)
      this.choices(() => this.pages(this.model.timeline().length), () => String(this.model.timelinePage + 1),
        (value: string) => { this.model.timelinePage = Number(value) - 1; })
    }
  }
  @Builder
  private storage() {
    this.resources()
    if (this.model.backupText) {
      Column({ space: 10 }) {
        this.heading('最近清理备份')
        this.note('脱敏快照仅用于检查，敏感字段无法恢复。')
        this.code(() => this.model.backupText)
        this.action('导出备份', () => this.model.run(() => this.model.exportText('backup')))
      }.groupStyle()
    }
    Column({ space: 10 }) {
      this.heading('恢复出厂调试态')
      this.note('重置环境、开关与面板选择，并停止调试采集。业务数据只由已注册的重置钩子处理。')
      this.action('恢复默认', () => this.model.run(async () => {
        if (await this.model.confirm('恢复默认调试态', '恢复宿主定义的安全默认配置，并执行其资源重置钩子。不会删除未授权业务数据。')) {
          await this.model.runtime.configuration.restoreDefaults();
        }
      }))
    }.groupStyle()
  }
  @Builder
  private plugins() {
    this.note('进程内接口隔离；异常模块可重试，同步死循环与进程崩溃不在隔离范围内。')
    if (this.model.selectedPlugin) {
      Column({ space: 12 }) {
        this.heading(() => this.model.selectedPlugin)
        this.action('关闭模块', () => { this.model.back(); })
        this.code(() => this.model.pluginContent || '模块未返回内容，检查下方状态')
      }.groupStyle()
    }
    ForEach(this.model.plugins, (plugin: PluginDescriptor) => {
      Column({ space: 10 }) {
        this.heading(plugin.label)
        this.note(plugin.id + ' · ' + plugin.status + '\n权限：' + plugin.permissions.join('，'))
        if (plugin.error) { this.code(plugin.error) }
        Flex({ wrap: FlexWrap.Wrap }) {
          this.action('打开', () => this.model.run(() => this.model.showPlugin(plugin.id)), true)
          if (plugin.status === 'failed') {
            this.action('重试初始化', () => this.model.run(async () => { await this.model.runtime.plugins.retry(plugin.id); }))
          }
          this.action('停用', () => this.model.run(async () => {
            if (await this.model.confirm('停用模块', '注销 ' + plugin.label + ' 并释放其资源；下次启动由宿主重新注册。')) {
              await this.model.runtime.plugins.unregister(plugin.id);
            }
          }))
        }
      }.groupStyle()
    }, (plugin: PluginDescriptor) => JSON.stringify(plugin))
    if (!this.model.plugins.length) { this.note('暂无注册扩展') }
  }
  @Builder
  private destination(name: string) {
    HdsNavDestination() {
      Scroll(this.model.scroller(name)) {
        Column({ space: 12 }) {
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
        }.padding(16).width('100%').id('ohmate.page.' + name)
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
        .id('ohmate.scroll.' + name)
    }.titleBar({ content: { title: { mainTitle: this.title(name) } }, enableComponentSafeArea: true })
      .bindToScrollable([this.model.scroller(name)])
      .onBackPressed(() => this.model.back())
  }
  private title(name: string): string { return PANEL_MODULES.find((item: PanelModule) => 'ohmate.' + item.id === name)?.title ?? '调试面板'; }
  build() {
    Column() {
      Row().width(36).height(4).borderRadius(2).backgroundColor($r('sys.color.comp_background_tertiary'))
        .margin({ top: 8, bottom: 4 }).id('ohmate.grabber')
      Row({ space: 10 }) {
        Text('O').width(30).height(30).textAlign(TextAlign.Center)
          .fontSize(20).fontWeight(FontWeight.Bold).fontColor('#0A59F7').accessibilityText('OHMate')
        Column({ space: 2 }) {
          Text('调试面板').fontSize(PanelTheme.headingSize).fontWeight(FontWeight.Medium).fontColor(PANEL_PRIMARY_TEXT)
          Text('OHMate · ' + (this.model.config.environment || 'HarmonyOS')).fontSize(PanelTheme.smallSize)
            .fontColor($r('sys.color.font_secondary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Button({ type: ButtonType.Circle }) {
          SymbolGlyph($r('sys.symbol.arrow_up_left_and_arrow_down_right')).fontSize(20)
            .fontColor([$r('sys.color.font_emphasize')])
        }.width(PanelTheme.touchHeight).height(PanelTheme.touchHeight).backgroundColor(Color.Transparent)
          .id('ohmate.fullscreen')
          .accessibilityText(this.model.fullScreen ? '切为半屏' : '切为全屏')
          .onClick(() => { this.model.fullScreen = !this.model.fullScreen; })
        Button({ type: ButtonType.Circle }) {
          SymbolGlyph($r('sys.symbol.xmark')).fontSize(20).fontColor([$r('sys.color.font_secondary')])
        }.width(PanelTheme.touchHeight).height(PanelTheme.touchHeight).backgroundColor(Color.Transparent)
          .id('ohmate.close')
          .onClick(() => this.model.close()).accessibilityText('关闭调试面板')
      }.width('100%').padding({ left: PanelTheme.padding + 2, right: 10, bottom: 8 })
      if (this.model.busy) {
        Row({ space: 8 }) {
          LoadingProgress().width(20).height(20)
          Text('处理中…').fontSize(14).fontColor($r('sys.color.font_secondary'))
        }.width('100%').padding({ left: 20, right: 20 })
      }
      this.feedback()
      if (this.model.exportPath) {
        Row() {
          Text('导出文件已就绪').fontSize(12).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
          this.action('另存文件', () => this.model.run(() => this.model.saveExport()))
        }.padding({ left: 20, right: 12 }).width('100%')
      }
      HdsNavigation(this.model.paths) { this.home() }
        .hideTitleBar(true).mode(NavigationMode.Stack).navDestination(this.destination)
        .width('100%').layoutWeight(1).id('ohmate.navigation')
    }.width('100%').height('100%').backgroundColor($r('sys.color.background_secondary'))
      .borderRadius({ topLeft: PanelTheme.sheetRadius, topRight: PanelTheme.sheetRadius }).clip(true)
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
    Column({ space: 8 }) {
      Text(this.flag.label + ' · ' + this.flag.effect).fontSize(16).fontColor(PANEL_PRIMARY_TEXT)
      Text('有效/待生效值：' + this.value).fontSize(14).fontColor($r('sys.color.font_secondary'))
      TextInput({ text: this.draft }).constraintSize({ minHeight: 48 }).fontSize(16).maxLength(4096)
        .id(this.inputId()).focusOnTouch(this.editing)
        .onTouch((event: TouchEvent) => this.inputTouch(event))
        .onEditChange((editing: boolean) => {
          this.editing = editing;
          if (editing) { this.focusGesture.cancel(); this.model.cancelFieldFocus(); }
        })
        .onChange((value: string) => { this.draft = value; })
        .accessibilityText(this.flag.label)
      Button('应用').constraintSize({ minHeight: 48 }).enabled(!this.model.busy).onClick(() => this.model.run(async () => {
        await this.model.runtime.configuration.setFlag(this.flag.key,
          typeof this.flag.defaultValue === 'number' ? Number(this.draft) : this.draft);
      }))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
