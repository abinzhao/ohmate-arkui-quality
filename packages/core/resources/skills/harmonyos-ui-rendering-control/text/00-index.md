# UI 渲染控制索引

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）及指南01对应章节。

| 能力 | 适用场景 | 切片 |
| --- | --- | --- |
| `if/else` | 条件显示、分支构建 | [01-conditional-rendering.md](./01-conditional-rendering.md) |
| `ForEach` | 短列表、全量加载 | [02-foreach.md](./02-foreach.md) |
| `LazyForEach` | 长列表、网格、瀑布流懒加载 | [03-lazy-foreach.md](./03-lazy-foreach.md) |
| `Repeat` | V2 状态驱动循环、节点复用、虚拟滚动 | [04-repeat.md](./04-repeat.md) |
| Repeat 高级能力 | 精准加载、拖拽、前插保持、List 动画 | [05-repeat-advanced.md](./05-repeat-advanced.md) |
| `ContentSlot` | ArkTS 容器承载 Native C-API 节点 | [06-content-slot-boundary.md](./06-content-slot-boundary.md) |
| 迁移 | LazyForEach → Repeat、V1 → V2 | [07-migration-and-v2.md](./07-migration-and-v2.md) |
| 选型与排查 | key、缓存、白块、UI 不更新 | [08-performance-and-faq.md](./08-performance-and-faq.md) |
| API12 数据操作、Repeat/懒加载版本边界和错误码 | `DataOperation`、`onDatasetChange`、`LazyForEachOptions` | [09-api12-rendering-and-data-operations.md](./09-api12-rendering-and-data-operations.md) |

HDS、滚动容器本体、组件复用池和自定义节点细节转对应专项 skill。
