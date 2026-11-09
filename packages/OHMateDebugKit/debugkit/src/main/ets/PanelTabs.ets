/** 通用页内 Tab：固定等宽、下划线指示、可选计数；内容区由调用方按 active 渲染。 */
@ComponentV2
export struct PanelTabs {
  @Param labels: string[] = [];
  @Param values: string[] = [];
  @Param counts: number[] = [];
  @Param active: string = '';
  @Event change: (value: string) => void = () => {};

  build() {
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
          }.height(38).justifyContent(FlexAlign.Center)
          Divider().strokeWidth(2).width('100%')
            .color(this.active === this.values[index] ? $r('sys.color.background_emphasize') : Color.Transparent)
        }.layoutWeight(1).onClick(() => this.change(this.values[index]))
          .accessibilityText(label + (this.counts[index] ? '，' + this.counts[index] + ' 条' : ''))
          .accessibilitySelected(this.active === this.values[index])
      }, (value: string, index: number) => value + ':' + String(index))
    }.width('100%').height(40)
  }
}
