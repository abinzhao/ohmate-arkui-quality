# ArkWeb 调试、崩溃、白屏与自动化测试

## DevTools 调试前置

应用侧先调用：

```typescript
webview.WebviewController.setWebDebuggingAccess(true);
```

无线调试从 API version 20 起支持指定 TCP 端口：

```typescript
webview.WebviewController.setWebDebuggingAccess(true, port);
```

调试网页前需要：

- 应用已加载 Web 页面；
- 应用已开启 Web 调试；
- module.json5 声明 `ohos.permission.INTERNET`；
- 无线场景中设备与电脑在同一局域网且端口可访问；
- USB 场景中已开启开发者模式和 USB 调试；
- HDC 能发现设备。

## Chrome DevTools 连接

电脑端打开：

```text
chrome://inspect/#devices
```

无线调试：

1. 勾选 `Discover network targets`；
2. 配置设备 IP 和 `setWebDebuggingAccess` 使用的端口；
3. 等待 Web 页面出现在设备列表。

USB 调试：

1. 使用 `hdc list targets` 确认设备；
2. 使用 `hdc shell`；
3. 查询 `cat /proc/net/unix | grep devtools`；
4. 用 `hdc fport tcp:<port> localabstract:webview_devtools_remote_<pid>` 转发；
5. 用 `hdc fport ls` 确认转发；
6. 在 Chrome 中配置 `localhost:<port>`。

应用重启后 PID 可能变化，旧端口映射会失效。设备断连或 HDC 服务重启也会清空映射。若同时使用 HDC 和 ADB，ADB 可能干扰 WebSocket 连接。

## DevTools 排查内容

白屏或加载异常时优先查看：

- Console：JavaScript、CORS、Mixed Content、scheme 错误；
- Network：主资源、子资源、404、超时和 HTTP 状态码；
- Elements：DOM 结构、元素是否完整；
- 页面资源是否因 UA、文件访问、图片开关或 DOM Storage 失败。

如果出现 `ERR_FAILED`，需要通过 DevTools 进一步区分跨域、资源 404、JavaScript 异常或 Service Worker 问题。

## Crashpad

ArkWeb 渲染进程崩溃后，Crashpad 会在应用主进程沙箱记录 `.dmp` 文件：

```text
/data/storage/el2/log/crashpad
```

原文排查流程：

1. 通过 Hilog 查找 Crashpad 接收信号和 dmp 路径；
2. 将 dmp 复制到可查看的应用沙箱路径；
3. 使用 Breakpad 的 `minidump_stackwalk` 解析；
4. 读取 Crash reason、crash address、崩溃线程和 so 偏移；
5. 对带符号 so 使用 SDK 中的 `llvm-addr2line` 定位源码。

典型日志：

- `StartRenderProcess failed`：渲染进程启动失败；
- `MEMORY_PRESSURE_LEVEL_CRITICAL`：整机内存压力达到阈值；
- `crashpad ... HandlerCrash`：渲染进程 crash；
- `SharedContextState context lost via Skia OOM`：共享内存不足；
- `INFO: request had no response within 5 seconds`：网络超时；
- `final url: ..., error_code ...`：主资源加载失败。

崩溃诊断不能仅凭一个日志关键词下结论，需要结合版本、页面、进程、内存和复现步骤。

## Web 白屏排查

### 权限和网络

检查：

- 设备是否联网；
- 内置浏览器是否能访问目标 URL；
- 是否声明 `ohos.permission.INTERNET`；
- `domStorageAccess` 是否开启；
- `fileAccess` 是否开启；
- `imageAccess` 和 `onlineImageAccess` 是否开启；
- `javaScriptAccess` 是否开启。

### 渲染和布局

检查：

- 异步渲染 Web 高度是否超过 7,680px；
- FIT_CONTENT 是否使用同步渲染；
- 是否关闭过滚动；
- 是否使用了不兼容的 `vh` 高度；
- 是否错误设置键盘避让；
- WebViewController 是否仍然有效；
- Web 组件是否真正可见并已挂载。

