/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0659 {
  @Local items: string[] = [];

  aboutToAppear(): void {
    for (let i = 0; i < 100; i++) { this.items.push('item-' + i); }
  }

  build() {
    List() {
      ForEach(this.items, (item: string) => {
        ListItem() {
          Text(item)
        }
      })
    }
  }
}
