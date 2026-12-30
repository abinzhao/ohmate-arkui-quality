
import { DebugPanelModel } from './DebugPanelModel';
import { ComponentRecord } from './ComponentInspector';
import { PanelTabs } from './PanelTabs';
import { HeaderEntry, StateSample } from './RuntimeTypes';
import { timeText } from './PanelLogic';

@Builder
function treeToolButton(model: DebugPanelModel, id: string, label: () => string, action: () => void, selected: () => boolean,
  primary: boolean = false) {
  Button({ type: ButtonType.Normal }) {
    Text(label()).fontSize(13).textAlign(TextAlign.Center)
      .fontColor(primary || selected() ? Color.White : $r('sys.color.font_primary'))
  }.constraintSize({ minWidth: model.touchTarget, minHeight: model.touchTarget, maxWidth: '100%' })
    .padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(8).margin({ right: 4, bottom: 4 })
    .backgroundColor(primary || selected() ? $r('sys.color.background_emphasize') :
      $r('sys.color.comp_background_tertiary'))
    .id('quallens.tree.' + id).enabled(!model.busy).onClick(action)
    .accessibilityText(label()).accessibilitySelected(selected())
}

/** 组件结构：折叠树、快速/完整读取、属性/样式/布局与宿主登记的数据流。 */
@ComponentV2
export struct ComponentTreeView {
  @Require @Param model: DebugPanelModel;
  @Local auto: boolean = false;
  @Local timer: number = -1;

