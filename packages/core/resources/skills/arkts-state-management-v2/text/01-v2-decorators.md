# V2 状态装饰器

## 组件状态

### `@Local`

- 只能用于 `@ComponentV2` 自定义组件。
- 表示组件内部状态，必须本地初始化，不能从外部传入初始化值。
- 状态变化会刷新使用该状态的 UI。
- 简单类型可观察赋值变化；对象类型默认只能观察对象整体赋值。
- Array 可观察整体和数组项变化；Array、Set、Map、Date 的文档定义 API 调用可被观察。
- 对象成员的深层变化需要配合 `@ObservedV2` 和 `@Trace`，或使用文档定义的 `makeObserved`。

### `@Param`

- 只能用于 `@ComponentV2` 自定义组件。
- 表示组件外部输入，支持本地初始值或外部传入值。
- 外部传入值存在时，优先使用外部值初始化。
- `@Param` 在组件内部不能直接修改；对象类型的成员属性可按文档规则修改并同步到数据源。
- 无本地初始值时，需要通过 `@Require` 要求外部传入。
- 父组件的 `@Local` 或 `@Param` 数据源变化时，可同步到子组件。

### `@Once`

- 必须与 `@Param` 配合使用，不能单独使用。
- 只在初始化时接收外部数据，后续数据源变化不再同步。
- 与 `@Param` 配合时允许在子组件内部修改该值并触发 UI 刷新。

### `@Event`

- 用于装饰组件对外输出的回调方法。
- 回调参数和返回值由开发者定义。
- 常与 `@Param` 配合，由父组件修改数据源，再将结果同步回子组件。
- `@Event` 只能用于 `@ComponentV2` 自定义组件；装饰非回调变量不产生作用。
- 通过 `@Event` 修改父组件数据后，父组件的实际修改立即生效，但子组件接收同步可能是异步的。

## 跨层级状态

### `@Provider` 与 `@Consumer`

- 只能用于 `@ComponentV2` 自定义组件属性。
- 两者必须本地初始化，不能从外部构造参数初始化。
- `@Provider` 提供数据，后代组件通过相同 key 或 alias 使用 `@Consumer` 获取最近的匹配数据。
- `@Provider` 与 `@Consumer` 的数据类型需要一致，并支持双向同步。
- `@Consumer` 在 API version 20 起可设置默认值；未找到匹配的 `@Provider` 且没有默认值时，仍按文档规则处理异常。
- 该能力不能装饰普通 `class` 属性。

## 深层对象观测

### `@ObservedV2` 与 `@Trace`

- `@ObservedV2` 只能装饰 `class`，不能装饰 `struct` 或自定义组件。
- `@Trace` 只能装饰 `@ObservedV2` 类的成员属性。
- 两者需要配合使用；未被 `@Trace` 标记的属性用于 UI 时，属性变化不会触发 UI 刷新。
- 嵌套类、继承类和对象数组的深层属性需要按文档在对应类和属性上使用 `@ObservedV2` / `@Trace`。
- `@ObservedV2` / `@Trace` 不得与 `@Observed` / `@Track` 或 V1 状态装饰器混用。

### `@Computed`

- 只能装饰 getter，计算属性只读，不能作为双向绑定目标。
- 依赖的状态变量变化时重新计算；同一次状态变化中的重复读取可复用计算结果。
- 简单计算不建议滥用，复杂计算可用于减少重复计算。
- getter 内不得修改参与计算的状态或调用会改变状态的逻辑，否则可能造成循环计算或 `appfreeze`。

### `@Type`

- 用于 `@ObservedV2` 类的属性类型标记，配合 `PersistenceV2` 进行复杂类型序列化和反序列化。
- 持久化类属性必须有初始值。
- 不能用于自定义组件。
- 不支持文档明确排除的 Native 类型、简单类型和带参构造类。

## 相关路由

- `@Monitor`、`@SyncMonitor`：见 [02-observation-and-monitor.md](./02-observation-and-monitor.md)。
- `AppStorageV2`、`PersistenceV2`：见 [03-app-state-and-persistence.md](./03-app-state-and-persistence.md)。
- `@Require`、Builder 和组件生命周期：转 `harmonyos-arkui-component-encapsulation`。
- `@ReusableV2`：转 `harmonyos-arkui-component-reuse`。
