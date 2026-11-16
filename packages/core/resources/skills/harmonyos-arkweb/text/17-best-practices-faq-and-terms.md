# ArkWeb 最佳实践、常见问题与术语

## 最佳实践

### 生命周期

- 在 `onControllerAttached` 之后调用依赖 Web controller 的接口；
- 页面销毁时注销 Proxy、关闭消息端口、释放下载代理、播放器、SchemeHandler 和同层节点；
- 渲染进程异常退出时设置重试上限；
- 不在高频 Web 回调中执行同步文件读写和复杂计算。

### 性能和内存

- 对高命中率页面使用预连接、预加载、预渲染或预编译；
- 预渲染完成后调用 `onInactive`；
- 及时释放不用的离线 Web；
- 复用 Web 组件，避免频繁创建和销毁；
- 控制同时存在的 Web 组件数量；
- 多 Web 场景按安全性、稳定性和内存选择共享/独立渲染进程；
- API26 能力先确认 Stage、设备、内核版本和初始化顺序，再使用安全开关、Blankless、错误页或网页 AI 命令；
- 同层标签和媒体播放器数量应遵循对应上限；
- 通过 Trace、DevTools、Hilog 和 Crashpad 验证收益，不把经验值当成设备保证。

### 通信

- 只向可信 URL 注入 JavaScript Proxy；
- 通过对象级/方法级 URL 权限限制 Proxy；
- 消息协议明确类型、长度、错误和超时；
- H5 复杂数据优先使用 JSON 字符串或文档明确支持的结构；
- 不把 H5 状态、消息端口或 Native 回调直接作为 V1/V2 状态方案；
- 不需要结果时评估异步通信，避免同步调用造成等待。

### 网络和安全

- 网络、文件、DOM Storage、图片、JavaScript、定位和媒体权限按需开启；
- 本地资源跨域只放行必要路径；
- `onLoadIntercept`、`onInterceptRequest` 和 SchemeHandler 按职责选择；
- 广告过滤规则、允许/禁止列表和防跟踪绕过域名应有明确业务来源；
- 坚盾守护模式下对 WebAssembly、WebGL、PDF、Service Worker 和 getUserMedia 做兼容性评估；
- JWS、NativeMessaging 和 Web 权限结果不能只在客户端盲目信任。

### 用户体验

- 提供加载中、加载失败、重试和返回路径；
- Web 背景色与网页背景色保持一致，减少页面闪烁；
- 深色模式、沉浸式安全区、键盘、焦点和全屏分别验证；
- 自定义弹框必须处理确认、取消、返回、焦点和键盘；
- 网页 AI 命令只允许作用于明确授权的页面和元素，命令结果、截图限制和错误码必须按 API02 处理；
- 同层原生组件要与 H5 标签位置尺寸对齐；
- 在 HDS 存在对应能力时优先使用 HDS。

## 常见问题

### Web 白屏

依次检查：

1. 网络状态与 `ohos.permission.INTERNET`；
2. Web 能力开关：`javaScriptAccess`、`fileAccess`、`domStorageAccess`、图片加载；
3. UA 与网站兼容；
4. CORS、Mixed Content、scheme、资源 404；
5. 渲染模式和 Web 高度；
6. FIT_CONTENT 的 DOM 高度、`vh` 和键盘避让；
7. Web controller 绑定和可见性；
8. `onErrorReceive`、`onHttpErrorReceive`、`onSslErrorEvent`；
9. 渲染进程、内存和 Crashpad。

### JavaScriptProxy 调用失败

- 确认 `javaScriptAccess(true)`；
- 确认代理名称和方法名；
- 确认注册时机；
- `registerJavaScriptProxy` 注册后重新加载页面；
- 检查 `permission` 的 URL 匹配；
- 检查页面是否已销毁或代理是否已删除。

### H5 消息收不到

- 检查消息是否为 string 或 ArrayBuffer；
- 检查端口是否已创建；
- 检查 H5 是否收到初始化端口消息；
- 检查消息回调是否在错误端口上注册；
- 页面刷新或销毁后重新建立端口；
- 关闭端口后不要继续发送。

### FIT_CONTENT 仍然出现滚动条

- 使用同步渲染模式；
- 配置 H5 `meta viewport`；
- 关闭 Web 过滚动；
- 检查页面核心 DOM 高度；
- 避免第一个高度样式使用会造成循环计算的 `vh`。

