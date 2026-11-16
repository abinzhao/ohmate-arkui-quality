# `@Reusable` 与 `@ReusableV2`

## V1 `@Reusable`

- 从 API version 10 起支持。
- 只能装饰 `@Component` 自定义组件，不能与 `@Builder` 或 `@ComponentV2` 搭配。
- 组件从组件树移除后进入父自定义组件的缓存池，后续相同类型节点可复用。
- `aboutToRecycle` 用于回收阶段，`aboutToReuse(params)` 用于复用阶段的数据绑定。
- 复用前后应保持组件结构一致；结构不同的分支使用不同 `reuseId`。
- 可复用组件的回收和复用生命周期会递归作用于子组件。
- `aboutToReuse` 只适合轻量数据绑定和状态更新，不应执行复杂计算、同步 I/O 或网络请求。

## V2 `@ReusableV2`

- 从 API version 18 起支持。
- 只能装饰 `@ComponentV2` 自定义组件，并只能作为 V2 自定义组件的子组件使用。
- 复用生命周期仍包括 `aboutToRecycle` 和 `aboutToReuse`，但 `aboutToReuse` 不接收 V1 的参数。
- 复用阶段会按文档规则重置组件内状态、重新计算相关 `@Computed` 和监听关系。
- 复用期间组件处于冻结状态；该行为与显式 `freezeWhenInactive` 的延迟刷新规则不同。
- 回收和复用阶段会递归调用子组件对应生命周期，即使子组件没有标记可复用。
- 不建议嵌套滥用 `@ReusableV2`，否则可能降低复用效率并增加内存开销。

## 复用组

- V1 组件使用 `.reuseId('group')`。
- V2 组件使用 `.reuse({ reuseId: () => 'group' })`。
- 未设置时，默认使用组件名作为复用组。
- 结构不同的组件不得共用同一复用组。

## 状态边界

- 复用组件的状态字段和外部输入必须按对应 V1/V2 状态规则处理。
- V2 组件使用 `@Local`、`@Param`、`@Once`、`@Event` 等 V2 能力；状态语义转 `arkts-state-management-v2`。
- V1 和 V2 复用组件的父子组合存在版本与编译/运行时限制，不能只根据名称推断兼容关系。
