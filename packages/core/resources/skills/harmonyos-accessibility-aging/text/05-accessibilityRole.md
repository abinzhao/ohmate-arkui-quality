设置无障碍组件类型
accessibilityRole属性用于为自定义组件设置无障碍角色类型，帮助用户理解当前操作组件的类型。例如使用Column、Row等基础组件自定义可点击组件时，若希望该组件被屏幕朗读播报为“按钮”，可将无障碍角色属性accessibilityRole设置为BUTTON。

以下给出2个示例，对比介绍如何自定义组件的无障碍角色类型。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：本示例以Column组件为例，由于该Column组件并非标准按钮组件，屏幕朗读仅会播报其文本内容“点赞”。

@Entry
@Component
export struct AccessibilityRoleCase01 {
  build() {
    // ...
    Column() {
      Text('点赞')
    }
    .onClick(() => {
      // 业务逻辑
    })
    // ...
  }
}
示例2：在示例1的基础上，为该Column组件设置accessibilityRole属性值为BUTTON（播报为“按钮”），屏幕朗读最终播报内容为：“点赞，按钮，单指双击即可执行”。

@Entry
@Component
export struct AccessibilityRoleCase02 {
  build() {
    // ...
    Column() {
      Text('点赞')
    }
    .onClick(() => {
      // 业务逻辑
    })
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    // ...
  }
}
