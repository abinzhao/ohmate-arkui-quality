# 20 功耗：Vsync 与 Buffer

来源：`docs/关键场景示例.md` L12049-L12324

## Vsync 低功耗原则

- Vsync 用于保证绘制信号的垂直同步；静置页面或单一组件刷新时，应避免冗余 Vsync 请求。
- `displaySync`、`NativeVsync`、第三方框架帧回调可能持续请求 Vsync，导致“发空车”式冗余功耗。
- 帧回调应按场景动态开启/关闭：页面长时间无变化时停止，有滑动或动画时再开启。

## displaySync 生命周期

- `displaySync` 适用于自绘 UI 或特定帧率诉求。
- 组件销毁时必须停止并置空 `displaySync`。
- 组件不可见、被遮挡、滑出屏幕或切到其他页面时，应停止 `displaySync`；重新可见后再启动。
- 尽量避免在离线组件或懒加载预加载阶段提前创建并启动 `displaySync`。

路由：`displaySync` API 细节转 `harmonyos-arkgraphics-2d`。

## NativeVsync

- `NativeVsync` 常用于 React Native、Taro、C-API 等绘制框架。
- 开发者需要管理 NativeVsync 对象生命周期，及时销毁不再显示的 Vsync 动效。
- 定位时可结合 Profiler Trace 中的申请者名称和 Callstack，确认回调中执行的业务内容。

## Buffer 空跑

- Buffer 是自绘内容循环渲染的重要载体；Web、Video、XComponent 等自绘图层如果不可见仍持续生产 Buffer，会造成 Render Service 冗余负载。
- 离线 Web 预渲染完成后应冻结，避免后台 Web 持续生产 Buffer。
- `WebviewController.onActive()` / `onInactive()` 可控制 Web 活跃与冻结。
- Video / XComponent 等自绘载体应结合可见性监听，在不需要显示时从源头停止播放或绘制。
- 对 Web、XComponent 等容器，不建议主动设置背景色与透明度；文档特别提示建议设置黑色不透明背景或不主动设置 `backgroundColor`。

## 诊断边界

- 本切片只记录功耗场景和优化方向，不提供完整 Trace 操作手册。
- 需要定位真实空跑问题时，应结合 Profiler、HiSmartPerf、Web DevTools 或运行时调试链路采集证据。
