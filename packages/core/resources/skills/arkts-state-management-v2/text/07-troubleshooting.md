# 状态不刷新与常见问题

## 首要禁止事项

- 不得在 `build()` 或 UI 属性求值过程中修改状态变量。
- 原文定义的典型错误日志为：
  `State variable ... has changed during render! It's illegal to change ... while build ... is on-going.`
- 在简单页面中可能只表现为重复渲染，但在多个状态变量相互依赖时可能形成循环刷新并导致 `appfreeze`。
- 状态监听回调、组件生命周期和外部订阅中修改状态时，必须遵守对应的同步/异步时序。

## 五步定位流程

### 1. 检查依赖是否收集

确认状态变量在组件渲染过程中被读取，并且已经关联到目标 UI 节点。可联动 `harmonyos-ui-dev-debug-tuning` 使用状态管理 hidumper、ArkUI Inspector 或 Profiler。

### 2. 检查赋值前后是否真的变化

打印赋值前后的值，确认不是相同值重新赋值。严格相等判断和监听路径会影响是否触发更新。

### 3. 检查赋值是否可观察

- 类对象深层属性需要 `@ObservedV2` + `@Trace`，或使用文档定义的 `makeObserved`。
- 使用 `UIUtils.getTarget` 取得的原始对象不可触发状态管理刷新。
- 复杂对象、数组、Map、Set、Date 在 V1/V2 中的代理和可观察范围不同，不能混用判断。
- 可使用 `UIUtils.canBeObserved` 获取可观察状态和关联组件信息。

### 4. 检查状态装饰器和数据流

- `@Local`、`@Param`、`@Provider`、`@Consumer` 的初始化和修改规则不同。
- `@Param` 不能直接修改；需要本地可修改时使用 `@Once`，需要修改父级数据时使用 `@Event`。
- 监听目标必须满足 `@Monitor` / `@SyncMonitor` 对状态变量或 `@Trace` 属性的要求。

### 5. 检查目标组件是否执行更新

同步回调中再次修改当前正在刷新的状态，可能使目标组件被加入待刷新列表但没有按预期执行更新。原文给出的处理方向是将状态修改移出当前同步渲染阶段，使用文档允许的异步调度方式，并重新验证更新链路。

## 常见场景

### 回调未解绑导致组件无法释放

外部对象保存捕获组件实例的回调时，应在组件退出阶段解除注册，避免回调闭包长期持有组件实例。具体注册 API 的释放方式以对应系统服务或事件文档为准。

### 通过方法参数修改对象后 UI 不刷新

原文指出，某些 `a.b(this.object)` 调用会把状态代理转换为原始对象，方法内部修改原始对象后不会触发 UI 刷新。遇到该场景应先用 `canBeObserved` 检查传入对象，再按 V2 可观察数据规则修改。

### 计算属性循环求解

`@Computed` getter 中修改参与计算的状态可能触发另一个计算属性，形成循环求解并导致 `appfreeze`。计算属性只负责读取和计算，不应承担状态写入。

### 监听时序不符合预期

- `@Monitor` 在状态变更函数完成后异步回调，并可能只报告最终值。
- `@SyncMonitor` 同步回调，同一事件内的多次修改可能多次触发。
- `addMonitor` 可配置同步监听，但同一监听函数的同步配置首次注册后不能改变。

## 工具边界

- 状态管理原理和装饰器语义留在本技能。
- hidumper、jsdump、Inspector、Profiler 和 Trace 的命令、输出字段及隐私限制转 `harmonyos-ui-dev-debug-tuning`。
- 运行时崩溃、白屏、FaultLogger 或 jscrash 转 `arkts-runtime-fix`。
