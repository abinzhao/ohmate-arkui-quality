设置无障碍提醒
accessibilityDescription属性用于为组件提供操作提醒的说明，帮助用户理解将要执行的操作。例如系统默认的新手提醒不能表达的含义等场景。该信息在文本内容之后播报，并且如果当前控件有默认的新手提醒（如支持点击的组件，默认新手提醒为：单指双击即可执行）时，accessibilityDescription会替代系统的新手提醒，即仅播报accessibilityDescription内容。

关闭屏幕朗读的新手提醒开关后，accessibilityDescription内容也不会播报。

以下给出2个示例，对比介绍在Button组件中，如何设置无障碍提醒。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：以Button组件作为视频播放全屏按钮时，聚焦该按钮后屏幕朗读仅播报：“按钮，单指双击即可​执行​”，用户无法明确该操作的具体含义。

@Entry
@Component
export struct AccessibilityDescriptionCase01 {
  build() {
    // ...
    Button()
      .background(Color.Blue)
      .onClick(() => {
        // 全屏逻辑
      })
    // ...
  }
}
示例2：在示例1基础上添加accessibilityDescription，聚焦按钮后屏幕朗读播报“按钮，单指双击即可全屏”，用户可明确操作意图。

@Entry
@Component
export struct AccessibilityDescriptionCase02 {
  build() {
    // ...
    Button()
      .background(Color.Blue)
      .onClick(() => {
        // 全屏逻辑
      })
      // 业务自定义提示信息
      .accessibilityDescription('单指双击即可全屏') // 业务自定义提示信息
    // ...
  }
}
