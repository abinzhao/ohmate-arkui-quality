设置无障碍重要性
accessibilityLevel属性用于标识组件的无障碍重要性等级，核心作用是控制组件是否可被无障碍服务识别，该属性支持以下取值：

'auto'（默认）：由无障碍分组服务和ArkUI进行综合判断组件是否可被无障碍辅助服务所识别。
'yes'：当前组件可被无障碍辅助服务所识别。
'no'：当前组件不可被无障碍辅助服务所识别。
'no-hide-descendants'：当前组件及其所有子组件均不可被无障碍辅助服务所识别。
本示例以Text组件为例，为其设置Text.accessibilityLevel('yes')后，该组件可被屏幕朗读功能识别。若未配置该属性，“文本1”对应的Text组件无法被单独聚焦。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

@Entry
@Component
export struct AccessibilityLevelCase01 {
  build() {
    // ...
    Column() {
      Text('HelloWorld').fontSize(50).fontWeight(FontWeight.Bold)
    }
    .accessibilityGroup(true)
    .accessibilityLevel('yes')
    // ...
  }
}
AccessibilityText.ets
