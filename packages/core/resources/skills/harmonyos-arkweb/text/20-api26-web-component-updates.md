# API26 Web 组件输入、滚动与媒体更新

## 文档依据与范围

本切片依据历史文档快照（原文已下线，需按事实来源裁决链复核）中 ArkUI `Web` 组件 API26 增量整理，负责 Web 组件链式属性和事件的 ArkWeb 契约。

- 标准 ArkUI 手势、拖拽、文本输入、窗口和视频 API 仍路由到对应专项 skill；
- 本切片只说明这些能力与 ArkWeb `Web` 组件的连接点；
- API26 能力均需核对 Stage 模型、设备和 API version。

## 滚动与方向

### enableScrollDirectionalLock

```typescript
Web({ src, controller })
  .enableScrollDirectionalLock(true, webview.ScrollDirectionalLockType.NESTED_SCROLL)
```

取值：

- `ALL`：所有场景启用滑动方向锁定；
- `NESTED_SCROLL`：仅嵌套滚动场景启用。

不调用时，原文说明嵌套滚动默认支持方向锁定。启用后仍需验证 Web 与父级 `Scroll`、`List`、`Grid`、`Swiper`、`Tabs`、`WaterFlow` 或 `Refresh` 的边界和抛滑行为。

### scrollbarLayoutPolicy

```typescript
Web({ src, controller })
  .scrollbarLayoutPolicy(webview.ScrollbarLayoutPolicy.SYSTEM)
```

取值：

- `CONTENT`：滚动条左右布局跟随网页 CSS `direction`；
- `SYSTEM`：滚动条左右布局跟随系统语言方向。

该能力用于 RTL/LTR 适配，不替代 `harmonyos-localization-kit` 的文本方向和资源镜像规则。

### enableDrag

```typescript
Web({ src, controller })
  .enableDrag(false)
```

API26 起支持控制网页拖拽。未显式设置时默认启用网页拖拽。

- 网页拖拽属于 H5/W3C 页面行为；
- `enableDrag(false)` 只控制 Web 组件网页拖拽入口；
- 不应将其等同于 ArkUI `DragController`；
- 同层渲染的原生组件拖拽限制仍以同层渲染切片和对应 ArkUI skill 为准。

## 输入法与键盘

### keyboardAppearance

`keyboardAppearance(WebKeyboardAppearanceMode)` 控制 Web 输入框弹出键盘的外观。

API02 定义的使用边界：

- 未设置时默认跟随系统沉浸式模式；
- 接口从 API26 起支持；
- 具体模式取值和颜色表现以 API02 枚举为准；
- 该接口不替代 `keyboardAvoidMode`、`WebKeyboardController` 或标准 ArkUI 输入组件。

### onInputmethodAttached

`onInputmethodAttached(callback)` 在网页绑定输入法成功后触发，API26 起支持并受 Stage 模型约束。

适合用于：

- 记录输入法绑定完成状态；
- 与网页焦点、键盘避让和自定义键盘流程衔接；
- 在绑定完成后执行依赖输入法的后续逻辑。

API02 未定义输入法绑定失败回调和自动重试策略，当前 skill 不补充。

## 媒体与全屏

### enableFullscreenVideoOverlay

`enableFullscreenVideoOverlay(enabled)` 从 API26 起支持，用于启用覆盖式全屏播放。

API02 明确：

- 默认不开启；
- 当前只支持 H264、H265 解码格式的视频；
- 只有视频元素发出的全屏请求会响应；
- 该能力不等同于传统 `onFullScreenEnter` / `onFullScreenExit`；
- 仍需处理系统返回、窗口方向、安全区、退出全屏和播放状态恢复。

### enableMediaNetworkProxy

`enableMediaNetworkProxy(enabled)` 从 API26 起支持，用于媒体资源网络请求代理。

API02 明确当前只支持 HLS 流媒体视频。代理配置、网络错误、媒体解码失败和播放回退应分别联动网络与媒体专项 skill。

### enableWebAVSession

`enableWebAVSession(enabled)` 控制 Web 音视频是否接入播控中心。API02 说明：

- `true` 表示支持应用对接播控中心；
- `false` 表示不支持；
- 禁用后网页音视频仍可能继续播放；
- 应用退后台后，Web 组件可能申请 `AUDIO_PLAYBACK` 长时任务；
- API26 及以上系统会显示对应长时任务通知，删除通知会停止对应长时任务。

后台任务、通知和媒体播放生命周期不在本切片重复定义。

## 组件交互边界

API26 更新后的 Web 组件仍需结合以下已有属性和事件：

- `nestedScroll`、`setScrollable`、`onScroll`：滚动与嵌套滚动；
- `keyboardAvoidMode`、`onInterceptKeyboardAttach`：键盘避让和键盘接管；
- `zoomAccess`、`zoomControlAccess`、`forceEnableZoom`：网页缩放；
- `onFullScreenEnter`、`onFullScreenExit`：传统网页全屏；
- `onCameraCaptureStateChange`、`onMicrophoneCaptureStateChange`：媒体采集状态；
- `onErrorReceive`、`onHttpErrorReceive`：资源和 HTTP 错误；
- `onOverrideErrorPage`：主 frame/subframe 自定义错误页。

## 验证清单

1. 检查 API version、设备类型和 Stage 模型；
2. 检查 Web 页面是否包含父子嵌套滚动、RTL、网页拖拽、输入框或视频全屏；
3. 检查键盘弹出、焦点转移、返回和窗口旋转；
4. 检查 HLS、H264/H265、代理失败和全屏退出；
5. 检查 Web 容器与 HDS/ArkUI 宿主 UI 是否遮挡或错位；
6. 执行设计、UX、无障碍和多端适配复检。

