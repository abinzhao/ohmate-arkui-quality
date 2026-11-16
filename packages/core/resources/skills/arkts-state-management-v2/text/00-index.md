# 状态管理 V2：索引与路由

## 技能定位

本切片集合承接 ArkUI 声明式状态管理的 V2 API、状态同步、状态监听、UI 状态存储、V1/V2 迁移和状态不刷新排查。

详细事实来源于：

- 历史文档快照（原文已下线，需按事实来源裁决链复核）
- 历史文档快照（原文已下线，需按事实来源裁决链复核）中自定义组件和系统预置 V2 组件章节
- 原文中的“学习UI范式状态管理”“状态管理（V1）”“状态管理（V2）”“状态管理V1-V2迁移指导”“状态管理常见问题”章节

## 项目强制规则

- 新增自定义 ArkTS UI 使用 `@ComponentV2` 和状态管理 V2。
- 新代码禁止新增 `@State`、`@Prop`、`@Link`、`@Provide`、`@Consume`、`@Watch`、`@Observed`、`@ObjectLink`、`@Track` 等 V1 装饰器方案。
- V1 内容只用于识别旧代码、迁移和兼容排查。
- `AppStorageV2`、`PersistenceV2` 只承接 UI 状态共享和 UI 状态持久化，不替代 Preferences、ArkData 或业务数据存储。

## 快速路由

| 需求关键词 | 主切片 |
| --- | --- |
| `@Local`、`@Param`、`@Once`、`@Event` | [01-v2-decorators.md](./01-v2-decorators.md) |
| `@ObservedV2`、`@Trace`、`@Monitor`、`@SyncMonitor` | [02-observation-and-monitor.md](./02-observation-and-monitor.md) |
| `AppStorageV2`、`PersistenceV2`、`@Type` | [03-app-state-and-persistence.md](./03-app-state-and-persistence.md) |
| `UIUtils.getTarget`、`makeObserved`、`canBeObserved` | [04-helper-apis.md](./04-helper-apis.md) |
| `addMonitor`、`clearMonitor`、`applySync`、`flushUpdates` | [04-helper-apis.md](./04-helper-apis.md) |
| `$$`、`!!`、双向绑定 | [05-binding-syntax.md](./05-binding-syntax.md) |
| V1/V2 迁移、混用、API version 19 | [06-v1-v2-migration.md](./06-v1-v2-migration.md) |
| UI 不刷新、状态代理、build 中修改状态 | [07-troubleshooting.md](./07-troubleshooting.md) |
| API12 AppStorage/LocalStorage/PersistentStorage、V1/V2 增量和错误码 | [08-api12-state-and-legacy-boundaries.md](./08-api12-state-and-legacy-boundaries.md) |
| `@Env`、`@CustomEnv`、`WithEnv`、SystemProperties、CustomEnvKey | `harmonyos-arkui-environment-variables` |

## 相邻技能边界

- 组件复用、复用池和组件冻结：`harmonyos-arkui-component-reuse`。
- 条件渲染、ForEach、LazyForEach、Repeat：`harmonyos-ui-rendering-control`。
- Builder、样式扩展、自定义布局、生命周期和 `@Require`：`harmonyos-arkui-component-encapsulation`。
- 状态 hidumper、Inspector、Profiler 和 Trace 工具：`harmonyos-ui-dev-debug-tuning`。
- 系统/自定义环境变量的 key、类型、查找、WithEnv 注入和窗口切换：转 `harmonyos-arkui-environment-variables`。
- HDS 组件、导航和页面体验：`harmonyos-ui-design-kit`、`harmonyos-general-design-assistant`、`harmonyos-ux-standard-validator`。
- API11 系统预置 V2 组件的参数、版本和设备差异：`harmonyos-system-preset-components`；本技能只解释其 V2 状态语义。

超出这些切片定义的 API、版本、设备行为和错误码，不在本技能中推断或实现。
