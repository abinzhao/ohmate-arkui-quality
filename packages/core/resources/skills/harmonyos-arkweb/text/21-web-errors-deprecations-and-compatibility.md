# ArkWeb 错误码、废弃 API 与兼容边界

## 文档依据与使用原则

本切片依据历史文档快照（原文已下线，需按事实来源裁决链复核）的 Webview 错误码、`WebNetErrorList`、API 废弃说明和版本/设备约束整理。

- 错误码必须按具体接口、版本和调用阶段解释；
- `WebNetErrorList` 直接映射 ArkWeb 网络协议栈错误，不可替换为自定义错误码；
- 通用错误码不在本切片重复定义；
- 原文未定义的错误原因、重试策略和设备行为不补充。

## Webview 专有错误码

| 错误码 | 含义 | 排查入口 |
| --- | --- | --- |
| `17100001` | Controller 未绑定 Web 组件 | 检查 `onControllerAttached`、`getAttachState`、`waitForAttached` |
| `17100002` | URL 无效、Cookie 无效或 URL 超长 | 检查 URL、Cookie、长度和加载方式 |
| `17100003` | resource 路径/文件类型错误，或 `runJavaScript` 返回空 ArrayBuffer | 检查资源路径；需要扩展返回类型时使用 `runJavaScriptExt` |
| `17100004` | 功能开关未打开 | 检查对应 `*Access`、能力属性和调用前置条件 |
| `17100005` | Cookie value 不符合 RFC 6265 | 检查控制字符、分隔符和 Cookie 格式 |
| `17100006` | 无法注册 MessagePort 回调 | 检查端口是否已关闭 |
| `17100008` | 删除不存在的 JavaScriptProxy | 检查注册名称和注册结果 |
| `17100010` | 无法通过端口发送消息 | 检查本端/对端端口是否关闭及回调是否注册 |
| `17100011` | origin 不符合 RFC 6454 | 检查 origin 是否为空或格式非法 |
| `17100012` | 没有可获取的 WebStorage origin | 检查数据库 API 使用情况和 `databaseAccess` |
| `17100013` | 预连接 socket 数量无效 | socket 数量必须大于 0 且不超过 6 |
| `17100014` | 消息类型和值不匹配 | 先调用 `getType()`，再调用匹配的 getter |
| `17100016` | 下载任务未处于暂停状态 | 只在暂停后调用 `WebDownloadItem.resume()` |
| `17100018` | 未设置下载委托 | 先调用 `WebDownloadManager.setDownloadDelegate()` |
| `17100019` | 下载任务尚未开始 | 在 `onBeforeDownload` 中调用 `start(path)` |
| `17100020` | 自定义协议注册失败 | 在 Web 内核初始化前注册 scheme |
| `17100021` | `WebResourceHandler` 已失效 | 检查请求是否被拦截、是否已 finish/fail |
| `17100022` | HTTP body stream 初始化失败 | 检查 POST/PUT body、文件路径和数据流 |
| `17100023` | 使用了不允许的端口号 | 检查 URL、代理和自定义请求端口 |
| `17100024` | `AIPageCommand` 格式错误 | 检查 JSON 对象和字符串类型 `method` |
| `17100101` | 网络错误码不在 `WebNetErrorList` 范围内，或使用 `NET_OK` 结束失败请求 | 检查 `didFail` 入参 |

## WebNetErrorList 分类

`WebNetErrorList` 的完整枚举名称、数值和中文说明以 API02 为准。实现和排查时优先按以下类别检索：

