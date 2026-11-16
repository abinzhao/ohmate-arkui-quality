# `Repeat` 循环、虚拟滚动与复用

来源：指南02第3333-3694行及相关高级能力章节。

- Repeat 从 API version 12 起支持，建议优先于 LazyForEach。
- Repeat 直接监听数组状态变化，不要求实现 `IDataSource`。
- 懒加载模式必须与状态管理 V2 配合，支持 `List`、`ListItemGroup`、`Grid`、`Swiper`、`WaterFlow`。
- 一个滚动容器内只能包含一个 Repeat；每次迭代只创建一个根组件。
- `.each()` 用于单一子组件类型；`.templateId()` + `.template()` 用于多模板。`template()` 只在懒加载模式使用。
- `.key()` 必须对相同数据返回一致且唯一的 key；不建议依赖 index。
- `.virtualScroll()` 开启懒加载；省略时为全量加载，适合短列表。
- Repeat 默认启用节点复用；API version 18 起可通过 `reusable` 控制懒加载模式的复用。
- Repeat 的复用不触发子组件 `aboutToRecycle` 和 `aboutToReuse`。
- Repeat 懒加载模式不支持 V1 状态管理；V1 事实只用于兼容识别。

Repeat 与滚动组件、组件复用和状态管理的交叉边界以对应 skill 为准。
