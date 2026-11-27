import { pasteboard } from '@kit.BasicServicesKit';
import { JsonNode, JsonOutline } from './JsonOutline';

/** JSON/对象的结构化查看器：树形折叠、格式化、原始三态；只读且按节点上限截断。 */
@ComponentV2
export struct StructuredValue {
  @Param text: string = '';
  @Param maxHeight: number = 320;
  @Param defaultMode: string = 'tree';
  @Local mode: string = 'tree';
  @Local expanded: string[] = ['$'];
  @Local query: string = '';
  @Local jsonOutline: JsonOutline = new JsonOutline();
  @Local rows: JsonNode[] = [];
  @Local formatted: string = '';
  private lastText: string = '';

  aboutToAppear(): void { this.parse(); }
  @Monitor('text')
  textChanged(): void { this.parse(); }

  private parse(): void {
    if (this.text === this.lastText) { return; }
    this.lastText = this.text;
    this.jsonOutline = JsonOutline.parse(this.text);
    this.formatted = '';
    if (!this.jsonOutline.error) {
      try { this.formatted = JSON.stringify(JSON.parse(this.text) as Object, null, 2); } catch (_) { /* 保留原始文本。 */ }
    }
    this.expanded = ['$'];
    this.query = '';
    this.mode = this.defaultMode === 'raw' ? 'raw' :
      this.jsonOutline.root && (this.jsonOutline.root.kind === 'object' || this.jsonOutline.root.kind === 'array') ? 'tree' : 'formatted';
    this.refreshRows();
  }
  private refreshRows(): void { this.rows = this.jsonOutline.flatten(this.expanded, this.query); }
  private toggle(node: JsonNode): void {
    if (!node.expandable) { return; }
    this.expanded = this.expanded.includes(node.path) ?
      this.expanded.filter((path: string) => path !== node.path) : this.expanded.concat([node.path]);
    this.refreshRows();
  }
  private expandDepth(): void {
    this.expanded = ['$'].concat(this.jsonOutline.pathsToDepth(2));
    this.refreshRows();
  }
  private collapseAll(): void {
    this.expanded = ['$']; this.refreshRows();
  }
  private valueColor(kind: string): ResourceColor {
    if (kind === 'number') { return $r('sys.color.warning'); }
    if (kind === 'boolean') { return $r('sys.color.font_emphasize'); }
    if (kind === 'null') { return $r('sys.color.font_tertiary'); }
    if (kind === 'object' || kind === 'array') { return $r('sys.color.font_secondary'); }
    return $r('sys.color.font_primary');
  }
  private async copy(text: string): Promise<void> {
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
    await pasteboard.getSystemPasteboard().setData(data);
    try { this.getUIContext().getPromptAction().showToast({ message: '已复制', duration: 1500 }); } catch (_) {}
  }
  private rowMenu(node: JsonNode): MenuElement[] {
    const items: MenuElement[] = [
      { value: '复制路径', action: () => { this.copy(node.path); } },
      { value: '复制值', action: () => { this.copy(node.valueText || node.preview); } }
    ];
    if (node.expandable) {
      items.push({ value: this.expanded.includes(node.path) ? '折叠子树' : '展开子树',
        action: () => { this.toggle(node); } });
    }
    return items;
  }
  @Builder
  private segment(label: string, value: string) {
    Text(label).fontSize(12).textAlign(TextAlign.Center).layoutWeight(1)
      .constraintSize({ minHeight: 44 }).borderRadius(8)
      .fontColor(this.mode === value ? Color.White : $r('sys.color.font_primary'))
      .backgroundColor(this.mode === value ? $r('sys.color.background_emphasize') : Color.Transparent)
      .onClick(() => { this.mode = value; }).accessibilityText(label).accessibilitySelected(this.mode === value)
  }
  @Builder
  private treeRow(node: JsonNode) {
    Row({ space: 2 }) {
      Row().width(Math.min(node.depth, 12) * 12).height(1)
      if (node.expandable) {
        SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(13)
          .fontColor([$r('sys.color.font_secondary')])
          .rotate({ angle: this.expanded.includes(node.path) ? 90 : 0 })
      } else {
        Row().width(13).height(1)
      }
      Text() {
        Span(node.key).fontColor($r('sys.color.font_emphasize'))
        Span(': ').fontColor($r('sys.color.font_secondary'))
        Span(node.preview).fontColor(this.valueColor(node.kind))
      }.fontFamily('monospace').fontSize(11).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1).textAlign(TextAlign.Start)
      Text('⋯').fontSize(14).fontColor($r('sys.color.font_secondary')).width(44).height(44)
        .textAlign(TextAlign.Center)
        .bindMenu(this.rowMenu(node)).accessibilityText('复制或展开')
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 4 })
      .onClick(() => this.toggle(node))
      .accessibilityText(node.key + ' ' + node.kind + ' ' + node.preview)
  }
  @Builder
  private tree() {
    Row({ space: 6 }) {
      TextInput({ text: this.query, placeholder: '搜索 key / value' })
        .maxLength(256).layoutWeight(1).constraintSize({ minHeight: 44 }).fontSize(12)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .onChange((value: string) => { this.query = value; this.refreshRows(); })
        .accessibilityText('搜索 JSON')
      Button('展开2层').constraintSize({ minHeight: 44 }).onClick(() => this.expandDepth())
      Button('折叠').constraintSize({ minWidth: 44, minHeight: 44 }).onClick(() => this.collapseAll())
    }.width('100%')
    List({ space: 0 }) {
      ForEach(this.rows, (node: JsonNode) => {
        ListItem() { this.treeRow(node) }
      }, (node: JsonNode) => node.path)
    }.width('100%').height(Math.min(this.maxHeight, Math.max(120, this.rows.length * 44 + 8)))
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
    Row({ space: 6 }) {
      Text(this.jsonOutline.nodeCount + ' 节点').fontSize(10).fontColor($r('sys.color.font_secondary'))
      if (this.jsonOutline.truncated) {
        Text('已截断').fontSize(10).fontColor($r('sys.color.warning'))
      }
      Blank()
      Text('长按行复制路径/值').fontSize(10).fontColor($r('sys.color.font_tertiary'))
    }.width('100%')
  }
  @Builder
  private raw() {
    Scroll() {
      Text(this.text || '无内容').fontFamily('monospace').fontSize(12).fontColor($r('sys.color.font_primary'))
        .lineHeight(19).width('100%').copyOption(CopyOptions.LocalDevice).textAlign(TextAlign.Start)
    }.width('100%').constraintSize({ maxHeight: this.maxHeight }).scrollBar(BarState.Auto)
  }
  build() {
    Column({ space: 6 }) {
      Row({ space: 2 }) {
        if (this.jsonOutline.root) {
          this.segment('树形', 'tree')
          if (this.formatted) { this.segment('格式化', 'formatted') }
        }
        this.segment('原始', 'raw')
      }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
      if (this.jsonOutline.error && this.mode === 'tree') {
        Text(this.jsonOutline.error + '；已切换到原始文本').fontSize(11).fontColor($r('sys.color.warning')).width('100%')
        this.raw()
      } else if (this.mode === 'tree') {
        this.tree()
      } else if (this.mode === 'formatted') {
        Scroll() {
          Text(this.formatted || this.text).fontFamily('monospace').fontSize(12)
            .fontColor($r('sys.color.font_primary')).lineHeight(19).width('100%')
            .copyOption(CopyOptions.LocalDevice).textAlign(TextAlign.Start)
        }.width('100%').constraintSize({ maxHeight: this.maxHeight }).scrollBar(BarState.Auto)
      } else {
        this.raw()
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
