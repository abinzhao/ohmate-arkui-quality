# 视效与模糊属性

## 不透明度设置

用途：
- 控制组件透明度。
- 适合禁用态、过渡态、遮罩、浮层和动效前后状态。

注意：
- 透明度影响视觉层次，但不一定改变事件命中能力。
- 需要禁用交互时，应结合禁用控制或触摸测试属性。

## 图形变换

能力范围：
- 旋转。
- 平移。
- 缩放。
- 3D 变换。
- 旋转视距。
- 按中心点或各轴旋转。

相关对象：
- `RotateOptions`
- `RotateAngleOptions`
- `TranslateOptions`
- `ScaleOptions`

边界：
- 只设置静态或状态驱动变换时使用本切片。
- 涉及 `animateTo`、转场、共享元素、手势动画衔接时转到 `harmonyos-animation-skill`。
- `Matrix4Transit`、矩阵组合、坐标映射与透视校正转 `harmonyos-arkui-matrix4`；本切片只承接组件 `transform` / `transform3D` 入口。

## 图像效果

能力范围：
- 图片属性效果。
- 线性渐变模糊。
- 离屏渲染。
- 混合当前组件内容与下方画布内容。
- 前景智能取反色。
- 同层阴影不重叠。
- 图像球面效果。
- 图像渐亮效果。
- 边缘像素扩展。
- 系统导航条智能反色。

相关对象：
- `ShadowOptions`
- `InvertOptions`

注意：
- 图像效果可能带来渲染开销，复杂页面应结合性能调优技能评估。
- `systemMaterial`、`SystemUiMaterial` 和 `doubleSided` 从 API 26.0.0 起出现；系统材质的效果、设备支持、兼容和功耗由 `harmonyos-arkui-immersive-material` 承接。

## 形状裁剪

用途：
- 使用裁剪属性限制组件显示形状。
- 可实现不同裁剪属性和组件遮罩。

边界：
- 基础裁剪可在本技能处理。
- Path、Shape、复杂几何图形绘制应转到 `harmonyos-drawing-skill`。
- `clip` 从 API version 12 开始废弃，应使用 `clipShape`；`mask` 从 API version 12 开始废弃，应使用 `maskShape`。
- `PathShape` 不能设置宽高；裁剪或遮罩后的手势响应差异须按原文具体属性判断，不能一概而论。

## 颜色渐变

能力范围：
- 线性渐变。
- 扫描渐变。
- 径向渐变。

相关对象：
- `LinearGradientOptions`
- `SweepGradientOptions`
- `RadialGradientOptions`

注意：
- 渐变色应符合设计系统和深色模式要求。
- 颜色渐变不支持宽高显式动画；执行宽高动画时会直接过渡到终点。

## 前景与外描边

能力范围：
- 前景色设置。
- 前景属性设置。
- 外描边设置。
- 使用本地化边颜色类型。

注意：
- 前景色可能不继承父组件，输出时应说明具体组件行为。
- `foregroundColor(ColoringStrategy.INVERT)` 需要配合 `backgroundColor`，并且不支持属性动画。

## 视效设置

用途：
- 设置系统材质、视觉效果或组件视效入口。
- 复杂 HDS 视效能力应优先检查 `harmonyos-ui-design-kit`。
- `visualEffect`、`backgroundFilter`、`foregroundFilter`、`compositingFilter`、`materialFilter` 的对象、组合和性能边界以原文为准；底层滤镜或自定义绘制实现转专项 skill。

## 组件内容模糊

相关对象：
- `ForegroundBlurStyleOptions`

用途：
- 对组件内容设置模糊效果。

注意：
- 大面积实时模糊开销较高。
- 若模糊用于转场或动画，应结合动画技能。

## 运动模糊

相关对象：
- `MotionBlurOptions`
- `MotionBlurAnchor`

用途：
- 为运动组件设置运动模糊。

边界：
- 静态属性查询在本技能处理。
- 动效节奏、曲线和性能策略转到 `harmonyos-animation-skill`。
- 原文不建议在组件内转场、共享元素转场、隐式元素转场和粒子动画中使用运动模糊。

## 点击回弹效果

相关对象：
- `ClickEffect`

用途：
- 为组件配置点击回弹反馈。

注意：
- 点击回弹属于交互反馈，应满足 UX 标准，不应过度使用。
- 组件大小动态变化或组件无法触发通用事件时，原文不建议或不支持使用 `clickEffect`。

## 特效绘制合并与内容填充

能力范围：
- 特效绘制合并。
- 组件内容填充方式。

使用原则：
- 需要提升渲染效率或调整内容填充策略时使用。
- 涉及底层绘制机制时转到 ArkGraphics 或自定义绘制相关技能。
