# ArkWeb 知识索引

## 文档定位

本目录切片依据：

- 原始文档：历史文档快照（原文已下线，需按事实来源裁决链复核）
- 能力域：ArkWeb Web 组件、WebView 控制器、H5 与应用通信、Web 安全与维测
- 适用模型：以原文标注的 Stage、API version、系统版本和设备范围为准

切片只保留实现决策所需的能力定义、API、参数、生命周期、权限、版本、错误码、设备限制和排查方法。原文示例中存在的 V1 状态装饰器不作为新增代码方案。

## 快速路由

| 需求关键词 | 首查切片 |
| --- | --- |
| 使用场景、权限、Chromium、进程 | [01-overview-and-process.md](./01-overview-and-process.md) |
| 生命周期、页面加载回调、渲染进程退出 | [02-lifecycle-and-render-process.md](./02-lifecycle-and-render-process.md) |
| UA、Cookie、缓存、DOM Storage、深色模式 | [03-basic-properties-ua-cookie-theme.md](./03-basic-properties-ua-cookie-theme.md) |
| 定位、传感器、隐私模式、网页权限 | [04-permissions-privacy-and-sensors.md](./04-permissions-privacy-and-sensors.md) |
| 渲染模式、FIT_CONTENT、滚动、软键盘、焦点、缩放 | [05-render-layout-interaction.md](./05-render-layout-interaction.md) |
| ArkTS 与 H5 的 JavaScriptProxy、消息端口 | [06-jsbridge-and-web-message.md](./06-jsbridge-and-web-message.md) |
| C++ JSBridge、ArkWeb Native API、Native 消息端口 | [07-native-jsbridge-and-post-message.md](./07-native-jsbridge-and-post-message.md) |
| 跨域、广告过滤、防跟踪、SchemeHandler | [08-network-security-and-interception.md](./08-network-security-and-interception.md) |
| 页面加载、跳转、预解析、预加载、BFCache | [09-loading-navigation-and-cache.md](./09-loading-navigation-and-cache.md) |
| 文件选择、图片/相机上传、下载、断点恢复 | [10-file-upload-download.md](./10-file-upload-download.md) |
| 摄像头、麦克风、媒体托管、画中画、视频全屏 | [11-web-media.md](./11-web-media.md) |
| 打印、PDF、安全区、菜单、剪贴板、分词、长截图 | [12-web-content-tools.md](./12-web-content-tools.md) |
| Embed/Object、同层渲染、原生组件替换 | [13-same-layer-rendering.md](./13-same-layer-rendering.md) |
| 离线 Web、预启动、预渲染、复用、资源注入 | [14-offline-web-and-prerender.md](./14-offline-web-and-prerender.md) |
| 浏览器扩展 NativeMessaging | [15-web-native-messaging.md](./15-web-native-messaging.md) |
| DevTools、Crashpad、白屏、Hypium | [16-debugging-diagnosis-and-testing.md](./16-debugging-diagnosis-and-testing.md) |
| 最佳实践、FAQ、术语 | [17-best-practices-faq-and-terms.md](./17-best-practices-faq-and-terms.md) |
| API26 安全开关、内核版本、错误页和 Blankless | [18-api26-security-engine-and-error-pages.md](./18-api26-security-engine-and-error-pages.md) |
| API26 网页 DOM、截图、交互命令和 AI 会话 | [19-api26-ai-page-and-session.md](./19-api26-ai-page-and-session.md) |
| API26 Web 组件输入、滚动、拖拽和媒体属性 | [20-api26-web-component-updates.md](./20-api26-web-component-updates.md) |
| Web 错误码、废弃 API 和兼容矩阵 | [21-web-errors-deprecations-and-compatibility.md](./21-web-errors-deprecations-and-compatibility.md) |

## 内核版本矩阵

| 系统版本 | Chromium 内核 |
| --- | --- |
| HarmonyOS 4.0 及之前 | M99 |
| HarmonyOS 4.1-5.1 | M114 |
| HarmonyOS 6.0 | M132，默认且推荐；M114 可选 |
| HarmonyOS 6.1 | M132 |
| HarmonyOS 7.0 | M144，默认且推荐；M132 可选 |

API02 还定义了 `ArkWebEngineVersion`，包括系统默认内核、M114、M132、M144 和 `ARKWEB_EVERGREEN`。内核版本设置必须在 `initializeWebEngine()` 前完成；目标系统不支持指定内核时，设置无效并使用系统默认内核。

版本切换不能只依赖系统版本判断。使用具体 API 时，仍需核对该 API 在目标 API version、设备、Stage 模型和 ROM 上的起始版本及行为差异。

## 通用实施顺序

1. 确定网页来源：网络 URL、本地 rawfile、沙箱文件、HTML 字符串或 PDF。
2. 确定 Web 组件权限和页面侧能力：网络、文件、JavaScript、DOM Storage、图片、定位、媒体或传感器。
3. 确定 `WebviewController` 生命周期：组件绑定后再调用依赖 controller 的接口。
4. 选择加载、拦截、通信、渲染、缓存和错误恢复策略。
5. 按端形态检查 HDS、设计、UX、无障碍、深色模式、安全区、键盘和多窗适配。
6. 通过 DevEco CLI、DevTools、日志、设备链路或 Hypium 完成与风险匹配的验证。
7. 如果使用 API26 能力，单独核对 Stage 模型、目标设备、初始化顺序、错误码和降级行为。

## 全局边界

- 在线网页需要 `ohos.permission.INTERNET`。
- 具体能力的权限、版本和设备限制以对应切片为准。
- 不能把 Web 页面状态、消息协议或 Native 回调直接当作 ArkUI V2 状态装饰器。
- 不能将 `onLoadIntercept`、`onInterceptRequest` 和 `WebSchemeHandler` 混用为同一种拦截能力。
- 不能把标准 ArkUI、HDS、Core File、Media、Camera、Video、PDF 和 Window API 的完整说明复制到本技能；这些能力只保留 ArkWeb 的连接点。
- `executeAIPageCommand` 只提供 API02 定义的 JSON 命令协议，不提供 AI 模型、Agent 编排、DOM 执行引擎或业务自动化策略。
- `WebDataBase` 在 M132 及以上内核上的 Web SQL 失效边界必须保留，不能将其作为业务数据库推荐。
- `WebController` 已废弃，新增实现统一使用 `WebviewController`。
- 原文未定义的 API、错误码、默认值、设备行为和性能结论不实现。
