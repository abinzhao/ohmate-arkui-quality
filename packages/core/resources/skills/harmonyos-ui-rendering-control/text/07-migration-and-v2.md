# LazyForEach 到 Repeat 与 V2 迁移

来源：指南02 Repeat 迁移和 V1/V2 相关章节。

## 迁移步骤

1. 自定义组件切换到 `@ComponentV2`。
2. 将 `IDataSource` 数组迁移为 V2 可观测的 `@Local` 数组。
3. 将 itemGenerator/keyGenerator 迁移为 `.each()` 和 `.key()`。
4. 使用 `.virtualScroll()` 替代 LazyForEach 的懒加载容器组合。
5. 将通知式数据更新迁移为直接修改 V2 数据源。
6. 对象数组使用 `@ObservedV2` + `@Trace`，不要只替换循环组件名称。

## 迁移检查

- key 是否唯一、稳定且与 index 解耦。
- 数组和嵌套对象是否满足 V2 可观察规则。
- 是否仍依赖 `DataChangeListener`。
- 是否误用 V1 装饰器。
- 是否需要把 `@ReusableV2`、缓存池或冻结策略转交组件复用 skill。

官方示例中的 V1 装饰器只作为旧代码识别和兼容依据；项目新增实现遵循 `arkts-state-management-v2`。
