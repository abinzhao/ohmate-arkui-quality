# ArkWeb 同层渲染与原生组件

## 能力定义

同层渲染把 Web 页面中的 `<embed>` 或 `<object>` 标签与 ArkUI 原生组件关联，使原生组件显示在 H5 标签区域，并将生命周期、位置尺寸和输入事件上报到应用侧。

典型场景：

- 小程序地图、输入框、视频；
- 需要原生组件能力或系统输入体验；
- Web 页面中原生组件位置、尺寸随 DOM 变化；
- 通过原生组件改善复杂 Web 页面性能。

同层渲染与简单 Stack 叠加不同：Stack 适合位置固定、页面简单的场景；同层渲染适合需要跟随 DOM 位置和尺寸变化的场景，但接入复杂度更高。

## H5 标签规则

### embed

开启同层渲染后，`embed` 的 `type` 需要以 `native` 前缀开头：

```html
<embed id="nativeInput" type="native/view"
       style="width: 100%; height: 100px">
```

不支持用 W3C 标准标签（如 `input`、`video`）直接声明为同层标签。

### object

需要在 ArkTS 侧调用：

```typescript
.registerNativeEmbedRule('object', 'test')
```

然后网页中使用非标准 MIME type 的 object：

```html
<object id="nativeInput" type="test/input"></object>
```

标签名和 type 不区分大小写；标签类型不能与 W3C 标准类型冲突，否则遵循 W3C 行为，不识别为同层标签。

## 开启同层渲染

```typescript
Web({
  src: $rawfile('index.html'),
  controller: this.controller
})
  .enableNativeEmbedMode(true)
```

同层渲染默认关闭。`registerNativeEmbedRule` 应与 H5 标签规则配套使用。

## 应用侧生命周期

`onNativeEmbedLifecycleChange` 上报：

- `NativeEmbedStatus.CREATE`：标签创建，应用创建 NodeController、BuilderNode 和 NodeContainer；
- `NativeEmbedStatus.UPDATE`：位置或尺寸变化，更新节点参数并重建/更新；
- `NativeEmbedStatus.DESTROY`：标签销毁，释放节点、Map、状态数组和相关播放器。

`embed.info` 可提供 id、type、width、height、position 等信息；原文示例中的宽高和位置为 px，应用侧需要通过 `UIContext.px2vp` 转换为 ArkUI 默认单位。

如果使用 `embed.info.id` 作为映射 key，H5 页面必须显式设置 id。

## 可承载的组件

原文列出的可用于同层渲染的常见 ArkUI 组件包括：

- 基础组件：Text、TextInput、TextArea、Search、Button、Image、Video、Canvas、Web、Select、Slider、DatePicker、TimePicker 等；
- 容器组件：Column、Row、Stack、Flex、Grid、List、Scroll、Swiper、Tabs、WaterFlow、NodeContainer 等；
- 命令式节点：BuilderNode、ComponentContent、ContentSlot、FrameNode、NodeController、RenderNode、XComponentNode 等。

具体组件参数和底层节点能力不由本切片重新定义，转 `harmonyos-custom-ability`、对应 ArkUI 组件 skill 或 HDS skill。

## 支持的 H5 CSS

原文明确支持的主要 CSS 包括：

- display、position、z-index、visibility、opacity；
- background-color、background-image；
- width、height、padding、margin；
- border 宽度、样式、颜色及圆角；
- transition；
- transform 中的 translate/scale。

其他 CSS，或 transform 中的 rotate、skew 等，不保证符合预期。

## 输入事件

### 手势

`onNativeEmbedGestureEvent` 可接收 TouchEvent 的 DOWN、UP、MOVE、CANCEL。应用将事件转发给对应 NodeController，再通过 `setGestureEventResult` 告知 Web 侧是否消费。

默认应用侧消费同层事件。需要 Web 和原生组件同时消费时，按原文使用 `stopPropagation: false` 等事件消费结果配置。

### 鼠标和触摸板

`onNativeEmbedMouseEvent` 可处理鼠标或触摸板左键、中键、右键的点击/长按，并通过 NodeController `postInputEvent` 转发。

历史版本曾只上报触摸事件，具体鼠标、键盘和触摸板支持要按目标 API version 核对；不能把低版本限制套用到所有版本。

### 可见性和参数

- `onNativeEmbedVisibilityChange`：上报同层标签相对 Web 视口的可见状态；
- `onNativeEmbedObjectParamChange`：上报 object 内 param 的新增、修改、删除；
- 每次最多上报 500 个 param 变化，超出时分批上报。

## 关键限制

- Web 页面内同层标签数量应控制在 5 个以内；
- 同层标签最大高度受 GPU 约束，原文给出 8000px；
- 开启同层渲染后，Web 页面不支持同步渲染模式 `RenderMode`；
- 不支持同层渲染多层嵌套；
- Web 组件缩放和 `initialScale`、`zoom`、`zoomIn`、`zoomOut` 等接口不适用于同层标签场景；
- 同层 Web 组件只支持一层嵌套；
- Web 同层标签输入事件只支持滑动、点击、长按，不支持拖拽、旋转、缩放；
- 不要把同一个动态节点同时挂载在两个父节点下。

## 位置尺寸对齐

涉及交互的原生组件建议使用 `Stack` 包裹：

1. Web 组件作为底层；
2. NodeContainer 与 H5 同层标签位置重合；
3. NodeContainer 宽高与标签一致；
4. BuilderNode 的根容器宽高与标签一致。

不对齐可能造成 TextInput/TextArea 的光标、选择框和输入框错位，或 LoadingProgress/Marquee 的可见状态不一致。

## 同层层级与纹理

### arkwebnativestyle

同层标签可使用私有属性：

```html
<embed arkwebnativestyle="display:overlay">
```

支持：

- `display: overlay`：高于其他 Web 元素；
- `display: overlay-infinity`：高于其他 Web 元素和 `overlay` 同层标签。

同值时按 z-index 和 DOM 顺序排序。

### object-fit

从 API version 23 起支持：

- `object-fit: stretch`：默认，按标签 bounds 拉伸纹理；
- `object-fit: none`：不拉伸，左上角对齐。

适用于标签宽高动态变化时避免短暂纹理拉伸。

## 原生组件替换方案

原文对比：

- 非同层 Stack：实现简单，但需要自行测量 H5 标签位置，Web 被遮挡部分仍可能继续渲染；
- 同层渲染：接入复杂，但能按 DOM 生命周期、位置和尺寸创建原生组件，Trace 中可减少 RenderService 每帧开销。

不能把性能收益写成所有页面必然成立；应通过 Trace、页面复杂度、同层标签数量和设备 GPU 验证。

## 状态与路由边界

- 同层生命周期产生的列表、Map、节点引用和展示状态使用 ArkTS 状态管理 V2；
- NodeController、BuilderNode、FrameNode、NodeContainer 和 Surface 机制转 `harmonyos-custom-ability`；
- 原生 TextInput、Video、Image、Menu 等组件分别转对应专项 skill；
- 同层原生 UI 先检查 HDS 是否有对应组件；
- 设计、无障碍、焦点、热区、键盘避让和多端 UX 必须复检。
