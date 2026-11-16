# 自定义组件冻结

## 基本规则

- V1 `@Component` 从 API version 11 起支持 `freezeWhenInactive`。
- V2 `@ComponentV2` 从 API version 12 起支持 `freezeWhenInactive`。
- 冻结组件处于非激活状态时，状态变化不会立即触发关联节点刷新。
- 组件重新变为激活状态时，按 V1/V2 和所在场景执行文档定义的刷新。
- active/inactive 是组件冻结状态概念，不等同于组件可见性，也不等同于 `NavDestination` 的 `onActive` / `onInactive`。

## 文档定义的场景

- 页面路由：非栈顶页面可处于 inactive。
- `TabContent`：当前显示页签之外的内容可处于 inactive。
- `Navigation`：当前显示的 `NavDestination` 与其它目的页面状态不同。
- `Repeat`：非屏上或缓存节点按文档规则处理。
- 组件复用：进入复用池的组件可处于 inactive。
- V1 还定义了 `LazyForEach` 缓存节点的冻结场景；V2 不支持该缓存节点冻结场景。

## 版本和节点边界

- API version 18 起支持多个冻结场景的组合行为，父组件解冻时刷新范围随版本变化。
- V1 `BuilderNode.inheritFreezeOptions` 从 API version 20 起支持。
- V2 `BuilderNode.inheritFreezeOptions` 从 API version 22 起支持。
- `BuilderNode` 节点冻结、父子节点关系和命令式挂载转 `harmonyos-custom-ability`。

## 与 V2 复用的差异

`@ReusableV2` 组件在回收期间自动保持冻结，复用时按文档重置状态；这与组件选项中的 `freezeWhenInactive` 不是同一开关，不能互相替代。

## 使用限制

- 冻结只在文档定义的场景中成立，不能把任意“不可见”组件都当作被冻结。
- 配置冻结后，必须验证状态更新延迟、重新激活后的 UI、监听回调和组件复用生命周期。
- 未定义的冻结淘汰策略、内存收益和设备行为不推断。
