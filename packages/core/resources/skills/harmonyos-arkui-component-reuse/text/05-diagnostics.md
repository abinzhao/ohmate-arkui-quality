# 复用诊断与性能边界

## 复用是否生效

- 检查组件是否真正使用 `@Reusable` 或 `@ReusableV2`。
- 检查组件是否位于文档定义的可复用父子关系和滚动容器场景中。
- 检查同一复用组的组件结构是否一致；结构不同的分支使用不同 `reuseId` 或 V2 `reuse`。
- 检查 `aboutToReuse` 是否只做轻量数据绑定，避免复杂计算、同步 I/O 和网络请求。
- 检查复用生命周期中是否重复给自动同步变量赋值。
- 需要跨父组件复用时，检查全局复用池的 `reusePool` 和 `poolAccepts` 是否配置并满足 API version 26.0.0。

## 首次创建峰值

- 首次进入页面时复用池可能为空，原文定义可使用 `preRender` 或帧空闲期预创建降低首次创建峰值。
- 预创建的调度和 `FrameCallback` 行为必须以组件复用文档为准。
- 预创建不能替代懒加载、稳定 key 和正确的数据更新。

## 与循环渲染协同

- `LazyForEach` 负责按需创建，`cachedCount` 负责缓存范围，组件复用负责降低重复创建销毁成本。
- `cachedCount` 不是越大越好，过大可能增加首屏加载、CPU 和内存开销。
- `Repeat` 的复用和虚拟滚动规则转 `harmonyos-ui-rendering-control`。

## 调试边界

- 状态依赖、组件刷新、Inspector、Profiler 和 Trace 证据转 `harmonyos-ui-dev-debug-tuning`。
- `NodeContainer`、`BuilderNode` 和节点级复用转 `harmonyos-custom-ability`。
- 本切片不定义未在原文出现的缓存淘汰算法、命中率指标或性能阈值。
