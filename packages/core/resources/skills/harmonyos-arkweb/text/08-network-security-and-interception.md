# 网络安全、隐私与请求拦截

## 本地资源跨域

ArkWeb 禁止 `file` 和 `resource` 协议进行不受控的跨域访问。原文给出两种方案。

### 使用 HTTP/HTTPS 协议映射本地资源

为本地页面构造一个仅供个人或组织使用的域名，通过 `onInterceptRequest` 将 URL 映射到 rawfile 资源，并返回 `WebResourceResponse`。

响应至少需要按资源设置：

- 响应数据；
- 编码；
- MIME 类型；
- HTTP 状态码；
- 原因文本；
- `setResponseIsReady(true)`。

映射表必须精确控制 URL 和资源，不能把任意远程 URL 映射到本地文件。

### 设置允许跨域访问的路径

`setPathAllowingUniversalAccess()` 可设置 file 协议允许跨域访问的路径。允许的路径来自：

- `Context.filesDir` 及其子目录；
- `Context.resourceDir` 及其子目录；
- API version 21 起的 `Context.cacheDir` 及其子目录；
- API version 21 起的 `Context.tempDir` 及其子目录。

限制：

- 路径不符合规则时抛出错误码 401；
- 路径不能包含 `cache/web`；
- 设置路径列表后，file 协议可访问范围受该列表覆盖；
- 传入空列表时，file 协议范围遵循 `fileAccess` 规则。

该 API 会扩大本地资源访问范围，必须遵循最小权限原则，不应把根目录或不相关目录加入列表。

## 请求拦截方案选择

| 方案 | 主要用途 | 时机和范围 | 可读取数据 |
| --- | --- | --- | --- |
| `onLoadIntercept` | 页面跳转控制、重定向、页面白名单 | URL 加载前；主 URL、iframe 导航，不包含子资源 | URL、主 frame 等请求信息 |
| `onInterceptRequest` | 本地资源替换、资源策略、恶意请求处理 | 请求发起前；主 URL 和子资源 | 基本请求信息，不支持 POST Data |
| `WebSchemeHandler` | 公共请求头、跨域代理、POST、流式响应 | 请求发起前；主 URL 和子资源 | URL、method、referrer、headers、资源类型、POST body stream |

`onLoadIntercept` 只能阻止或放行当前加载行为；`onInterceptRequest` 需要一次性提供完整响应；`WebSchemeHandler` 支持通过 `WebResourceHandler` 分段提供响应。

当请求包含 POST/PUT 等 body 时，可通过 `WebSchemeHandlerRequest.getHttpBodyStream()` 获取 `WebHttpBodyStream`。使用前必须调用 `initialize()`，再根据 `getSize()`、`getPosition()`、`isChunked()`、`isEof()` 和 `isInMemory()` 读取数据。分块传输时总大小可能为 0，读取失败对应错误码 `17100022`。

原文明确不支持：

- 拦截前端 `router.push()`，因为它不一定产生新的网络请求；
- 异步决定是否拦截请求；
- 直接拦截 Ajax 原始响应。

## WebSchemeHandler 与自定义 scheme

ArkTS：

```typescript
const schemeHandler: webview.WebSchemeHandler =
  new webview.WebSchemeHandler();
this.controller.setWebSchemeHandler('https', schemeHandler);
```

SchemeHandler 需要处理：

- `onRequestStart`：判断是否接管请求；
- `onRequestStop`：结束后释放资源；
- `WebSchemeHandlerRequest`：读取 URL、method、referrer、headers、资源类型、frame URL 和 HTTP body stream；
- `WebSchemeHandlerResponse`：设置网络错误码、状态、状态文本、MIME、编码、响应头；
- `WebResourceHandler.didReceiveResponse`、`didReceiveResponseBody`、`didFinish`；
- 失败时使用 ArkWeb 定义的 `WebNetErrorList`，不能编造自定义网络错误码。
- `WebResourceHandler.didReceiveResponse()` 和 `didReceiveResponseBody()` 必须在 `didFinish()` / `didFail()` 前调用；
- API version 20 起，`didFail(code, completeIfNoResponse)` 可在没有响应头时自动结束请求；传入非法网络错误码会触发 `17100101`；
- Handler 已结束、请求未被拦截或已失效时不能继续调用，相关错误码为 `17100021`。

从 API version 20 起，可使用 `didFail(code, completeIfNoResponse)` 或对应 Native V2 接口在没有响应头时结束请求；旧方式需要先返回响应头。

自定义 scheme 必须在 Web 内核初始化前注册。Web 组件创建会触发内核初始化；需要拦截第一个请求时，应先注册 scheme，再调用 `initializeWebEngine`，最后设置处理器。ArkTS 可通过 `customizeSchemes` 注册 `WebCustomScheme`。

## 智能防跟踪

默认未启用。可通过：

