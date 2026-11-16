# 布局与边框属性

## 尺寸设置

能力范围：
- 设置组件宽高。
- 设置边距和内边距。
- 使用本地化边距与内边距类型。
- 设置组件级安全区。
- 设置布局策略。
- 实现子组件单方向 `matchParent` 效果。

项目约束：
- 设置组件最大/最小宽高时，应优先使用 `constraintSize`。
- 宽高、边距、内边距应结合资源和响应式布局规则，不建议无约束硬编码。
- `safeAreaPadding` 是组件级安全区内边距入口；页面级沉浸式和系统栏策略仍转 `harmonyos-immersive-effects`。

## 位置设置

能力范围：
- 对齐方式。
- 主轴方向布局。
- 位置偏移。
- 绝对定位与相对偏移。
- 镜像效果。
- `align` 属性适配镜像特性。
- `layoutGravity` 单独设置 `Stack` 子组件对齐规则。

相关对象：
- `AlignRuleOption`
- `HorizontalAlignParam`
- `VerticalAlignParam`
- `LocalizedAlignRuleOptions`
- `LocalizedHorizontalAlignParam`
- `LocalizedVerticalAlignParam`

使用原则：
- 多语言和镜像场景优先考虑本地化对齐类型。
- 绝对定位应谨慎使用，避免响应式布局失效。
- `LocalizedAlignment` 与本地化位置/对齐类型可随 `direction` 或系统语言方向镜像；普通 `Alignment` 和 `Edges` 不具备同样的镜像行为。
- `position`、`offset`、`markAnchor` 使用非本地化类型时不支持镜像翻转。

## 布局约束

能力范围：
- 设置组件宽高比。
- 设置显示优先级。

使用原则：
- 宽高比适合图片、卡片、视频容器等需要保持比例的组件。
- 显示优先级适合空间不足时控制组件保留或压缩顺序。

## Flex布局

用途：
- 使用通用 Flex 相关属性控制组件在父布局中的弹性表现。
- 适合多元素均分、换行、自适应伸缩等场景。

边界：
- `Flex` 容器本体、`FlexOptions`、`FlexSpaceOptions`、`Row`、`Column`、`Stack`、`RelativeContainer`、`DynamicLayout`、`ContainerReader` 等基础布局容器能力，路由到 `harmonyos-arkui-layout-containers`。
- 如果需求涉及列表、瀑布流、懒加载，应转到对应列表或 WaterFlow 技能。

## 安全区域

能力范围：
- `expandSafeArea`
- `ignoreLayoutSafeArea`
- 键盘避让模式。
- 滚动类容器扩展安全区。
- 固定背景图配合键盘避让。
- `expandSafeArea` 与 `ignoreLayoutSafeArea` 差异判断。

项目约束：
- 页面沉浸式效果优先使用 `expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])`。
- 复杂页面级沉浸式、安全区和自由多窗适配应转到 `harmonyos-immersive-effects`。
- 滚动类容器内部使用 `expandSafeArea` 时，原文要求当前节点到滚动类祖先容器之间的所有直接节点一并设置；否则滚动后可能失效。

## 像素取整

能力范围：
- 组件级像素取整。
- 页面级像素取整。

用途：
- 减少布局模糊、边缘抖动或亚像素显示问题。

## 边框设置

能力范围：
- 设置边框宽度、颜色、样式。
- 设置边框圆角。
- 设置离屏圆角。
- 设置异形圆角。
- 使用本地化边框宽度和颜色。

注意：
- 圆角、边框、背景应同步考虑深色模式和品牌风格。
- 异形圆角和离屏圆角可能影响裁剪、阴影和渲染性能。
- 边框宽度不支持百分比。

## 图片边框设置

能力范围：
- 使用 `BorderImageOption` 设置图片边框。
- 支持渐变色边框、动态调整属性值、本地化边框类型等场景。

边界：
- 如果涉及复杂图形绘制、Path 或 Shape，应转到 `harmonyos-drawing-skill`。
