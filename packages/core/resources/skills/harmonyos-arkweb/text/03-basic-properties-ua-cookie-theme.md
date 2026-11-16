# User-Agent、Cookie、缓存、存储与深色模式

## User-Agent 结构

ArkWeb 默认 UA 由设备类型、操作系统、版本、兼容 Chrome 版本、ArkWeb 版本和扩展区组成。典型结构为：

```text
Mozilla/5.0 ({DeviceType}; {OSName} {OSVersion}) AppleWebKit/537.36
(KHTML, like Gecko) Chrome/{ChromeCompatibleVersion}.0.0.0 Safari/537.36
  ArkWeb/{ArkWeb VersionCode} {DeviceCompat} {扩展区}
```

字段含义：

- `DeviceType`：`Phone`、`Tablet` 或 `PC`；
- `OSName`：默认 `OpenHarmony`；
- `OSVersion`：系统版本的两位数字形式；
- `ChromeCompatibleVersion`：与 Chromium 主版本对应；
- `ArkWeb VersionCode`：ArkWeb 版本号；
- `DeviceCompat`：手机默认包含 `Mobile`，其他设备默认为空；
- 扩展区：三方应用可追加应用标识。

网页侧建议优先识别 `OpenHarmony`，并使用 `DeviceType` 区分设备。若 UA 同时包含 `OpenHarmony` 和其他操作系统名称，应先处理 `OpenHarmony` 分支。

## UA API 与优先级

原文给出的接口：

- `getUserAgent()`：获取当前 Web 实例默认 UA；
- `setCustomUserAgent()`：设置当前 Web 实例 UA，会覆盖系统 UA；
- `getCustomUserAgent()`：获取当前 Web 实例自定义 UA；
- `WebviewController.getDefaultUserAgent()`：获取系统默认 UA；
- `setAppCustomUserAgent()`：从 API version 20 起设置应用级 UA；
- `setUserAgentForHosts()`：从 API version 20 起为指定网站设置应用级 UA。
- `UserAgentMetadata` / `UserAgentBrandVersion`：从 API version 24 起可配置 UA Client Hints 使用的品牌、版本、平台、架构、设备形态等字段，接口受 Stage 模型约束。
- `setUserAgentClientHintsEnabled()`：控制 UA Client Hints 是否启用；`setUserAgentMetadata()` 和 `getUserAgentMetadata()` 按指定 UA 查询或设置元数据。

优先级从高到低：

1. `setCustomUserAgent`，仅当前 Web 组件；
2. `setUserAgentForHosts`，应用内访问指定网站的 Web 组件；
3. `setAppCustomUserAgent`，应用内所有 Web 组件；
4. ArkWeb 默认 UA。

设置策略：

- Web 组件使用 `src` 初始化 URL 时，建议在 `onControllerAttached` 设置当前实例 UA；
- 不建议在 `onLoadIntercept` 设置 UA，原文指出可能概率性失败；
- 建议先读取默认 UA，再在末尾追加应用标识，避免丢失 `OpenHarmony`、设备和内核字段；
- 应用级 UA 应在 Web 组件创建或 `loadUrl` 前配置。

## Cookie

WebCookieManager 可通过 `configCookieSync()` 等接口配置 Cookie。SameSite 未指定时默认是 `Lax`，跨站请求不会携带 Cookie。

原文明确的持久化边界：

- Cookie 每 30 秒周期性写入磁盘；
- 可使用 `saveCookieAsync` 强制落盘；
- PC/2in1 和 Tablet 不会持久化 session Cookie，即使调用 `saveCookieAsync` 也不会写入磁盘；
- 跨站 Cookie 是否发送还受 SameSite、Secure 和第三方 Cookie 设置影响。
- API version 26.0.0 起，`fetchCookieSync()` 和 Promise 形式的 `fetchCookie()` 支持 `incognito` 与 `includePartitionedCookies`，用于区分隐私 Cookie 和第一方 partitioned Cookie；
- `putAcceptCookieEnabled()` / `isCookieAllowed()` 控制和查询 Cookie 总开关；
- `putAcceptThirdPartyCookieEnabled()` / `isThirdPartyCookieAllowed()` 控制和查询第三方 Cookie；
- `clearAllCookies*()` 清除持久化和会话 Cookie，`clearSessionCookie*()` 只清除会话 Cookie；
- `getCookie()`、`setCookie()`、`deleteEntireCookie()`、`deleteSessionCookie()` 在 API02 中标记为 API version 11 起废弃，应使用对应的新接口。

