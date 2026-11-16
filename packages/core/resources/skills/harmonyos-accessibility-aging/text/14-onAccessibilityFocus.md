无障碍焦点状态回调
onAccessibilityFocus方法是用于监听组件无障碍焦点获取、失去焦点状态的回调函数，当组件的无障碍焦点状态发生变化时，会触发该回调函数执行。

本示例以Button组件为例，当焦点聚焦至Text组件时，该Button组件显示“未获焦”；当焦点聚焦至Button组件时，因触发onAccessibilityFocus回调且接收到的isFocus参数为true，Button组件的显示文本会被修改为“已获焦”。

@Entry
@Component
export struct OnAccessibilityFocusCase01 {
  @State isFocus: boolean = false;

  build() {
    // ...
    Column() {
      Text('文本') // 聚焦到此组件时，下面焦点丢失，可验证未获焦状态。
      Button(this.isFocus ? '已获焦' : '未获焦')
        .onAccessibilityFocus((isFocus: boolean) => {
          this.isFocus = isFocus
          console.info(`current isFocus: ${this.isFocus}`)
        })
    }
    // ...
  }
}
