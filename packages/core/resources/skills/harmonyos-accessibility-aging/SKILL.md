---
name: "harmonyos-accessibility-aging"
description: "提供鸿蒙应用侧无障碍与适老化指南，覆盖读屏语义、焦点与播报、组合控件、测试、大字体和关怀模式体验。涉及 ArkUI 无障碍属性、页面读屏适配或适老化时调用。"
---

# 无障碍与适老化开发指南

本技能严格依据本地文档切片编写，切片内容来源于 `/Users/bytedance/Documents/my-demo/starflow/file-md-text/无障碍与适老化.md`、历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）的无障碍和适老化章节，以及历史文档快照（原文已下线，需按事实来源裁决链复核）中的公共无障碍参数和自定义操作定义，禁止补充文档未定义的能力、API、行为或参数。

## 1. 使用原则

- 仅以本技能 `text/` 目录中的文档切片为依据，禁止引入文档未描述的行为与参数。
- 收到需求后先做“功能切片路由”，只加载命中的切片文件，避免一次性注入全部上下文。
- 输出 ArkTS 示例时，每个关键实现都必须添加文档引用注释，格式统一为：`// 文档依据：无障碍与适老化.md Lx-Ly`。
- 若用户请求超出文档边界，必须明确说明“文档未定义，当前技能不实现”。
- 本技能负责应用页面的 ArkUI 无障碍体验；`@kit.AccessibilityKit` 系统状态、事件模型、关怀模式 API、辅助功能扩展、节点操作和手势注入转 `harmonyos-accessibility-kit`。

## 2. 功能切片路由

按需加载下列切片文件：

