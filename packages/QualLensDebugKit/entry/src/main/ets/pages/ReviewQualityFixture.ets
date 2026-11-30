// Deliberate, buildable issues for the QualLens review recording.
// This preview is not registered as a production route.

@Preview
@ComponentV2
struct ReviewQualityFixture {
  build() {
    Column() {
      Text('评审示例：ArkUI 代码与性能检查')
        .fontSize(22)
        .width('100%')


      List() {
        ForEach([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], (item: number) => {
          ListItem() {
            Text(`商品 ${item}`)
          }
        }, (item: number) => item.toString())
      }
      .height(240)

      Row() {
        Column() {
          Row() {
            Column() {
              Row() {
                Column() {
                  Text('六组包装容器只承载这一行文本。')
                }
              }
            }
          }
        }
      }
    }
    .padding(16)
  }
}
