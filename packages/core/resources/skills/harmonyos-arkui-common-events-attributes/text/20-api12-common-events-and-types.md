# API12 公共事件、输入与通用类型

## 文档依据

- 主要来源：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 公共类型和枚举：原文第 5673-9910 行
- `UICommonEvent`：原文第 9911-10149 行
- 交互事件错误码：原文第 11208-11346 行

## UICommonEvent

`UICommonEvent` 从 API12 起支持，仅 Stage 模型，用于集中设置或清理组件基础事件回调。回调参数传入 `undefined` 时，重置对应事件。

文档定义的设置接口包括：

- `setOnClick`
- `setOnTouch`
- `setOnAppear`
- `setOnDisappear`
- `setOnKeyEvent`
- `setOnFocus`
- `setOnBlur`
- `setOnHover`
- `setOnMouse`
- `setOnSizeChange`
- `setOnVisibleAreaApproximateChange`

`setOnVisibleAreaApproximateChange` 与逐帧计算的 `onVisibleAreaChange` 不等价：前者通过 `VisibleAreaEventOptions.expectedUpdateInterval` 降低可见区域计算频率，实际阈值还会默认包含 0。

## API12 公共回调类型

- `VoidCallback = () => void`
- `Callback<T, V = void> = (data: T) => V`
- `HoverCallback = (isHover: boolean, event: HoverEvent) => void`

回调的具体事件对象、组件支持范围和生命周期由对应事件切片承接，不从公共类型定义推导额外行为。

## 输入与命中测试增量

API12 文档中列出的通用输入和交互类型按以下边界处理：

- `HitTestMode`：定义自身、子节点、兄弟节点和祖先节点的触摸测试及阻塞关系；`BLOCK_HIERARCHY`、`BLOCK_DESCENDANTS` 的 Stage 和版本限制必须按原文逐项核对。
- `InputEventSubTypeMask`：API26.0.0 起支持，用于标识鼠标、触摸和物理键盘的输入子类型。
- `InputEventInterceptAction`：API26.0.0 起支持，只有 `CONTINUE` 和 `BLOCK` 两种文档定义的事件传递动作。
- `RawInputEventType`：API26.0.0 起支持，当前文档定义 `TOUCH` 和 `MOUSE`。
- `GestureCollectIntervention`：API26.0.0 起支持，属于手势和事件收集过程的优先级干预；普通手势实现仍读取 `15`-`17` 切片。
- `ResponseRegionSupportedTool`：API22 起支持，定义触摸热区适用的输入工具类型。

智慧手势原始意图、智慧手势动作和智慧手势控制器转 `harmonyos-arkui-smart-gesture`，本切片只承接通用输入枚举和路由边界。

## 公共布局与交互类型归属

以下类型虽然出现在 API12 公共定义章节，但不在本技能中展开：

- `LocalizedPadding`、`LocalizedMargin`、`LocalizedEdges`、`DirectionalEdges`、`Bias`、响应式填充 → `harmonyos-arkui-layout-containers`
- `ScrollSource`、`NestedScrollMode`、`ScrollBarMargin` → `harmonyos-arkui-scrollable-components`
- `AccessibilityActionOptions`、`AccessibilityCustomAction`、无障碍焦点参数 → `harmonyos-accessibility-aging`
- `XComponentType`、节点相关类型 → `harmonyos-custom-ability`
- `TextAlign`、`TextOverflow`、`TextSelectableMode`、`LineBreakStrategy` → `harmonyos-text-skill`
- `ImageFit`、`ImageRepeat`、`ImageSize` → `harmonyos-image-skill`；Video 使用时联动 `harmonyos-video-skill`

## 已停止维护的组件与接口

API12 文档明确列出的停止维护对象包括：

`GridContainer`、`Panel`、`NavRouter`、`Navigator`、点击控制、栅格设置、`Stepper`、`StepperItem`。

新增代码不得因为原文仍列出这些名称而继续采用；如果需要迁移，必须转对应导航、布局或组件专项 Skill。

## 交互错误码

| 错误码 | 含义 |
| --- | --- |
| `100017` | 组件不支持阻止默认事件 |
| `106102` | 组件不支持当前属性或事件 |
| `180001` | 当前组件不是滚动类容器 |
| `180002` | 事件数据存储区大小不足 |
| `180003` | 传入的事件指针不是克隆事件指针 |
| `180004` | 克隆事件分发时组件状态异常 |
| `180005` | 克隆事件未命中可响应组件 |
| `180102` | 不支持传入的手势识别器类型 |

错误码必须结合具体 API 所属模块解释，不得作为所有组件的通用失败原因。

## 使用限制

- API12 聚合文档包含 API26.0.0 输入增量，不能按文件名将所有能力视为 API12 可用。
- 事件回调和可见性监听不得执行文档未定义的耗时、线程或异步策略。
- 文档只提供通用事件设置入口时，不扩展为组件专有生命周期或系统级输入服务。
- 文档未定义的事件类型、默认值、设备行为和性能结论不实现。
