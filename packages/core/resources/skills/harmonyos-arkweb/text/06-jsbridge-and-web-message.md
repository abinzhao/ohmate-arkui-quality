# ArkTS JSBridge 与 WebMessage 通道

## 应用侧调用 H5 JavaScript

`WebviewController.runJavaScript()` 和 `runJavaScriptExt()` 用于执行网页 JavaScript：

- `runJavaScript` 支持 string 类型脚本参数；
- `runJavaScriptExt` 支持 string 和 ArrayBuffer 类型参数；
- 页面脚本需要在网页已加载到可执行状态后调用，通常使用 `onPageEnd` 或 H5 自己的加载/资源完成回调；
- 动态网页不要把 `onPageEnd` 当作所有异步数据已完成。

## H5 调用 ArkTS

有两种注册方式：

### 初始化注册

在 Web 组件上使用 `javaScriptProxy()`，适合组件创建时就确定的代理对象。

### 运行时注册

通过 `registerJavaScriptProxy()` 注册，注册后需要下一次加载或重新加载页面才生效。原文示例在 `onControllerAttached` 或 `onPageEnd` 注册，并在必要时调用 `refresh`。

两种方式都应在代理对象不再使用时调用：

```typescript
this.controller.deleteJavaScriptRegister('testObjName');
```

原文明确要求配合删除注册以避免内存泄漏。

## JavaScript Proxy 契约

注册对象需要提供：

- 对象实例；
- 注入到网页 `window` 的名称；
- 可调用的方法名列表；
- 可选异步方法列表；
- 可选 `permission` JSON 字符串。

权限 JSON 包含：

- `urlPermissionList`：对象级 URL 权限；匹配后所有方法授权；
- `methodList`：方法级权限；
- `scheme`、`host`、`port` 精确匹配；
- `path` 前缀匹配；
- `port` 或 `path` 为空时按原文规则不检查。

代理权限不是系统权限，不能替代 `module.json5` 的权限声明。

## 传递类型

原文覆盖以下通信类型：

- Array；
- 非 Function 的复杂对象；
- Callback；
- H5 对象中的 Function；
- ArkTS 对象中的 Function；
- Promise。

`WebMessageExt` 与 `postMessageEventExt()` / `onMessageEventExt()` 配套，支持 `STRING`、`NUMBER`、`BOOLEAN`、`ARRAY_BUFFER`、`ARRAY` 和 `ERROR` 类型。读取值前必须先通过 `getType()` 判断类型，再调用对应 getter；类型和值不匹配时会产生错误码 `17100014`。

`JsMessageExt` 是 `runJavaScriptExt()` 的返回对象，支持字符串、数值、布尔、ArrayBuffer、数组和 API version 22 起的 `getErrorDescription()`。不要把 `runJavaScript()` 的字符串返回值和扩展对象返回值混为同一契约。

应用侧和网页侧要约定可序列化结构，项目自定义数据优先使用具名 interface/class。原文示例中的 `ESObject` 只表示跨语言 API 边界，不能作为业务模型的默认类型。

Promise 场景包括：

1. ArkTS 方法返回 Promise，H5 使用 `then/catch`；
2. H5 创建 Promise，把 resolve 回调传给 ArkTS 方法。

调用链中必须明确成功、失败、超时和页面销毁后的回调行为。

## 页面加载与注入时序

- `onControllerAttached` 在 `javaScriptOnDocumentStart` 之前；
- 注册 Proxy 后通常需要重新加载页面才会在页面侧可用；
- 页面刷新、跳转和 Web 组件销毁会影响代理对象和 JS 运行环境；
- 页面销毁或代理对象释放时必须注销 Proxy。

## WebMessagePort

应用侧与 H5 侧可以通过 `createWebMessagePorts()` 创建两个端口：

1. 应用侧注册其中一个端口的 `onMessageEvent`；
2. 通过 `postMessage('__init_port__', [port], '*')` 将另一个端口传给 H5；
3. H5 监听 `message`，保存传入端口；
4. 双方通过 `postMessageEvent` 或 H5 `port.postMessage` 互发消息；
5. 使用完成或 WebView 销毁前调用 `close`。

原文明确 WebMessage 支持：

- string；
- ArrayBuffer。

如果需要传递对象，先在 H5 侧 `JSON.stringify` 为 string，再在应用侧解析；不能直接假设任意对象、数组或自定义类都能作为 WebMessage 传输。

## 端口生命周期

- 端口创建必须在 controller 已关联 Web 组件后；
- 端口初始化消息必须在网页可以接收 `message` 后发送；
- 关闭端口和销毁 WebView 时要清理回调与端口引用；
- 不能在页面已经销毁后继续调用端口；
- 发送失败时需要记录端口未初始化、已关闭或网页未准备完成等状态。
- `createWebMessagePorts(true)` 可请求扩展增强接口；是否使用扩展接口必须与目标 API version 和网页侧协议一致。

## 宿主状态管理

如果需要在 ArkUI 中展示连接状态、最近消息或错误信息：

- 组件内状态使用 `@Local`；
- 父子组件使用 `@Param` / `@Event`；
- 跨层级共享使用 `@Provider` / `@Consumer`；
- 应用级 UI 状态使用 `AppStorageV2`；
- 复杂可观测对象使用 `@ObservedV2` + `@Trace`。

原文中 `@State`、`@Watch` 和 `@StorageProp` 示例只用于 API 事实和迁移识别。

## 典型失败排查

- H5 调用不到代理：检查 `javaScriptAccess`、注册名称、方法列表、页面是否重新加载；
- 注册后第一次页面不生效：确认注册时机和重新加载时机；
- 代理调用被拒绝：检查 `permission` 中的 scheme、host、port、path；
- 消息接收不到：检查消息类型是否为 string/ArrayBuffer、端口是否完成初始化；
- 页面高度读取不准：使用 H5 资源加载完成回调后再通过 JSBridge 读取；
- 页面销毁后仍收到回调：检查 `deleteJavaScriptRegister`、端口关闭和宿主回调清理。
