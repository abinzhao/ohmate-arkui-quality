设置无障碍节点是否被选中
accessibilityChecked和accessibilitySelected是两个用于增强无障碍体验的属性，主要用于向屏幕朗读等屏幕朗读传达组件的选中状态。

在支持多选的情况下，设置无障碍节点是否被选中：

accessibilityChecked属性，用于表示组件在支持多选的情况下是否被勾选（如复选框、开关按钮等二态或三态组件），适用于需要明确“选中/未选中”语义的场景，支持以下值：

undefined（默认）：由系统自动判断（依赖组件自身的状态，如Toggle组件的isOn属性）。
false：未选中。
true：选中（如复选框打勾）。
以下给出2个示例，介绍accessibilityChecked不同值的播报。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：本示例以Text组件为例，设置accessibilityChecked为true时，表示当前组件为被选中状态，当聚焦到“选项1”时，播报“已选中，选项1”。

@Entry
@Component
export struct AccessibilityCheckedCase01 {
  build() {
    // ...
    Column() {
      Text('选项1')
        .accessibilityChecked(true)
    }
    // ...
  }
}
示例2：本示例以Text组件为例，设置accessibilityChecked为false时，表示当前组件为未选中状态，当聚焦到“选项1”时，播报“未选中，选项1”。

@Entry
@Component
export struct AccessibilityCheckedCase02 {
  build() {
    // ...
    Column() {
      Text('选项1')
        .accessibilityChecked(false)
    }
    // ...
  }
}
在支持单选的情况下，设置无障碍节点是否被选中：

accessibilitySelected属性，用于表示组件在支持单选的情况下是否被选择（如单选列表项、标签页等），适用于需要区分“当前选中项”的场景（如单选组、导航菜单），支持以下值：

undefined（默认）：由系统自动判断。
false：未选中。
true：当前选中。
以下给出2个示例，介绍accessibilitySelected不同值的播报。

说明
该示例运行，需在设备上提前开启屏幕朗读，否则无效果。

示例1：本示例以Text组件为例，设置accessibilitySelected为true时，表示当前组件为被选中状态，当聚焦到“选项1”时，播报“已选中，选项1”。

@Entry
@Component
export struct AccessibilitySelectedCase01 {
  build() {
    // ...
    Column() {
      Text('选项1')
        .accessibilitySelected(true)
    }
    // ...
  }
}
示例2：本示例以Text组件为例，设置accessibilitySelected为false时，表示当前组件为未选中状态，当聚焦到“选项1”时，播报“选项1”。

@Entry
@Component
export struct AccessibilitySelectedCase02 {
  build() {
    // ...
    Column() {
      Text('选项1')
        .accessibilitySelected(false)
    }
    // ...
  }
}
在ArkUI无障碍属性中，accessibilityChecked和accessibilitySelected均用于表示组件的状态，但二者应用场景与语义含义存在本质差异。以下是二者的对比：

表4 accessibilityChecked与accessibilitySelected属性对比

属性	accessibilityChecked	accessibilitySelected
场景	复选框、开关等二态/三态组件。	单选列表、标签页等互斥选择场景。
语义目标	控件物理状态（如开关是否打开）。	导航焦点项（如列表当前选中项）。
状态持久性	通常需显式保存（如表单提交）。	临时性（随焦点移动变化）。
典型组件	Checkbox，Toggle。	List，Tabs。
播报内容	true：“已选中”，false：“未选中”	true：“已选中”，false：不播报。
