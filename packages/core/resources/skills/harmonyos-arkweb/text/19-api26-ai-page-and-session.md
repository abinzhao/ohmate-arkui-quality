# API26 网页 AI 命令与会话

## 文档依据与边界

本切片仅依据历史文档快照（原文已下线，需按事实来源裁决链复核）中的 `AIPageCommand`、`AIPageInteraction`、`AIPageResult` 和 `Web` 组件 AI 会话配置。

该能力提供 ArkWeb 已定义的网页结构读取、截图、缩放和页面交互 JSON 协议，不提供：

- AI 模型或模型推理接口；
- 通用网页 Agent；
- 未在 API02 定义的 DOM 查询、事件注入或跨域执行能力；
- 对网页权限、业务数据或敏感页面的自动授权。

API26 接口受 Stage 模型约束，使用前必须核对设备和 API version。

## executeAIPageCommand

```typescript
const result: string =
  await controller.executeAIPageCommand(command);
```

`command` 必须是 JSON 对象字符串，且包含大小写敏感的 `method` 字段；`params` 为命令参数对象。

返回规则：

- 返回空字符串：网页不可用、命令无法执行或没有结果；
- 返回非空字符串：JSON 字符串，应用可通过 `JSON.parse` 解析；
- 命令协议错误：对照 API02 定义的 `AIPageResult.CommandResult` 和错误码；
- 不能把非空返回值直接当作业务成功，必须先解析 `code`、`message` 或对应结果字段。

## 页面读取和截图命令

### getFullDom

获取完整 DOM 树。默认返回页面 `url`、`title` 和 `children_nodes`，可通过 `params.wants` 请求额外字段：

- 节点标识：`id`；
- 语义和文本：`tag`、`text`、`title`、`aria-label`、`role`、`aria-description`；
- 几何和可见性：`rect`、`bounds`、`visible`、`isInViewport`；
- 交互状态：`clickable`、`touchable`、`scrollable`、`inputable`、`focusable`、`editable`、`settable`；
- 控件状态：`checked`、`expanded`、`pressed`、`selected`、`required`；
- 链接和输入信息：`url`、`xpath`、`value`、`options`、`value_text`、`autocomplete`、`keyshortcuts`；
- HTML 属性集合：`attributes`。

API02 明确：

- `id` 是 ArkWeb 生成的节点标识，不是 HTML `id` 属性；
- 节点标识可能因页面重载、frame 重建或 DOM 重建变化；
- 会跳过 `script`、`noscript`、`style`、`template` 和 `slot` 子树；
- 可遍历作者 Shadow DOM，不返回用户代理 Shadow DOM；
- 可合并可解析子 frame 节点；
- 字段为空时，部分字段不返回。

### getLiteDom

获取满足规则的扁平节点列表。`params.rules` 支持：

- `tags`：按 HTML 标签筛选；
- `attributes`：按属性存在或属性值包含关系筛选；
- `roles`：按语义角色筛选；
- `clickable`、`scrollable`、`isInViewport`：按交互和可视状态筛选。

筛选规则：

- `isInViewport` 与其他规则叠加；
- `tags`、`attributes`、`roles`、`clickable` 和 `scrollable` 之间按任一规则匹配；
- 未设置筛选条件时返回所有未跳过的元素节点；
- 只返回元素节点，不返回文本节点；
- 返回字段由 `wants` 控制，默认包括 `tag`、`text` 和 `xpath`。

### screenCapture

获取当前网页视口或视口内目标元素的 PNG Base64 数据：

```json
{
  "method": "screenCapture",
  "params": {
    "nodeid": "frameToken|documentToken|12"
  }
}
```

规则：

- `nodeid` 和 `xpath` 互斥，同时传入时以 `nodeid` 为准；
- 均未传入时截取当前网页视口；
- `nodeid` 可从 `getFullDom` 或 `getLiteDom` 获取；
- 支持 iframe 元素截图；
- 不支持跨域获取 iframe 内部元素截图；
- 不支持获取同层渲染 ArkUI 组件截图；
- nodeid token 与当前页面不匹配时返回参数错误；
- 找不到目标元素时返回 `352`。

### getZoomLevel

获取当前网页缩放比例，使用 `GetZoomLevelCommand` 和 `ZoomLevelResult`。命令参数和返回字段以 API02 为准，不自行扩展缩放单位。

## 页面交互命令

API02 定义以下交互方法：

| method | 作用 | 主要定位参数 |
| --- | --- | --- |
| `click` | 点击网页元素 | `xpath` |
| `focus` | 聚焦网页元素 | `xpath` |
| `type` | 向元素输入文本 | `xpath`、`value`、输入类型 |
| `send_keys` | 发送键盘事件 | 键值参数 |
| `scroll` | 页面或元素滚动 | 坐标、距离、方向、持续时间、速度 |
| `select` | 选择下拉选项 | `xpath`、`indexes` 或 `values` |
| `uploadFile` | 向文件控件上传文件 | `xpath`、文件列表 |
| `setZoomLevel` | 设置网页缩放比例 | 缩放级别 |

交互前应先通过 DOM 命令获取当前页面的 XPath 或 nodeid。页面刷新、frame 重建和 DOM 重建后不能继续假设旧 id 有效。

API02 定义的通用错误类别包括：

- `110`：JSON 无效；
- `115`：XPath 字段无效；
- `200-203`：输入命令 XPath、value、输入类型或输入值格式无效；
- `250-254`：select XPath、选项或多选参数无效；
- `300-307`：手势坐标、距离、缩放、持续时间、点击次数或速度无效；
- `350`：元素不可交互；
- `352`：元素不存在；
- `390`：不支持的命令；
- `392`：参数类型无效。

命令重试必须有上限，不应在元素不存在或参数非法时无限重复执行。

## AIPageResult

`CommandResult` 用于描述命令执行结果。应用必须依据 API02 的返回 JSON 解析状态，不得以 Promise resolve 作为唯一成功判断。

## 自定义 AI 会话

`Web.aiSessionOptions(aiSessions)` 从 API26 起支持，用于注册多个自定义 AI 会话。`AISessionEvent` 定义会话的创建、执行和销毁回调：

- `OnCreateAISession(id, params, result)`：创建自定义会话；返回 `true` 表示使用自定义逻辑，跳过系统默认行为；
- `OnExecuteAIAction(id, params, result)`：执行会话操作；
- `OnDestroyAISession(id)`：释放会话资源；
- `OnAISessionCallback(state, content)`：报告创建或执行结果。

`AISessionType` 包括 API02 定义的：

- `SUMMARIZER`
- `WRITER`
- `REWRITER`
- `PROMPT`
- `PROOFREADER`

`AISessionResultType` 包括：

- `SUCCESS`
- `FAILURE`
- `RUNNING`

`params` 和 `content` 为字符串，API02 说明其可承载文本或 JSON。应用应按约定解析，并在宿主 UI 展示会话状态时使用状态管理 V2。

## 安全、权限与状态边界

- 页面来源、用户授权和业务数据敏感性必须在执行命令前由应用自行判断；
- API02 没有定义网页 AI 命令的权限白名单接口，不能编造权限参数；
- 截图和 DOM 结果可能包含网页敏感信息，不应无边界写入日志或持久化；
- `AISessionEvent` 的回调属于外部事件源，不是状态管理装饰器；
- 宿主 UI 的加载、结果、错误和会话状态转 `arkts-state-management-v2`；
- AI 交互反馈、失败、取消、返回和无障碍体验转设计与 UX 校验 skill。

