/** 展示质量状态，父组件可传入标题并接收点击事件。 */
@ComponentV2
export struct QualityCard {
  @Param title: string = '质量状态';
  @Event onPick: (value: string) => void = (value: string): void => {};

  build() {
    Column() {
      Text(this.title)
        .onClick(() => { this.onPick(this.title); })
    }
  }
}
