# 组件复用：索引与路由

## 技能定位

本切片集合承接 ArkUI 自定义组件复用、复用池、复用生命周期、组件冻结、预创建和复用排查。

依据：

- 历史文档快照（原文已下线，需按事实来源裁决链复核）
- 历史文档快照（原文已下线，需按事实来源裁决链复核）的自定义组件复用、冻结和组件参数章节
- 原文“自定义组件复用”“自定义组件冻结”“组件复用迁移”章节

## 快速路由

| 关键词 | 切片 |
| --- | --- |
| `@Reusable`、`@ReusableV2`、`reuseId`、`reuse` | [01-reusable-v1-v2.md](./01-reusable-v1-v2.md) |
| `reusePool`、`poolAccepts`、`IReusableInfo`、`preRender` | [02-global-reuse-pool.md](./02-global-reuse-pool.md) |
| `freezeWhenInactive`、active/inactive、`inheritFreezeOptions` | [03-component-freeze.md](./03-component-freeze.md) |
| V1/V2 迁移、`LazyForEach`、`Repeat` | [04-reuse-migration.md](./04-reuse-migration.md) |
| 复用不生效、卡顿、创建峰值 | [05-diagnostics.md](./05-diagnostics.md) |
| API12/API26.0.0 LazyForEach/Repeat 冻结、资源释放、内存优化 | [06-api12-lazy-repeat-memory-boundaries.md](./06-api12-lazy-repeat-memory-boundaries.md) |

## 项目规则

- 新增组件使用状态管理 V2；原文 V1 复用示例只作兼容依据。
- 复用不能替代稳定的 key、数据模型和循环渲染规则。
- 节点级复用和节点挂载必须转 `harmonyos-custom-ability`。
- 具体列表、网格、瀑布流和 Repeat 参数转对应 ArkUI skill。
- 文档未定义的复用淘汰算法、缓存数量、设备差异和性能收益不推断。