| 切片 | 适用关键词 | 加载文件 |
|---|---|---|
| A. 索引 | 无障碍、适老化、切片、目录 | [00-index.md](./text/00-index.md) |
| B. 概述与读屏原则 | 屏幕朗读、读屏、无障碍手势、聚焦原则、播报原则 | [01-a11y-overview.md](./text/01-a11y-overview.md) |
| C. 无障碍属性总览 | 无障碍属性、播报内容、自定义聚焦、滚动、焦点绘制层级 | [02-a11y-attributes-overview.md](./text/02-a11y-attributes-overview.md) |
| D. 无障碍文本 | accessibilityText | [03-accessibilityText.md](./text/03-accessibilityText.md) |
| E. 无障碍提醒 | accessibilityDescription、新手提醒 | [04-accessibilityDescription.md](./text/04-accessibilityDescription.md) |
| F. 无障碍角色类型 | accessibilityRole、AccessibilityRoleType | [05-accessibilityRole.md](./text/05-accessibilityRole.md) |
| G. 选中状态 | accessibilityChecked、accessibilitySelected | [06-checked-selected.md](./text/06-checked-selected.md) |
| H. 无障碍分组 | accessibilityGroup | [07-accessibilityGroup.md](./text/07-accessibilityGroup.md) |
| I. 无障碍重要性 | accessibilityLevel、no-hide-descendants | [08-accessibilityLevel.md](./text/08-accessibilityLevel.md) |
| J. 虚拟子节点 | accessibilityVirtualNode、自绘制组件 | [09-accessibilityVirtualNode.md](./text/09-accessibilityVirtualNode.md) |
| K. 下一个焦点 | accessibilityNextFocusId、焦点顺序、死循环 | [10-accessibilityNextFocusId.md](./text/10-accessibilityNextFocusId.md) |
| L. 可滚动模式 | accessibilityScrollTriggerable、自动滚动 | [11-accessibilityScrollTriggerable.md](./text/11-accessibilityScrollTriggerable.md) |
| M. 焦点绘制层级 | accessibilityFocusDrawLevel、FocusDrawLevel | [12-accessibilityFocusDrawLevel.md](./text/12-accessibilityFocusDrawLevel.md) |
| N. 无障碍方法总览 | onAccessibilityFocus/onAccessibilityHover/onAccessibilityActionIntercept、状态查询、sendAccessibilityEvent | [13-a11y-methods-overview.md](./text/13-a11y-methods-overview.md) |
| O. 焦点状态回调 | onAccessibilityFocus | [14-onAccessibilityFocus.md](./text/14-onAccessibilityFocus.md) |
| P. 触屏事件回调 | onAccessibilityHover、AccessibilityHoverEvent | [15-onAccessibilityHover.md](./text/15-onAccessibilityHover.md) |
| Q. 点击拦截回调 | onAccessibilityActionIntercept、AccessibilityAction | [16-onAccessibilityActionIntercept.md](./text/16-onAccessibilityActionIntercept.md) |
| R. 主动聚焦事件 | sendAccessibilityEvent、requestFocusForAccessibility | [17-sendAccessibilityEvent-requestFocus.md](./text/17-sendAccessibilityEvent-requestFocus.md) |
| S. 主动播报事件 | sendAccessibilityEvent、announceForAccessibility | [18-sendAccessibilityEvent-announce.md](./text/18-sendAccessibilityEvent-announce.md) |
| T. 开关状态监听/查询 | screenReaderStateChange、touchGuideStateChange、isScreenReaderOpenSync、isOpenTouchGuideSync | [19-a11y-state-listeners.md](./text/19-a11y-state-listeners.md) |
| U. 适老化规则概述 | 适老化、关怀模式、大字体、布局规则 | [20-aging-overview.md](./text/20-aging-overview.md) |
| V. 跟随系统字体与最大倍数 | app.json5、configuration.json、fontSizeScale、fontSizeMaxScale、maxFontScale | [21-aging-font-scale-config.md](./text/21-aging-font-scale-config.md) |
| W. 获取字体大小/粗细 | onConfigurationUpdated、config.fontSizeScale、config.fontWeightScale | [22-aging-font-query.md](./text/22-aging-font-query.md) |
| AF. UIAppearance 字体缩放查询 | uiAppearance.getFontScale、uiAppearance.getFontWeightScale、500001 | [31-uiappearance-font-scales.md](./text/31-uiappearance-font-scales.md) |
| X. 适老化系统组件与触发方式 | 长按放大、默认放大、组件列表、限制/联动 | [23-aging-components-and-triggers.md](./text/23-aging-components-and-triggers.md) |
| Y. SideBarContainer 示例 | SideBarContainer、长按触发 | [24-aging-sidebar-example.md](./text/24-aging-sidebar-example.md) |
| Z. TextPickerDialog 示例 | TextPickerDialog、字体放大触发 | [25-aging-textpicker-example.md](./text/25-aging-textpicker-example.md) |
| AA. 读屏语义模式 | 非文本按钮、插画、视频、动画、多语言、状态说明、装饰元素 | [26-screen-reader-semantic-patterns.md](./text/26-screen-reader-semantic-patterns.md) |
| AB. 焦点与动态播报 | 焦点恢复、动态内容、卡片居中、弹窗、页面变化 | [27-focus-and-dynamic-announcements.md](./text/27-focus-and-dynamic-announcements.md) |
| AC. 组合控件与走焦 | 多维信息、列表项聚合、Slider步长、nextFocusParams | [28-composite-controls-and-navigation.md](./text/28-composite-controls-and-navigation.md) |
| AD. 读屏测试 | 屏幕朗读测试、触摸浏览、线性浏览、验收 | [29-screen-reader-testing.md](./text/29-screen-reader-testing.md) |
| AE. 关怀模式体验 | senior_mode、独立关怀模式、跟随系统、API 26 | [30-senior-mode-configuration-and-flow.md](./text/30-senior-mode-configuration-and-flow.md) |

## 3. 文档覆盖矩阵

实现“无障碍与适老化”相关需求时，必须覆盖（且不超出）以下全部文档点：

