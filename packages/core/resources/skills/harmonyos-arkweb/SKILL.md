---
name: "harmonyos-arkweb"
description: "提供鸿蒙 ArkWeb 的页面加载、Web 交互、JSBridge、网络拦截、媒体、同层渲染、离线 Web、扩展通信、API26 安全与网页 AI 交互、错误兼容和维测依据。命中 @kit.ArkWeb 或 WebView 场景时调用。"
---

# 鸿蒙 ArkWeb 技能

## 技能定位

本技能是 ArkWeb 能力域的主入口，负责：

- 在 ArkTS 应用中集成和管理 `Web` 组件；
- 处理 Web 页面加载、生命周期、权限、存储、交互和安全边界；
- 设计 ArkTS/Native 与 H5 页面之间的通信；
- 处理同层渲染、离线 Web、媒体托管和浏览器扩展通信；
- 提供 ArkWeb 性能、调试、白屏和自动化测试的文档依据。

本技能不把所有相关能力重新实现一遍，而是负责 ArkWeb 入口、约束和路由；底层 UI、文件、媒体、窗口、Native 集成和设计体验能力转交对应专项技能。

## 触发规则

命中以下任一语义时调用：

- `@kit.ArkWeb`、`Web`、`WebviewController`、ArkWeb、WebView、H5 内嵌网页；
- 页面加载、离屏/离线 Web、Web 生命周期、渲染进程、Web 白屏或页面卡死；
- `runJavaScript`、`runJavaScriptExt`、`javaScriptProxy`、`registerJavaScriptProxy`、JSBridge；
- `WebMessagePort`、Native JSBridge、`ArkWeb_ControllerAPI`、`ArkWeb_ComponentAPI`；
- `onInterceptRequest`、`WebSchemeHandler`、自定义 scheme、跨域、广告过滤、智能防跟踪；
- Web 文件上传/下载、摄像头/麦克风、媒体播放托管、画中画、网页全屏；
- `enableNativeEmbedMode`、`registerNativeEmbedRule`、同层渲染、`NodeContainer` 承载 Web 原生组件；
- `WebNativeMessagingExtensionAbility`、浏览器扩展 NativeMessaging；
- `SecurityParams`、高级安全模式、ArkWeb 内核版本、常青内核或主/子 frame 错误页；
- `executeAIPageCommand`、`AIPageCommand`、`AIPageInteraction`、DOM 查询、网页元素截图或网页 AI 会话；
- 分区 Cookie、`WebDataBase`、`UserAgentMetadata`、滚动方向锁定、滚动条布局、网页拖拽、输入法绑定；
- ArkWeb DevTools、Crashpad、白屏定位、Hypium/Selenium 自动化测试。

## 适用范围

- Stage 模型应用中的 ArkWeb API 选型、配置和实现边界；
- 网络、本地资源、HTML 字符串和 PDF 页面加载；
- Web 页面与 ArkTS/C++ 之间的同步/异步调用和消息通道；
- Web 组件与 ArkUI 容器、输入法、焦点、手势、滚动和菜单的协作；
- Web 安全、权限、隐私、渲染性能、离线预渲染和资源缓存；
- ArkWeb 相关的设备、API version、Chromium 内核和错误处理差异。

## 不适用范围

- HDS 组件本体、HDS 导航和 HDS 材质：转 `harmonyos-ui-design-kit`；
- 标准 ArkUI 布局、通用事件、菜单、手势和焦点 API：转对应 ArkUI 专项 skill；
- `NodeController`、`BuilderNode`、`FrameNode`、`XComponent` 的通用底层机制：转 `harmonyos-custom-ability`；
- 通用 N-API、CMake、Native 跨模块集成：转 `harmonyos-native-module-integration-skill`；
- 浏览器或自定义 Web 客户端的 UKey 双向 SSL、外部密钥 Provider、`resourceId`、UKey PIN、`huksExternalCrypto`、`CryptoExtensionAbility` 与 HUKS 签名会话：转 `harmonyos-universal-keystore-kit`；证书选择和 PIN 系统对话框转 `harmonyos-device-certificate-kit`。
- 文件读写、Picker、图库保存、相机采集、打印、窗口和屏幕管理：转对应 Kit skill；
- 通用 Video、PDF 编辑或查看、媒体库、剪贴板和网络请求 API：转对应专项 skill；
- 页面设计、无障碍、适老化和多端 UX 评审：必须联动设计与 UX 校验 skill。

