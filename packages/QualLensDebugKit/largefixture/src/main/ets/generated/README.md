# 大型验证夹具

本目录由 `pnpm large:generate` 生成，用于 QualLens 大型工程扫描与稳定性验证。

- 默认 1000 个 ArkUI 组件文件。
- 覆盖嵌套、状态粒度、图片解码、ForEach、定时器、动画、渲染序列化、重计算等静态风险。
- 生成文件是验证数据，不是产品代码；不要手工编辑。
- 重新生成：`pnpm large:generate --count 1000 --clean`。