- `enableIntelligentTrackingPrevention(true/false)` 开关；
- `isIntelligentTrackingPreventionEnabled()` 查询；
- `onIntelligentTrackingPreventionResult` 获取被拦截的 tracker host 和触发网站 host；
- `WebviewController.addIntelligentTrackingPreventionBypassingList` 添加应用级绕过域名；
- 对应 remove/clear API 删除或清空绕过列表。

绕过列表是应用级配置，不是单个 Web 实例配置。

## Web 代理与连接控制

API version 15 起，`ProxyConfig`、`ProxyController` 和 `ProxyRule` 可为应用内所有 Web 组件配置代理：

- `insertProxyRule(proxyRule, schemeFilter)`：为匹配协议的 URL 设置代理；
- `insertDirectRule(schemeFilter)`：为匹配协议的 URL 设置直连；
- `insertBypassRule(bypassRule)`：按主机名或域名规则绕过代理；
- `bypassHostnamesWithoutPeriod()`：无点号域名直连；
- `clearImplicitRules()`：清除 localhost 和本地 IP 的默认直连行为；
- `enableReverseBypass(reverse)`：反转 bypass 规则含义；
- `getProxyRules()`、`getBypassRules()` 和 `isReverseBypassEnabled()`：查询当前配置；
- `ProxyController.applyProxyOverride()` / `removeProxyOverride()`：应用或移除全局代理。

代理格式支持 `[scheme://]host[:port]`，scheme 为 HTTP、HTTPS 或 SOCKS；未指定端口时分别使用文档定义的默认端口。代理设置或移除后，需要等待变更回调完成，再加载页面。

API02 还定义：

- `setHttpDns()`：配置 Web 组件的 HTTPDNS 模式和 HTTPS server；server 必须使用 HTTPS，且只允许配置一个 server；
- `setConnectionTimeout()`：设置 socket 连接超时；
- `enablePrivateNetworkAccess()` / `isPrivateNetworkAccessEnabled()`：控制私有网络访问；
- `setUrlTrustList()`：设置 URL 信任列表；API26 增量支持 opaque origin 和通配符参数；
- `setHostIP()` / `clearHostIP()`：设置或清除 Host 到 IP 的映射；
- `setSocketIdleTimeout()`：设置 socket 空闲超时。

这些接口的权限、网络环境、证书、代理和服务端行为不能由 ArkWeb skill 单独推断，必要时联动 `harmonyos-remote-communication-kit`。

## 广告过滤

ArkWeb 支持 EasyList 规则：

- `WebviewController.enableAdsBlock()` 控制 Web 实例是否开启；
- `AdsBlockManager.setAdsBlockRules(path, replace)` 设置一份自定义规则，配置会持久化；
- `replace: true` 不使用内置规则，`false` 与内置规则共同使用；
- `onAdsBlocked` 上报被拦截信息。

域名策略：

- `DisallowedList` 关闭指定网页的过滤；
- `AllowedList` 重新开启指定网页的过滤；
- AllowedList 优先于 DisallowedList；
- 域名使用后缀匹配；
- 两组列表不持久化，应用重启后需要重新设置；
- Web 未开启广告过滤时，列表设置不起作用；
- 未配置列表时，已开启过滤的 Web 默认对所有网站启用。

原文给出的接口还包括两组列表的 add/remove/clear 方法，使用时按当前 API 定义核对签名。

## 坚盾守护模式的 Web 限制

坚盾守护模式会限制 WebAssembly、WebGL/WebGL2、PDF Viewer、MathML、Web Speech API、RTCDataChannel、`getUserMedia`、Service Worker、非代理 UDP 和 JIT。应用需要按实际网页能力评估兼容性，不能把受限能力描述为可用。

## 模拟点击风险检测

从 API version 23 起支持：

```javascript
window.detectSimulatedClickRiskEnhanced(0, nonce, 1)
```

原文约束：

- 仅支持 Phone；
- 30 秒最多 10 次，每个应用每台设备每天最多 20 次；
- `nonce` 长度 24-80，元素范围 -128 至 127；
- 返回 JWS 字符串，包含 Header、Payload、Signature；
- 失败错误码：`1012500001`、`1012500002`、`1012500003`、`1012500005`、`1012500006`、`1012500007`。

业务服务器需要解析 JWS、验证 Huawei CBG Device Attestation Root CA 证书链、校验 Common Name 和签名，再读取风险结果。客户端不能单独信任返回字符串。

## 安全实施原则

- 只对可信来源注入 JavaScript Proxy，并设置对象级或方法级 URL 权限；
- 本地资源跨域只放行必要目录；
- 自定义响应明确设置 MIME、状态和编码；
- 请求拦截失败时释放 Handler、RCP session、文件和端口资源；
- 远程请求代理与公共请求头属于网络通信专项能力，联动 `harmonyos-remote-communication-kit`；
- 服务器 CORS、Cookie、证书和认证问题应与服务端联合排查，不在 ArkWeb 侧猜测服务器行为。
