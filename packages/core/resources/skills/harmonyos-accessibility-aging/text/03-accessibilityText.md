设置无障碍文本
accessibilityText是用于为组件配置核心无障碍文本内容的专属属性，核心作用是传递组件的关键信息，建议配置的文案简洁、精准且表意完整。

设置无障碍文本需遵循如下原则：

请勿在accessibilityText中设置组件状态（如“已选中”）、组件类型（如“按钮”）、操作提醒（如“单指双击即可执行”）等信息。屏幕朗读默认播报内容已包括这些属性，重复配置会导致播报内容冗余。
如果组件本身已有可视文本内容，且同时配置了accessibilityText，屏幕朗读将仅播报accessibilityText的内容，因此配置时请确保文案表意完整，无关键信息缺失。
以下将通过2个示例，对比展示如何为无默认文本的按钮配置accessibilityText，补充核心无障碍朗读信息。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：无默认文本的按钮，屏幕朗读播报内容为：“按钮，单指双击可执行”，用户无法通过语音播报感知此按钮的功能（播放）。

@Entry
@Component
export struct AccessibilityTextCase01 {
  build() {
    // ...
    Column() {
        Button()
        .onClick(() => {
            // 播放音频、视频的核心逻辑
        })
    }
    // ...
  }
}
示例2：在示例1的基础上，增加accessibilityText属性，屏幕朗读播报内容为：“播放，按钮，单指双击即可执行”，用户通过语音播报可以感知此按钮的功能。

@Entry
@Component
export struct AccessibilityTextCase02 {
  build() {
    // ...
      Column() {
        // 需确保resource/base/media目录下图标存在，可用其他图标替换演示。
        Button()
          .onClick(() => {
            // 播放音频、视频的核心逻辑
          })
          .accessibilityText('播放') // 配置核心无障碍文本
      }
    // ...
  }
}
