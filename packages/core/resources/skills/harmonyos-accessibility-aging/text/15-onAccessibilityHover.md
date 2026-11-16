无障碍触屏事件回调
onAccessibilityHover方法提供对单指触摸操作的无障碍回调监听能力。

以下给出2个示例，对比介绍在开启屏幕朗读功能时，如何监听无障碍触屏事件。

示例1：本示例以Text组件为例，其默认显示文本为“无”。在无障碍读屏模式下，触摸该Text组件时，显示文本无任何变化。

@Entry
@Component
export struct OnAccessibilityHoverCase01 {
  @State hoverText: string = '无';

  build() {
    // ...
    Column() {
      Text(this.hoverText)
        .onTouch((event: TouchEvent) => {
          this.hoverText = '上屏文字';
        })
    }
    // ...
  }
}
示例2：通过配置onAccessibilityHover回调函数修改hoverText变量后，当触摸到该Text组件时，其显示文本会变更为“上屏文字”。

@Entry
@Component
export struct OnAccessibilityHoverCase02 {
  @State hoverText: string = '无';

  build() {
    // ...
    Column() {
      Text(this.hoverText)
        .onTouch((event: TouchEvent) => {
          this.hoverText = '上屏文字';
        })
        .onAccessibilityHover((isHover: boolean, event: AccessibilityHoverEvent) => {
          // 模拟单击上屏
          this.hoverText = '上屏文字';
        })
    }
    // ...
  }
}
