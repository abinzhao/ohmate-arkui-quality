# 状态管理辅助接口

所有接口均通过 `UIUtils` 使用，导入路径和签名以当前 HarmonyOS API 文档为准。

## `getTarget`

- 从 API version 12 起支持。
- 获取状态管理框架代理前的原始对象。
- 仅支持对象类型入参。
- 修改返回的原始对象不会触发状态管理观察，也不会触发 UI 刷新。
- V2 中 `@ObservedV2` 类实例本身不被代理；`@Local`、`@Trace` 等对 Array、Map、Set、Date 的代理仍可通过该接口获取原始对象。
- 调试 NAPI 或类型判断问题时可使用，但不能把返回值当作可观察状态继续修改。

## `makeObserved`

- 从 API version 12 起支持。
- 将普通对象包装成可观察对象，适用于无法修改三方 class、匿名对象、`JSON.parse` 返回对象或需要把不可变 class 接入 UI 观察的场景。
- 仅支持非空对象；`undefined`、`null` 按文档返回自身，非对象类型会被编译拦截。
- 不应对 `@Observed`、`@ObservedV2` 实例或已经被 `makeObserved` 包装的数据重复包装。
- 支持文档列出的普通 class、Array、Map、Set、Date、collections 容器、JSON 对象和 `@Sendable` class。
- 可观察的内置类型 API 仅限文档列出的 API；不能扩展为所有方法都可观察。
- `makeObserved` 返回的可观察数据不能直接传给子线程；跨线程时传递不可观察的 Sendable 数据，回到 UI 线程后再按文档重新包装。
- 不得与 V1 状态装饰器直接混用；与 `@State`、`@Prop` 等组合可能产生运行时异常。

## `canBeObserved`

- 从 API version 23 起支持。
- 用于判断对象是否可被观察，并获取其关联的装饰器和 UI 组件信息。
- 仅支持非空对象类型；非对象类型编译报错，`undefined` 和 `null` 返回 `isObserved: false`。
- 结果中的 `reason` 只能按文档定义解释，例如 `@ObservedV2` + `@Trace`、`makeObserved` 或 V1/V2 兼容包装。
- `isObserved: true` 不代表一定会刷新 UI；如果对象没有被 UI 使用，或没有收集到依赖，仍可能不刷新。

## `addMonitor` 与 `clearMonitor`

- 从 API version 20 起支持。
- 只支持 `@ComponentV2` 或 `@ObservedV2` 实例，并要求目标对象存在 `@Trace` 观测属性；非法目标按文档返回运行时错误码 `130000`。
- 监听路径必须是字符串或字符串数组；非法路径按文档返回错误码 `130001`。
- `addMonitor` 的回调必须是已命名的方法，不能传匿名函数或非法类型；非法回调按文档返回错误码 `130002`。
- `clearMonitor` 只能取消 `addMonitor` 添加的监听，不能取消 `@Monitor` 装饰器监听。
- 可按路径删除指定回调，也可删除该路径的全部动态监听。
- 同名监听函数重复添加、删除未注册的监听或删除不存在的监听，按文档会产生告警。
- 可通过 `isSynchronous` 配置同步监听；该配置对同一监听函数首次注册后不能改变。
- `addMonitor` 支持动态监听和动态取消，具体路径、通配符及内置类型行为以 API version 26.0.0 的文档规则为准。

## 同步刷新接口

从 API version 22 起支持：

| 接口 | 刷新范围 | 是否执行 `@Computed` | 是否执行 `@Monitor` |
| --- | --- | --- | --- |
| `applySync` | 只同步闭包内的状态修改 | 是 | 是 |
| `flushUpdates` | 同步调用前所有待处理修改 | 是 | 是 |
| `flushUIUpdates` | 同步调用前所有待处理 UI 节点 | 否 | 否 |

适用场景：

- V2 状态更新通过 Promise 微任务延迟标脏，而 `animateTo` 或共享元素转场需要先获得同步首帧时，可按文档选择同步刷新接口。
- `applySync` 内嵌套调用 `applySync` 会被跳过。
- `applySync` 内调用 `flushUpdates` 或 `flushUIUpdates` 不生效。
- 不得在 `@Computed` getter 中调用这些接口，文档定义错误码为 `140001`。
- 不得在 `@Monitor` 回调中调用 `flushUpdates` 或 `flushUIUpdates`，文档定义错误码为 `140002`。
