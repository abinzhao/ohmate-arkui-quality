
import { DebugPanelModel } from './DebugPanelModel';
import { ComponentRecord } from './ComponentInspector';
import { PanelTabs } from './PanelTabs';
import { HeaderEntry, StateSample } from './RuntimeTypes';
import { timeText } from './PanelLogic';

/** 组件结构：折叠树、快速/完整读取、属性/样式/布局与宿主登记的数据流。 */
@ComponentV2
export struct ComponentTreeView {
  @Require @Param model: DebugPanelModel;
  @Local auto: boolean = false;
  @Local timer: number = -1;

  aboutToDisappear(): void { this.stopAuto(); }
  private stopAuto(): void {
    if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
  }
  private setAuto(value: boolean): void {
    this.auto = value;
    this.stopAuto();
    if (value) {
      this.timer = setInterval(() => {
        if (this.model.opened && !this.model.busy && !this.model.componentDetail) { this.model.inspect(); }
      }, 1000);
    }
  }
  private indent(depth: number): number { return Math.min(depth, 8) * 8; }
  @Builder
  private treeRow(node: ComponentRecord) {
    Row({ space: 2 }) {
      Row().width(this.indent(node.depth)).height(1)
      if (node.childrenCount > 0) {
        Button({ type: ButtonType.Normal }) {
          SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('sys.color.font_secondary')])
            .rotate({ angle: this.model.componentExpanded.includes(node.uniqueId) ? 90 : 0 })
        }.width(44).height(44).padding(0).borderRadius(8).backgroundColor(Color.Transparent)
          .onClick(() => this.model.toggleComponent(node.uniqueId))
          .accessibilityText((this.model.componentExpanded.includes(node.uniqueId) ? this.model.label('折叠 ', 'Collapse ') : this.model.label('展开 ', 'Expand ')) + node.type)
      } else {
        Row().width(44).height(1)
      }
      Row({ space: 6 }) {
      Column({ space: 1 }) {
        Row({ space: 4 }) {
          Text(node.type).fontSize(12).fontColor($r('sys.color.font_primary')).maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          if (node.componentId) {
            Text('#' + node.componentId).fontSize(9).fontColor($r('sys.color.font_tertiary')).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
        }.width('100%')
        Text(node.uniqueId + ' · ' + node.width.toFixed(1) + '×' + node.height.toFixed(1) + 'vp' +
          (node.visible ? '' : this.model.label(' · 隐藏', ' · Hidden'))).fontSize(9).fontColor($r('sys.color.font_secondary')).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (node.watched) {
        Row().width(6).height(6).borderRadius(3).backgroundColor($r('sys.color.warning'))
      }
      Row().width(6).height(6).borderRadius(3)
        .backgroundColor(node.visible ? $r('sys.color.font_emphasize') : $r('sys.color.font_tertiary'))
      }.layoutWeight(1).constraintSize({ minHeight: 44 })
      .onClick(() => this.model.openComponentDetail(node.uniqueId))
      .accessibilityText(node.type + '，ID ' + node.uniqueId + this.model.label('，尺寸 ', ', size ') + node.width.toFixed(1) + ' × ' +
        node.height.toFixed(1) + '，' + (node.visible ? this.model.label('可见', 'Visible') : this.model.label('隐藏', 'Hidden')) + (node.watched ? this.model.label('，观测中', ', being watched') : ''))
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 8 })
      .backgroundColor(this.model.componentDetail?.uniqueId === node.uniqueId ?
        $r('sys.color.comp_background_tertiary') : Color.Transparent)
  }
  @Builder
  private kvTable(rows: HeaderEntry[]) {
    if (!rows.length) {
      Text('—').fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
    } else {
      ForEach(rows, (row: HeaderEntry) => {
        Row({ space: 8 }) {
          Text(row.key).fontSize(10).fontColor($r('sys.color.font_secondary')).layoutWeight(1)
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).fontFamily('monospace')
          Text(row.value).fontSize(10).fontColor($r('sys.color.font_primary')).layoutWeight(1)
            .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis }).fontFamily('monospace')
            .copyOption(CopyOptions.LocalDevice)
        }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 6 })
        Divider().strokeWidth(0.5).color($r('sys.color.comp_background_tertiary')).width('100%')
      }, (row: HeaderEntry) => row.key + ':' + row.value)
    }
  }
  @Builder
  private layoutTab(node: ComponentRecord) {
    Column({ space: 4 }) {
      Text(this.model.label('位置 ', 'Position ') + node.x.toFixed(1) + ', ' + node.y.toFixed(1) + this.model.label(' · 尺寸 ', ' · Size ') +
        node.width.toFixed(1) + ' × ' + node.height.toFixed(1) + ' vp').fontSize(11)
        .fontColor($r('sys.color.font_primary')).width('100%')
      Text('opacity=' + node.opacity + ' visible=' + node.visible + ' clip=' + node.clipped +
        this.model.label('\n布局 ', '\nLayouts: ') + node.layouts + this.model.label(' · 绘制 ', ' · Draws: ') + node.draws + this.model.label(' · 最近绘制 ', ' · Last draw: ') +
        (node.lastDrawAt ? timeText(node.lastDrawAt) : '—')).fontSize(11)
        .fontColor($r('sys.color.font_secondary')).width('100%')
      Text(this.model.label('父链：', 'Parents: ') + (this.model.parentChain(node).map((item: ComponentRecord) =>
        item.type + '#' + item.uniqueId).join(' ← ') || this.model.label('无', 'None'))).fontSize(10)
        .fontColor($r('sys.color.font_tertiary')).width('100%').maxLines(3)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private flowTab(node: ComponentRecord) {
    Column({ space: 6 }) {
      Text(this.model.label('宿主登记映射，非自动推断；未登记状态不会出现。', 'Shows only state mapped by the host. Dependencies are not inferred.')).fontSize(10)
        .fontColor($r('sys.color.font_secondary')).width('100%')
      if (!this.model.statesForComponent(node).length) {
        Text(this.model.label('无登记状态', 'No registered state')).fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
      } else {
        ForEach(this.model.statesForComponent(node), (state: StateSample) => {
          Column({ space: 2 }) {
            Text(state.label + ' · ' + state.model).fontSize(12).fontColor($r('sys.color.font_primary'))
              .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(this.model.label('更新 ', 'Updates: ') + state.updates + this.model.label(' · 布局 ', ' · Layouts: ') + state.layouts + this.model.label(' · 绘制 ', ' · Draws: ') + state.draws)
              .fontSize(10).fontColor($r('sys.color.font_secondary')).width('100%')
            Text(state.value || '—').fontSize(10).fontFamily('monospace')
              .fontColor($r('sys.color.font_primary')).width('100%').maxLines(2)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }.width('100%').padding(8).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        }, (state: StateSample) => state.id + ':' + state.timestamp)
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
  @Builder
  private detailSheet() {
    if (this.model.componentDetail) { this.detailSheetContent(this.model.componentDetail) }
  }
  @Builder
  private detailSheetContent(detail: ComponentRecord) {
    Scroll() {
      Column({ space: 8 }) {
        Row({ space: 8 }) {
          Column({ space: 1 }) {
            Text(detail.type + ' #' + detail.uniqueId).fontSize(16)
              .fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary')).maxLines(1)
            Text(detail.componentId || this.model.label('无组件 ID', 'No component ID')).fontSize(10)
              .fontColor($r('sys.color.font_secondary')).maxLines(1)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Button({ type: ButtonType.Normal }) {
            Text(this.model.label('高亮', 'Highlight')).fontSize(12).fontColor(Color.White)
          }.height(44).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.background_emphasize'))
            .onClick(() => this.model.highlightComponent(detail.uniqueId))
          Button({ type: ButtonType.Normal }) {
            Text(this.model.componentWatched.includes(detail.uniqueId) ? this.model.label('停止观测', 'Stop watching') : this.model.label('观测', 'Watch'))
              .fontSize(12).fontColor($r('sys.color.font_emphasize'))
          }.height(44).padding({ left: 10, right: 10 }).borderRadius(8)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
            .onClick(() => this.model.toggleComponentWatch(detail.uniqueId,
              !this.model.componentWatched.includes(detail.uniqueId)))
        }.width('100%')
        PanelTabs({ labels: [this.model.label('属性', 'Attributes'), this.model.label('样式', 'Styles'), this.model.label('布局', 'Layout'), this.model.label('数据流', 'Data flow')], values: ['attrs', 'styles', 'layout', 'flow'],
          counts: [detail.attributes.length, detail.styles.length, 0, 0],
          active: this.model.componentDetailTab,
          change: (value: string) => { this.model.componentDetailTab = value; } })
        if (this.model.componentDetailTab === 'attrs') {
          this.kvTable(detail.attributes)
        } else if (this.model.componentDetailTab === 'styles') {
          this.kvTable(detail.styles)
        } else if (this.model.componentDetailTab === 'layout') {
          this.layoutTab(detail)
        } else {
          this.flowTab(detail)
        }
        Text(this.model.label('关闭', 'Close')).fontSize(12).fontColor($r('sys.color.font_emphasize')).width('100%')
          .textAlign(TextAlign.Center).height(44).onClick(() => this.model.closeComponentDetail())
      }.padding(16).width('100%')
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
  }
  build() {
    Column({ space: 6 }) {
      Row({ space: 4 }) {
        Row({ space: 2 }) {
          Text(this.model.label('快速', 'Fast')).fontSize(11).padding({ left: 8, right: 8, top: 5, bottom: 5 }).borderRadius(6)
            .fontColor(this.model.componentProfile === 'fast' ? Color.White : $r('sys.color.font_primary'))
            .backgroundColor(this.model.componentProfile === 'fast' ? $r('sys.color.background_emphasize') :
              $r('sys.color.comp_background_tertiary'))
            .onClick(() => { this.model.componentProfile = 'fast'; })
          Text(this.model.label('完整', 'Full')).fontSize(11).padding({ left: 8, right: 8, top: 5, bottom: 5 }).borderRadius(6)
            .fontColor(this.model.componentProfile === 'full' ? Color.White : $r('sys.color.font_primary'))
            .backgroundColor(this.model.componentProfile === 'full' ? $r('sys.color.background_emphasize') :
              $r('sys.color.comp_background_tertiary'))
            .onClick(() => { this.model.componentProfile = 'full'; })
        }
        Blank()
        Text(this.auto ? this.model.label('停止自动', 'Stop auto refresh') : this.model.label('自动刷新', 'Auto refresh')).fontSize(11).fontColor($r('sys.color.font_emphasize'))
          .padding({ left: 8, right: 8, top: 5, bottom: 5 }).onClick(() => this.setAuto(!this.auto))
        Text(this.model.label('读取', 'Read')).fontSize(11).fontColor(Color.White).padding({ left: 10, right: 10, top: 5, bottom: 5 })
          .borderRadius(6).backgroundColor($r('sys.color.background_emphasize'))
          .onClick(() => this.model.run(async () => this.model.inspect()))
      }.width('100%').width('100%')
      Row({ space: 6 }) {
        TextInput({ text: this.model.componentQuery, placeholder: this.model.label('搜索类型/组件 ID', 'Search by type or component ID') })
          .maxLength(128).layoutWeight(1).constraintSize({ minHeight: 44 }).fontSize(12)
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
          .onChange((value: string) => { this.model.componentQuery = value; })
        Text(this.model.componentOnlyVisible ? this.model.label('仅可见', 'Visible only') : this.model.label('全部', 'All')).fontSize(11)
          .fontColor($r('sys.color.font_emphasize')).padding({ left: 8, right: 8, top: 5, bottom: 5 })
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(6)
          .onClick(() => { this.model.componentOnlyVisible = !this.model.componentOnlyVisible; })
        Text(this.model.label('折叠', 'Collapse')).fontSize(11).fontColor($r('sys.color.font_emphasize'))
          .padding({ left: 8, right: 8, top: 5, bottom: 5 })
          .onClick(() => { this.model.componentExpanded = []; })
      }.width('100%')
      if (!this.model.tree.nodes.length) {
        Text(this.model.label('尚未读取组件结构', 'Component tree not loaded yet')).fontSize(12).fontColor($r('sys.color.font_secondary'))
          .width('100%').padding({ top: 24, bottom: 24 }).textAlign(TextAlign.Center)
      } else {
        Column() {
          ForEach(this.model.componentRows(), (node: ComponentRecord) => { this.treeRow(node) },
            (node: ComponentRecord) => String(node.uniqueId))
        }.width('100%').backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12).clip(true)
        Text(this.model.tree.nodes.length + ' / ' + (this.model.componentProfile === 'full' ? 2000 : 256) +
          this.model.label(' 节点 · ', ' nodes · ') + this.model.tree.profile + this.model.label(' 模式', ' mode') +
          (this.model.tree.truncated ? this.model.label(' · 已截断', ' · Truncated') : '')).fontSize(10)
          .fontColor(this.model.tree.truncated ? $r('sys.color.warning') : $r('sys.color.font_secondary'))
          .width('100%')
        Text(this.model.tree.missing.join('\n')).fontSize(9).fontColor($r('sys.color.font_tertiary'))
          .width('100%').maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
    .bindSheet(this.model.componentDetail !== undefined, this.detailSheet(), {
      height: SheetSize.LARGE, dragBar: true, showClose: true,
      onDisappear: () => this.model.closeComponentDetail()
    })
  }
}
