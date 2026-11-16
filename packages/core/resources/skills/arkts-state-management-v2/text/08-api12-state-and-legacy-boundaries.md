# API12 状态存储、装饰器与错误边界

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 状态存储与环境注入：原文第 4-1955 行
- V1/V2 装饰器：原文第 3452-5009 行
- 状态管理错误码：原文第 12177-12489 行

本切片只承接 API12 聚合文档中的状态管理事实。`Environment` 旧式环境注入与 `@Env`、`WithEnv` 现代环境变量 API 分开处理：前者保留在本切片的历史状态边界中，后者转 `harmonyos-arkui-environment-variables`。

## AppStorage、LocalStorage 与引用对象

API version 12 对 `AppStorage` 和 `LocalStorage` 明确增加以下类型能力：

- 支持 `Map`、`Set`、`Date`。
- 支持 `null`、`undefined` 和联合类型。
- `ref`、`setAndRef` 返回 `AbstractProperty<T>`，用于读取、修改和查询属性名。
- `AbstractProperty<T>` 不需要手动释放。
- `SubscribedAbstractProperty<T>` 表示单向或双向同步对象，使用结束后必须调用 `aboutToBeDeleted()` 解除同步并使实例失效。
- `delete` 与 `clear` 只有在目标属性不存在订阅者时才会成功。

API12 推荐使用小写命名的新接口：

| 旧接口 | 文档结论 | 推荐接口 |
| --- | --- | --- |
| `Link`、`SetAndLink` | API10 起废弃 | `link`、`setAndLink` |
| `Prop`、`SetAndProp` | API10 起废弃 | `prop`、`setAndProp` |
| `Has`、`Get`、`Set`、`SetOrCreate` | API10 起废弃 | `has`、`get`、`set`、`setOrCreate` |
| `Delete`、`Keys`、`Size` | API10 起废弃 | `delete`、`keys`、`size` |
| `staticClear` | API9 起废弃 | `clear` |
| `Clear` | API10 起废弃 | `clear` |
| `IsMutable` | API10 起废弃，无替代接口 | 不新增使用 |
| `getShared` / `GetShared` | 文档分别标注废弃 | Stage 下优先使用 `UIContext.getSharedLocalStorage` |

`LocalStorage` 的共享实例获取属于 UIContext 作用域问题，完整获取时机和多实例规则转 `harmonyos-ui-system-scenarios`。

## PersistentStorage 与历史接口

- API version 12 起，`PersistentStorage` 支持 `null` 和 `undefined`。
- `persistProp`、`deleteProp`、`persistProps`、`keys` 是推荐的小写接口。
- `PersistProp`、`DeleteProp`、`PersistProps`、`Keys` 从 API10 起废弃。
- 持久化属性的初始化顺序必须遵循文档：先查询持久化文件，再查询 AppStorage，最后才使用默认值创建。
- 如果 AppStorage 已存在同名属性，其内存值会覆盖持久化文件中的值；持久化初始化通常应在访问 AppStorage 前完成。

本切片只处理 UI 状态持久化。业务数据持久化仍转 Preferences、ArkData 或其它对应数据 Skill。

## V1/V2 装饰器边界

原文中的以下 V1 装饰器只用于旧代码识别和迁移：

`@State`、`@Prop`、`@Link`、`@Provide`、`@Consume`、`@StorageLink`、`@StorageProp`、`@LocalStorageLink`、`@LocalStorageProp`、`@Observed`、`@ObjectLink`、`@Track`、`@Watch`。

新增自定义 ArkTS UI 必须使用 V2：

`@Local`、`@Param`、`@Once`、`@Event`、`@Provider`、`@Consumer`、`@ObservedV2`、`@Trace`、`@Computed`、`@Monitor`、`@SyncMonitor`、`@Type`。

关键版本事实：

- V2 组件状态装饰器在 API12 起支持。
- `@SyncMonitor` 从 API23 起支持。
- `@Monitor` 从 API26.0.0 起支持配置通配符能力。
- `@Consume` 从 API20 起支持默认值和跨 BuilderNode 配对。
- `@Type` 用于复杂类属性序列化时保留原始类型信息。
- `@Once` 必须与 `@Param` 配合使用。
- `@Computed` 只能用于 getter，不能与 `!!` 同时使用。

## 状态错误码路由

以下错误码只在对应状态管理上下文中解释：

| 错误码 | 主题 |
| --- | --- |
| `130000`-`130002` | `addMonitor` / `clearMonitor` 目标、路径和回调非法 |
| `140001` | 在 `@Computed` 中调用 `applySync`、`flushUpdates` 或 `flushUIUpdates` |
| `140002` | 在 `@Monitor` 中调用 `flushUpdates` 或 `flushUIUpdates` |
| `140103`-`140108` | AppStorageV2/PersistenceV2 类型、默认值、key、加密级别和 `@Type` |
| `140109` | `@Builder` 内修改入参属性 |
| `140110` | 使用包含 `@Track` 类中未被 `@Track` 标记的属性 |
| `140112`、`140114` | `@Consume` 找不到 `@Provide`、`@Provide` key 重复 |
| `140115`、`140116` | V1 状态变量类型或 V2 持久化 key 非法 |

错误码只能作为定位入口，具体 API 参数、版本和实现方式仍以本技能其它状态切片为准。

## 项目使用限制

- 不把 V1 装饰器示例转换成新增代码。
- 不把 AppStorage/LocalStorage 当作业务数据库。
- 不把 `AbstractProperty` 与 `SubscribedAbstractProperty` 的生命周期混用。
- 不在 `@Computed`、`@Monitor` 或 `@SyncMonitor` 回调中添加文档未定义的刷新机制。
- 文档未定义的状态类型、序列化行为、跨线程行为和性能结论不实现。
