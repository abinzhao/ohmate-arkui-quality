# 页面加载、导航、预加载与前进后退缓存

## 页面来源与加载方式

### 网络页面

创建 `Web` 时通过 `src` 指定初始 URL；页面加载完成后通过 `WebviewController.loadUrl()` 切换 URL。

`Web` 构造参数中的 `src` 不能通过状态变量动态改变。需要切换页面时，使用 `loadUrl()`，并配合加载回调、返回记录和错误处理。

### 本地页面

支持：

- `$rawfile('index.html')`；
- `resource://rawfile/index.html`；
- `file://` 加载应用沙箱路径，需开启 `fileAccess(true)`；
- `loadData(html, mimeType, encoding[, baseUrl])` 加载 HTML 字符串；
- `data:` URL 直接加载 HTML 字符串。

本地 HTML 引用资源时可使用 `resource://rawfile/` 或沙箱 file 路径。跨域访问限制见 [08-network-security-and-interception.md](./08-network-security-and-interception.md)。

### PDF 页面

PDF 可通过网络 URL、应用沙箱路径、`resource://rawfile` 或 `$rawfile` 加载；预览所需 `domStorageAccess(true)`、网络权限和 `fileAccess(true)` 按来源配置。详细预览能力见 [12-web-content-tools.md](./12-web-content-tools.md)。

## 页面导航

### Web 历史记录

Web 组件支持：

- `forward()`；
- `backward()`；
- `accessForward()`；
- `accessBackward()`；
- `accessStep(step)`。

调用前应检查是否存在对应历史记录。入口页面处理系统返回时，可以先判断 `accessStep(-1)`，再调用 `backward()`；没有 Web 历史记录时交给系统页面返回。

### 应用内跳转

可在 `onLoadIntercept` 中识别应用约定的自定义协议，例如 `native://`，阻止 Web 默认加载后调用 ArkUI Router。应用内页面路由属于 `harmonyos-navigation`，本切片只定义 Web 拦截入口。

### 跨应用跳转

可识别 `tel://` 等协议，在拦截回调中调用对应系统 Kit，再返回 `true` 阻止 Web 继续加载。拨号、短信、地图和其他系统能力必须转对应 Kit，不能在 ArkWeb skill 中编造通用跳转行为。

## 页面拦截入口

页面跳转控制使用 `onLoadIntercept`；网络资源和响应替换使用 `onInterceptRequest` 或 `WebSchemeHandler`。三种方案的范围、数据和线程约束见 [08-network-security-and-interception.md](./08-network-security-and-interception.md)。

## 页面加载性能

### 预解析和预连接

`WebviewController.prepareForPageLoad(url, preconnect, socketCount)` 可进行域名预解析或预连接：

- `preconnect: false`：仅 DNS 预解析；
- `preconnect: true`：预连接；
- 预连接 socket 数量最多 6 个。

可在 Web 组件显示前调用，也可在 `initializeWebEngine()` 后提前为首页准备。

`setAutoPreconnect()` 和 `isAutoPreconnectEnabled()` 控制历史高频网站的自动预连接；`initializeWebEngine()` 只能在 UI 线程调用，且全局生效。

### 页面预加载

`prefetchPage(url)` 预先下载页面的主资源和子资源，但不会执行网页 JavaScript，也不会呈现页面。适合能预测下一页面的场景。

API version 21 起可通过 `PrefetchOptions` 配置：

- `minTimeBetweenPrefetchesMs`：两次预取的最小间隔，取值范围 `[0, 500]` ms；
- `ignoreCacheControlNoStore`：是否忽略响应头 `Cache-Control: no-store`。

预取不能替代页面加载成功确认，也不能把预取结果直接当作页面已可交互。

### POST 资源预获取

`WebviewController.prefetchResource(request, headers, key, timeout)` 可预获取将要加载页面中的 POST 请求，页面加载完成后可通过 `clearPrefetchedResource([key])` 清理不再使用的缓存。请求地址、method、formData、headers、缓存 key 和超时必须按原文示例与当前 API 签名核对。

### JavaScript 字节码缓存

`precompileJavaScript()` 可在页面加载前生成脚本编译缓存，原文建议使用离线 Web 组件完成预编译、业务 Web 组件使用缓存。

缓存配置中的响应头可使用 `E-Tag` 或 `Last-Modified` 标识资源版本；资源变化时必须更新标识。通过拦截自定义 JavaScript 响应生成 CodeCache 时，可在响应头加入 `ResponseDataID`，脚本内容更新时必须同步更新该字段。

### 离线资源注入

`injectOfflineResources()` 可在页面加载前将图片、样式表或脚本资源注入内存缓存。资源配置包含 URL 列表、资源内容、响应头和资源类型。该能力依赖离线 Web、BuilderNode 和资源读取，完整流程见 [14-offline-web-and-prerender.md](./14-offline-web-and-prerender.md)。

## 前进后退缓存（BFCache）

启用 BFCache 的顺序：

1. 在 `initializeWebEngine()` 之前调用 `enableBackForwardCache()`；
2. 可通过 `BackForwardCacheSupportedFeatures` 控制是否允许同层渲染和媒体托管页面进入缓存；
3. 初始化 Web 内核；
4. 按 Web 实例调用 `setBackForwardCacheOptions()` 调整缓存数量和留存时间。

原文默认值：

- 默认只能存储一个页面；
- 页面默认可在 BFCache 中存活 600 秒。

示例可设置 `size` 和 `timeToLive`；这些值应根据内存和页面复杂度验证，不应直接视为通用推荐值。

API02 还提供 `setBlanklessLoadingWithKey()`、`setBlanklessLoadingWithParams()`、`getBlanklessInfoWithKey()`、`clearBlanklessLoadingCache()` 和 `setBlanklessLoadingCacheCapacity()`。这些接口用于无白屏加载/历史帧插帧，返回 `WebBlanklessErrorCode`，并受 API version、Stage、key 长度、持续时间和历史帧过期时间限制。具体参数与错误码见 [18-api26-security-engine-and-error-pages.md](./18-api26-security-engine-and-error-pages.md)。

## Web 组件窗口迁移

Web 组件可在不同窗口的组件树之间挂载和移除，典型场景是浏览器 Tab 拖出为独立窗口。

原文明确：

- 使用 BuilderNode、NodeController 和 NodeContainer 管理动态挂载；
- 一个 Web 组件不能同时挂载在两个父节点下；
- 窗口迁移时需要同步保留 WebviewController、节点和页面状态；
- UIContext 必须来自对应窗口；
- 通用动态节点机制转 `harmonyos-custom-ability`，窗口和多窗能力转 `harmonyos-window-management`。

## 加载失败时的顺序

1. 检查网络状态和 `ohos.permission.INTERNET`；
2. 检查 `javaScriptAccess`、`fileAccess`、`domStorageAccess`、图片和在线图片开关；
3. 检查 URL、资源协议和 CORS/Mixed Content；
4. 检查 UA 兼容；
5. 检查渲染模式、FIT_CONTENT 和 Web 高度；
6. 检查 `onErrorReceive`、`onHttpErrorReceive`、`onSslErrorEvent`、`onHttpAuthRequest`、`onClientAuthenticationRequest`；
7. 通过 DevTools、Hilog、Crashpad 和渲染进程回调收集证据。
