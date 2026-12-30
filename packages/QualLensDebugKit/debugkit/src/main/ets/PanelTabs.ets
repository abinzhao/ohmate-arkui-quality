import { PanelTheme } from './PanelTheme';
import { panelTabLabel } from './PanelLogic';

/** Keep labels and counts together; narrow inline strips scroll rather than clipping either. */
@ComponentV2
export struct PanelTabs {
  @Param labels: string[] = [];
  @Param values: string[] = [];
  @Param counts: number[] = [];
  @Param active: string = '';
  @Param wrap: boolean = false;
  @Param english: boolean = false;
  @Param target: number = 48;
  @Event change: (value: string) => void = () => {};

  @Builder
  private tab(index: number) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 4 }) {
        Text(this.labels[index]).fontSize(14)
          .fontColor(this.values[index] === this.active ? $r('sys.color.font_emphasize') : $r('sys.color.font_primary'))
          .fontWeight(this.values[index] === this.active ? FontWeight.Medium : FontWeight.Normal)
        if (this.counts[index] > 0) {
          Text(String(this.counts[index])).fontSize(12).fontColor($r('sys.color.font_secondary'))
            .padding({ left: 4, right: 4 }).borderRadius(6)
            .backgroundColor($r('sys.color.comp_background_tertiary'))
        }
      }
    }.constraintSize({ minWidth: this.target, minHeight: this.target })
      .padding({ left: 10, right: 10, top: 4, bottom: 4 }).borderRadius(PanelTheme.buttonRadius)
      .margin({ right: 4, bottom: this.wrap ? 4 : 0 })
      .border({ width: { bottom: this.wrap ? 0 : 2 }, color: this.values[index] === this.active ?
        $r('sys.color.background_emphasize') : Color.Transparent })
      .backgroundColor(this.wrap && this.values[index] === this.active ?
        $r('sys.color.comp_background_tertiary') : Color.Transparent)
      .onClick(() => this.change(this.values[index]))
      .accessibilityText(panelTabLabel(this.labels[index], this.counts[index] ?? 0, this.english))
      .accessibilitySelected(this.active === this.values[index])
  }
  @Builder
  private tabItems() {
    ForEach(this.values, (value: string, index: number) => {
      this.tab(index)
    }, (value: string) => value)
  }
  build() {
    if (this.wrap) {
      Flex({ wrap: FlexWrap.Wrap }) { this.tabItems() }.width('100%')
    } else {
      Scroll() {
        Row() { this.tabItems() }
      }.scrollable(ScrollDirection.Horizontal).width('100%').align(Alignment.Start).scrollBar(BarState.Auto)
    }
  }
}
