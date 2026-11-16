主动播报
需要触发动态播报时，可通过调用accessibility.sendAccessibilityEvent方法，发送announceForAccessibility类型的无障碍事件触发主动播报，以此提升视障用户的播报体验。

示例1：当Button组件的文本内容发生变化时，屏幕朗读不会重新播报内容，视障用户难以感知该按钮的功能已发生改变。

@Entry
@Component
export struct SendAccessibilityEventCase03 {
  @State text: string = '暂停';
  private isPlay: boolean = false;

  build() {
    // ...
    Column() {
      Button(this.text)
        .onClick(() => {
          this.isPlay = !this.isPlay;
          this.text = this.isPlay ? '暂停' : '播放';
        })
    }
    // ...
  }
}
示例2：当Button组件的文本内容发生变化时，通过调用accessibility.sendAccessibilityEvent方法，发送announceForAccessibility类型的无障碍事件，触发屏幕朗读主动播报 “播放”/“暂停”，实现按钮文本内容变化与播报同步的效果。

import { accessibility } from '@kit.AccessibilityKit';

@Entry
@Component
export struct SendAccessibilityEventCase04 {
  @State text: string = '暂停';
  private isPlay: boolean = false;

  build() {
    // ...
    Column() {
      Button(this.text)
        .onClick(() => {
          this.isPlay = !this.isPlay;
          this.text = this.isPlay ? '暂停' : '播放';
          const event: accessibility.EventInfo = {
            type: "announceForAccessibility",
            // 需要替换为当前的工程名称
            bundleName: "com.samples.uiextensionandaccessibility",
            triggerAction: "common",
            textAnnouncedForAccessibility: this.text,
          }
          accessibility.sendAccessibilityEvent(event);
        })
    }
    // ...
  }
}
