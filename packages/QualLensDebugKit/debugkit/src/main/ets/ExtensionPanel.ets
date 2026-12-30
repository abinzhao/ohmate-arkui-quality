import {
  ExtensionAction, ExtensionDescriptor, ExtensionField, ExtensionRow, ExtensionSection,
  ExtensionSnapshot, PanelExtensionRegistry
} from './PanelExtensions';
import { StructuredValue } from './StructuredValue';
import { DebugReadout } from './DebugReadout';
import { PanelTheme } from './PanelTheme';

/** 扩展面板：schema 分区渲染；宿主提供 render 时优先渲染自定义 ArkUI Builder。 */
@ComponentV2
export struct ExtensionPanel {
  @Require @Param registry: PanelExtensionRegistry;
  @Require @Param descriptor: ExtensionDescriptor;
  @Require @Param extensionId: string;
  @Param language: string = 'zh-CN';
  @Local snapshot: ExtensionSnapshot = new ExtensionSnapshot();
  @Local busy: boolean = false;
  @Local error: string = '';
  @Local retryRequired: boolean = false;
  @Local custom: WrappedBuilder<[]> | undefined = undefined;
  private revision: number = 0;

  private text(chinese: string, english: string): string { return this.language === 'en' ? english : chinese; }

  aboutToAppear(): void {
    this.descriptorChanged();
  }
  aboutToDisappear(): void { this.revision++; this.busy = false; }
  @Monitor('extensionId')
  descriptorChanged(): void {
    this.revision++;
    this.busy = false;
    this.custom = undefined;
    this.snapshot = new ExtensionSnapshot();
    this.retryRequired = false;
    this.error = '';
    this.refresh();
  }
  private async refresh(): Promise<void> {
    if (this.busy) { return; }
    const revision = ++this.revision;
    const id = this.extensionId;
    this.busy = true; this.error = '';
    try {
      const next = await this.registry.refresh(id);
      if (revision !== this.revision) { return; }
      this.snapshot = next;
      this.custom = this.registry.render(id);
      this.retryRequired = false;
    } catch (error) {
      if (revision !== this.revision) { return; }
      this.error = (error as Error).message || String(error);
      this.retryRequired = this.registry.list().some((item: ExtensionDescriptor) => item.id === id && item.status === 'failed');
      if (this.retryRequired) { this.custom = undefined; }
    } finally { if (revision === this.revision) { this.busy = false; } }
  }
  private async retry(): Promise<void> {
    if (this.busy) { return; }
    const revision = ++this.revision;
    this.busy = true; this.error = '';
    try { await this.registry.retry(this.extensionId); }
    catch (error) { if (revision === this.revision) { this.error = (error as Error).message || String(error); } }
    finally { if (revision === this.revision) { this.busy = false; } }
    // retry 只重建实例；还要再取一次快照才能恢复内容。
    if (revision === this.revision && !this.error) { await this.refresh(); }
  }
  private async runAction(action: ExtensionAction): Promise<void> {
    if (this.busy) { return; }
    const revision = ++this.revision;
    const id = this.extensionId;
    this.busy = true; this.error = '';
    try {
      if (action.confirm) {
        const answer = await this.getUIContext().getPromptAction().showDialog({
          title: action.label, message: action.confirm,
          buttons: [{ text: this.text('取消', 'Cancel'), color: $r('sys.color.font_secondary') },
            { text: this.text('确认', 'Confirm'), color: $r('sys.color.font_emphasize') }]
        });
        if (revision !== this.revision || answer.index !== 1) { return; }
      }
      const next = await this.registry.action(id, action.id, '');
      if (next && revision === this.revision) { this.snapshot = next; }
    } catch (error) {
      if (revision === this.revision) {
        this.error = (error as Error).message || String(error);
        this.retryRequired = this.registry.list().some((item: ExtensionDescriptor) => item.id === id && item.status === 'failed');
        if (this.retryRequired) { this.custom = undefined; }
      }
    } finally { if (revision === this.revision) { this.busy = false; } }
  }
  @Builder
  private actionButton(action: ExtensionAction) {
    Button({ type: ButtonType.Normal }) {
      Text(action.label).fontSize(12).fontColor(action.danger ? $r('sys.color.warning') :
        action.primary ? Color.White : $r('sys.color.font_emphasize'))
    }.constraintSize({ minHeight: 44, maxWidth: '100%' }).padding({ left: 12, right: 12 }).borderRadius(8)
      .backgroundColor(action.danger ? $r('sys.color.comp_background_tertiary') :
        action.primary ? $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
      .enabled(!this.busy).onClick(() => this.runAction(action)).margin({ right: 6, bottom: 6 })
      .accessibilityText(action.label)
  }
  @Builder
  private section(section: ExtensionSection) {
    Column({ space: 4 }) {
      Text(section.title).fontSize(14).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_primary'))
        .width('100%')
      if (section.kind === 'notice' && section.text) {
        Text(section.text).fontSize(11).fontColor($r('sys.color.font_secondary')).width('100%')
      } else if (section.kind === 'status') {
        Text(section.text || '—').fontSize(12).fontColor($r('sys.color.font_primary')).width('100%')
      } else if (section.kind === 'fields' && section.fields) {
        ForEach(section.fields, (field: ExtensionField) => {
          DebugReadout({ label: field.label, value: field.value, code: field.kind === 'code' })
        }, (field: ExtensionField) => field.key)
      } else if (section.kind === 'table' && section.rows) {
        if (section.columns?.length) {
          Text(section.columns.join(' / ')).fontSize(12).fontColor($r('sys.color.font_secondary')).width('100%')
        }
        ForEach(section.rows, (row: ExtensionRow) => {
          DebugReadout({ label: row.key, value: row.value })
        }, (row: ExtensionRow, index: number) => row.key + ':' + String(index))
      } else if (section.kind === 'code') {
        DebugReadout({ value: section.text || this.text('无内容', 'No content'), code: true })
      } else if (section.kind === 'json') {
        StructuredValue({ english: this.language === 'en', text: section.text ?? '', maxHeight: 260 })
      } else if (section.kind === 'actions' && section.actions) {
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(section.actions, (action: ExtensionAction) => { this.actionButton(action) },
            (action: ExtensionAction) => action.id)
        }.width('100%')
      }
    }.width('100%').padding(10).backgroundColor($r('sys.color.comp_background_primary'))
      .borderRadius(12)
  }
  build() {
    Column({ space: 8 }) {
      Column({ space: 6 }) {
        Column({ space: 4 }) {
          Text(this.descriptor.title).fontSize(15).fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.font_primary')).width('100%').wordBreak(WordBreak.BREAK_ALL)
          if (this.descriptor.subtitle) {
            Text(this.descriptor.subtitle).fontSize(12).fontColor($r('sys.color.font_secondary'))
              .width('100%').wordBreak(WordBreak.BREAK_ALL)
          }
        }.width('100%').alignItems(HorizontalAlign.Start)
        Flex({ wrap: FlexWrap.Wrap }) {
        if (this.busy) {
          Text(this.text('扩展处理中…', 'Loading extension…')).fontSize(12).fontColor($r('sys.color.font_secondary'))
            .constraintSize({ minHeight: PanelTheme.touchHeight })
        }
        if (this.retryRequired) {
          Button({ type: ButtonType.Normal }) {
            Text(this.text('重试', 'Retry')).fontSize(12).fontColor(Color.White)
          }.constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 4, bottom: 4 })
            .borderRadius(8).backgroundColor($r('sys.color.background_emphasize'))
            .enabled(!this.busy).onClick(() => this.retry()).accessibilityText(this.text('重试扩展', 'Retry extension'))
        }
        if (!this.retryRequired) {
          Button({ type: ButtonType.Normal }) {
          Text(this.text('刷新', 'Refresh')).fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.busy).onClick(() => this.refresh()).accessibilityText(this.text('刷新扩展面板', 'Refresh extension panel'))
        }
        }.width('100%')
      }.width('100%').constraintSize({ minHeight: 44 })
      if (this.error) {
        Text((this.retryRequired ? this.text('扩展失败，可重试：', 'Extension failed. Retry available: ') : this.text('扩展未完成：', 'Extension action failed: ')) + this.error)
          .fontSize(13).fontColor($r('sys.color.warning')).width('100%').wordBreak(WordBreak.BREAK_ALL)
      }
      if (this.custom) {
        Column() { this.custom.builder() }.width('100%').layoutWeight(1).clip(true)
      } else {
        Scroll() {
          Column({ space: 8 }) {
            if (!this.busy && !this.error && !this.snapshot.sections.length) {
              Text(this.text('扩展未返回内容', 'The extension returned no content')).fontSize(14).fontColor($r('sys.color.font_secondary'))
          .width('100%').padding({ top: 24, bottom: 24 }).textAlign(TextAlign.Center)
            } else if (!this.retryRequired) {
              ForEach(this.snapshot.sections, (section: ExtensionSection) => { this.section(section) },
                (section: ExtensionSection) => section.id + ':' + section.title)
            }
          }.width('100%')
        }.width('100%').layoutWeight(1).align(Alignment.TopStart).scrollBar(BarState.Auto)
      }
    }.width('100%').height('100%').padding(PanelTheme.padding).alignItems(HorizontalAlign.Start)
  }
}
