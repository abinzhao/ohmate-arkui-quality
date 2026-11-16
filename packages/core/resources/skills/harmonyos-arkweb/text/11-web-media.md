# 网页摄像头、麦克风与媒体播放

## 摄像头和麦克风

网页通过 W3C `navigator.mediaDevices.getUserMedia()` 请求摄像头和麦克风：

```javascript
const stream = await navigator.mediaDevices.getUserMedia({
  video: { width: 500, height: 500 },
  audio: true
});
```

应用接入需要同时完成：

1. 在 `module.json5` 声明 `ohos.permission.CAMERA` 和 `ohos.permission.MICROPHONE`；
2. 通过 Ability Kit 请求系统授权；
3. 在 Web 组件配置 `onPermissionRequest`；
4. 用户确认后调用 Web 权限对象的 `grant`，拒绝或取消调用 `deny`；
5. 页面销毁或业务结束时停止媒体轨道。

权限 reason 和 usedScene 需要配置资源，具体系统权限申请转 `harmonyos-camera-kit` 和 Ability Kit。

## 摄像头选择兼容

原文记录了部分网页在华为浏览器中通过 `deviceId` 选择最后一个摄像头，可能误选长焦摄像头。

网页侧可选择：

- 使用 `facingMode: 'environment'` 让浏览器选择后置摄像头；
- 使用 `enumerateDevices()` 找到后置设备后，再以 `deviceId: { exact }` 选择。

这只是原文针对特定摄像头选择问题的网页侧方案，不代表所有设备的摄像头顺序和 label 都一致。

## 媒体播放托管

ArkWeb 支持应用侧接管网页媒体播放。接入步骤：

1. 使用 `enableNativeMediaPlayer({ enable: true, shouldOverlay })` 开启；
2. 通过 `onCreateNativeMediaPlayer` 注册创建回调；
3. 根据 `MediaInfo` 判断是否接管；
4. 接管时返回实现 `NativeMediaPlayerBridge` 的播放器；
5. 不接管时返回 `null`，由 ArkWeb 自己播放；
6. 将播放器组件和视频画面绘制到 ArkWeb 提供的 Surface；
7. 将应用播放器状态通过 `NativeMediaPlayerHandler` 回传 ArkWeb。

## NativeMediaPlayerBridge

原文要求实现：

- `updateRect(x, y, width, height)`；
- `play()`；
- `pause()`；
- `seek(targetTime)`；
- `release()`；
- `setVolume(volume)`；
- `setMuted(muted)`；
- `setPlaybackRate(playbackRate)`；
- `enterFullscreen()`；
- `exitFullscreen()`。

`release()` 必须真正释放播放器、监听器、Surface 和同层节点，不能只隐藏 UI。

## NativeMediaPlayerHandler

应用播放器状态变化时可通知 ArkWeb：

- `handleStatusChanged(PLAYING/PAUSED)`；
- `handleSeeking()`；
- `handleSeekFinished()`；
- `handleEnded()`；
- `handleVolumeChanged(volume)`；
- `handleTimeUpdate(seconds)`；
- `handleBufferedEndTimeChanged(seconds)`；
- `handleReadyStateChanged(state)`；
- `handleFullscreenChanged(isFullscreen)`；
- `handleVideoSizeChanged(width, height)`；
- `handleDurationChanged(duration)`；
- `handleError(error, errorMessage)`；
- `handleNetworkStateChanged(state)`；
- `handlePlaybackRateChanged(playbackRate)`；
- `handleMutedChanged(muted)`。

底层播放器可以使用 Media Kit/AVPlayer，但播放器 API、状态机和 Surface 使用转对应媒体专项 skill。

## 媒体托管限制

- 单个 Web 组件建议同时托管的本地播放器不超过 6 个；
- 超过建议数量可能导致页面卡顿或冻结；
- 应优先托管可见且正在播放的视频；
- 同层渲染绘制、Surface、NodeController 和 XComponent 规则见 [13-same-layer-rendering.md](./13-same-layer-rendering.md)；
- 应用侧状态列表、播放器实例和动态节点必须使用状态管理 V2，不能直接照搬原文 V1 示例。

## 画中画

网页通过 W3C Picture-in-Picture API：

- `HTMLVideoElement.requestPictureInPicture()` 进入；
- `document.exitPictureInPicture()` 退出；
- `document.pictureInPictureElement` 判断当前状态；
- `enterpictureinpicture` 和 `leavepictureinpicture` 监听状态变化。

原文限制：

- 当前 H264、H265、HLS 视频可在创建的画中画窗口播放；
- 每次只能播放一个画中画视频；
- 窗口尺寸由系统能力决定；
- 支持双击放大/缩小、拖拽位置、单击显示/隐藏控制层；
- 控制层包含关闭、恢复、暂停、播放和前进/后退。

画中画窗口属于系统窗口能力，需联动 `harmonyos-window-management` 和 UX 校验。

## 视频沉浸式全屏

Web 组件通过：

- `onFullScreenEnter`：视频进入 Web 全屏；
- `onFullScreenExit`：视频退出 Web 全屏。

应用可在回调中隐藏其他组件、调整布局和设置黑色背景，实现系统全屏体验。Web 全屏本身不会自动切换应用窗口横竖屏，应用需要通过 Window 的 `setPreferredOrientation` 主动设置。

返回逻辑：

- 全屏时先退出全屏并恢复方向；
- 非全屏时再执行页面返回；
- 入口页面、Navigation 和多窗场景分别核对返回回调。

沉浸式安全区使用 `expandSafeArea`，具体设计和窗口规则转对应 skill。

API version 26.0.0 起，`enableFullscreenVideoOverlay(true)` 可开启覆盖式全屏播放；API02 明确当前只支持 H264/H265 解码格式，且只有视频元素发出的全屏请求会响应。该能力与传统 `onFullScreenEnter` / `onFullScreenExit` 的窗口和返回处理不能混为一谈。

API version 26.0.0 起，`enableMediaNetworkProxy(true)` 可开启媒体资源网络请求代理，当前只支持 HLS 流媒体视频。是否启用需要结合代理配置、网络错误和媒体播放失败回退验证。

## 生命周期与错误

- 授权拒绝、设备不存在、浏览器不支持和 HTTPS/来源不满足时必须处理 Promise 错误；
- 播放器收到 `release` 后不得继续向已销毁 Handler 回调；
- 页面导航、Web 渲染进程退出和同层节点销毁时，要停止媒体轨道并释放播放器；
- 播放器错误不能通过吞掉异常伪装为播放成功。
- `enableWebAVSession(true)` 可控制 Web 音视频是否接入播控中心；API02 说明后台继续播放时会涉及 `AUDIO_PLAYBACK` 长时任务通知，具体后台任务和通知规则转对应专项 skill。
