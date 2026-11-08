// 持久验证夹具：服务卡片页面，供 form_config.json 的 src 指向。
// 卡片渲染器（API26 真机/模拟器）在初始化 V2 状态管理脚本时缺少 NativeCustomSpan/
// NativeGestureStyle，导致白屏；该卡片无状态，尝试 V1 @Component 后真机复验仍白屏，
// 根因在系统卡片渲染器，不能把 V1 当作已修复。
@Entry
@Component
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
