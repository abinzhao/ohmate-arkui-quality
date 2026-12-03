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
      Button('触发 TypeError')
        .onClick(() => { throw new TypeError('release-crash-typeerror'); })
        .id('release-crash-type')
      Button('触发 ReferenceError')
        .onClick(() => { throw new ReferenceError('release-crash-reference'); })
        .id('release-crash-ref')
      Button('触发 Error')
        .onClick(() => { throw new Error('release-crash-business'); })
        .id('release-crash-error')
    }
    .width('100%').height('100%').justifyContent(FlexAlign.Center).id('release-root')
  }
}