### 文件上传失败

- 确认 `onShowFileSelector` 返回值；
- 自定义 Picker 时不要同时触发 ArkWeb 默认弹窗；
- 检查 URI 是否属于支持的公共路径或应用路径；
- 文件/图库/相机权限和结果回调是否完成；
- `handleFileList` 不要传空或无权限路径。

### 渲染进程崩溃或页面卡死

- 监听 `onRenderExited`；
- 记录 `renderExitReason`；
- 区分可见/不可见状态；
- 设置最大重试次数；
- 检查内存压力、OOM、Crashpad 和页面资源；
- 仍无法确定时转运行时调试流程，不继续静态猜测。

### 同层组件错位

- 使用 Stack 组合 Web 和 NodeContainer；
- NodeContainer 位置、宽高与 H5 embed/object 一致；
- px 转 vp；
- 检查页面滚动、缩放和窗口变化；
- 不要同时将一个节点挂载到两个父节点。

### WebSchemeHandler 不生效

- 是否在 Web 内核初始化后才设置；
- 如果要拦截第一个请求，是否在初始化前完成自定义 scheme 注册并调用 `initializeWebEngine`；
- 请求是否属于已绑定的 scheme；
- 是否正确执行 `didReceiveResponse`、`didReceiveResponseBody`、`didFinish`；
- 失败时是否使用文档定义的 `WebNetErrorList`。

### Web SQL 或 WebDataBase 不生效

- 检查目标 ArkWeb 内核是否为 M132 或更高；
- API02 明确说明 M132 后 Web SQL 被内核废弃，`WebDataBase` 相关数据库管理能力会失效；
- 业务数据不要迁移到 Web SQL，应按场景路由到 ArkData、Preferences 或其他业务存储 skill。

### API26 网页 AI 命令失败

- 检查工程是否为 Stage 模型、设备和 API version 是否满足；
- 检查 `command` 是否为合法 JSON 对象，且 `method` 为 API02 定义的大小写敏感值；
- DOM 节点 id 可能因页面重载、frame 或 document 重建而变化，应重新获取；
- 截图目标不存在、nodeid token 不匹配、XPath 无效或操作参数非法时，按命令协议处理，不重试无上限。

## 术语

| 术语 | 含义 |
| --- | --- |
| ArkWeb | 在应用中显示和控制 Web 页面内容的能力 |
| WebviewController | Web 组件页面、渲染、通信和资源操作控制器 |
| ArkWeb 手势 | Web 自动识别并作用于网页的触摸手势 |
| ArkUI 手势 | Web 作为 ArkUI 组件接收并作用于组件自身的手势 |
| Async Render | Web 作为 surface 独立送显 |
| Sync Render | Web 作为 canvas 跟随系统送显 |
| FIT_CONTENT | Web 组件按网页内容自适应高度 |
| JSBridge | 应用与网页之间的 JavaScript 调用桥 |
| WebMessagePort | 应用与网页之间传递 string/ArrayBuffer 的消息端口 |
| SchemeHandler | 拦截特定协议请求并返回自定义响应的处理器 |
| Same-layer Render | 将 H5 embed/object 与 ArkUI 原生组件关联的渲染方式 |
| Offline Web | 预先创建但未必挂载到可见树的 Web 组件 |
| BFCache | 前进后退时缓存页面快照和状态的机制 |
| Crashpad | Chromium 进程崩溃信息处理工具 |
| NativeMessaging | 浏览器扩展与应用 WebNativeMessagingExtensionAbility 的通信机制 |
| AIPageCommand | API26 定义的网页 DOM、截图、缩放和交互 JSON 命令协议 |
| Blankless | API02 定义的无白屏加载/历史帧插帧能力 |
| Web SQL | Web 页面数据库能力；M132 后内核废弃，WebDataBase 管理失效 |

## 文档边界

- 原文未定义的能力、默认值、错误码和设备行为不在本技能补充；
- 标准 W3C 行为只能作为网页侧协议背景，不能据此推导 ArkWeb 未声明的兼容性；
- 示例中的 URL、包名、路径、端口、appIdentifier 和权限 reason 仅为示例，使用时必须替换并验证；
- 具体 Kit、HDS、状态管理、Native、窗口、文件、媒体和 UX 规则按相邻 skill 执行。
