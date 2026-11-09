/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture1000 {
  @Local items: string[] = ['a', 'b', 'c'];

  build() {
    Column() {
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Image($rawfile('quallens-runtime-marker.txt'))
      Text('image-1000')
    }
  }
}
