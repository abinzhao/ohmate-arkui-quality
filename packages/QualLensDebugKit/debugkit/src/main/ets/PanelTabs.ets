/** 通用页内 Tab：固定等宽、下划线指示、可选计数；内容区由调用方按 active 渲染。 */
@ComponentV2
export struct PanelTabs {
  @Param labels: string[] = [];
  @Param values: string[] = [];
  @Param counts: number[] = [];
  @Param active: string = '';
  @Param wrap: boolean = false;
  @Event change: (value: string) => void = () => {};

  build() {
    if (this.wrap) {
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.labels, (label: string, index: number) => {
          Button({ type: ButtonType.Normal }) {
            Text((this.active === this.values[index] ? '✓ ' : '') + label +
              ((this.counts[index] ?? 0) > 0 ? ' · ' + String(this.counts[index]) : ''))
              .fontSize(14).fontColor($r('sys.color.font_primary'))
          }.constraintSize({ minWidth: 44, minHeight: 44, maxWidth: '100%' })
            .padding({ left: 12, right: 12, top: 4, bottom: 4 })
            .margin({ right: 6, bottom: 6 }).borderRadius(8)
            .backgroundColor(this.active === this.values[index] ?
              $r('sys.color.comp_background_tertiary') : $r('sys.color.comp_background_primary'))
            .onClick(() => this.change(this.values[index]))
            .accessibilityText(label + (this.counts[index] ? '，' + this.counts[index] + ' 条' : ''))
            .accessibilitySelected(this.active === this.values[index])
        }, (label: string, index: number) => label + ':' + String(index))
      }.width('100%')
    } else {
    Row() {
      ForEach(this.labels, (label: string, index: number) => {
        Column({ space: 0 }) {
          Row({ space: 4 }) {
            Text(label).fontSize(12).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(this.active === this.values[index] ? $r('sys.color.font_primary') :
                $r('sys.color.font_secondary'))
              .fontWeight(this.active === this.values[index] ? FontWeight.Medium : FontWeight.Normal)
            if ((this.counts[index] ?? 0) > 0) {
              Text(String(this.counts[index])).fontSize(9).fontColor($r('sys.color.font_secondary'))
                .padding({ left: 4, right: 4, top: 1, bottom: 1 })
                .backgroundColor($r('sys.color.comp_background_tertiary')).borderRadius(6)
            }
          }.height(40).justifyContent(FlexAlign.Center)
          Divider().strokeWidth(2).width('100%')
            .color(this.active === this.values[index] ? $r('sys.color.background_emphasize') : Color.Transparent)
        }.layoutWeight(1).onClick(() => this.change(this.values[index]))
          .accessibilityText(label + (this.counts[index] ? '，' + this.counts[index] + ' 条' : ''))
          .accessibilitySelected(this.active === this.values[index]).accessibilityRole(AccessibilityRoleType.BUTTON)
      }, (value: string, index: number) => value + ':' + String(index))
    }.width('100%').height(44)
    }
  }
}