  aboutToDisappear(): void { this.setAuto(false); }
  private stopAuto(): void {
    if (this.timer >= 0) { clearInterval(this.timer); this.timer = -1; }
  }
  private setAuto(value: boolean): void {
    this.auto = value;
    this.stopAuto();
    if (value) {
      const timer: number = setInterval(() => {
        if (this.timer !== timer || !this.model.opened || this.model.busy || this.model.componentDetail) { return; }
        if (this.model.module === 'data' && this.model.dataTab === 'components') { this.model.inspect(); }
      }, 1000);
      this.timer = timer;
    }
  }
  private indent(depth: number): number { return Math.min(depth, 8) * 8; }
  @Builder
  private treeRow(row: RepeatItem<ComponentRecord>) {
    Row({ space: 2 }) {
      Row().width(this.indent(row.item.depth)).height(1)
      if (row.item.childrenCount > 0) {
        Button({ type: ButtonType.Normal }) {
          SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('sys.color.font_secondary')])
            .rotate({ angle: this.model.componentExpanded.includes(row.item.uniqueId) ? 90 : 0 })
        }.width(this.model.touchTarget).height(this.model.touchTarget).padding(0).borderRadius(8)
          .backgroundColor(Color.Transparent)
          .onClick(() => this.model.toggleComponent(row.item.uniqueId))
          .accessibilitySelected(this.model.componentExpanded.includes(row.item.uniqueId))
          .accessibilityText((this.model.componentExpanded.includes(row.item.uniqueId) ?
            this.model.label('折叠 ', 'Collapse ') : this.model.label('展开 ', 'Expand ')) + row.item.type)
      } else {
        Row().width(this.model.touchTarget).height(1)
      }
      Button({ type: ButtonType.Normal }) {
      Row({ space: 6 }) {
      Column({ space: 1 }) {
        Row({ space: 4 }) {
          Text(row.item.type).fontSize(12).fontColor($r('sys.color.font_primary')).maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          if (row.item.componentId) {
            Text('#' + row.item.componentId).fontSize(12).fontColor($r('sys.color.font_secondary')).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
        }.width('100%')
        Text(row.item.uniqueId + ' · ' + row.item.width.toFixed(1) + '×' + row.item.height.toFixed(1) + 'vp' +
          (row.item.visible ? '' : this.model.label(' · 隐藏', ' · Hidden')))
          .fontSize(12).fontColor($r('sys.color.font_secondary')).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (row.item.watched) {
        Row().width(6).height(6).borderRadius(3).backgroundColor($r('sys.color.warning'))
      }
      Row().width(6).height(6).borderRadius(3)
        .backgroundColor(row.item.visible ? $r('sys.color.font_emphasize') : $r('sys.color.font_tertiary'))
      }.width('100%')
      }.layoutWeight(1).padding(0).backgroundColor(Color.Transparent)
      .constraintSize({ minWidth: this.model.touchTarget, minHeight: this.model.touchTarget })
      .onClick(() => this.model.openComponentDetail(row.item, wrapBuilder(buildComponentDetail)))
      .accessibilityText(row.item.type + ', ID ' + row.item.uniqueId + this.model.label('，尺寸 ', ', size ') +
        row.item.width.toFixed(1) + ' × ' + row.item.height.toFixed(1) + ', ' +
        (row.item.visible ? this.model.label('可见', 'Visible') : this.model.label('隐藏', 'Hidden')) +
        (row.item.watched ? this.model.label('，观测中', ', being watched') : ''))
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 8 })
      .backgroundColor(this.model.componentDetail?.uniqueId === row.item.uniqueId ?
        $r('sys.color.comp_background_tertiary') : Color.Transparent)
  }
  build() {
    Column({ space: 6 }) {
      Flex({ wrap: FlexWrap.Wrap }) {
        treeToolButton(this.model, 'fast', () => this.model.label('快速', 'Fast'), () => { this.model.componentProfile = 'fast'; },
          () => this.model.componentProfile === 'fast')
        treeToolButton(this.model, 'full', () => this.model.label('完整', 'Full'), () => { this.model.componentProfile = 'full'; },
          () => this.model.componentProfile === 'full')
        treeToolButton(this.model, 'auto', () => this.auto ? this.model.label('停止自动', 'Stop auto refresh') :
          this.model.label('自动刷新', 'Auto refresh'), () => this.setAuto(!this.auto), () => this.auto)
        treeToolButton(this.model, 'read', () => this.model.label('读取', 'Read'),
          () => this.model.run(async () => this.model.inspect()), () => false, true)
      }.width('100%')
      TextInput({ text: this.model.componentQuery,
        placeholder: this.model.label('搜索类型/组件 ID', 'Search by type or component ID') })
        .maxLength(128).width('100%').constraintSize({ minHeight: this.model.touchTarget }).fontSize(14)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .onChange((value: string) => { this.model.componentQuery = value; })
      Flex({ wrap: FlexWrap.Wrap }) {
        treeToolButton(this.model, 'visible', () => this.model.componentOnlyVisible ?
          this.model.label('仅可见', 'Visible only') : this.model.label('全部', 'All'),
          () => { this.model.componentOnlyVisible = !this.model.componentOnlyVisible; },
          () => this.model.componentOnlyVisible)
        treeToolButton(this.model, 'collapse', () => this.model.label('折叠', 'Collapse'),
          () => { this.model.componentExpanded = []; }, () => false)
      }.width('100%')
      if (!this.model.tree.nodes.length) {
        Text(this.model.label('尚未读取组件结构', 'Component tree not loaded yet')).fontSize(12).fontColor($r('sys.color.font_secondary'))
          .width('100%').padding({ top: 24, bottom: 24 }).textAlign(TextAlign.Center)
      } else {
        List() {
          Repeat(this.model.componentRows()).each((row: RepeatItem<ComponentRecord>) => {
            ListItem() { this.treeRow(row) }
          }).key((node: ComponentRecord) => String(node.instanceId))
            .virtualScroll({ totalCount: this.model.componentRows().length })
        }.width('100%').height(Math.min(360, this.model.componentRows().length * this.model.touchTarget))
          .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
          .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(12).clip(true)
        Text(this.model.tree.nodes.length + ' / ' + (this.model.componentProfile === 'full' ? 2000 : 256) +
          this.model.label(' 节点 · ', ' nodes · ') + this.model.tree.profile + this.model.label(' 模式', ' mode') +
          (this.model.tree.truncated ? this.model.label(' · 已截断', ' · Truncated') : '')).fontSize(10)
          .fontColor(this.model.tree.truncated ? $r('sys.color.warning') : $r('sys.color.font_secondary'))
          .width('100%')
        Text(this.model.tree.missing.join('\n')).fontSize(12).fontColor($r('sys.color.font_secondary'))
          .width('100%').maxLines(4).textOverflow({ overflow: TextOverflow.Ellipsis })
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}

@ComponentV2
struct ComponentDetailView {
  @Require @Param model: DebugPanelModel;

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
  private detailSheetContent(detail: ComponentRecord) {
    Scroll() {
      Column({ space: 8 }) {
        Column({ space: 1 }) {
            Text(detail.type + ' #' + detail.uniqueId).fontSize(16)
              .fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary')).maxLines(1)
            Text(detail.componentId || this.model.label('无组件 ID', 'No component ID')).fontSize(10)
              .fontColor($r('sys.color.font_secondary')).maxLines(1)
        }.width('100%').alignItems(HorizontalAlign.Start)
        Flex({ wrap: FlexWrap.Wrap }) {
          treeToolButton(this.model, 'highlight', () => this.model.label('高亮', 'Highlight'),
            () => this.model.highlightComponent(detail), () => false, true)
          treeToolButton(this.model, 'watch', () => this.model.componentWatched.includes(detail.uniqueId) ?
            this.model.label('停止观测', 'Stop watching') : this.model.label('观测', 'Watch'),
            () => this.model.toggleComponentWatch(detail,
              !this.model.componentWatched.includes(detail.uniqueId)),
            () => this.model.componentWatched.includes(detail.uniqueId))
        }.width('100%')
        PanelTabs({ english: this.model.isEnglish(), target: this.model.touchTarget,
          labels: [this.model.label('属性', 'Attributes'), this.model.label('样式', 'Styles'),
            this.model.label('布局', 'Layout'), this.model.label('数据流', 'Data flow')],
          values: ['attrs', 'styles', 'layout', 'flow'],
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
        treeToolButton(this.model, 'close', () => this.model.label('关闭', 'Close'),
          () => this.model.closeComponentDetail(), () => false)
      }.padding(16).width('100%')
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
  }
  build() {
    if (this.model.componentDetail) { this.detailSheetContent(this.model.componentDetail) }
  }
}

@Builder
function buildComponentDetail(model: DebugPanelModel) {
  ComponentDetailView({ model: model })
}
