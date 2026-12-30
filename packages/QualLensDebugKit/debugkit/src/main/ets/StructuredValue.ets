import { byteLength } from './RuntimeTypes';
import { BusinessError, pasteboard } from '@kit.BasicServicesKit';
import { clipboardFailureMessage } from './PanelLogic';
import { JsonNode, JsonOutline, jsonNodePreview } from './JsonOutline';

/** JSON/对象的结构化查看器：树形折叠、格式化、原始三态；只读且按节点上限截断。 */
@ComponentV2
export struct StructuredValue {
  @Param text: string = '';
  @Param record: Object | undefined = undefined;
  @Param english: boolean = false;
  @Computed
  get sourceText(): string { return this.record ? JSON.stringify(this.record, null, 2) : this.text; }
  @Param maxHeight: number = 320;
  @Param defaultMode: string = 'tree';
  @Local mode: string = 'tree';
  @Local expanded: string[] = ['$'];
  @Local query: string = '';
  @Local jsonOutline: JsonOutline = new JsonOutline();
  @Local rows: JsonNode[] = [];
  @Local formatted: string = '';
  private lastText: string | undefined = undefined;
  @Local copyFeedback: string = '';

  aboutToAppear(): void { this.parse(); }
  @Monitor('sourceText')
  textChanged(): void { this.parse(); }
  @Monitor('english')
  languageChanged(): void { this.refreshRows(); }
  private label(chinese: string, english: string): string { return this.english ? english : chinese; }

