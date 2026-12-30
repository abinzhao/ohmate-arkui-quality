// 持久验证夹具：服务卡片页面，供 form_config.json 的 src 指向。
// form_config.json 的 src 必须写成 "./ets/widget/pages/WidgetCard.ets"；缺少 "./" 时
// 渲染器把 ets/... 当作非相对路径解析，仍输出 InitializeForm 但首帧为空（白屏）。
// formrendererservice 的 NativeCustomSpan/NativeGestureStyle ReferenceError 在该
// 模拟器上对正常渲染的卡片同样出现，不是本卡片白屏的原因。
const cardStorage: LocalStorage = new LocalStorage()

@Entry(cardStorage)
@Component
struct WidgetCard {
  @LocalStorageProp('source') source: string = 'add'
  @LocalStorageProp('updatedAt') updatedAt: string = ''

  build() {
    Column({ space: 6 }) {
      Text('QualLens')
        .fontSize(16)
        .fontColor($r('app.color.widget_foreground'))
      Text($r('app.string.widget_source', this.source))
        .fontSize(12)
        .fontColor($r('app.color.widget_foreground'))
      Text(this.updatedAt)
        .fontSize(10)
        .fontColor($r('app.color.widget_secondary'))
      Row({ space: 8 }) {
        Button($r('app.string.widget_refresh'))
          .fontSize(11)
          .constraintSize({ minWidth: 40, minHeight: 40 })
          .accessibilityText($r('app.string.widget_refresh_label'))
          .onClick(() => postCardAction(this, { action: 'message', params: { action: 'refresh' } }))
        Button($r('app.string.widget_open'))
          .fontSize(11)
          .constraintSize({ minWidth: 40, minHeight: 40 })
          .accessibilityText($r('app.string.widget_open_label'))
          .onClick(() => postCardAction(this, { action: 'router', abilityName: 'EntryAbility' }))
      }
    }
    .backgroundColor($r('app.color.widget_surface'))
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
  }
}
