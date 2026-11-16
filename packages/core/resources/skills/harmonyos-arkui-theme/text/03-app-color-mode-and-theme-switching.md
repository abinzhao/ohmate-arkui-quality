# 应用深浅色、反色与应用内换肤

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）的“主题设置”章节。

## 应用跟随系统深浅色

### 资源适配

在 `resources/dark/element/color.json` 中定义与浅色资源同名的颜色资源，系统切换深浅色时选择对应资源。

图片资源同样可以在 `dark/media` 中提供同名资源。简单 SVG 图标可以使用 `fillColor` 配合系统资源适配颜色。

### 系统资源

指南04建议优先使用系统预置颜色资源，使同一资源 ID 在不同设备和深浅色配置下使用对应颜色。

### 自定义节点

BuilderNode 和 ComponentContent 中的系统环境变化，需要通过 `updateConfiguration` 触发节点全量更新。自定义节点的具体生命周期和引用关系转 `harmonyos-custom-ability`。

## 应用主动设置颜色模式

应用默认可以跟随系统颜色模式，也可以通过 Ability 上下文的 `setColorMode` 固定浅色、深色或恢复系统跟随。

指南04说明：

- 应用未适配深色资源时，可以考虑固定为浅色模式。
- 使用 `setColorMode` 主动设置后，应用不会再按系统颜色模式变化。
- 颜色模式变化监听和状态映射需要结合 Ability 生命周期与状态管理处理。

运行时颜色模式监听：

1. 在 Ability 生命周期中读取当前颜色模式。
2. 在 `onConfigurationUpdate` 中更新应用级 UI 状态。
3. 页面根据状态刷新需要变化的资源。

页面状态新增代码必须使用状态管理 V2，具体装饰器和状态范围转 `arkts-state-management-v2`。

## 高性能深浅色切换

从 API version 20 起，可在 `module.json5` 的 `metadata` 中配置：

```json5
{
  "metadata": [
    {
      "name": "configColorModeChangePerformanceInArkUI",
      "value": "true"
    }
  ]
}
```

开启后不会全量重新执行前端代码和属性设置，仅更新必要属性。因此不能依赖属性设置函数的重新执行来切换颜色，应通过资源或状态变量完成适配。

从 API version 26.0.0 起，指南04列举 `HdsNavigation`、`HdsNavDestination`、`HdsTabs` 和 `HdsListItemCard` 支持该高性能流程。HDS 组件的实际支持仍需联动 `harmonyos-ui-design-kit` 核对。

## 反色能力

从 API version 20 起，C API `OH_ArkUI_SetForceDarkConfig` 可根据开发者定义的算法在深浅色切换时对非资源颜色进行反色。

限制：

- 调用前需要加载 `ArkUI_NativeNodeAPI_1`。
- 必须在节点创建前的 UI 线程调用。
- 页面创建完成后不能动态修改生效状态。
- 仅进程级生效，不支持不同实例使用不同算法。
- 仅支持 C API。
- 通过 `$r` 设置的资源颜色优先于反色算法。
- 颜色为异常值或 `undefined` 时不生效。

从 API version 21 起，可以通过组件的 `allowForceDark` 关闭指定组件的自动反色。

反色优先级：

1. 开发者深色资源。
2. 指定组件的反色算法。
3. 全局反色算法。

Native/C API 接入转 `harmonyos-native-module-integration-skill`；本切片只记录指南04定义的主题反色边界。

## 应用内主题换肤

指南04定义应用内主题换肤仅支持应用内组件：

- 不支持在 UIAbility 或窗口层面设置应用内主题。
- 不支持 C API 和 Node API 直接设置应用内主题。
- 使用 `CustomColors` 和 `CustomTheme` 定义自定义 token。
- `ThemeControl.setDefaultTheme` 需要在 ArkUI 初始化后设置；在 UIAbility 中应在 `loadContent` 成功回调中调用。
- `setDefaultTheme(undefined)` 可清除先前设置的自定义主题。
- `WithTheme` 可对局部组件应用自定义主题或局部深浅色。

自定义组件可通过 `onWillApplyTheme` 获取当前生效的 `Theme` 对象。

## 边界

- HDS 主题能力转 `harmonyos-ui-design-kit`。
- 应用配置字段、资源目录和 `metadata` 结构转 `harmonyos-app-config`。
- 主题字体和文本渲染主题字体转 `harmonyos-arkgraphics-2d`。
- 深色模式对比度、视觉和多端体验联动设计与 UX 校验。
