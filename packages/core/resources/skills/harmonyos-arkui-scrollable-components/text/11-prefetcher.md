# LazyForEach 数据预取（Prefetcher，API01）

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）的 `@ohos.arkui.Prefetcher`。

## 定位

`BasicPrefetcher`、`IPrefetcher` 和 `IDataSourcePrefetching` 是标准 ArkUI 的数据预取能力，配合 `LazyForEach` 与 `List`、`Grid`、`WaterFlow`、`Swiper` 的可见区域变化预取数据项。

它不同于 `@hadss/scroll_components` 的 Prefetcher：本切片只维护 `@kit.ArkUI` 的标准接口。

## 接口关系

| 类型 | 职责 |
| --- | --- |
| `IPrefetcher` | 接收数据源和当前可见索引范围。 |
| `BasicPrefetcher` | `IPrefetcher` 的基础实现，依据可见区域和预取耗时决定预取或取消。 |
| `IDataSourcePrefetching` | 在 `IDataSource` 基础上提供 `prefetch` 与可选 `cancel`。 |

### IDataSourcePrefetching

- `prefetch(index): Promise<void> | void`：预取指定索引项，可同步或异步。
- `cancel?(index): Promise<void> | void`：可选。算法判断屏幕外项可取消时调用；适用于取消仍在执行的预取请求。
- `index` 的有效范围为 `0` 至 `totalCount() - 1`。

### IPrefetcher 与 BasicPrefetcher

- `setDataSource(dataSource)`：绑定实现预取接口的数据源。
- `visibleAreaChanged(minVisible, maxVisible)`：传入当前可见区域首、尾索引，触发预取策略。
- `BasicPrefetcher(dataSource?)` 可在构造阶段绑定，也可稍后调用 `setDataSource`。
- `BasicPrefetcher` 不支持 JSON 序列化。

## 使用限制

- 本模块从 API version 12 起支持，且仅支持 Stage 模型。
- 不支持在 DevEco Studio 预览器中使用。
- `visibleAreaChanged` 的索引超出数据集范围会导致计算错误。
- 预取实现只应处理数据准备或取消，不在其中直接承担组件复用、列表分页业务或网络框架细节。
- 高频滚动时应让 `prefetch` / `cancel` 可及时返回；耗时与取消策略由实际数据源实现决定，文档没有定义统一并发数、缓存数量或网络策略。

## 组合与边界

1. 数据源实现 `IDataSourcePrefetching`，保留 `IDataSource` 的数据变更通知职责。
2. 创建 `BasicPrefetcher` 并绑定该数据源。
3. 在 List、Grid、WaterFlow 或 Swiper 的可见索引回调中调用 `visibleAreaChanged(start, end)`。
4. 需要 `LazyForEach`、`Repeat` 或 IDataSource 的语言语义时，联动 `harmonyos-ui-rendering-control`。
5. 需要复用池、预创建或 `@hadss/scroll_components` 的方案库能力时，转 `harmonyos-scrollcomponents-skill`。
