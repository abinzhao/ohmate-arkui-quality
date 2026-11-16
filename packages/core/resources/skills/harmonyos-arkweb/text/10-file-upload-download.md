# 网页文件上传、选择与下载

## 文件上传入口

网页 `<input type="file">` 触发 `onShowFileSelector`。应用可以：

- 返回 `false`，使用 ArkWeb 默认文件选择行为；
- 返回 `true`，拦截默认行为并使用自定义 Picker、图库或相机；
- 在 `event.result` 上调用 `handleFileList` 把选中的路径交给 Web。

自定义处理时不要同时启动应用 Picker 和 ArkWeb 默认弹窗。

## 文件管理器选择

应用侧可使用 Core File Kit 的 `DocumentViewPicker.select()`：

1. 创建 `DocumentSelectOptions`；
2. 调用选择器；
3. 获取 URI；
4. 调用 `event.result.handleFileList([uri])`。

具体 Picker API、URI 授权和文件生命周期转 `harmonyos-core-file-kit`。

## 图库选择

原文使用 Media Library Kit：

- 创建 `PhotoSelectOptions`；
- 通过 `MIMEType` 过滤图片/视频；
- 设置 `maxSelectNumber`；
- 使用 `PhotoViewPicker.select()`；
- 将 `photoUris` 交给 `handleFileList`。

图库权限、媒体类型和保存能力转 `harmonyos-media-library-kit`。

## 相机拍摄上传

可以在 `onShowFileSelector` 中使用 Camera Kit 的 `cameraPicker.pick()` 拍照或录像，再将结果 URI 传给 `handleFileList`。

网页侧 `accept`、`capture` 和 `multiple` 会影响默认行为。原文列出的判断包括：

- 仅图片 + 设置摄像头方向：直接拍照；
- 仅视频 + 设置摄像头方向：直接录像；
- 图片/视频未设置 capture：先弹出选择；
- 不包含图片和视频：不能拉起相机，使用文件选择；
- ArkWeb 默认使用后置摄像头；`capture="user"` 不会自动处理为前置摄像头，需应用侧自定义。

原文识别的图片扩展名包括 `tif`、`tiff`、`bmp`、`avif`、`apng`、`webp`、`svg`、`gif`、`jpg`、`jpeg`、`png` 等；视频包括 `mp4`、`mpg`、`mpeg`、`m4v`、`ogm`、`ogv`、`webm`。

## API version 23 文件选择增强

API version 23 起，`FileSelectorParam` 增加：

- `getSuggestedName()`；
- `getDefaultPath()`；
- `getDescriptions()`；
- `isAcceptAllOptionExcluded()`；
- `getAcceptableFileTypes()`。

这些接口用于读取 H5 `showSaveFilePicker`、`showOpenFilePicker`、`showDirectoryPicker` 的 options。应用可以据此构造 `DocumentSaveOptions` 或 `DocumentSelectOptions`。

注意：

- `showOpenFilePicker`、`showDirectoryPicker` 和 `showSaveFilePicker` 的 options 成员存在差异；
- `DocumentViewPicker.select()` 应使用 `DocumentSelectOptions`；
- `documentViewPicker.save()` 应使用 `DocumentSaveOptions`；
- 不要把网页传入的路径字符串直接当作应用本地路径，必须按 Core File Kit 的 URI 规则转换。

## 文件路径边界

`handleFileList` 支持的主要路径包括：

- `file://media/` 公共媒体路径；
- `file://docs/` 公共文档路径；
- `file://<packageName>/` 应用包名路径；
- 文档定义的应用沙箱路径。

其他 file 协议路径不代表应用自动拥有访问权限。

## 下载监听

通过 `WebDownloadDelegate` 监听：

- `onBeforeDownload`：收到下载任务，调用 `WebDownloadItem.start(path)` 指定目标路径；
- `onDownloadUpdated`：读取 GUID、完成百分比和速度；
- `onDownloadFailed`：读取失败 GUID 和错误码；
- `onDownloadFinish`：处理完成状态。

`WebDownloadItem` 还提供任务请求方式、MIME、建议文件名、已接收字节数、目标路径、原始 URL 和 referrer URL 等查询接口。`getOriginalUrl()` 与 `getReferrerUrl()` 从 API version 24 起支持，并受 Stage 模型约束。

默认路径位于应用沙箱 Web 目录，用户无法直接查看。若希望用户访问，应使用有权限的公共目录或 Picker 返回的路径。

## 下载任务语义

原文特别强调：

- 用户点击页面链接时下载实际上已经开始；
- `WebDownloadItem.start()` 主要把临时文件移动到目标路径，并让后续内容写入目标路径，不是“开始网络下载”的唯一时机；
- 默认临时目录为 `/data/storage/el2/base/cache/web/Temp/`；
- 取消下载使用 `WebDownloadItem.cancel()`，临时文件会删除；
- 如果不希望在 `start` 前继续下载，可以先 cancel，之后用 `WebDownloadManager.resumeDownload()` 恢复。

## 下载任务恢复

恢复未完成任务的流程：

1. 在下载更新或失败时保存 `WebDownloadItem.serialize()`；
2. 将序列化数据持久化到应用文件；
3. 应用重启后使用 `WebDownloadItem.deserialize()`；
4. 设置 `WebDownloadManager.setDownloadDelegate()`；
5. 调用 `WebDownloadManager.resumeDownload(item)`。

序列化数据保存、文件关闭和异常处理属于 Core File Kit；下载状态回调仍由本切片约束。

## 失败处理

- 用户取消选择：完成 Web 侧取消结果，不让网页一直等待；
- Picker 返回空列表：不要调用空 URI；
- URI 无权限或路径不存在：展示可恢复的错误；
- 下载目录不可写：回退到文档定义的默认路径或提示用户重新选择；
- 下载代理重复注册：在组件生命周期内保持稳定引用，避免多次覆盖造成状态混乱；
- 页面销毁时清理下载回调和 WebDownloadItem 引用。

下载路径（包含文件名）最长 255 字节。`WebDownloadManager.resumeDownload()` 需要先设置下载委托；未设置时会产生 `17100018`。暂停、恢复和取消必须与任务当前状态匹配，分别核对 `17100016` 和 `17100019`。