从 API version 22 起，可调用 `WebCookieManager.setLazyInitializeWebEngine(true)`，在部分 Cookie 配置场景下跳过 ArkWeb 内核初始化以降低耗时。

## 缓存与 DOM Storage

`cacheMode` 支持四种模式：

| 模式 | 行为 |
| --- | --- |
| `Default` | 优先使用未过期缓存，无缓存时访问网络 |
| `None` | 使用缓存；缓存没有资源时访问网络 |
| `Online` | 不使用缓存，全部从网络获取 |
| `Only` | 仅从缓存加载 |

`removeCache(true)` 同时清除 ROM 和 RAM 缓存，传 `false` 时只清除 RAM 缓存。

DOM Storage 包含 Session Storage 和 Local Storage，通过 `domStorageAccess(true)` 开启。单个应用静态资源缓存大小限制为 100M。

## Web SQL 与 HTTP 认证凭据

`WebDataBase` 提供 `getHttpAuthCredentials()`、`saveHttpAuthCredentials()`、`existHttpAuthCredentials()` 和 `deleteHttpAuthCredentials()`，用于管理 Web 组件 HTTP 认证凭据。调用这些接口前需要先加载 Web 组件。

API02 明确说明：ArkWeb 内核升级到 M132 后，因内核废弃 Web SQL，`WebDataBase` 下 Web SQL 数据库管理相关能力失效。它不能替代 `harmonyos-arkdata`、Preferences 或其他业务数据存储能力。

`WebStorage` 用于查询或删除 Web Storage origin、quota 和 usage。它仍属于 Web 页面存储管理，不等价于应用业务数据库。

## 深色模式

### Web 侧开关

`darkMode()` 支持：

- `WebDarkMode.Off`：关闭 Web 深色模式；
- `WebDarkMode.On`：开启 Web 深色模式；
- `WebDarkMode.Auto`：跟随系统深色模式。

深色模式开启后，网页可通过 `color-scheme` 和 `prefers-color-scheme: dark` 定义样式。若网页未适配，使用 `forceDarkAccess(true)` 可尝试强制转换颜色，但不能保证所有网页颜色、字体和布局符合预期。

`forceDarkAccess()` 仅在 Web 深色模式开启时生效。网页全局声明支持深色配色方案时，网页整体色值不会被 Web 强制转换；元素自定义颜色也可能不受 `color-scheme` 影响。

### 网页侧 CSS

```html
<meta name="color-scheme" content="light dark">
<style>
  body {
    background: white;
  }
  @media (prefers-color-scheme: dark) {
    body {
      background: black;
      color: lightyellow;
    }
  }
</style>
```

### 宿主背景色

Web 组件默认背景色为白色；强制深色模式下默认背景色变为黑色。旋转、尺寸变化或页面跳转过程中可能露出 Web 背景，因此应将 `backgroundColor` 与网页背景保持一致。

系统主题跟随时，应用侧需要监听系统颜色模式并更新宿主背景；新增宿主 UI 状态必须使用状态管理 V2，不能照搬原文中的 `AppStorage`、`@StorageProp` 和 `@Watch` V1 示例。

## 排查重点

- 网页未变深：确认 `darkMode` 已设置为 `On` 或 `Auto`，再确认网页 CSS 是否定义深色样式；
- 强制深色异常：确认网页是否已有自定义颜色或 `color-scheme`，优先让网页自行适配；
- 背景变深：检查网页是否透明或未设置背景，以及 Web 组件是否设置了深色 `backgroundColor`；
- 页面显示电脑版/移动版：检查 UA 中的 `DeviceType`、`Mobile` 和 `OpenHarmony` 标识；
- 页面循环跳转：检查关联网站的 UA 是否设置冲突；
- 下载到错误平台安装包：检查服务端解析 UA 的优先级是否先处理 `OpenHarmony`。