## 文档依据与使用原则

- 详细依据为本目录 `text/` 下的中文切片，当前权威来源为历史文档快照（原文已下线，需按事实来源裁决链复核）。
- 只能使用切片中明确出现的 API、参数、版本、设备范围、错误码、调用顺序和限制。
- 原始文档中的重复示例、图片链接、营销化描述和无决策价值背景已在切片中清理。
- 原文示例中出现的 `@State`、`@Watch`、`@StorageProp`、`@Observed`、`@ObjectLink` 等 V1 装饰器，只用于识别官方示例事实、旧代码和迁移边界；新增实现必须使用 `arkts-state-management-v2`。
- HDS 能力必须先由 `harmonyos-ui-design-kit` 判断；HDS 未覆盖或不满足时，才按标准 ArkUI 及对应专项 skill 回退。
- ArkWeb 只负责 Web 侧入口和契约；调用其他 Kit 时必须同时核对其权限、版本、设备和生命周期规则。
- 网页登录表单的密码保险箱保存/填充条件、`autocomplete` 约束、动态表单限制和应用网页共用账号语义由 `harmonyos-password-autofill-skill` 承接；本技能只负责 ArkWeb 容器、网页生命周期和 Web API。
- API26 的 Web AI 命令只定义 JSON 命令协议、页面结构读取、截图和交互调用边界，不代表本技能提供 AI 模型、网页 DOM 执行引擎或业务 Agent。
- `SecurityParams` 中的开关、默认值、版本和兼容影响以 API02 明确条目为准；不把原文中的示例性安全建议扩展为通用安全结论。

## 文档切片索引

| 切片 | 主题 | 典型关键词 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 总览、版本和路由 | ArkWeb、能力矩阵、内核版本 |
| [01-overview-and-process.md](./text/01-overview-and-process.md) | 使用场景、权限和进程模型 | INTERNET、Chromium、渲染进程 |
| [02-lifecycle-and-render-process.md](./text/02-lifecycle-and-render-process.md) | 生命周期、性能指标和异常退出 | onPageEnd、onRenderExited、无响应 |
| [03-basic-properties-ua-cookie-theme.md](./text/03-basic-properties-ua-cookie-theme.md) | UA、Cookie、缓存、存储和深色模式 | setCustomUserAgent、Cookie、darkMode |
| [04-permissions-privacy-and-sensors.md](./text/04-permissions-privacy-and-sensors.md) | 位置、传感器、隐私模式和权限 | geolocation、传感器、incognitoMode |
| [05-render-layout-interaction.md](./text/05-render-layout-interaction.md) | 渲染布局、滚动、键盘、焦点、手势、缩放、弹框 | FIT_CONTENT、nestedScroll、WebKeyboard |
| [06-jsbridge-and-web-message.md](./text/06-jsbridge-and-web-message.md) | ArkTS JSBridge 和消息端口 | runJavaScript、JavaScriptProxy、WebMessagePort |
| [07-native-jsbridge-and-post-message.md](./text/07-native-jsbridge-and-post-message.md) | Native JSBridge 和 Native PostWebMessage | ArkWeb_ControllerAPI、Node-API、C++ |
| [08-network-security-and-interception.md](./text/08-network-security-and-interception.md) | 跨域、防跟踪、广告过滤和请求拦截 | WebSchemeHandler、CORS、AdsBlockManager |
| [09-loading-navigation-and-cache.md](./text/09-loading-navigation-and-cache.md) | 页面加载、导航、预加载和 BFCache | loadUrl、loadData、prefetch、BFCache |
| [10-file-upload-download.md](./text/10-file-upload-download.md) | 文件选择、上传、下载和恢复 | onShowFileSelector、WebDownloadDelegate |
| [11-web-media.md](./text/11-web-media.md) | 摄像头、麦克风、媒体托管、画中画和全屏 | getUserMedia、NativeMediaPlayerBridge |
| [12-web-content-tools.md](./text/12-web-content-tools.md) | 打印、PDF、安全区、菜单、剪贴板、分词、长截图 | createPdf、safe-area、DataDetector |
| [13-same-layer-rendering.md](./text/13-same-layer-rendering.md) | 同层标签、原生组件、事件与纹理 | enableNativeEmbedMode、embed、object |
| [14-offline-web-and-prerender.md](./text/14-offline-web-and-prerender.md) | 离线 Web、预启动、预渲染、复用释放 | BuilderNode、onActive、onInactive |
| [15-web-native-messaging.md](./text/15-web-native-messaging.md) | 浏览器扩展与应用通信 | NativeMessaging、pipe、DataShare |
| [16-debugging-diagnosis-and-testing.md](./text/16-debugging-diagnosis-and-testing.md) | DevTools、Crashpad、白屏和自动化测试 | DevTools、Crashpad、Hypium |
| [17-best-practices-faq-and-terms.md](./text/17-best-practices-faq-and-terms.md) | 最佳实践、FAQ 和术语 | 复用、内存、错误排查 |
| [18-api26-security-engine-and-error-pages.md](./text/18-api26-security-engine-and-error-pages.md) | API26 安全、内核和错误页 | SecurityParams、M144、Blankless、subframe |
| [19-api26-ai-page-and-session.md](./text/19-api26-ai-page-and-session.md) | API26 网页 AI 命令与会话 | executeAIPageCommand、DOM、AI Session |
| [20-api26-web-component-updates.md](./text/20-api26-web-component-updates.md) | API26 Web 组件与输入更新 | scroll lock、drag、keyboardAppearance |
| [21-web-errors-deprecations-and-compatibility.md](./text/21-web-errors-deprecations-and-compatibility.md) | 错误码、废弃 API 与兼容矩阵 | WebNetErrorList、WebController、17100024 |