1. 无障碍概述、屏幕朗读开启方式、手势、聚焦/播报原则 [01-a11y-overview.md](./text/01-a11y-overview.md)
2. 无障碍属性能力总览 [02-a11y-attributes-overview.md](./text/02-a11y-attributes-overview.md)
3. accessibilityText 配置原则与示例 [03-accessibilityText.md](./text/03-accessibilityText.md)
4. accessibilityDescription 行为与示例 [04-accessibilityDescription.md](./text/04-accessibilityDescription.md)
5. accessibilityRole 角色类型与示例 [05-accessibilityRole.md](./text/05-accessibilityRole.md)
6. accessibilityChecked/accessibilitySelected 区别与示例 [06-checked-selected.md](./text/06-checked-selected.md)
7. accessibilityGroup 分组效果与示例 [07-accessibilityGroup.md](./text/07-accessibilityGroup.md)
8. accessibilityLevel 可识别性控制与示例 [08-accessibilityLevel.md](./text/08-accessibilityLevel.md)
9. accessibilityVirtualNode 虚拟占位节点与示例 [09-accessibilityVirtualNode.md](./text/09-accessibilityVirtualNode.md)
10. accessibilityNextFocusId 顺序控制与风险说明 [10-accessibilityNextFocusId.md](./text/10-accessibilityNextFocusId.md)
11. accessibilityScrollTriggerable 自动滚动触发与示例 [11-accessibilityScrollTriggerable.md](./text/11-accessibilityScrollTriggerable.md)
12. accessibilityFocusDrawLevel 焦点绘制层级与示例 [12-accessibilityFocusDrawLevel.md](./text/12-accessibilityFocusDrawLevel.md)
13. 无障碍方法总览表与能力分类 [13-a11y-methods-overview.md](./text/13-a11y-methods-overview.md)
14. onAccessibilityFocus 回调与示例 [14-onAccessibilityFocus.md](./text/14-onAccessibilityFocus.md)
15. onAccessibilityHover 回调与示例 [15-onAccessibilityHover.md](./text/15-onAccessibilityHover.md)
16. onAccessibilityActionIntercept 拦截逻辑与示例 [16-onAccessibilityActionIntercept.md](./text/16-onAccessibilityActionIntercept.md)
17. requestFocusForAccessibility 主动聚焦事件与示例 [17-sendAccessibilityEvent-requestFocus.md](./text/17-sendAccessibilityEvent-requestFocus.md)
18. announceForAccessibility 主动播报事件与示例 [18-sendAccessibilityEvent-announce.md](./text/18-sendAccessibilityEvent-announce.md)
19. 屏幕朗读/触摸浏览开关监听与同步查询接口 [19-a11y-state-listeners.md](./text/19-a11y-state-listeners.md)
20. 适老化规则与布局要求 [20-aging-overview.md](./text/20-aging-overview.md)
21. 字体跟随系统与最大倍数配置（configuration.json / maxFontScale）[21-aging-font-scale-config.md](./text/21-aging-font-scale-config.md)
22. 获取字体大小/粗细方式 [22-aging-font-query.md](./text/22-aging-font-query.md)
23. 适老化系统组件、触发方式、限制与联动规则 [23-aging-components-and-triggers.md](./text/23-aging-components-and-triggers.md)
24. SideBarContainer 触发示例 [24-aging-sidebar-example.md](./text/24-aging-sidebar-example.md)
25. TextPickerDialog 触发示例 [25-aging-textpicker-example.md](./text/25-aging-textpicker-example.md)
26. 非文本控件、媒体、多语言、状态和装饰元素的读屏语义 [26-screen-reader-semantic-patterns.md](./text/26-screen-reader-semantic-patterns.md)
27. 焦点恢复、动态播报、弹窗和自定义页面变化 [27-focus-and-dynamic-announcements.md](./text/27-focus-and-dynamic-announcements.md)
28. 组合控件、列表项状态/动作桥接、Slider 步长和走焦顺序 [28-composite-controls-and-navigation.md](./text/28-composite-controls-and-navigation.md)
29. 屏幕朗读功能测试与验收清单 [29-screen-reader-testing.md](./text/29-screen-reader-testing.md)
30. API 26 关怀模式配置和应用体验流程 [30-senior-mode-configuration-and-flow.md](./text/30-senior-mode-configuration-and-flow.md)
31. UIAppearance 字体大小与粗细缩放查询 [31-uiappearance-font-scales.md](./text/31-uiappearance-font-scales.md)