  private parse(): void {
    if (this.sourceText === this.lastText) { return; }
    this.lastText = this.sourceText;
    this.jsonOutline = JsonOutline.parse(this.sourceText);
    this.formatted = '';
    if (!this.jsonOutline.error) {
      try {
        this.formatted = this.record ? this.sourceText : JSON.stringify(JSON.parse(this.sourceText) as Object, null, 2);
      } catch (_) { /* 保留原始文本。 */ }
    }
    this.expanded = ['$'];
    this.query = '';
    this.copyFeedback = '';
    this.mode = this.jsonOutline.error || this.defaultMode === 'raw' ? 'raw' :
      this.jsonOutline.root && (this.jsonOutline.root.kind === 'object' || this.jsonOutline.root.kind === 'array') ? 'tree' : 'formatted';
    this.refreshRows();
  }
  private refreshRows(): void { this.rows = this.jsonOutline.flatten(this.expanded, this.query, this.english); }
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
  private async copy(text: string, node?: JsonNode): Promise<void> {
    let message: string;
    try {
      const value = node ? this.jsonOutline.copyValue(node) : text;
      const bytes = byteLength(value);
      if (bytes > 1024 * 1024) {
        message = this.label('复制上限为 1 MiB，所选值大小：', 'Copy limit: 1 MiB. Selected size: ') + bytes + ' B';
      } else {
        await pasteboard.getSystemPasteboard().setData(pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, value));
        message = this.label('已复制', 'Copied');
      }
    } catch (error) {
      const failure = error as BusinessError;
      message = clipboardFailureMessage(failure?.code ?? 0, failure?.message ?? '', this.english);
    }
    this.copyFeedback = message;
    try { this.getUIContext().getPromptAction().showToast({ message: message, duration: 1500 }); }
    catch (_) { /* 行内反馈仍然可读。 */ }
  }
  private rowMenu(node: JsonNode): MenuElement[] {
    const items: MenuElement[] = [
      { value: this.label('复制路径', 'Copy path'), action: () => { this.copy(node.path); } },
      { value: this.label('复制值', 'Copy value'),
        action: () => { this.copy('', node); } }
    ];
    if (node.expandable) {
      items.push({ value: this.expanded.includes(node.path) ? this.label('折叠子树', 'Collapse subtree') :
        this.label('展开子树', 'Expand subtree'),
        action: () => { this.toggle(node); } });
    }
    return items;
  }
  @Builder
  private segment(chinese: string, english: string, value: string) {
    Button({ type: ButtonType.Normal }) {
      Text(this.label(chinese, english)).fontSize(13).textAlign(TextAlign.Center)
        .fontColor(this.mode === value ? Color.White : $r('sys.color.font_primary'))
    }.constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 8, right: 8 }).borderRadius(8)
      .backgroundColor(this.mode === value ? $r('sys.color.background_emphasize') : Color.Transparent)
      .onClick(() => { this.mode = value; }).accessibilityText(this.label(chinese, english))
      .accessibilitySelected(this.mode === value)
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
        Span(jsonNodePreview(node, this.english)).fontColor(this.valueColor(node.kind))
      }.fontFamily('monospace').fontSize(12).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .layoutWeight(1).textAlign(TextAlign.Start)
      Text('⋯').fontSize(14).fontColor($r('sys.color.font_secondary')).width(44).height(44)
        .textAlign(TextAlign.Center)
        .bindMenu(this.rowMenu(node)).accessibilityText(this.label('复制或展开', 'Copy or expand'))
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 6, right: 4 })
      .onClick(() => this.toggle(node))
      .accessibilityText(node.key + ' ' + node.kind + ' ' + jsonNodePreview(node, this.english))
  }
  @Builder
  private tree() {
    TextInput({ text: this.query, placeholder: this.label('搜索键或值', 'Search keys or values') })
        .maxLength(256).width('100%').constraintSize({ minHeight: 48 }).fontSize(14)
        .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
        .onChange((value: string) => { this.query = value; this.refreshRows(); })
        .accessibilityText(this.label('搜索 JSON', 'Search JSON'))
    Flex({ wrap: FlexWrap.Wrap }) {
      Button(this.label('展开2层', 'Expand two levels')).constraintSize({ minHeight: 48 })
        .onClick(() => this.expandDepth())
      Button(this.label('折叠', 'Collapse')).constraintSize({ minWidth: 48, minHeight: 48 })
        .onClick(() => this.collapseAll())
    }.width('100%')
    List({ space: 0 }) {
      Repeat(this.rows).each((row: RepeatItem<JsonNode>) => {
        ListItem() { this.treeRow(row.item) }
      }).key((node: JsonNode) => node.path).virtualScroll({ totalCount: this.rows.length })
    }.width('100%').height(Math.min(this.maxHeight, Math.max(120, this.rows.length * 44 + 8)))
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
    Flex({ wrap: FlexWrap.Wrap }) {
      Text(this.jsonOutline.nodeCount + this.label(' 节点', ' nodes')).fontSize(12)
        .fontColor($r('sys.color.font_secondary')).margin({ right: 8 })
      if (this.jsonOutline.truncated) {
        Text(this.label('已截断', 'Truncated')).fontSize(12).fontColor($r('sys.color.warning')).margin({ right: 8 })
      }
      Text(this.label('选择行菜单复制路径或值', 'Use the row menu to copy a path or value'))
        .fontSize(12).fontColor($r('sys.color.font_secondary'))
    }.width('100%')
  }
  @Builder
  private raw() {
    Scroll() {
      Text(this.sourceText || this.label('无内容', 'No content')).fontFamily('monospace').fontSize(12)
        .fontColor($r('sys.color.font_primary'))
        .lineHeight(19).width('100%').copyOption(CopyOptions.LocalDevice).textAlign(TextAlign.Start)
    }.width('100%').constraintSize({ maxHeight: this.maxHeight }).scrollBar(BarState.Auto)
  }
  build() {
    Column({ space: 6 }) {
      Flex({ wrap: FlexWrap.Wrap }) {
        if (this.jsonOutline.root) {
          this.segment('树形', 'Tree', 'tree')
          if (this.formatted) { this.segment('格式化', 'Formatted', 'formatted') }
        }
        this.segment('原始', 'Raw', 'raw')
      }.width('100%').padding(2).backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(8)
      if (this.copyFeedback) { Text(this.copyFeedback).fontSize(12).width('100%') }
      if (this.jsonOutline.error && this.sourceText.trim()) {
        Text(this.label('无有效 JSON，显示原始文本', 'No valid JSON. Showing raw text.'))
          .fontSize(12).fontColor($r('sys.color.warning')).width('100%')
        this.raw()
      } else if (this.mode === 'tree') {
        this.tree()
      } else if (this.mode === 'formatted') {
        Scroll() {
          Text(this.formatted || this.sourceText).fontFamily('monospace').fontSize(12)
            .fontColor($r('sys.color.font_primary')).lineHeight(19).width('100%')
            .copyOption(CopyOptions.LocalDevice).textAlign(TextAlign.Start)
        }.width('100%').constraintSize({ maxHeight: this.maxHeight }).scrollBar(BarState.Auto)
      } else {
        this.raw()
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
