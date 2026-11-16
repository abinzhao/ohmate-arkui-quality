# 无障碍与组件变化事件

## 无障碍控制操作

### `onAccessibilityFocus`

用途：
- 监听组件无障碍焦点变化。
- 适合在屏幕朗读或无障碍焦点切换时更新状态或提示。

### `onAccessibilityActionIntercept`

用途：
- 拦截无障碍操作。
- 文档示例包含拦截点击事件。

边界：
- 仅在无障碍模式开启且组件支持点击时触发；不支持点击的组件即使注册回调也不会触发。
- 本技能只说明事件入口和基础回调。
- 无障碍语义、朗读文案、焦点链路、适老化字体等完整适配应路由到 `harmonyos-accessibility-aging`。

## 无障碍悬浮事件

### `onAccessibilityHover`

用途：
- 监听无障碍悬浮事件。
- 可用于捕获屏幕朗读探索触摸等无障碍悬浮行为。

### `onAccessibilityHoverTransparent`

用途：
- 允许无法无障碍聚焦的组件参与悬浮事件透明处理。

注意：
- 使用无障碍悬浮事件时，应避免破坏组件本身的可访问性语义。
- 如果需求是“让组件可被朗读/可聚合/可操作”，应优先查看无障碍属性切片和无障碍专题技能。
- `onAccessibilityHover` 与 `onAccessibilityHoverTransparent` 互补，同一组件同一时刻仅会触发其中一个。
- `onAccessibilityHoverTransparent` 仅支持手指触摸；UIExtension、Web、XComponent 与第三方 UI 框架对接区域不生效，且不能在 `attributeModifier` 中调用。

## 挂载卸载事件

### `onAttach`

用途：
- 组件挂载时触发。
- 适合处理与组件挂载强相关的初始化。

### `onDetach`

用途：
- 组件卸载时触发。
- 适合清理与组件实例相关的资源。

### `onAppear`

用途：
- 组件显示时触发。
- 常用于页面或组件出现后的轻量初始化。

### `onDisAppear`

用途：
- 组件消失时触发。
- 常用于停止监听、暂停任务或清理临时状态。

注意：
- 不要把复杂业务生命周期都堆到组件事件中；涉及页面路由生命周期时应结合页面或导航能力判断。

## 组件区域变化事件

### `onAreaChange`

用途：
- 监听组件区域变化。
- 可获取组件位置、尺寸等区域信息变化。

### `onAreaChangeBeta`

用途：
- 自定义间隔监听区域变化。
- 使用前必须确认 API 版本和文档标注。

API 26.0.0 补充：
- `onAreaChange` 的回调、选项类型和自定义间隔能力在原文中新增 API 26.0.0 声明。
- 应按具体重载的版本判断，不可把所有区域变化监听都视为 API 26.0.0 能力。

## 组件尺寸变化事件

### `onSizeChange`

用途：
- 监听组件尺寸变化。
- 适合响应式布局、组件自适应、绘制区域更新等场景。

## 组件可见区域变化事件

### `onVisibleAreaChange`

用途：
- 监听组件可见区域变化。
- 适合曝光统计、懒加载、视频播放暂停、滚动中可见性判断等。

### `onVisibleAreaApproximateChange`

用途：
- 近似监听组件可见区域变化。
- 适合对精度要求不高但希望降低监听成本的场景。

注意：
- 可见区域监听可能频繁触发，应避免在回调中执行重计算或同步耗时操作。
- 若用于列表可见性播放控制，可同时参考列表流或 WaterFlow 专题技能。
- 原文的遮挡计算不覆盖兄弟节点或祖先的兄弟节点、窗口遮挡和旋转；预加载节点、通过 `overlay` 挂载的自定义节点也不参与计算。
- `onVisibleAreaApproximateChange` 不支持 `scale`；从 API 22 起，如需将 `scale` 纳入测量，应使用 `onVisibleAreaChange` 并将 `measureFromViewport` 设为 `true`。
