主动聚焦
当页面无默认聚焦元素时，可通过调用accessibility.sendAccessibilityEvent方法，发送requestFocusForAccessibility类型的无障碍事件，强制将无障碍焦点聚焦至指定组件，以此提升视障用户的操作体验与效率。

以下给出2个示例，对比介绍如何通过调用sendAccessibilityEvent方法触发无障碍主动聚焦。

示例1：本示例以Button组件为例，当“文本1”按钮处于Visibility.Hidden状态时，页面会出现无障碍焦点丢失的问题，即页面无任何焦点。

@Entry
@Component
export struct SendAccessibilityEventCase01 {
  @State isVisible: boolean = true;

  build() {
    // ...
    Column() {
      Button('文本1')
        .visibility(this.isVisible ? Visibility.Visible : Visibility.Hidden)
        .onClick((event: ClickEvent) => {
          this.isVisible = false;
      })

      Button('文本2')
    }
    // ...
  }
}
示例2：通过调用accessibility.sendAccessibilityEvent方法发送requestFocusForAccessibility类型的无障碍主动聚焦事件，在“文本1”按钮变为Visibility.Hidden时，主动聚焦到“文本2”按钮，保证页面至少有一个焦点。

import { accessibility } from '@kit.AccessibilityKit';

@Entry
@Component
export struct SendAccessibilityEventCase02 {
  @State isVisible: boolean = true;

  build() {
    // ...
    Column() {
      Button('文本1')
        .visibility(this.isVisible ? Visibility.Visible : Visibility.Hidden)
        .onClick(() => {
          this.isVisible = false;
          const event: accessibility.EventInfo = {
            type: "requestFocusForAccessibility",
            // 需要替换为当前的工程名称
            bundleName: "com.samples.uiextensionandaccessibility",
            triggerAction: "common",
            customId: '123'
          }
          accessibility.sendAccessibilityEvent(event);
      })

      Button('文本2')
        .id('123') //设置组件id
    }
    // ...
  }
}
