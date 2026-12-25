import { DebugPanelModel } from './DebugPanelModel';
import { MockRule } from './MockRules';
import { NetworkCondition } from './RuntimeTypes';

/** 网络页“模拟规则”工作台：规则列表、编辑 sheet、全局开关与旧场景兼容。 */
@ComponentV2
export struct MockWorkbench {
  @Require @Param model: DebugPanelModel;

  private switchValue(key: string): boolean {
    return this.model.config.values.find((entry) => entry.key === key)?.value === true;
  }
  private setFlag(key: string, value: boolean): void {
    this.model.run(async () => { await this.model.runtime.configuration.setFlag(key, value); });
  }
  private moreMenu(): MenuElement[] {
    return [
      { value: this.model.label('导入规则', 'Import rules'), action: () => this.model.run(() => this.model.importMockRules()) },
      { value: this.model.label('导出规则', 'Export rules'), action: () => this.model.run(() => this.model.exportMockRules()) },
      { value: this.model.label('清空面板规则', 'Clear panel rules'), action: () => this.model.clearPanelMockRules() }
    ];
  }
  @Builder
  private ruleInfo(rule: MockRule) {
    Column({ space: 2 }) {
      Text(rule.name).fontSize(13).fontColor($r('sys.color.font_primary')).maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      Text(this.model.mockRuleSummary(rule)).fontSize(11).fontColor($r('sys.color.font_secondary'))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      Text(rule.source === 'host' ? this.model.label('宿主规则 · 只读', 'Host rule · Read-only') :
        this.model.label('编辑规则', 'Edit rule')).fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private ruleRow(rule: MockRule) {
    Row({ space: 8 }) {
      Toggle({ type: ToggleType.Switch, isOn: rule.enabled }).constraintSize({ minWidth: 48, minHeight: 48 })
        .enabled(!this.model.busy && rule.source !== 'host')
        .onChange((value: boolean) => this.model.toggleMockRule(rule.id, value))
        .accessibilityText(this.model.label('启用规则：', 'Enable rule: ') + rule.name)
        .focusable(rule.source !== 'host' && !this.model.busy)
      if (rule.source !== 'host') {
        Button({ type: ButtonType.Normal }) {
          this.ruleInfo(rule)
        }.constraintSize({ minHeight: 48 }).layoutWeight(1).padding(6)
          .borderRadius(8).backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.model.busy)
          .onClick(() => this.model.openMockRule(rule))
          .accessibilityText(this.model.label('编辑规则：', 'Edit rule: ') + rule.name + ' · ' + this.model.mockRuleSummary(rule))
      } else {
        Column() { this.ruleInfo(rule) }.layoutWeight(1).padding(6)
      }
    }.width('100%').constraintSize({ minHeight: 56 }).padding(8)
  }
  @Builder
  private legacySection() {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          Text(this.model.label('旧场景 Mock', 'Legacy mocks')).fontSize(13).fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.font_primary'))
          Text(this.model.label('宿主注册的场景优先生效', 'Host scenarios take precedence')).fontSize(11)
            .fontColor($r('sys.color.font_secondary'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Toggle({ type: ToggleType.Switch, isOn: this.switchValue('mock.enabled') }).constraintSize({ minWidth: 48, minHeight: 48 })
          .enabled(!this.model.busy)
          .onChange((value: boolean) => this.setFlag('mock.enabled', value))
          .accessibilityText(this.model.label('全局 Mock', 'Enable mocks')).focusable(!this.model.busy)
      }.width('100%')
      Row({ space: 8 }) {
        Text(this.model.label('失败回退', 'Fallback on failure')).fontSize(11)
          .fontColor($r('sys.color.font_secondary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.switchValue('mock.fallback') }).constraintSize({ minWidth: 48, minHeight: 48 })
          .enabled(!this.model.busy)
          .onChange((value: boolean) => this.setFlag('mock.fallback', value))
          .accessibilityText(this.model.label('失败回退 Mock', 'Use mocks on failure')).focusable(!this.model.busy)
      }.width('100%')
      Text(this.model.label('网络条件：', 'Network condition: ') +
        this.model.networkConditionLabel(this.model.networkCondition))
        .fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(['normal', 'slow', 'offline'], (condition: string) => {
          Button(this.model.networkConditionLabel(condition as NetworkCondition), { type: ButtonType.Normal })
            .fontSize(12).constraintSize({ minWidth: 48, minHeight: 48 })
            .padding({ left: 10, right: 10 }).borderRadius(8).margin({ right: 6, bottom: 6 })
            .fontColor(this.model.networkCondition === condition ? Color.White :
              $r('sys.color.font_primary'))
            .backgroundColor(this.model.networkCondition === condition ?
              $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
            .enabled(!this.model.busy)
            .accessibilitySelected(this.model.networkCondition === condition)
            .onClick(() => this.model.setNetworkCondition(condition as NetworkCondition))
        }, (condition: string) => condition)
      }.width('100%')
      if (this.model.runtime.network.listScenarios().length) {
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.model.runtime.network.listScenarios(), (scenario: string) => {
            Button({ type: ButtonType.Normal }) {
              Text(scenario).fontSize(12).wordBreak(WordBreak.BREAK_ALL).fontColor($r('sys.color.font_emphasize'))
            }.constraintSize({ minWidth: 48, minHeight: 48, maxWidth: '100%' })
              .padding({ left: 10, right: 10 }).borderRadius(8).margin({ right: 6, bottom: 6 })
              .backgroundColor($r('sys.color.comp_background_tertiary')).enabled(!this.model.busy)
              .onClick(() => this.model.selectLegacyScenario(scenario))
          }, (scenario: string) => scenario)
        }.width('100%')
      }
      if (!this.model.mocks().length) {
        Text(this.model.label('宿主尚未注册旧场景 Mock', 'No legacy mock scenarios registered'))
          .fontSize(11).fontColor($r('sys.color.font_tertiary')).width('100%')
      }
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12)
  }
  @Builder
  private editorField(label: string, value: string, placeholder: string, changed: (value: string) => void,
    maxLength: number = 512) {
    Column({ space: 3 }) {
      Text(label).fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
      TextInput({ text: value, placeholder: placeholder }).maxLength(maxLength)
        .constraintSize({ minHeight: 40 }).fontSize(13)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private editorArea(label: string, value: string, changed: (value: string) => void, height: number, maxLength: number) {
    Column({ space: 3 }) {
      Text(label).fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
      TextArea({ text: value, placeholder: label }).height(height).maxLength(maxLength).fontFamily('monospace')
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8).fontSize(12)
        .onChange(changed).accessibilityText(label)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private methodChoices() {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'], (method: string) => {
        Button(method).fontSize(12).constraintSize({ minWidth: 44, minHeight: 44 })
          .padding({ left: 8, right: 8 }).borderRadius(8).margin({ right: 4, bottom: 4 })
          .fontColor((this.model.mockRuleMethod || 'ANY') === method ? Color.White : $r('sys.color.font_primary'))
          .backgroundColor((this.model.mockRuleMethod || 'ANY') === method ? $r('sys.color.background_emphasize') :
            $r('sys.color.comp_background_tertiary'))
          .onClick(() => { this.model.mockRuleMethod = method === 'ANY' ? '' : method; })
          .accessibilitySelected((this.model.mockRuleMethod || 'ANY') === method)
      }, (method: string) => method)
    }.width('100%')
  }
  @Builder
  private editorSheet() {
    Column({ space: 8 }) {
      Scroll() {
      Column({ space: 10 }) {
        Text(this.model.mockRuleId ? this.model.label('编辑模拟规则', 'Edit mock rule') :
          this.model.label('新建模拟规则', 'New mock rule')).fontSize(16)
          .fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary')).width('100%')
        Text(this.model.label('仅匹配已接入 Debug Kit 的请求。旧场景优先；规则竞争时按优先级、更新时间、ID 决定。',
          'Matches requests handled by Debug Kit. Legacy scenarios come first. Rule ties use priority, update time and ID.')).fontSize(11)
          .fontColor($r('sys.color.font_secondary')).width('100%')
        if (this.model.runtime.network.adapterIds().length === 0) {
          Text(this.model.label('尚未注册网络适配器。ArkWeb 请求仍需宿主转发。',
            'No network adapter is registered. ArkWeb requests require forwarding by the host.')).fontSize(11)
            .fontColor($r('sys.color.font_secondary')).width('100%')
        }
        if (this.model.error) {
          Text(this.model.label('操作未完成：', 'Action failed: ') + this.model.error)
            .fontSize(12).fontColor($r('sys.color.warning')).width('100%')
        }
        this.editorField(this.model.label('规则名称', 'Rule name'), this.model.mockRuleName, 'GET /api/items',
          (value: string) => { this.model.mockRuleName = value; }, 128)
        this.editorField(this.model.label('接口 ID（可选）', 'Interface ID (optional)'), this.model.mockRuleInterface, 'api.items',
          (value: string) => { this.model.mockRuleInterface = value; }, 96)
        Text(this.model.label('方法', 'Method')).fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
        this.methodChoices()
        this.editorField(this.model.label('URL 通配（可选）', 'URL pattern (optional)'), this.model.mockRuleUrl, '*/api/items*',
          (value: string) => { this.model.mockRuleUrl = value; }, 2048)
        this.editorField(this.model.label('Query 包含（可选）', 'Query contains (optional)'), this.model.mockRuleQuery, 'id=1',
          (value: string) => { this.model.mockRuleQuery = value; }, 2048)
        this.editorField(this.model.label('Body 包含（可选）', 'Body contains (optional)'), this.model.mockRuleBody, 'keyword',
          (value: string) => { this.model.mockRuleBody = value; }, 2048)
        Column({ space: 6 }) {
          this.editorField(this.model.label('HTTP 状态', 'HTTP status'), this.model.mockRuleStatus, '200',
            (value: string) => { this.model.mockRuleStatus = value; }, 3)
          this.editorField(this.model.label('延迟（ms）', 'Delay (ms)'), this.model.mockRuleDelay, '0',
            (value: string) => { this.model.mockRuleDelay = value; }, 5)
          this.editorField(this.model.label('优先级', 'Priority'), this.model.mockRulePriority, '0',
            (value: string) => { this.model.mockRulePriority = value; }, 5)
        }.width('100%')
        Column({ space: 6 }) {
          this.editorField(this.model.label('最大命中（可选）', 'Maximum hits (optional)'), this.model.mockRuleMaxHits,
            this.model.label('不限', 'Unlimited'),
            (value: string) => { this.model.mockRuleMaxHits = value; }, 6)
          this.editorField(this.model.label('错误码（可选）', 'Error code (optional)'), this.model.mockRuleError, 'NETWORK_TIMEOUT',
            (value: string) => { this.model.mockRuleError = value; }, 128)
        }.width('100%')
        this.editorField(this.model.label('失败回退错误（逗号分隔）', 'Fallback errors (comma separated)'),
          this.model.mockRuleFallback, 'NETWORK_OFFLINE,NETWORK_TIMEOUT',
          (value: string) => { this.model.mockRuleFallback = value; }, 512)
        this.editorArea(this.model.label('响应头（每行 Name: value）', 'Response headers (one Name: value per line)'),
          this.model.mockRuleHeaders,
          (value: string) => { this.model.mockRuleHeaders = value; }, 88, 8192)
        this.editorArea(this.model.label('响应正文（最多 64 KiB）', 'Response body (up to 64 KiB)'), this.model.mockRuleResponseBody,
          (value: string) => { this.model.mockRuleResponseBody = value; }, 150, 65536)
        Row({ space: 8 }) {
          Text(this.model.label('启用', 'Enabled')).fontSize(12).fontColor($r('sys.color.font_primary')).layoutWeight(1)
          Toggle({ type: ToggleType.Switch, isOn: this.model.mockRuleEnabled }).constraintSize({ minWidth: 48, minHeight: 48 })
            .onChange((value: boolean) => { this.model.mockRuleEnabled = value; })
            .accessibilityText(this.model.label('启用规则', 'Enable rule')).focusable(true)
        }.width('100%')
      }.padding(16).width('100%')
      }.width('100%').layoutWeight(1).align(Alignment.TopStart).scrollBar(BarState.Auto)
        Flex({ wrap: FlexWrap.Wrap }) {
          Button({ type: ButtonType.Normal }) {
            Text(this.model.label('保存', 'Save')).fontSize(12).fontColor(Color.White)
          }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
            .backgroundColor($r('sys.color.background_emphasize')).enabled(!this.model.busy)
            .onClick(() => this.model.saveMockRule()).margin({ right: 6, bottom: 6 })
          if (this.model.mockRuleId) {
            Button({ type: ButtonType.Normal }) {
              Text(this.model.label('删除', 'Delete')).fontSize(12).fontColor($r('sys.color.warning'))
            }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
              .backgroundColor($r('sys.color.comp_background_tertiary')).enabled(!this.model.busy)
              .onClick(() => this.model.removeMockRule()).margin({ right: 6, bottom: 6 })
          }
          Button({ type: ButtonType.Normal }) {
            Text(this.model.label('取消', 'Cancel')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .onClick(() => this.model.closeMockRule()).margin({ right: 6, bottom: 6 })
        }.width('100%').padding({ left: 16, right: 16, bottom: 12 })
    }.width('100%').height('100%')
  }
  build() {
    Column({ space: 8 }) {
      Column({ space: 6 }) {
        TextInput({ text: this.model.mockSearch, placeholder: this.model.label('搜索规则名称、URL 或接口', 'Search name, URL or interface') })
          .maxLength(256).width('100%').constraintSize({ minHeight: 44 }).fontSize(13)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .onChange((value: string) => { this.model.mockSearch = value; })
          .accessibilityText(this.model.label('搜索模拟规则', 'Search mock rules'))
        Flex({ wrap: FlexWrap.Wrap }) {
          Button({ type: ButtonType.Normal }) {
            Text(this.model.label('新建规则', 'New rule')).fontSize(12).fontColor(Color.White)
          }.constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 12, right: 12 }).borderRadius(8)
            .backgroundColor($r('sys.color.background_emphasize')).enabled(!this.model.busy)
            .onClick(() => this.model.openMockRule()).margin({ right: 6, bottom: 6 })
          Button({ type: ButtonType.Normal }) {
            Text(this.model.label('规则管理', 'Manage rules')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary')).enabled(!this.model.busy)
            .bindMenu(this.moreMenu()).margin({ bottom: 6 })
        }.width('100%')
      }.width('100%')
      this.legacySection()
      if (this.model.mockRestoreNotice()) {
        Text(this.model.mockRestoreNotice()).fontSize(12)
          .fontColor($r('sys.color.warning')).width('100%')
      }
      if (!this.model.mockRuleList().length) {
        Text(this.model.label('没有匹配的规则。可从请求详情创建 Mock，也可新建规则。',
          'No matching rules. Create a mock from request details, or choose New rule.')).fontSize(11)
          .fontColor($r('sys.color.font_secondary')).width('100%').padding({ top: 16, bottom: 16 })
          .textAlign(TextAlign.Center)
      } else {
        Column() {
          ForEach(this.model.mockRuleList(), (rule: MockRule) => {
            this.ruleRow(rule)
            Divider().strokeWidth(0.5).color($r('sys.color.comp_background_tertiary')).width('100%')
          }, (rule: MockRule) => rule.id + ':' + String(rule.updatedAt))
        }.width('100%').backgroundColor($r('sys.color.comp_background_primary'))
          .borderRadius(12).clip(true)
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
    .bindSheet(this.model.mockEditorOpen, this.editorSheet(), {
      height: SheetSize.LARGE, dragBar: true, showClose: true,
      onDisappear: () => { this.model.mockEditorOpen = false; }
    })
  }
}
