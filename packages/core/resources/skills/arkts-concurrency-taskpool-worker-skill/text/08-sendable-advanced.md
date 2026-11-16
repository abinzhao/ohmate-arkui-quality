# Sendable 高级规则与共享数据

来源：现有并发切片，以及历史文档快照（原文已下线，需按事实来源裁决链复核）的 `@arkts.lang`、`@arkts.utils` 和 `@arkts.collections` 章节。

- `@Sendable` 仅支持 Stage `.ets` 中的 class 与普通/async function；Sendable class 只能继承 Sendable class。
- 成员只能使用 Sendable 支持类型；禁止闭包、`#` 私有字段、计算属性名、类型别名、未初始化断言、对象/数组字面量伪装为 Sendable，以及非 Sendable 强转。
- Sendable 对象布局固定，不能增删属性或改变属性类型；共享读写需要异步锁，或冻结为只读。
- `AsyncLock` 和 `ConditionVariable` 是异步并发控制能力；`ASON.parse` 默认生成布局不可变的 Sendable 对象。
- `ArkTSUtils.isSendable` 可用于判断对象是否为 Sendable；具体类型和参数以 API 切片为准。
- `collections.Array/Map/Set`、TypedArray 等共享容器要求元素满足文档的可传递约束，具体容器 API 转 `arkts-collections-skill`。
- `ArkTSUtils.locks.AsyncLock` 和 `ConditionVariable` 只提供异步等待语义，不能替换为阻塞锁。
- `ArkTSUtils.ASON.parse/stringify` 与 `SendableLruCache` 的 API 事实以当前 API 文档切片为准。
- 共享模块、Native Sendable 与 `makeObserved` 的具体边界分别联动 `arkts-module-system-skill`、`harmonyos-native-module-integration-skill` 和 `arkts-state-management-v2`。