| 类别 | 典型错误码 | 典型问题 |
| --- | --- | --- |
| 参数、文件和资源 | `ERR_INVALID_ARGUMENT(-4)`、`ERR_FILE_NOT_FOUND(-6)`、`ERR_FILE_TOO_LARGE(-8)`、`ERR_ACCESS_DENIED(-10)` | 参数、资源路径、文件权限 |
| 连接和网络 | `ERR_CONNECTION_CLOSED(-100)`、`ERR_CONNECTION_RESET(-101)`、`ERR_CONNECTION_REFUSED(-102)`、`ERR_CONNECTION_FAILED(-104)` | TCP 连接、网络切换、服务不可达 |
| DNS | `ERR_NAME_NOT_RESOLVED(-105)`、`ERR_NAME_RESOLUTION_FAILED(-137)`、`ERR_DNS_TIMED_OUT(-803)` | 域名解析、DNS 超时 |
| TLS/证书 | `ERR_SSL_PROTOCOL_ERROR(-107)`、`ERR_CERT_COMMON_NAME_INVALID(-200)`、`ERR_CERT_DATE_INVALID(-201)`、`ERR_CERT_AUTHORITY_INVALID(-202)`、`ERR_CERT_REVOKED(-206)` | 证书、协议、信任链 |
| 代理 | `ERR_TUNNEL_CONNECTION_FAILED(-111)`、`ERR_PROXY_AUTH_REQUESTED(-127)`、`ERR_PROXY_CONNECTION_FAILED(-130)` | 代理连接和认证 |
| URL、重定向和端口 | `ERR_INVALID_URL(-300)`、`ERR_DISALLOWED_URL_SCHEME(-301)`、`ERR_TOO_MANY_REDIRECTS(-310)`、`ERR_UNSAFE_PORT(-312)` | URL、scheme、重定向、端口 |
| HTTP 响应和编码 | `ERR_INVALID_RESPONSE(-320)`、`ERR_EMPTY_RESPONSE(-324)`、`ERR_CONTENT_DECODING_FAILED(-330)`、`ERR_HTTP_RESPONSE_CODE_FAILURE(-379)` | 响应头、响应体、编码和 HTTP 状态 |
| HTTP/2、QUIC、WebSocket | `ERR_HTTP2_PROTOCOL_ERROR(-337)`、`ERR_QUIC_PROTOCOL_ERROR(-356)`、`ERR_QUIC_HANDSHAKE_FAILED(-358)`、`ERR_WS_PROTOCOL_ERROR(-145)` | 协议协商和连接状态 |
| 缓存 | `ERR_CACHE_MISS(-400)`、`ERR_CACHE_READ_FAILURE(-401)`、`ERR_CACHE_WRITE_FAILURE(-402)`、`ERR_CACHE_OPERATION_UNSUPPORTED(-403)` | 缓存读写和缓存条目 |
| 证书导入和密钥 | `ERR_PKCS12_IMPORT_BAD_PASSWORD(-701)`、`ERR_IMPORT_CERT_ALREADY_EXISTS(-704)`、`ERR_KEY_GENERATION_FAILED(-710)` | 证书、私钥和证书库 |
| DNS 安全解析 | `ERR_DNS_SECURE_RESOLVER_HOSTNAME_RESOLUTION_FAILED(-808)`、`ERR_DNS_NAME_HTTPS_ONLY(-809)`、`ERR_DNS_NO_MATCHING_SUPPORTED_ALPN(-811)` | DoH、HTTPS-only 和 ALPN |

调用 `WebResourceHandler.didFail()` 时：

- 只能传入 `WebNetErrorList` 中的失败错误码；
- 不能传 `NET_OK`；
- API version 20 起，`completeIfNoResponse=true` 时可在没有响应头的情况下自动完成请求；
- 非法错误码会触发 `17100101`。

## 废弃 API

| API | 废弃版本/状态 | 替代方案 |
| --- | --- | --- |
| `WebController` | API version 9 起不再维护，当前已废弃 | `WebviewController` |
| `getHitTestValue()` 旧接口 | API version 18 起废弃 | `getLastHitTest()` |
| `getHitTest()` 旧接口 | API version 18 起废弃 | `getLastHitTest()` |
| `getCookie()` | API version 11 起废弃 | `fetchCookieSync()` |
| `setCookie()` | API version 11 起废弃 | `configCookieSync()` |
| `deleteEntireCookie()` | API version 11 起废弃 | `clearAllCookiesSync()` |
| `deleteSessionCookie()` | API version 11 起废弃 | `clearSessionCookieSync()` |
| 旧自动填充属性 | API version 10 起废弃 | `enableAutoFill` |
| `textZoomAtio` 旧属性 | API version 9 起废弃 | `textZoomRatio` |
| `userAgent` 旧属性 | API version 10 起废弃 | `setCustomUserAgent` |
| 旧 viewport 属性 | API version 10 起废弃 | `metaViewport` |
| 旧编辑菜单属性 | API version 20 起废弃 | `editMenuOptions` |
| `onSslErrorEvent` 旧事件 | API version 9 起废弃 | `onSslErrorEventReceive` |
| `onFileSelectorShow` 旧事件 | API version 9 起废弃 | `onShowFileSelector` |
| `onUrlLoadIntercept` 旧事件 | API version 10 起废弃 | `onLoadIntercept` |
| `onRenderExited` 旧回调形式 | API version 9 起废弃 | 当前 `onRenderExited` 回调接口 |
| `HitTestType` | API version 21 起废弃 | `WebHitTestType` |

`WebDataBase` 的 Web SQL 相关管理能力不是普通“废弃 API”替代关系，而是 M132 内核后因 Web SQL 被废弃而失效。业务数据不得依赖该能力。

## 设备、版本和模型兼容

- API26 安全、网页 AI 命令、AI 会话、部分输入/滚动/媒体属性标注为 Stage 模型能力；
- `WebNativeMessagingExtensionAbility` API version 21-23 仅支持 2in1，API version 24 起增加平板；
- 智能防跟踪和广告过滤在不支持的设备上可能返回 `801`；
- `setActiveWebEngineVersion()` 必须在 `initializeWebEngine()` 前调用；
- API02 标注的 Phone、PC/2in1、Tablet、TV、Wearable 支持范围不能互相推断；
- 设备行为差异、起始 API version 和废弃版本以具体 API 条目为准，不能只看模块整体起始版本。

## 排查顺序

1. 先确认 Controller 是否绑定 Web 组件；
2. 再确认 API version、设备类型、Stage 模型和内核版本；
3. 检查权限、能力开关、初始化顺序和调用线程；
4. 按接口区分 Webview 专有错误码与 `WebNetErrorList`；
5. 检查是否使用了 API02 标记废弃或内核失效的接口；
6. 通过 DevTools、Hilog、Crashpad 或 Hypium 获取运行时证据；
7. 不以重试或吞掉异常替代根因处理。