## 关键限制

- 在线网页需要在 `module.json5` 中声明 `ohos.permission.INTERNET`；其他摄像头、麦克风、定位、传感器、打印和剪贴板权限按具体场景核对。
- `WebviewController` 在 `onControllerAttached` 前不能调用 Web 相关接口；操作网页的接口必须在文档允许的生命周期阶段调用。
- `onPageEnd` 只表示主 frame 的加载回调，不保证下一帧已经反映完整 DOM；动态网页高度应使用 H5 回调、JSBridge 或延迟策略确认。
- `onRenderExited` 的自动重载必须设置上限，并区分可见/不可见状态，避免必现问题造成无限重载。
- `setPathAllowingUniversalAccess` 会扩大本地 file 资源的跨域访问范围，路径必须符合文档列出的目录规则；不满足规则会抛出错误码 401。
- `onInterceptRequest`、`WebSchemeHandler` 和 `onLoadIntercept` 的触发时机、拦截范围和可读取数据不同，不能互换。
- `FIT_CONTENT` 需要结合同步渲染模式和滚动容器约束使用；不支持自适应宽度、瀑布流和通过 `height` 直接修改组件高度。
- 同层渲染标签数量应控制在 5 个以内，标签高度受 8000px 限制；同层原生组件外层尺寸必须与 H5 标签对齐。
- 每个离线 Web 组件会消耗较多内存；原文给出约 200MB 的经验值，不能据此保证所有设备恒定一致。
- 预渲染完成后应调用 `onInactive`，不要让不可见 Web 长期活跃；预渲染页面应避免自动播放音视频。
- `WebNativeMessagingExtensionAbility` 在 API version 21-23 仅支持 2in1，API version 24 起增加平板支持；浏览器拉起方需申请 `ohos.permission.WEB_NATIVE_MESSAGING`。
- NativeMessaging 消息采用 UTF-8 JSON，并带 32 位消息长度；单条扩展发往应用消息上限 64MB，应用发往扩展消息上限 1MB。
- `SecurityParams`、高级安全模式、网页 AI 命令、AI 会话配置、主/子 frame 错误页和部分 Web 组件增量从 API version 26.0.0 起支持，并且文档标注为 Stage 模型能力。
- `setActiveWebEngineVersion()` 必须在 `initializeWebEngine()` 前调用；目标系统不存在指定内核时设置无效并回退系统默认内核。
- `WebDataBase` 在 ArkWeb 内核升级到 M132 后因 Web SQL 被内核废弃而失效；新实现不能把它当作通用业务数据库。
- `WebController` 已废弃，新增代码使用 `WebviewController`；接口级废弃和替代关系以 [21-web-errors-deprecations-and-compatibility.md](./text/21-web-errors-deprecations-and-compatibility.md) 为准。

