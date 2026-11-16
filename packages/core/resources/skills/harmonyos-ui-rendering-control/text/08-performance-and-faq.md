# 渲染控制选型与排查

来源：指南02渲染控制概述、Repeat/LazyForEach 常见问题和性能章节。

## 选型

| 场景 | 首选 |
| --- | --- |
| 数据量小、固定短列表 | `ForEach` |
| 旧代码、需要 IDataSource | `LazyForEach` |
| 新增长列表、网格、瀑布流 | `Repeat` + `virtualScroll` |
| 需要 Native C-API 节点 | `ContentSlot`，并联动自定义能力 |

全量加载首次创建更重，但滑动时不需要持续创建节点；懒加载减少首屏和内存压力，但滑动中会产生节点创建和布局成本。最终选择需结合容器尺寸、数据量和资源加载情况。

## 常见问题

- ForEach/Repeat 显示异常：检查 key 唯一性和稳定性。
- LazyForEach 不更新：检查 `DataChangeListener`，不要重新赋值 dataSource。
- Repeat 数据不刷新：检查 V2 可观察数组、`@Trace` 属性和 Builder 是否按引用传递。
- 快速滑动白块：综合检查 `cachedCount`、动态预加载、资源加载和组件复用，不单独无限增大缓存。
- Repeat 复用排查：可使用 DevEco Testing 的 UIViewer 查看节点 ID；该工具不改变渲染语义。

文档未定义的性能阈值、节点回收时序和设备差异不推断。
