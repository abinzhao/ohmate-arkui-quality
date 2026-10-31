# 原生 Preview 画面核对

发行 ZIP：`003b1712d0e991c107d7e6d9070fadd7333fa181d196d9afe24ab64e6800dee2`。

[原始结果](../../../evidence/c926abc1b89ac3701132a4945964df7c5528263c0e5f714369ccc18a8740955c.json.gz)包含四项实际宿主检查及示例源码。[原生画面](./preview-pixels.png)为 DevEco Previewer 的 JCEF 浏览器通过公开 `CefDevToolsClient.Page.captureScreenshot` 返回的 PNG，996×1494，SHA-256 `1bf06d8b4f3ba6e5592481c8b34d8d09d4a5b237c2710a4ce763cf6ae21822ac`。

画面视觉核对结果：显示路径 `entry : /ohmate_examples/OHMate_e9e7debd0430`，组件区域显示“质量状态”，与消费工程 `QualityCard` 默认 `@Param title` 一致；没有编译错误或加载占位。浏览器实际 DOM 为 `complete`，渲染 Canvas 为193×56。此结果证明插件触发的组件示例已进入原生 Preview 并产生实际像素。

`CefBrowser.createScreenshot`在当前窗口式渲染模式抛出 `Unsupported for windowed rendering`，失败原文保留在[记录](./preview-pixels-windowed-before.json)。测试改用公开 DevTools 捕获，不修改宿主SDK。`hasDocument()`的返回值不作为DOM就绪证据；独立检查实际 `document.readyState`、示例路径、Canvas和PNG。

重复执行前重置目录分类与搜索条件，避免上一次交互保留的筛选使测试分母错误。捕获API、过滤复位均位于独立验收插件及脚本，不进入产品ZIP。

范围：API26、当前 DS-261 宿主和本组件。此截图不是操作系统桌面截图，不证明前台键盘、中文输入法、读屏或设备行为通过。
