# `@Monitor` 与 `@SyncMonitor`

## `@Monitor`

- 从 API version 12 起支持。
- 可用于 `@ComponentV2` 自定义组件，也可在 `@ObservedV2` 类中与 `@Trace` 配合使用。
- 监听目标必须是 `@Local`、`@Param`、`@Provider`、`@Consumer` 或 `@Computed` 状态，类属性则必须被 `@Trace` 标记。
- 支持同时监听多个路径，回调参数为 `IMonitor`，可读取变化前后的值。
- 同一事件中多次修改同一属性时，以初始值和最终值判断，回调通常只执行一次。
- 回调在状态变更函数完成后异步执行。
- 支持嵌套类、多维数组和对象数组的指定路径监听，但对应对象和属性必须满足 V2 观测条件。
- 监听整个数组时，数组项变化不会按数组整体路径触发；内置类型 API 调用不属于未配置通配符时的监听范围。

从 API version 26.0.0 起，`@Monitor` 可通过配置项启用通配符能力。通配符路径必须遵循文档定义的路径规则，不能自行推断其它通配写法。

## `@SyncMonitor`

- 从 API version 23 起支持。
- 可用于 `@ComponentV2` 自定义组件和 `@ObservedV2` 类。
- 监听目标和 `@Monitor` 相同：组件状态需要使用 V2 状态装饰器，类属性需要使用 `@Trace`。
- 支持多个监听路径、深层路径、数组项、对象数组和嵌套类路径。
- 回调同步执行；同一事件内多次修改同一属性时，每次属性变化都可能触发回调。
- 支持监听 Array、Map、Set、Date 的文档定义 API 变化。
- 路径末尾支持通配符 `*`，通配符不能位于路径开头或中间。
- 使用通配符时，`IMonitor` 的 `before` 和 `now` 按文档规则可能为 `undefined`。

## 两者对比

| 维度 | `@Monitor` | `@SyncMonitor` |
| --- | --- | --- |
| 监听时机 | 异步 | 同步 |
| 一次事件多次修改 | 以初始值和最终值判断，通常回调一次 | 每次修改立即回调 |
| 变化前值 | 支持 | 支持 |
| 通配符 | API version 26.0.0 起通过配置项支持 | API version 23 起支持路径末尾通配符 |
| 使用位置 | `@ComponentV2`、`@ObservedV2` | `@ComponentV2`、`@ObservedV2` |
| V1 对应能力 | `@Watch` 的 V2 迁移目标 | 可用通配符模拟部分 `@Watch` 的模糊监听 |

## 使用边界

- 监听未被状态装饰器或 `@Trace` 标记的属性，不会得到预期监听结果。
- `@Monitor` 和 `@SyncMonitor` 不定义业务数据持久化能力。
- 监听函数中不要反向修改会触发当前监听的状态，避免循环更新。
- 需要动态注册或取消监听时，使用 [04-helper-apis.md](./04-helper-apis.md) 中的 `addMonitor` / `clearMonitor`。

