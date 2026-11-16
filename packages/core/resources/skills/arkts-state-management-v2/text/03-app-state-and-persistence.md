# AppStorageV2 与 PersistenceV2

## AppStorageV2

`AppStorageV2` 用于在应用级共享 UI 状态。应用 UI 启动时创建单例，数据通过唯一字符串 key 访问，可在同一应用主线程的多个 UIAbility 实例间共享。

### 主要接口

- `connect`：创建或获取指定 key 的存储数据。
- `remove`：删除指定 key；删除不存在的 key 按文档会产生告警。
- `keys`：获取当前 AppStorageV2 中的 key。
- `save`：手动将数据持久化到磁盘，序列化失败时应捕获异常。

### 限制

- 只能配合 UI 在 UI 线程使用，不支持作为 `@Sendable` 数据直接跨线程使用。
- 不支持文档排除的 Native 类型和 `collections.Set`、`collections.Map` 等类型。
- 持久化数据需要满足文档定义的对象和序列化约束，不支持循环引用。
- 单个 key 的数据量约为 8KB，过大可能导致持久化失败。
- 不宜大量持久化数据，否则可能造成页面卡顿。
- `AppStorage` 与 `AppStorageV2` 数据互不共享。

## PersistenceV2

`PersistenceV2` 用于 UI 状态持久化。与 V1 的 `PersistentStorage` 不同，V2 持久化能力可以独立使用，不应因此把业务数据直接放入 UI 状态。

- `@ObservedV2` 对象需要按文档使用 `@Trace` 标记需要自动持久化的属性。
- 复杂属性序列化需要配合 `@Type`，并且持久化类属性必须提供初值。
- 只有被观测的变化会触发自动持久化；需要手动落盘时使用文档定义的保存接口。
- 数据结构、序列化类型、循环引用和大小限制必须以本切片与 API 文档为准。

## 存储边界

| 数据类型 | 使用技能 |
| --- | --- |
| 页面或应用级 UI 状态 | 本技能 |
| 轻量用户设置、Key-Value 配置 | `harmonyos-preferences-persistence` |
| 结构化业务数据、事务、ResultSet、分布式数据 | `harmonyos-arkdata` |
| 云函数、云数据库、云存储 | `harmonyos-cloud-development` |

不得使用 `AppStorageV2` 或 `PersistenceV2` 替代业务数据持久化方案。
