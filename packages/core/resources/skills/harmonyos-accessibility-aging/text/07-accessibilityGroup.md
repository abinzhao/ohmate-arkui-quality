设置无障碍分组
accessibilityGroup属性用于配置组件是否启用无障碍分组功能。若启用该功能，该组件及其所有子组件将被视为一个统一的无障碍节点处理，无障碍服务不会再单独识别和处理其下的子组件。该属性支持以下值：

false（默认值）：不启用无障碍分组，子组件可被无障碍服务单独识别和聚焦。
true：启用无障碍分组，组件及其所有子组件合并为一个无障碍节点，仅该父组件可被聚焦。
以下给出两个示例，对比介绍在Column组件中使用无障碍分组的作用。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：该场景下包含3个可被单独聚焦的Text子组件节点，用户无法连贯感知完整的时间信息，需多次聚焦才能获取全部内容。

@Entry
@Component
export struct AccessibilityGroupCase01 {
  build() {
    // ...
    Column() {
      Text('2026年')
      Text('1月27日')
      Text('星期二')
    }
    // ...
  }
}
示例2：在示例1基础上为Column组件启用accessibilityGroup后，仅Column组件可被聚焦，其下所有Text文本会拼接为“2026年1月27日星期二”播报，且单个Text节点无法被单独聚焦。

@Entry
@Component
export struct AccessibilityGroupCase02 {
  build() {
    // ...
    Column() {
      Text('2026年')
      Text('1月27日')
      Text('星期二')
    }
    .accessibilityGroup(true)
    // ...
  }
}
