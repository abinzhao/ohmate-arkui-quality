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
      { value: '导入规则', action: () => this.model.run(() => this.model.importMockRules()) },
      { value: '导出规则', action: () => this.model.run(() => this.model.exportMockRules()) },
      { value: '清空面板规则', action: () => {
        this.model.run(async () => {
          if (await this.model.confirm('清空模拟规则', '只删除面板创建的规则；宿主注册的规则保留。')) {
            this.model.runtime.network.clearPanelMockRules();
            this.model.mockRules = this.model.runtime.network.listMockRules();
            const saved = await this.model.flushMockRuleChanges();
            this.model.notify(saved ? '已清空面板规则，宿主规则保留' : '仅清空当前会话的面板规则');
          }
        });
      } }
    ];
  }
  @Builder
  private ruleRow(rule: MockRule) {
    Row({ space: 8 }) {
      Toggle({ type: ToggleType.Switch, isOn: rule.enabled }).width(44).height(28)
        .enabled(!this.model.busy && rule.source !== 'host')
        .onChange((value: boolean) => this.model.toggleMockRule(rule.id, value))
        .accessibilityText(rule.name + (rule.enabled ? '，已启用' : '，已停用'))
      Column({ space: 1 }) {
        Text(rule.name).fontSize(13).fontColor($r('sys.color.font_primary')).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        Text(this.model.mockRuleSummary(rule)).fontSize(10).fontColor($r('sys.color.font_secondary'))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text(rule.source === 'host' ? '宿主' : '面板').fontSize(9).fontColor($r('sys.color.font_tertiary'))
      if (rule.source !== 'host') {
        SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(12).fontColor([$r('sys.color.font_tertiary')])
      }
    }.width('100%').constraintSize({ minHeight: 56 }).padding({ left: 8, right: 8 })
      .onClick(() => { if (rule.source !== 'host') { this.model.openMockRule(rule); } })
      .accessibilityText(rule.name + '，' + this.model.mockRuleSummary(rule) + (rule.source === 'host' ? '，宿主规则只读' : '，点击编辑'))
  }
  @Builder
  private legacySection() {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          Text('旧场景 Mock').fontSize(13).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
          Text('宿主注册的 interfaceId + scenario；仍优先生效').fontSize(10)
            .fontColor($r('sys.color.font_secondary'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Toggle({ type: ToggleType.Switch, isOn: this.switchValue('mock.enabled') }).width(44).height(28)
          .enabled(!this.model.busy)
          .onChange((value: boolean) => this.setFlag('mock.enabled', value))
          .accessibilityText('全局 Mock')
      }.width('100%')
      Row({ space: 8 }) {
        Text('失败回退').fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
        Toggle({ type: ToggleType.Switch, isOn: this.switchValue('mock.fallback') }).width(44).height(28)
          .enabled(!this.model.busy)
          .onChange((value: boolean) => this.setFlag('mock.fallback', value))
          .accessibilityText('失败回退 Mock')
      }.width('100%')
      Row({ space: 6 }) {
        Text('网络条件').fontSize(10).fontColor($r('sys.color.font_secondary'))
        ForEach(['normal', 'slow', 'offline'], (condition: string) => {
          Text(condition === 'normal' ? '正常' : condition === 'slow' ? '慢速' : '断网')
            .fontSize(10).padding({ left: 8, right: 8, top: 3, bottom: 3 }).borderRadius(6)
            .fontColor(this.model.runtime.network.currentCondition() === condition ? Color.White :
              $r('sys.color.font_primary'))
            .backgroundColor(this.model.runtime.network.currentCondition() === condition ?
              $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
            .onClick(() => this.model.setNetworkCondition(condition as NetworkCondition))
        }, (condition: string) => condition)
      }.width('100%')
      if (this.model.runtime.network.listScenarios().length) {
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.model.runtime.network.listScenarios(), (scenario: string) => {
            Text(scenario).fontSize(10).padding({ left: 8, right: 8, top: 3, bottom: 3 }).borderRadius(6)
              .fontColor($r('sys.color.font_emphasize')).backgroundColor($r('sys.color.comp_background_tertiary'))
              .margin({ right: 4, bottom: 4 })
              .onClick(() => this.model.run(async () => {
                const parts = scenario.split(':');
                this.model.runtime.network.selectScenario(parts[0], parts[1]);
                this.model.notify('已选择 ' + scenario);
              }))
          }, (scenario: string) => scenario)
        }.width('100%')
      }
      if (!this.model.mocks().length) {
        Text('宿主尚未注册旧场景 Mock').fontSize(10).fontColor($r('sys.color.font_tertiary')).width('100%')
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
        Text(this.model.mockRuleId ? '编辑模拟规则' : '新建模拟规则').fontSize(16)
          .fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary')).width('100%')
        Text('仅匹配已接入 Debug Kit 的请求。旧场景优先；规则竞争时按优先级、更新时间、ID 决定。').fontSize(11)
          .fontColor($r('sys.color.font_secondary')).width('100%')
        if (this.model.runtime.network.adapterIds().length === 0) {
          Text('尚未注册网络适配器。ArkWeb 请求仍需宿主转发。').fontSize(11)
            .fontColor($r('sys.color.font_secondary')).width('100%')
        }
        if (this.model.error) {
          Text(this.model.error).fontSize(12).fontColor($r('sys.color.warning')).width('100%')
        }
        this.editorField('规则名称', this.model.mockRuleName, 'GET /api/items',
          (value: string) => { this.model.mockRuleName = value; }, 128)
        this.editorField('interfaceId（可选）', this.model.mockRuleInterface, 'api.items',
          (value: string) => { this.model.mockRuleInterface = value; }, 96)
        Text('方法').fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
        this.methodChoices()
        this.editorField('URL 通配（可选）', this.model.mockRuleUrl, '*/api/items*',
          (value: string) => { this.model.mockRuleUrl = value; }, 2048)
        this.editorField('Query 包含（可选）', this.model.mockRuleQuery, 'id=1',
          (value: string) => { this.model.mockRuleQuery = value; }, 2048)
        this.editorField('Body 包含（可选）', this.model.mockRuleBody, 'keyword',
          (value: string) => { this.model.mockRuleBody = value; }, 2048)
        Column({ space: 6 }) {
          this.editorField('HTTP 状态', this.model.mockRuleStatus, '200',
            (value: string) => { this.model.mockRuleStatus = value; }, 3)
          this.editorField('延迟 ms', this.model.mockRuleDelay, '0',
            (value: string) => { this.model.mockRuleDelay = value; }, 5)
          this.editorField('优先级', this.model.mockRulePriority, '0',
            (value: string) => { this.model.mockRulePriority = value; }, 5)
        }.width('100%')
        Column({ space: 6 }) {
          this.editorField('最大命中（可选）', this.model.mockRuleMaxHits, '不限',
            (value: string) => { this.model.mockRuleMaxHits = value; }, 6)
          this.editorField('错误码（可选）', this.model.mockRuleError, 'NETWORK_TIMEOUT',
            (value: string) => { this.model.mockRuleError = value; }, 128)
        }.width('100%')
        this.editorField('失败回退错误（逗号分隔）', this.model.mockRuleFallback, 'NETWORK_OFFLINE,NETWORK_TIMEOUT',
          (value: string) => { this.model.mockRuleFallback = value; }, 512)
        this.editorArea('响应头（每行 Name: value）', this.model.mockRuleHeaders,
          (value: string) => { this.model.mockRuleHeaders = value; }, 88, 8192)
        this.editorArea('响应正文（最多 64KiB）', this.model.mockRuleResponseBody,
          (value: string) => { this.model.mockRuleResponseBody = value; }, 150, 65536)
        Row({ space: 8 }) {
          Text('启用').fontSize(12).fontColor($r('sys.color.font_primary')).layoutWeight(1)
          Toggle({ type: ToggleType.Switch, isOn: this.model.mockRuleEnabled }).width(44).height(28)
            .onChange((value: boolean) => { this.model.mockRuleEnabled = value; })
        }.width('100%')
      }.padding(16).width('100%')
      }.width('100%').layoutWeight(1).align(Alignment.TopStart).scrollBar(BarState.Auto)
        Flex({ wrap: FlexWrap.Wrap }) {
          Button({ type: ButtonType.Normal }) {
            Text('保存').fontSize(12).fontColor(Color.White)
          }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
            .backgroundColor($r('sys.color.background_emphasize')).enabled(!this.model.busy)
            .onClick(() => this.model.saveMockRule()).margin({ right: 6, bottom: 6 })
          if (this.model.mockRuleId) {
            Button({ type: ButtonType.Normal }) {
              Text('删除').fontSize(12).fontColor($r('sys.color.warning'))
            }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
              .backgroundColor($r('sys.color.comp_background_tertiary')).enabled(!this.model.busy)
              .onClick(() => this.model.removeMockRule()).margin({ right: 6, bottom: 6 })
          }
          Button({ type: ButtonType.Normal }) {
            Text('取消').fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .onClick(() => this.model.closeMockRule()).margin({ right: 6, bottom: 6 })
        }.width('100%').padding({ left: 16, right: 16, bottom: 12 })
    }.width('100%').height('100%')
  }
  build() {
    Column({ space: 8 }) {
      Row({ space: 6 }) {
        TextInput({ text: this.model.mockSearch, placeholder: '搜索规则名称/URL/interface' })
          .maxLength(256).layoutWeight(1).constraintSize({ minHeight: 44 }).fontSize(13)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .onChange((value: string) => { this.model.mockSearch = value; })
          .accessibilityText('搜索模拟规则')
        Button({ type: ButtonType.Normal }) {
          Text('新建').fontSize(12).fontColor(Color.White)
        }.height(44).padding({ left: 12, right: 12 }).borderRadius(8)
          .backgroundColor($r('sys.color.background_emphasize')).enabled(!this.model.busy)
          .onClick(() => this.model.openMockRule())
        Text('更多').fontSize(12).fontColor($r('sys.color.font_emphasize')).height(44)
          .padding({ left: 10, right: 10 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .bindMenu(this.moreMenu())
      }.width('100%')
      this.legacySection()
      if (this.model.runtime.network.mockRestoreNotice()) {
        Text(this.model.runtime.network.mockRestoreNotice()).fontSize(12)
          .fontColor($r('sys.color.warning')).width('100%')
      }
      if (!this.model.mockRuleList().length) {
        Text('尚无面板规则；可从请求详情“创建 Mock”或点“新建”。').fontSize(11)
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
