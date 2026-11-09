/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0242 {
  @Local items: string[] = ['a', 'b', 'c'];

  build() {
    Column() {
      Text(String(JSON.parse('{"a":1}')))
      Text(JSON.stringify(this.items))
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Text('render-242')
    }
  }
}
