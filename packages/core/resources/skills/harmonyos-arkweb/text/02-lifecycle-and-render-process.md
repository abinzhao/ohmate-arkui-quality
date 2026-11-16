# Web 组件生命周期、性能指标与渲染进程异常

## 生命周期顺序与调用边界

Web 组件和网页加载过程中常用的状态与回调如下：

| 回调 | 文档定义的用途与限制 |
| --- | --- |
| `aboutToAppear` | 自定义组件创建后、`build` 前执行；可设置 Web 调试、自定义协议权限、Cookie 等。 |
| `onControllerAttached` | `WebviewController` 成功绑定 Web 组件后触发。在此之前调用 Web 相关接口会抛出 js-error。网页尚未加载完成，不能在此操作网页内容；可设置 UA、注入 JS 对象等。 |
| `getAttachState` / `waitForAttached` | 查询或等待 Controller 绑定状态；超时和组件销毁需要按 API 返回结果处理。 |
| `onLoadIntercept` | URL 加载前触发，返回 `true` 阻止当前加载，默认允许。主要用于页面跳转控制。 |
| `onInterceptRequest` | URL 或子资源请求前触发，可放行请求或返回自定义 `WebResourceResponse`。 |
| `onOverrideUrlLoading` | URL 将要加载到当前 Web 时给宿主应用控制权；返回 `true` 中止加载，返回 `false` 继续加载。与 `onLoadIntercept` 的触发时机和范围不同。 |
| `onPageBegin` | 主 frame 开始加载时触发，iframe/frameset 子内容不触发。 |
| `onProgressChange` | 报告页面加载进度；多 frame 场景下，`onPageEnd` 后仍可能继续收到。 |
| `onPageEnd` | 主 frame 加载完成时触发；不保证下一帧已经完整反映 DOM，适合在页面可调用时执行 JavaScript。 |
| `onPageVisible` | HTTP 响应主体开始加载、新页面即将可见时触发；此时 CSS、图片等资源可能尚未完成。 |
| `onRenderExited` | 渲染进程退出时触发，可释放资源、保存数据或按策略调用 `loadUrl` 恢复。 |
| `onRenderProcessNotResponding` | Web 组件无法处理输入或未按预期导航时触发；无响应持续期间可能重复触发。 |
| `onRenderProcessResponding` | 无响应状态恢复后触发。 |
| `onDisAppear` | Web 组件卸载消失时触发；自定义组件销毁时 Web 组件与 controller 解绑，JS 运行环境也会销毁。 |

`onLoadIntercept`、`onInterceptRequest`、`onOverrideUrlLoading` 和 `WebSchemeHandler` 的职责必须按 [08-network-security-and-interception.md](./08-network-security-and-interception.md) 选择。

## 页面加载性能指标

原文定义以下 Web 性能指标，仅支持在线非 PDF 网页，不支持本地网页和 PDF 网页：

- `onFirstContentfulPaint`：首次绘制文本、图像、非空白 Canvas 或 SVG；
- `onFirstMeaningfulPaint`：首次绘制页面主要内容；
- `onLargestContentfulPaint`：绘制可视区域内最大图片、文本块或视频。

这些指标可用于加载反馈、预渲染停止点和性能分析，但不等价于所有资源或动态内容已经完成。

## 渲染进程退出恢复

渲染进程可能因前端异常、系统资源紧张、OOM、crash 或正常退出而终止。多个 Web 组件共享一个渲染进程时，每个受影响的 Web 组件都可能收到退出回调。

推荐的恢复流程：

1. 在 `onRenderExited` 中读取 `event.renderExitReason`；
2. 区分 `ProcessCrashed` 与其他退出原因；
3. 为不同原因设置独立的最大重试次数；
4. 记录当前 Web 组件是否可见；
5. 可见时立即 `loadUrl`，不可见时只记录待恢复标记，等重新可见后加载；
6. 达到重试上限后停止自动加载，显示业务可理解的失败状态；
7. 在退出回调中保存必要数据并释放与页面绑定的资源。

自动重载不能无条件循环。原文示例使用崩溃重试上限 5、其他退出原因上限 10，这些是示例值，不是所有业务必须使用的固定值。

## 无响应处理

`onRenderProcessNotResponding` 可能重复上报，回调数据包含 JavaScript 栈、进程 PID 和原因；恢复后由 `onRenderProcessResponding` 通知。应用应记录证据并避免在无响应回调中执行复杂同步操作。

出现无响应、卡死、白屏或渲染进程崩溃时，主路由转：

- `arkts-runtime-fix`：获取运行时崩溃锚点；
- `harmonyos-ui-dev-debug-tuning`：获取 UI/Trace/Inspector 证据；
- `harmonyos-deveco-cli`：完成工程级 lint/build/运行验证；
- 本技能 [16-debugging-diagnosis-and-testing.md](./16-debugging-diagnosis-and-testing.md)：执行 ArkWeb 专项排查。

## 页面闪烁

Navigation 等路由跳转到 Web 页面时，系统导航栏隐藏、Web 组件重布局、HTML 背景出现和页面内容完成之间可能出现闪烁。

原文给出的直接优化是将 Web 组件 `backgroundColor` 设置为与网页背景色一致。深色模式、全屏、旋转和安全区场景也应保持 Web 容器背景与网页背景一致。

## 网页高度获取

`getPageHeight()` 在网页尚未渲染完成、图片或动态内容仍在加载时可能不准确：

- 静态网页可以在 `onPageEnd` 等回调中读取；
- 动态网页应由 H5 的 `load`、图片加载完成、全部图片完成等事件通过 JSBridge 通知应用；
- 无法使用 JSBridge 时，可根据网页复杂度采用延迟读取；
- 读取高度不能假设 `onPageEnd` 等价于动态内容完成。

## 生命周期清理

- 在 Web 组件销毁或页面切换时注销 JavaScript Proxy、关闭消息端口和 SchemeHandler 相关资源；
- 下载代理、媒体播放器、Native 回调和同层节点必须跟随组件生命周期释放；
- 不要在 controller 尚未绑定时调用依赖 Web 实例的接口；
- 不要把生命周期回调中的高耗时工作放在 UI 线程同步执行。

## API26 错误页与子 frame

API version 26.0.0 起，`setErrorPageEnabled(enable, includeSubframe)` 可以分别控制主 frame 和子 frame 错误页，`getSubframeErrorPageEnabled()` 查询子 frame 错误页开关。

- `enable` 为 `false` 时，主 frame 和子 frame 错误页都不启用；
- `includeSubframe` 为 `false` 时，只启用主 frame 错误页；
- `onOverrideErrorPage` 中可通过请求是否为主 frame 区分错误来源；
- 自定义错误页仍需处理加载失败、返回、重试和无网络状态，不能用空白页面代替错误反馈。
