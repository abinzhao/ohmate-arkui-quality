无障碍点击事件回调
onAccessibilityActionIntercept方法提供无障碍控制操作的拦截回调能力，注册方可通过该回调决定是否拦截当前无障碍操作；若为不支持Click操作的组件注册该回调，则无法触发此回调函数。

以下给出2个示例，对比介绍如何配置onAccessibilityActionIntercept回调函数处理点击事件。

示例1：点击Toggle组件时会弹出弹框，屏幕朗读先播报“开启开关”，再播报弹框弹出的内容“确认开启”。由于间隔很短，导致“确认开启”的播报内容打断“开启开关”的播报。

@Entry
@Component
export struct AccessibilityActionInterceptCase01 {
  @State isOn: boolean = false;

  build() {
    // ...
    Column() {
    Toggle({ type: ToggleType.Switch, isOn: this.isOn})
        .onClick(() => {
        this.getUIContext().showAlertDialog({
            title: '',
            message: this.isOn ? '确认关闭' : '确认开启?',
            primaryButton: {
            value: '确认',
            action: () => {
                this.isOn = !this.isOn;
            }
            },
            secondaryButton: {
            value: '取消',
            action: () => {}
            }
        })
        })
    }
    // ...
  }
}
示例2：通过配置onAccessibilityActionIntercept回调函数，在组件内部消费点击事件后，Toggle被点击时，屏幕朗读不再播报“开启开关”/“关闭开关”，仅播报弹框内容“确认开启”/“确认关闭”。

@Entry
@Component
export struct AccessibilityActionInterceptCase02 {
  @State isOn: boolean = false;

  build() {
    // ...
    Column() {
    Toggle({ type: ToggleType.Switch, isOn: this.isOn})
        .onClick(() => {
        })
        .onAccessibilityActionIntercept((action: AccessibilityAction) => {
        //
        if (action == AccessibilityAction.ACCESSIBILITY_CLICK) {
            this.getUIContext().showAlertDialog({
            title: '',
            message: this.isOn ? '确认关闭' : '确认开启?',
            primaryButton: {
                value: '确认',
                action: () => {
                this.isOn = !this.isOn;
                }
            },
            secondaryButton: {
                value: '取消',
                action: () => {}
            }
            })
            return AccessibilityActionInterceptResult.ACTION_INTERCEPT;
        }
        return AccessibilityActionInterceptResult.ACTION_CONTINUE;
        })
    }
    // ...
  }
}
