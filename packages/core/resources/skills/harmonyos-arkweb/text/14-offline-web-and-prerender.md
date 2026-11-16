# 离线 Web、预启动、预渲染与资源注入

## 能力定义

离线 Web 组件是预先创建但尚未挂载到可见组件树的 Web 组件，基于 `NodeContainer`、`NodeController`、`BuilderNode` 和 `FrameNode` 实现。

用途：

- 提前启动 Web 渲染进程；
- 预渲染高命中率页面；
- Tab 页面快速显示；
- 复用 Web 组件，减少创建和销毁；
- 将脚本、图片和样式资源提前注入内存缓存。

创建离线 Web 会占用较多内存，原文给出的单个组件经验值约为 200MB；此值不是所有设备的固定保证。

## 基本架构

1. 在 `loadContent` 后获取窗口 `UIContext`；
2. 使用 `BuilderNode` 命令式创建封装 `Web` 的 Builder；
3. 使用 `NodeController.makeNode` 返回 Web 的 FrameNode；
4. 通过 `NodeContainer` 在需要的页面挂载；
5. 不展示时保持节点脱离可见组件树；
6. 页面切换时通过 Controller 和 NodeController 控制复用、释放和重建。

离线节点只能在明确的窗口 UIContext 下创建，不能把不同窗口的 UIContext 混用。

## 创建与挂载限制

- 建议每个窗口只使用一个 Web 组件；
- 创建离线 Web 必须在 `loadContent` 后；
- 一个 Web 节点不能同时挂载在两个父节点下；
- NodeContainer 绑定状态需要通过 NodeController 的 `onBind` / `onUnbind` 或等效状态跟踪；
- 未绑定的节点才适合释放；
- 强制释放已绑定节点可能导致 NodeContainer 白屏。

## 预启动渲染进程

预启动是在用户进入 Web 页面之前创建一个空白 Web 组件，例如加载 `about:blank`，用于提前启动 Web 渲染进程。

原文边界：

- 单渲染进程模式下效果更明显；
- 建议至少保持一个 Web 组件处于活动状态；
- 额外 Web 组件会产生内存开销；
- 预启动只优化 Web 渲染进程启动，不等价于页面资源已加载。

## 预渲染 Web 页面

预渲染是让不可见 Web 组件处于 Active 状态，后台加载页面并完成首屏渲染。

典型流程：

1. 创建离线 Web；
2. 页面开始加载时调用 `controller.onActive()`；
3. 通过 `onFirstMeaningfulPaint` 识别主要内容完成；
4. 调用 `controller.onInactive()` 停止后台渲染；
5. 页面展示前重新调用 `onActive()` 或按当前 API 规则恢复。

原文限制：

- 需要明确预渲染的目标资源；
- 不建议预渲染自动播放音视频页面；
- 页面完成预渲染后应立即停止，避免持续发热和功耗；
- 高命中率页面才值得预渲染，低命中率会浪费内存和算力。

## 复用与释放

复用流程：

1. 当前页面不再使用时，将 Web 加载到 `about:blank`；
2. 释放页面引用和业务回调；
3. 新页面复用该 controller，调用 `loadUrl` 加载目标 URL；
4. 重新建立页面相关的 Proxy、消息端口、下载代理和媒体资源。

释放流程：

1. 确认 NodeContainer 未绑定；
2. 释放 BuilderNode 或其根节点；
3. 调用 NodeController 重建，使 NodeContainer 脱离旧节点；
4. 从 URL/节点 Map 中删除引用；
5. 切前台时按需恢复。

应用前后台可以在 UIAbility 的 `onBackground` 和 `onForeground` 中批量回收和恢复，但必须区分已绑定节点，不能为了省内存让当前页面白屏。

## JavaScript 预编译缓存

`precompileJavaScript(url, content, options)` 可为页面加载前的 JavaScript 资源生成编译缓存。

原文流程：

- 使用专门的离线 Web 组件；
- 读取 rawfile 或网络资源内容；
- 设置 `CacheOptions.responseHeaders`；
- 使用 `E-Tag` 或 `Last-Modified` 标识资源版本；
- 业务 Web 组件按相同 URL 使用缓存。

资源版本变化时必须更新响应头标识。预编译使用的资源内容和业务页面资源必须保持契约一致。

## 离线资源注入

`injectOfflineResources()` 可将图片、样式表和脚本放入内存缓存。

资源配置包含：

- `urlList`；
- `resource`；
- `responseHeaders`；
- `OfflineResourceType`；
- 本地 rawfile 路径。

原文示例使用专门的离线注入 Web 组件读取资源，再在业务 Web 组件中加载相同 URL。资源类型和响应头应与网页 `<script>`、图片和样式引用匹配。

## 功耗与错误边界

- 不可见 Web 不应长期处于 Active；
- `onInactive` 不是释放组件，仍需在不再使用时释放节点和 Web 资源；
- 预渲染结束后页面仍可能有后续动态请求，不能把首个有效绘制描述为所有内容完成；
- 释放时必须关闭消息端口、注销 Proxy、停止下载和媒体；
- 预渲染或注入失败应记录 URL、资源名和错误码，并允许业务 Web 走正常网络加载或原始请求。

底层 NodeController/BuilderNode 规则转 `harmonyos-custom-ability`；宿主 UI 状态规则转 `arkts-state-management-v2`。
