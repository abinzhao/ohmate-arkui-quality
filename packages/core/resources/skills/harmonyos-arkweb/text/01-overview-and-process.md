# ArkWeb 概览、权限与进程模型

## 使用场景

ArkWeb 的 `Web` 组件用于在应用中显示 Web 页面，原文覆盖三类典型场景：

- 应用集成 Web 页面，降低页面开发和运营成本；
- 浏览器类应用浏览第三方网页，并按需支持无痕浏览、广告过滤等能力；
- 小程序宿主渲染小程序页面，使用同层渲染、媒体托管等能力。

能力范围包括页面加载、生命周期、UA/Cookie/存储、权限、应用与 H5 交互、Web 安全、同层渲染、离线 Web、媒体托管、浏览器扩展通信以及调试维测。

## 在线网页权限

访问在线网页时，`module.json5` 需要声明：

```json
{
  "requestPermissions": [
    {
      "name": "ohos.permission.INTERNET"
    }
  ]
}
```

定位、摄像头、麦克风、传感器、打印和剪贴板等能力需要额外权限，不能用 `INTERNET` 替代。具体权限和用户授权流程分别见对应切片。

## 内核与设备

ArkWeb 基于 Chromium 内核。系统与内核对应关系：

| 系统版本 | 内核版本 |
| --- | --- |
| HarmonyOS 4.0 及之前 | M99 |
| HarmonyOS 4.1-5.1 | M114 |
| HarmonyOS 6.0 | M132 默认推荐；M114 可选 |
| HarmonyOS 6.1 | M132 |
| HarmonyOS 7.0 | M144 默认推荐；M132 可选 |

元服务内嵌网页需要使用官方提供的 Webview 组件，并遵循元服务内嵌页面管理规范。原文同时说明本 Kit 支持模拟器，但模拟器与真机存在通用差异，设备验证不能仅以模拟器结果替代。

API02 还提供 `ArkWebEngineVersion` 和全局内核版本选择能力。系统默认内核、M114、M132、M144 以及 `ARKWEB_EVERGREEN` 的可用性取决于目标系统；指定内核不存在时设置无效并回退系统默认内核。内核选择必须在 `initializeWebEngine()` 前完成，不能在已有 Web 组件或内核已经加载后再切换。

## 多进程架构

ArkWeb 进程包括：

- **应用进程**：主进程，包含网络、Video、Audio、IO 等线程，负责 Web 组件对外接口、回调和需要与系统服务交互的功能；
- **Foundation 进程**：管理应用进程与 Web 渲染进程的绑定关系；
- **Web 孵化进程**：孵化 Web 渲染进程和 Web GPU 进程，并执行安全沙箱降权和动态库预加载；
- **Web 渲染进程**：运行 HTML 解析、排版、绘制、渲染、JavaScript 和 WebAssembly；
- **Web GPU 进程**：处理光栅化、合成送显以及与 GPU、RenderService 的交互。

Web 内核对内存申请没有固定的上限约束，但系统资源不足仍可能终止渲染进程。内存、崩溃和白屏排查见 [16-debugging-diagnosis-and-testing.md](./16-debugging-diagnosis-and-testing.md)。

## 渲染进程模式

通过 `WebviewController.getRenderProcessMode()` 查询当前模式，通过 `setRenderProcessMode()` 设置单进程或多进程模式。

- 移动设备默认采用单进程渲染；
- 2in1 设备默认采用多进程渲染；
- 传入不在 `RenderProcessMode` 枚举范围内的值时，系统自动采用多进程渲染；
- 移动设备可共享渲染进程以节省内存，2in1 设备可使用独立进程提升安全性和稳定性；
- `terminateRenderProcess()` 会主动关闭渲染进程，并同时影响所有关联该进程的 Web 实例；
- `getAttachState()`、`on('controllerAttachStateChange')` 和 `waitForAttached(timeout)` 可用于确认 Controller 是否已绑定 Web 组件；
- 多个 Web 实例可使用相同 `sharedRenderProcessToken`，优先复用该 token 绑定的渲染进程；当进程不再关联任何 Web 组件时，绑定关系解除。

渲染进程模式会影响离线资源注入、同层渲染、内存占用和故障隔离，必须在目标场景下验证，不能只按性能直觉选择。

## 首次接入检查

接入 Web 组件前至少确认：

1. 目标系统版本、API version、设备类型和元服务/应用形态；
2. 网络或本地资源权限；
3. Web 页面是否依赖 JavaScript、DOM Storage、文件、图片、媒体或传感器；
4. 是否需要同层渲染、离线 Web、Native JSBridge 或浏览器扩展通信；
5. 需要使用的 HDS/ArkUI 宿主组件及设计、UX、无障碍要求；
6. 失败时的加载提示、重试、返回和资源释放策略；
7. 如果使用 API26 能力，确认工程为 Stage 模型，并记录设备、API version、内核版本和初始化顺序。