## 4. 关键规则（严格按文档）

### 4.1 播报与文案

- accessibilityText 仅用于“核心无障碍文本内容”，不要在其中重复写组件状态/组件类型/操作提醒等，避免冗余播报；若组件已有可视文本且同时设置 accessibilityText，则以 accessibilityText 为准，需确保语义完整。  
- accessibilityDescription 会在文本内容后播报；当控件存在系统默认新手提醒时，accessibilityDescription 会替代系统默认新手提醒；且关闭新手提醒开关后 accessibilityDescription 也不会播报。  

### 4.2 焦点与遍历

- 默认浏览顺序遵循界面从上到下、从左到右的视觉顺序；界面可视范围内有且仅有 1 个无障碍焦点。  
- 使用 accessibilityNextFocusId 调整焦点遍历时，避免死循环与“节点不可达”的情况。  

## 5. 关键实现模板（带文档引用注释）

### 5.1 为无默认文本的按钮补充无障碍文本（accessibilityText）

```ts
// 文档依据：无障碍与适老化.md L111-L126
@Entry
@Component
export struct AccessibilityTextCase02 {
  build() {
    Column() {
      Button()
        .onClick(() => {
        })
        .accessibilityText('播放')
    }
  }
}
```

### 5.2 自定义操作提示（accessibilityDescription）

```ts
// 文档依据：无障碍与适老化.md L154-L168
@Entry
@Component
export struct AccessibilityDescriptionCase02 {
  build() {
    Button()
      .onClick(() => {
      })
      .accessibilityDescription('单指双击即可全屏')
  }
}
```

### 5.3 自定义组件角色类型（accessibilityRole）

```ts
// 文档依据：无障碍与适老化.md L195-L208
@Entry
@Component
export struct AccessibilityRoleCase02 {
  build() {
    Column() {
      Text('点赞')
    }
    .onClick(() => {
    })
    .accessibilityRole(AccessibilityRoleType.BUTTON)
  }
}
```

### 5.4 主动聚焦（requestFocusForAccessibility）

```ts
// 文档依据：无障碍与适老化.md L734-L763
import { accessibility } from '@kit.AccessibilityKit';

@Entry
@ComponentV2
export struct SendAccessibilityEventCase02 {
  @Local isVisible: boolean = true;

  build() {
    Column() {
      Button('文本1')
        .visibility(this.isVisible ? Visibility.Visible : Visibility.Hidden)
        .onClick(() => {
          this.isVisible = false;
          const event: accessibility.EventInfo = {
            type: \"requestFocusForAccessibility\",
            bundleName: \"com.samples.uiextensionandaccessibility\",
            triggerAction: \"common\",
            customId: '123'
          }
          accessibility.sendAccessibilityEvent(event);
        })

      Button('文本2')
        .id('123')
    }
  }
}
```

### 5.5 跟随系统字体并限制最大倍数（configuration.json + maxFontScale）

```json
// 文档依据：无障碍与适老化.md L885-L890
{
  \"configuration\": {
    \"fontSizeScale\": \"followSystem\",
    \"fontSizeMaxScale\": \"1.3\"
  }
}
```

```ts
// 文档依据：无障碍与适老化.md L901-L907
Text('hello world!')
  .fontSize($r('sys.float.Body_M'))
  .maxFontScale(2)
  .fontColor($r('sys.color.font_secondary'))
```
