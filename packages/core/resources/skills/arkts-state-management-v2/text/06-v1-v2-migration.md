# V1/V2 迁移与混用

## 总体策略

- 新开发应用优先使用状态管理 V2。
- 已有 V1 应用如果功能和性能满足需求，不要求无条件立即迁移。
- 大型 V1 应用应按组件、状态模型和页面逐步迁移，并在每一批迁移后验证编译、运行和 UI 刷新。
- 项目不在新的 V2 架构中主动引入 V1 装饰器。

## 常用迁移对应

| V1 | V2 | 迁移关注点 |
| --- | --- | --- |
| `@Component` | `@ComponentV2` | 组件装饰器与状态装饰器必须匹配 |
| `@State` | `@Local` 或 `@Param` + `@Once` | 是否允许外部初始化 |
| `@Prop` | `@Param` | V1 的深拷贝与 V2 的引用语义不同 |
| `@Link` | `@Param` + `@Event` | V2 由输入和输出显式组成 |
| `@Observed` | `@ObservedV2` | V2 还需要在属性上使用 `@Trace` |
| `@ObjectLink` | `@Param` 或 `@ObservedV2` + `@Trace` | 根据组件输入和深层观测场景选择 |
| `@Track` | `@Trace` | 标记需要精确观测的类属性 |
| `@Provide` / `@Consume` | `@Provider` / `@Consumer` | key、默认值和初始化规则不同 |
| `@Watch` | `@Monitor` 或 `@SyncMonitor` | 按异步/同步监听需求选择 |
| 无计算属性能力 | `@Computed` | 仅用于文档定义的计算属性场景 |
| `AppStorage` | `AppStorageV2` | UI 状态 API 不互通 |
| `PersistentStorage` | `PersistenceV2` | V2 持久化能力边界不同 |

## 组件复用迁移

- `@Reusable` + `@Component` 迁移为 `@ReusableV2` + `@ComponentV2`。
- V2 的 `aboutToReuse` 不再接收 V1 的复用参数，复用时会按文档规则重置组件状态。
- V1 使用 `reuseId`，V2 使用 `reuse({ reuseId: () => '...' })`。
- `@ReusableV2` 的详细复用池、冻结和生命周期规则转 `harmonyos-arkui-component-reuse`。

## 循环渲染迁移

- 原文建议 V2 场景使用 `Repeat` 替代 `ForEach` / `LazyForEach`，具体 API 和滚动容器限制转 `harmonyos-ui-rendering-control`。
- V1 的 `@Observed` + `@ObjectLink` 深层观测迁移为 `@ObservedV2` + `@Trace`。
- `LazyForEach` 的手动数据源通知迁移为 V2 状态数据的直接修改时，必须重新核对 `Repeat` 的数据和键值规则。

## API version 19 前后的混用边界

### API version 19 之前

- V1 组件不能使用 V2 装饰器，V2 组件也不能使用 V1 装饰器。
- V1 组件与 V2 组件无变量传递时，部分组件组合可以成立；有变量传递时限制更严格。
- V1 状态变量传给 V2 时，原文限制为简单类型；复杂 class、Array、Map、Set、Date 等场景不能直接套用。
- V2 状态变量传给 V1 时，也存在装饰器、内置类型和 Function 类型限制。

### API version 19 及之后

- 文档放宽了部分 V1/V2 混用限制，并提供 `UIUtils.makeV1Observed` 和 `UIUtils.enableV2Compatibility` 作为迁移辅助能力。
- `makeV1Observed` 用于把文档定义的普通对象或内置类型转换为 V1 可观察数据；不支持的类型和双重代理场景必须按文档处理。
- `enableV2Compatibility` 用于将满足条件的 V1 可观察数据传入 `@ComponentV2`，不应把它当作新 V2 数据模型的默认方案。
- `@ObservedV2` / `@Trace` 仍不能与 V1 状态装饰器任意混用；混用时必须按具体版本和数据方向核对编译、运行时和刷新行为。

## 其他迁移边界

- API version 23 起，ArkTS 卡片支持状态管理 V2，具体卡片限制另行核对。
- `animateTo` 迁移需要关注 V2 异步标脏和动效首帧之间的时序，必要时转 [04-helper-apis.md](./04-helper-apis.md) 使用同步刷新接口。
- V1/V2 混用只为迁移过渡服务，不应作为新页面、组件和状态模型的架构方案。
