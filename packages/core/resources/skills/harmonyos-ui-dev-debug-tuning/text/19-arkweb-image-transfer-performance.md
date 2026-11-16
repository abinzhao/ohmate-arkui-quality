# 19 ArkWeb、图片白块与上传下载性能

来源：`docs/关键场景示例.md` L7462-L11254

## 上传下载

- 系统内提供 `http` 与 `request` 模块；文档中的文件上传下载优化主线使用 `request` / `request.agent`。
- `request.agent` 提供任务管理、暂停、恢复、删除、前台/后台任务、任务状态与进度查询，并可整合通知。
- 大文件上传下载应优先评估断点续传；下载断点续传基于 HTTP `Range` 字段，任务暂停并重启时可自动设置 `Range`。
- 多文件下载应为每个任务注册独立监听回调，管理进度、暂停、完成、失败等状态。
- 对大量小文件，可先压缩打包减少请求次数；对重复大文件，可结合 hash / MD5 进行服务端秒传判断。

路由：`request` 与压缩能力转 `harmonyos-basic-services-kit`，文件 hash / fileIo 转 `harmonyos-core-file-kit`。

## ArkWeb 加载优化

- Web 页面加载优化包括预启动 Web 渲染进程、预解析/预连接、预下载、预渲染、预取 POST、JavaScript 字节码缓存、离线资源注入和资源拦截加速。
- 预启动 Web 渲染进程需创建空白 ArkWeb 组件；文档示例提示预创建一个空白 Web 组件约消耗 200MB 内存，建议后续页面复用。
- `WebviewController.prepareForPageLoad(url, true, number)` 可预连接；第二个参数为 `false` 时仅 DNS 预解析。
- `prefetchPage()` 可提前下载主资源和子资源，不执行 JavaScript、不呈现网页，缓存时效为 5 分钟。
- `prefetchResource()` 预取 POST 当前仅支持 `Content-Type: application/x-www-form-urlencoded`，最多预取 6 个，第 7 个会自动清除最早缓存；正式请求需设置 `ArkWebPostCacheKey`。
- 预编译 JavaScript 仅支持 HTTP / HTTPS 协议请求的 JavaScript 文件，不支持 ES6 Module、本地 JavaScript 文件；需通过 `E-Tag` 或 `Last-Modified` 标记缓存版本。
- 资源拦截替换生成字节码缓存时，`ResponseDataID` 用于区分内容是否变化；内容变更时需同步变更。

路由：标准 Web API 细节转 `harmonyos-arkweb`。

## 离线 Web 与功耗边界

- 离线 Web 预渲染可降低首次显示时延，但若后台仍活跃可能引起 Buffer 空跑。
- 离线 Web 完成首次有效绘制后，应调用 `WebviewController.onInactive()` 进入冻结状态；需要显示时再调用 `onActive()`。
- 使用 `preloadItems()` 或 Tab + Web 场景时，应额外检查 Web 活跃/冻结状态，避免不可见 Web 持续生产 Buffer。

## JSBridge

- 具备 C++ 侧环境的应用，可使用 ArkWeb NDK 侧 JSBridge 接口减少 ArkTS 环境冗余切换。
- 不具备 C++ 侧环境时，使用 ArkWeb 侧 JSBridge 接口。
- 异步 JSBridge 调用适用于 H5 调用 ArkTS / C++ 注册函数且无需等待结果的场景，可避免同步调用在主线程负载重时阻塞 Web 线程。

## Image 白块

- 网络图片过大、下载和解码耗时较长时，`Image` 可能出现长时间白块。
- 文档示例在父组件 `aboutToAppear` 提前下载网络图片并缓存到应用沙箱，子页面读取已缓存图片刷新显示。
- 网络图片需声明 `ohos.permission.INTERNET`。
- 预下载和缓存逻辑属于业务链路，`Image` 组件本身只负责显示；下载、文件访问和缓存策略需联动对应 skill。

## 不实现内容

- 不编造 ArkWeb 预处理接口以外的缓存策略、Web 内核行为或 POST 预取支持范围。
- 不将图片预下载示例扩展为通用图片加载框架。
- 不承诺 `request.agent` 对所有服务端都能断点续传；服务端需支持 Range / 文件校验相关协议。