### Web 错误回调

关注：

- `onErrorReceive`：资源加载失败，例如未知 scheme；
- `onHttpErrorReceive`：服务器返回 HTTP 错误；
- `onHttpAuthRequest`：服务器返回 407，需要认证；
- `onClientAuthenticationRequest`：服务器请求客户端证书；
- `onSslErrorEvent`：证书错误。

错误码应对照 ArkWeb 网络错误列表，不要编造错误解释。

API26 错误页和网页 AI 命令排查补充：

- 主 frame 或 iframe 错误页异常：检查 `setErrorPageEnabled(enable, includeSubframe)`、`onOverrideErrorPage` 和 `isMainFrame()` 判断；
- `executeAIPageCommand()` 返回空字符串时，先区分网页不可用、命令无法执行和命令没有结果；
- AI 命令返回非空字符串时，按 API02 定义解析 JSON，重点检查 `method`、`params`、DOM 节点 id/XPath 是否来自当前页面；
- 网页元素截图不支持跨域 iframe 内部元素和同层渲染 ArkUI 组件，不能把这类空结果判定为普通截图故障；
- 命令错误码 `110`、`115`、`200`-`203`、`250`-`254`、`300`-`307`、`350`、`352`、`390`、`392` 应按 [19-api26-ai-page-and-session.md](./19-api26-ai-page-and-session.md) 的协议解释。

### UA 与跨域

用 DevTools 查看请求头中的 UA，比较默认 UA 与自定义 UA 是否保留 `OpenHarmony`、设备类型和 `Mobile`。

可信本地资源的跨域问题按 [08-network-security-and-interception.md](./08-network-security-and-interception.md) 选择 URL 映射或受限路径放行方案。

### 渲染进程和内存

根据 Hilog 检查：

- 渲染进程是否启动；
- 是否存在 OOM 或内存压力；
- 是否出现 Skia context lost；
- Web 是否异常退出；
- 是否因共享渲染进程影响多个 Web 实例。

## 页面加载过程日志

正常加载可能包含：

- `NWebRenderMain start`；
- `RendererMain startup`；
- `render thread init`；
- 收到主资源 response；
- main frame commit；
- page load start；
- `OnNavigationEntryCommitted`；
- `load_timing_info`；
- `MarkFirstContentfulPaint`；
- `OnPageVisible`；
- `OnFirstContentfulPaint`；
- `content load finished`；
- `OnLoadEnd`；
- `OnFirstMeaningfulPaint`。

日志顺序只能作为定位线索，不能替代 Web 回调和 DevTools 证据。

## Hypium 自动化测试

ArkWeb 页面可使用 Hypium 集成 Selenium 和 ChromeDriver：

1. 搭建 Hypium/Python UI 测试环境；
2. 安装 Selenium；
3. 准备与 Chromium 版本匹配的 ChromeDriver；
4. 将 Driver 放入测试资源目录；
5. 使用 `WebDriverSetupTool.set_chromedriver_exe_path` 指定文件，或 `set_chromedriver_exe_search_path` 指定目录；
6. 连接目标应用 WebView；
7. 使用 Selenium API 导航、查找元素和交互；
8. 测试结束调用 `close`。

搜索目录时，下级目录名按原文规则使用 `chromedriver_<版本号>`。Driver 版本必须与目标 ArkWeb Chromium 主版本匹配。

## 验证边界

- DevTools 可以证明网页侧 DOM、网络和 JS 现象，不能单独证明应用所有状态正确；
- Hypium 连接成功不等价于所有设备形态通过；
- Crashpad dmp 解析依赖符号文件，缺少符号时只能得到有限堆栈；
- 无真机、HDC 或 ChromeDriver 时，应明确报告未验证的设备链路；
- UI、设计、UX、权限和错误恢复仍需按编排器要求完成前后置复检。
