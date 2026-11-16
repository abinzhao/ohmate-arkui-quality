# 组合控件、列表项与走焦

来源：历史文档快照（原文已下线，需按事实来源裁决链复核）。

## 多维信息与组合控件

- 表示同一对象的信息应聚合为一个自然语义组，对外只暴露一个无障碍焦点。
- 避免父子节点重复表达相同信息，减少冗余操作和重复播报。
- 使用 `accessibilityGroup(true)` 聚合时，先确认子控件是否仍需要独立操作。

## 列表项整体聚焦

`accessibilityGroup(true, options)` 可把列表项的文本和操控组件聚合，并桥接状态或点击：

- `accessibilityPreferred`：优先使用子节点 `accessibilityText` 参与文本拼接。
- `stateControllerRoleType` / `stateControllerId`：指定状态控制子组件。
- `actionControllerRoleType` / `actionControllerId`：指定点击操作的目标子组件；原文说明当前只支持无障碍点击。
- 同时配置角色和 ID 时，优先匹配 ID。

控件 ID 必须在实际作用范围内保持唯一。

## Slider 无障碍步长

- 屏幕朗读模式下，上下扫动可调节已聚焦 Slider。
- `accessibilityActionOptions({ scrollStep })` 的实际步长为 `scrollStep * step`。
- `scrollStep` 仅对 Slider 生效，范围为 `[1, (max - min) / step]`；越界取默认值 1，非整数向下取整。
- 应保证每次调节带来可感知状态变化，避免连续播报同一值。

## 自定义走焦顺序

- API 18 起可使用 `accessibilityNextFocusId` 指定下一焦点。
- 顺序应尽量符合从上到下、从左到右的视觉顺序。
- API 26.0.0 起 `nextFocusParams.isConsiderDescendants` 可控制是否考虑目标元素后代中的可聚焦节点。
- 必须检查节点不可达、循环和目标 ID 不存在等风险。
