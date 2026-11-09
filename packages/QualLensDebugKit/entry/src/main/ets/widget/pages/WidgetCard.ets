// 持久验证夹具：服务卡片页面，供 form_config.json 的 src 指向。
// form_config.json 的 src 必须写成 "./ets/widget/pages/WidgetCard.ets"；缺少 "./" 时
// 渲染器把 ets/... 当作非相对路径解析，仍输出 InitializeForm 但首帧为空（白屏）。
// formrendererservice 的 NativeCustomSpan/NativeGestureStyle ReferenceError 在该
// 模拟器上对正常渲染的卡片同样出现，不是本卡片白屏的原因。
@Entry
@Component
struct WidgetCard {
  build() {
    Column() {
      Text('QualLens')
        .fontSize(16)
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
