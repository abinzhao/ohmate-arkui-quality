import {
  ExtensionAction, ExtensionDescriptor, ExtensionField, ExtensionRow, ExtensionSection,
  ExtensionSnapshot, PanelExtensionRegistry
} from './PanelExtensions';
import { StructuredValue } from './StructuredValue';

/** 扩展面板：schema 分区渲染；宿主提供 render 时优先渲染自定义 ArkUI Builder。 */
@ComponentV2
export struct ExtensionPanel {
  @Require @Param registry: PanelExtensionRegistry;
  @Require @Param descriptor: ExtensionDescriptor;
  @Local snapshot: ExtensionSnapshot = new ExtensionSnapshot();
  @Local busy: boolean = false;
  @Local error: string = '';
  @Local retryRequired: boolean = false;
  @Local custom: WrappedBuilder<[]> | undefined = undefined;

  aboutToAppear(): void {
    try { this.custom = this.registry.render(this.descriptor.id); } catch (_) { this.custom = undefined; }
    this.refresh();
  }
  @Monitor('descriptor.id')
  descriptorChanged(): void {
    try { this.custom = this.registry.render(this.descriptor.id); } catch (_) { this.custom = undefined; }
    this.refresh();
  }
  private async refresh(): Promise<void> {
    if (this.busy) { return; }
    try { this.custom = this.registry.render(this.descriptor.id); } catch (_) { this.custom = undefined; }
    this.busy = true; this.error = '';
    try {
      this.snapshot = await this.registry.refresh(this.descriptor.id);
      this.retryRequired = false;
    } catch (error) {
      this.error = (error as Error).message || String(error);
      // 扩展已标记失败时 refresh 会拒绝；此时只能先显式重试重建实例。
      this.retryRequired = this.error === 'EXTENSION_FAILED_RETRY_REQUIRED';
    } finally { this.busy = false; }
  }
  private async retry(): Promise<void> {
    if (this.busy) { return; }
    this.busy = true; this.error = '';
    try { await this.registry.retry(this.descriptor.id); }
    catch (error) { this.error = (error as Error).message || String(error); }
    finally { this.busy = false; }
    // retry 只重建实例；还要再取一次快照才能恢复内容。
    if (!this.error) { await this.refresh(); }
  }
  private async runAction(action: ExtensionAction): Promise<void> {
    if (this.busy) { return; }
    if (action.confirm) {
      const answer = await this.getUIContext().getPromptAction().showDialog({
        title: action.label, message: action.confirm,
        buttons: [{ text: '取消', color: $r('sys.color.font_secondary') },
          { text: '确认', color: $r('sys.color.font_emphasize') }]
      });
      if (answer.index !== 1) { return; }
    }
    this.busy = true; this.error = '';
    try {
      const next = await this.registry.action(this.descriptor.id, action.id, '');
      if (next) { this.snapshot = next; }
    } catch (error) { this.error = (error as Error).message || String(error); }
    finally { this.busy = false; }
  }
  @Builder
  private actionButton(action: ExtensionAction) {
    Button({ type: ButtonType.Normal }) {
      Text(action.label).fontSize(12).fontColor(action.danger ? $r('sys.color.warning') :
        action.primary ? Color.White : $r('sys.color.font_emphasize'))
    }.constraintSize({ minHeight: 32, maxWidth: '100%' }).padding({ left: 12, right: 12 }).borderRadius(8)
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
          Row({ space: 8 }) {
            Text(field.label).fontSize(11).fontColor($r('sys.color.font_secondary')).width(96)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            Text(field.value || '—').fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1)
              .maxLines(field.kind === 'code' ? 4 : 2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontFamily(field.kind === 'code' ? 'monospace' : 'HarmonyOS Sans')
              .copyOption(CopyOptions.LocalDevice)
          }.width('100%').constraintSize({ minHeight: 32 })
        }, (field: ExtensionField) => field.key)
      } else if (section.kind === 'table' && section.rows) {
        Row({ space: 6 }) {
          ForEach(section.columns ?? [], (column: string, index: number) => {
            Text(column).fontSize(10).fontColor($r('sys.color.font_secondary')).layoutWeight(1).maxLines(1)
          }, (column: string, index: number) => column + ':' + String(index))
        }.width('100%').height(26).padding({ left: 6, right: 6 })
          .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(6)
        ForEach(section.rows, (row: ExtensionRow) => {
          Row({ space: 6 }) {
            Text(row.key).fontSize(11).fontColor($r('sys.color.font_primary')).layoutWeight(1).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis }).copyOption(CopyOptions.LocalDevice)
            Text(row.value).fontSize(11).fontColor($r('sys.color.font_secondary')).layoutWeight(1).maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis }).copyOption(CopyOptions.LocalDevice)
          }.width('100%').constraintSize({ minHeight: 32 }).padding({ left: 6, right: 6 })
        }, (row: ExtensionRow) => row.key + row.value)
      } else if (section.kind === 'code') {
        Text(section.text || '无内容').fontFamily('monospace').fontSize(11)
          .fontColor($r('sys.color.font_primary')).width('100%').copyOption(CopyOptions.LocalDevice)
          .lineHeight(18).maxLines(12).textOverflow({ overflow: TextOverflow.Ellipsis })
      } else if (section.kind === 'json') {
        StructuredValue({ text: section.text ?? '', maxHeight: 260 })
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
      Row({ space: 8 }) {
        Column({ space: 1 }) {
          Text(this.descriptor.title).fontSize(15).fontWeight(FontWeight.Medium)
            .fontColor($r('sys.color.font_primary')).width('100%').maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.descriptor.subtitle).fontSize(10).fontColor($r('sys.color.font_secondary'))
            .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        if (this.busy) { LoadingProgress().width(18).height(18) }
        if (this.retryRequired) {
          Button({ type: ButtonType.Normal }) {
            Text('重试').fontSize(12).fontColor(Color.White)
          }.constraintSize({ minHeight: 32 }).padding({ left: 10, right: 10, top: 4, bottom: 4 })
            .borderRadius(8).backgroundColor($r('sys.color.background_emphasize'))
            .enabled(!this.busy).onClick(() => this.retry()).accessibilityText('重试扩展')
        }
        Button({ type: ButtonType.Normal }) {
          Text('刷新').fontSize(12).fontColor($r('sys.color.font_emphasize'))
        }.constraintSize({ minHeight: 32 }).padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(8)
          .backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.busy).onClick(() => this.refresh()).accessibilityText('刷新扩展面板')
      }.width('100%').constraintSize({ minHeight: 36 })
      if (this.error) {
        Text((this.retryRequired ? '扩展失败，可重试：' : '扩展未完成：') + this.error)
          .fontSize(11).fontColor($r('sys.color.warning')).width('100%')
      }
      if (this.custom) {
        Column() { this.custom.builder() }.width('100%').layoutWeight(1)
      } else if (!this.snapshot.sections.length) {
        Text('扩展未返回内容').fontSize(12).fontColor($r('sys.color.font_secondary'))
          .width('100%').padding({ top: 24, bottom: 24 }).textAlign(TextAlign.Center)
      } else {
        ForEach(this.snapshot.sections, (section: ExtensionSection) => { this.section(section) },
          (section: ExtensionSection) => section.id + ':' + section.title)
      }
    }.width('100%').height('100%').alignItems(HorizontalAlign.Start)
  }
}
