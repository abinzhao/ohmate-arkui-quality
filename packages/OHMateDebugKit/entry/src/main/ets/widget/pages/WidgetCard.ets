// 持久验证夹具：服务卡片页面，供 form_config.json 的 src 指向。
@Entry
@ComponentV2
struct WidgetCard {
  build() {
    Column() {
      Text('OHMate')
        .fontSize(16)
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
