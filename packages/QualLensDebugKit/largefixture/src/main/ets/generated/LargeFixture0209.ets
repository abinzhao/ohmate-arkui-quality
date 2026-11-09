/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0209 {
  @Local count: number = 0;
  @Local items: string[] = ['a', 'b', 'c'];

  aboutToAppear(): void {
    this.count = this.count;
    setInterval(() => { this.count = this.count + 1; }, 1000);
  }

  private mutate(): void {
    this.items = [...this.items];
  }

  build() {
    Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() {
                Text('deep')
              }
            }
          }
        }
      }
      Image($rawfile('quallens-runtime-marker.txt'))
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Text('animated').animation({ duration: 500 })
      Button('mutate').onClick(() => { this.mutate() })
      Text(String(this.count))
    }
  }
}
