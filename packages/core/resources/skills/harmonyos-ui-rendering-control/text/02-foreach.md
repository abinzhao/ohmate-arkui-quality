# `ForEach` 循环渲染

来源：指南02第263-1183行。

- `ForEach` 按数组数据创建一组相似组件，适合数据量较小且全量加载可接受的场景。
- 必须与允许的容器组件配合，生成函数只能返回父容器允许的子组件。
- key 必须唯一且稳定；重复 key 会造成渲染异常。
- 使用对象数组时优先使用稳定业务 ID，不建议把 index 作为 key 的主要组成部分。
- 若 itemGenerator 使用 index，keyGenerator 也必须声明 index。
- 首次渲染按 key 创建组件；后续渲染按 key 判断创建或复用。
- 长列表、大量网格、瀑布流和大量 Swiper 页面应评估 `LazyForEach` 或 `Repeat`，不要默认使用 ForEach 全量创建。

`ForEach` 的通用语法和 key 事实不替代滚动组件对直接子组件类型、布局和性能的限制。
