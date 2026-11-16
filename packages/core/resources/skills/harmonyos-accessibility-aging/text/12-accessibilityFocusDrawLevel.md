设置无障碍焦点绘制图层层级
accessibilityFocusDrawLevel属性用于设置无障碍焦点绿色边框的绘制层级；当标识焦点的绿色边框被更高Z序的图层遮挡覆盖时，可通过配置该属性提升其绘制层级的Z序，确保绿色边框能够清晰显示。

以下给出2个示例，对比介绍如何通过配置accessibilityFocusDrawLevel属性提升无障碍焦点绿色边框绘制的Z序。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：“文本1”按钮的焦点绿色边框被“文本2”按钮遮挡裁切，无法完整显示。

@Entry
@Component
export struct AccessibilityFocusDrawLevelCase01 {
  build() {
    // ...
    Stack() {
      Button('文本1')

      Button('文本2')
        .accessibilityLevel('no')
    }
    // ...
  }
}
示例2：在示例1的基础上，为“文本1”按钮配置accessibilityFocusDrawLevel(FocusDrawLevel.TOP)后，该按钮的焦点绿色边框能够完整显示。

@Entry
@Component
export struct AccessibilityFocusDrawLevelCase02 {
  build() {
    // ...
    Stack() {
      Button('文本1')
        .accessibilityFocusDrawLevel(FocusDrawLevel.TOP)

      Button('文本2')
        .accessibilityLevel('no')
    }
    // ...
  }
}
