/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0933 {
  @Local panelWidth: number = 100;

  build() {
    Column() {
      Tabs({ barPosition: BarPosition.Start }) {
        TabContent() { Text('a') }
        TabContent() { Text('b') }
      }.animationDuration(600)
      Button('animate').onClick(() => {
        animateTo({ duration: 100 }, () => { this.panelWidth = 200; })
      })
      Text('color').fontColor('#ffffff')
    }.width(this.panelWidth)
  }
}
