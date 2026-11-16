# 网页内容处理、打印、PDF、菜单、剪贴板与长截图

## 打印网页

### W3C 打印

网页可以调用 `window.print()`。应用需要：

- 在 `module.json5` 声明 `ohos.permission.PRINT`；
- 可通过 CSS `@media print` 控制打印样式；
- Web 组件开启 JavaScript；
- 网页或 iframe 调用 `window.print()`。

### 应用侧打印

应用侧可调用 `createWebPrintDocumentAdapter()` 创建打印适配器，再将适配器交给 Basic Services Kit 的打印接口。打印 API 和打印任务生命周期转对应基础服务 skill。

## 保存网页为 PDF

从 API version 14 起，WebviewController 支持 `createPdf()`：

1. 页面渲染完成后调用 `createPdf`；
2. 传入 `PdfConfiguration`；
3. 获取 `PdfData`；
4. 通过 `pdfArrayBuffer()` 获取二进制数据；
5. 使用 Core File Kit 写入 PDF 文件并关闭文件。

`PdfConfiguration` 可配置：

- `width`、`height`；
- `marginTop`、`marginBottom`、`marginLeft`、`marginRight`；
- `shouldPrintBackground`。

原文建议使用 H5 `@media print` 优化 PDF 排版。网络 PDF 需要 `ohos.permission.INTERNET`。

## PDF 预览

Web 可加载：

- 网络 PDF；
- 应用沙箱内 PDF，需 `fileAccess(true)`；
- `resource://rawfile/test.pdf`；
- `$rawfile('test.pdf')`。

PDF 预览页面会使用 `window.localStorage` 记录侧导航状态，因此需要 `domStorageAccess(true)`。

URL fragment 支持：

- `nameddest=destination`；
- `page=pagenum`；
- `zoom=scale,left,top`；
- `toolbar=1/0`；
- `navpanes=1/0`；
- HarmonyOS 6.0 起的 `pdfbackgroundcolor=RRGGBB`。

从 API version 20 起：

- `onPdfLoadEvent`：PDF 加载成功/失败；
- `onPdfScrollAtBottom`：PDF 滚动到底部。

Web PDF 预览可能存在掉帧；流畅度要求高时，原文建议使用 `PdfView` 或 PDF.js，具体 PDF 服务转 `harmonyos-pdf-service-skill`。

## 安全区域与网页避让

开启窗口全屏或 Web `expandSafeArea` 后，网页可能扩展到状态栏、挖孔区和导航栏。网页侧使用：

```html
<meta name="viewport" content="width=device-width, viewport-fit=cover">
```

`viewport-fit`：

- `auto`：默认，与 `contain` 表现一致；
- `contain`：网页内容限制在安全区域；
- `cover`：网页覆盖可视窗口，需要自行避让。

原文说明：开启沉浸式效果时，Web 当前不支持通过 `viewport-fit=contain` 将内容限制在安全区域，表现与 `cover` 一致。

网页使用：

```css
.title-bar {
  padding-top: env(safe-area-inset-top);
}

.tabs {
  height: calc(env(safe-area-inset-bottom) + 40px);
}
```

`safe-area-inset-top/right/bottom/left` 的大小写敏感，可和 `calc`、`min`、`max` 组合。ArkUI 窗口、沉浸式和多窗规则转 `harmonyos-immersive-effects`、`harmonyos-window-management`。

## 菜单

### 文本选择菜单

通过 `editMenuOptions`：

- `onCreateMenu` 过滤、增加或调整菜单项；
- `onMenuItemClick` 处理点击；
- 返回 `false` 执行系统默认逻辑；
- 返回 `true` 拦截系统逻辑；
- 无菜单项时可用于禁用长按选择菜单。

可处理 Cut、Copy、Paste、Select All 等系统菜单项。系统菜单样式不能完全自定义。

### 上下文菜单

通过 `onContextMenuShow` 获取：

- `WebContextMenuParam`；
- 点击位置；
- 图片、链接和文本信息；
- `WebContextMenuResult`。

应用可使用 ArkUI `Menu` 和 `bindPopup` 自定义菜单，并通过 result 执行 copy、copyImage、paste、cut、selectAll、closeContextMenu 等操作。

### 选择菜单

通过 `bindSelectionMenu` 绑定图片、链接或文本的长按菜单：

- API version 20 起支持长按超链接菜单；
- `WebElementType` 区分 IMAGE、LINK、TEXT；
- `WebResponseType.LONG_PRESS` 配置触发方式；
- 可配置预览 Builder、菜单出现/消失回调和 `MenuType`；
- 预览 Builder 内的 Web 组件不会接收事件，需要设置不可交互行为。

保存网页图片涉及 SaveButton、Core File Kit、HTTP 下载和 Media Library，分别转对应专项 skill。

## 剪贴板

### ArkUI 菜单/快捷键

Web 菜单可调用 `cut`、`copy`、`copyImage`、`paste`、`pasteAndMatchStyle`。物理键盘支持 Ctrl+X、Ctrl+C、Ctrl+V。

通过 `paste`、`pasteAndMatchStyle`、W3C `read` 和 `readText` 读取剪贴板需要：

```json
{
  "name": "ohos.permission.READ_PASTEBOARD"
}
```

### W3C Async Clipboard

- `navigator.clipboard.writeText()`；
- `navigator.clipboard.write()`；
- `navigator.clipboard.readText()`；
- `navigator.clipboard.read()`。

### Clipboard Event

网页可监听 `copy`、`paste`、`cut`，通过 `event.clipboardData` 读写数据并使用 `preventDefault()` 改变默认行为。

`copyOptions` 可设置：

- `CopyOptions.None`；
- `CopyOptions.InApp`；
- `CopyOptions.LocalDevice`，默认值。

剪贴板读取属于基础服务权限，Web 只负责网页事件和 ArkWeb 连接。

## 智能分词

从 API version 20 起，设置 `enableDataDetector(true)` 可识别并高亮：

- 电话；
- 链接；
- 邮箱；
- 地址；
- 时间。

`dataDetectorConfig.types` 为空时识别所有类型。识别规则：

- 不处理输入框和可编辑区域；
- 不处理 `<a>` 内文本；
- 不处理跨域 iframe 或两层以上嵌套 iframe；
- 跨 DOM 节点的实体不识别；
- 页面变化后新出现的实体不会自动重新高亮。

`enablePreviewMenu` 开启实体长按预览。API version 22 起，`enableSelectedDataDetector` 可单独控制文本选择 AI 菜单。选中文本 UTF-8 编码不超过 255 字节、只包含一个匹配实体且不处于全选状态时，可能显示 AI 菜单。

## 网页长截图

### 滚动截图

适合动态资源、复杂页面和固定标题头：

1. 读取 Web 组件宽高和页面总高度；
2. 使用 `scrollBy` 分段滚动；
3. 使用组件截图获取每段 PixelMap；
4. 根据滚动偏移合并图片；
5. 完成后恢复页面滚动位置。

### webPageSnapshot

适合结构简单、静态元素的页面：

1. 在 Web 初始化阶段调用 `enableWholeWebPageDrawing()`；
2. 通过 JavaScript 获取 `document.documentElement.scrollWidth/scrollHeight`；
3. 调用 `webPageSnapshot({ id, size })`；
4. 获取 `imagePixelMap`。

使用网络 HTML 时仍需 `ohos.permission.INTERNET`。PixelMap、截图和图片保存分别转 ArkGraphics、UI 系统场景和媒体库 skill。
