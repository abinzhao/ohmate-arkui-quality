/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0351 {
  @Local count: number = 0;

  aboutToAppear(): void {
    this.count = this.count;
  }

  build() {
    Column() {
      Column() {
        Column() {
          Text('depth-351')
        }
      }
      Button('+').onClick(() => { this.count = this.count + 1 })
      Text(String(this.count))
    }
  }
}
