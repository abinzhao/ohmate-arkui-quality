@Entry
@ComponentV2
struct ReleaseIndex {
  @Local private counter: number = 0;

  build() {
    Column({ space: 16 }) {
      Text($r('app.string.EntryAbility_label')).fontSize(24).fontWeight(FontWeight.Medium)
      Text(this.counter.toString()).fontSize(32).id('release-counter')
      Button('+1')
        .onClick(() => { this.counter++; })
        .id('release-increment')
    }
    .width('100%').height('100%').justifyContent(FlexAlign.Center).id('release-root')
  }
}
