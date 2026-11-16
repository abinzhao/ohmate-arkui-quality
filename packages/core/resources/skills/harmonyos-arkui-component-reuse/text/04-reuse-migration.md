# 组件复用迁移

## V1 到 V2

1. 将父自定义组件从 `@Component` 迁移到 `@ComponentV2`。
2. 将子复用组件从 `@Reusable` 迁移到 `@ReusableV2`。
3. 按 `arkts-state-management-v2` 迁移组件内部状态和外部输入。
4. 移除 V1 `aboutToReuse(params)` 的参数处理，重新检查 V2 自动状态重置后的逻辑。
5. 将 `.reuseId('group')` 改为 `.reuse({ reuseId: () => 'group' })`。
6. 重新核对复用组件的父子组合、版本和 Repeat template 限制。

## 生命周期迁移

- `aboutToRecycle` 的回收职责通常可保留，但必须重新检查是否修改了状态变量。
- V2 复用时状态会按文档自动重置，不应继续复制 V1 在 `aboutToReuse(params)` 中手动恢复初始值的逻辑。
- V2 的 `aboutToReuse()` 可以在复用阶段执行文档允许的额外状态设置，但不能假设存在 V1 参数。

## 冻结迁移

- V1 复用组件可通过 `freezeWhenInactive` 影响复用池中的冻结行为。
- V2 复用组件在回收期间自动冻结，不能简单复制 V1 的冻结配置。
- `BuilderNode` 中间层是否继承冻结策略，按 V1 API version 20、V2 API version 22 的文档边界分别核对。

## LazyForEach 到 Repeat

- 原文建议 V2 复用场景评估 `Repeat` 替代 `LazyForEach`。
- `Repeat` 的状态管理、键值、模板、虚拟滚动和数据更新规则转 `harmonyos-ui-rendering-control`。
- 迁移不能只替换组件名称，还必须迁移数据源通知、深层对象观测和组件复用配置。