## 典型任务映射

| 任务 | 主查切片 | 必要联动 |
| --- | --- | --- |
| 内嵌在线或本地网页 | 01、02、09 | app-config、Ability Kit、UX |
| H5 调用 ArkTS | 06 | 状态管理 V2、ArkTS 规范 |
| C++ 小程序 JSBridge | 07 | Native 模块集成、ArkTS 规范 |
| 本地资源跨域或网络代理 | 08 | Remote Communication、Core File |
| 文件上传下载 | 10 | Core File、Media Library、Camera |
| 网页视频托管或画中画 | 11 | Video、Media、Window、UX |
| H5 中嵌入原生输入框/视频 | 13 | Custom Ability、HDS、状态管理 V2 |
| Web 页面预热和复用 | 14 | Custom Ability、性能调试 |
| 浏览器扩展通信 | 15 | Ability Kit、ArkData、app-config |
| Web 安全开关、内核切换和错误页 | 18、21 | Ability Kit、Device Security、UX |
| 网页 DOM、截图、交互或 AI 会话 | 19 | 状态管理 V2、Core File、UX |
| API26 Web 输入、滚动、拖拽和媒体更新 | 20 | Text Input、Video、Window、UX |
| 白屏、崩溃、加载失败 | 16 | arkts-runtime-fix、UI 调试、DevEco CLI |

## 与相邻 skill 的边界和路由关系

- `harmonyos-app-dev-orchestrator`：识别 ArkWeb 关键词并将 Web 主流程路由到本技能。
- `arkts-development-specifications`：负责 ArkTS 类型、导入、生命周期、版本迁移和工程规范；本技能只提供 ArkWeb API 契约。
- `arkts-state-management-v2`：负责宿主 ArkUI 的 V2 状态模型；本技能不把 H5 状态或消息协议包装成 V2 状态 API。
- `harmonyos-ui-design-kit`：负责 HDS 导航、页签、列表、菜单、材质和反馈组件；同层原生 UI 先判断 HDS。
- `harmonyos-custom-ability`：负责 `NodeController`、`BuilderNode`、`NodeContainer`、`FrameNode`、`XComponent` 等通用节点机制；本技能只保留 ArkWeb 同层和离线 Web 的接入契约。
- `harmonyos-native-module-integration-skill`：负责 N-API、CMake 和 Native 模块工程；本技能只保留 ArkWeb Native API、`webTag` 和通信契约。
- `harmonyos-core-file-kit`、`harmonyos-media-library-kit`、`harmonyos-camera-kit`、`harmonyos-video-skill`、`harmonyos-pdf-service-skill`：分别负责其 Kit 的具体 API。
- `harmonyos-general-design-assistant` 与 `harmonyos-ux-standard-validator`：页面和 Web 容器开发前后均必须执行；本技能提供 Web 特有检查点。
- `harmonyos-ability-kit-stage`：承接 Web Native Messaging 扩展中的通用 Ability 启动、Stage 生命周期和 `StartOptions`；本技能只保留 ArkWeb 扩展上下文与版本契约。
- `harmonyos-ui-dev-debug-tuning`、`arkts-runtime-fix`、`harmonyos-deveco-cli`：分别承接 UI 证据、运行时证据和工程验证。

## 超出文档边界时的处理

1. 明确标注“原文未定义，当前 skill 不实现”。
2. 不根据 Chromium、W3C 或其他 Kit 的一般经验补写 ArkWeb 行为。
3. 需要其他 Kit 能力时，只提供路由，不替代该 Kit 的 API 说明。
4. 发现版本、设备、Stage 或接口名称冲突时，以具体切片中标注的原文条目为准，并将冲突记录为待确认项。
5. 发现切片不足以支撑实现时，先补充官方文档依据，不直接编造实现。
