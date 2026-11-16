# Native JSBridge 与 Native PostWebMessage

## 适用场景

原文建议以下场景评估 ArkWeb Native 接口：

- ArkTS 与 C++ 混合开发；
- 小程序宿主已有 C++ JavaScript 运行时；
- 需要减少 ArkTS 与 C++ 环境之间的切换；
- 需要让回调在非 UI 线程运行，避免 UI 阻塞。

Native 接口由 ArkWeb 的 Controller、Component、JavaScript Value、WebMessage 和 WebMessagePort API 组成。本切片只负责 ArkWeb Native 契约；N-API、CMake、Native 线程和模块工程转 `harmonyos-native-module-integration-skill`。

## webTag 绑定

ArkTS 侧创建 `WebviewController` 时定义唯一 `webTag`：

```typescript
const webTag: string = 'ArkWeb1';
const controller: webview.WebviewController =
  new webview.WebviewController(webTag);
```

再通过 Node-API 将 `webTag` 传给 C++。后续 ArkWeb Native 接口均使用此标识定位对应 Web 组件。

同一 Native 管理对象不能把多个 Web 组件错误映射到同一个 tag；页面销毁、Controller 替换和 Native 对象释放时要同步清理映射关系。

## 获取 Native API

Native 侧通过 `OH_ArkWeb_GetNativeAPI` 获取函数指针结构体：

- `ARKWEB_NATIVE_CONTROLLER` -> `ArkWeb_ControllerAPI`；
- `ARKWEB_NATIVE_COMPONENT` -> `ArkWeb_ComponentAPI`；
- `ARKWEB_NATIVE_JAVASCRIPT_VALUE` -> `ArkWeb_JavaScriptValueAPI`；
- `ARKWEB_NATIVE_WEB_MESSAGE` -> `ArkWeb_WebMessageAPI`；
- `ARKWEB_NATIVE_WEB_MESSAGE_PORT` -> `ArkWeb_WebMessagePortAPI`。

调用结构体函数前，原文建议使用 `ARKWEB_MEMBER_MISSING` 检查成员是否存在，避免 SDK 与设备 ROM 不匹配导致崩溃。

## Native 组件生命周期回调

通过 `ArkWeb_ComponentAPI` 注册：

- `onControllerAttached`；
- `onPageBegin`；
- `onPageEnd`；
- `onDestroy`。

回调中的 `webTag` 用于识别 Web 实例，`userData` 用于回传 Native 业务对象。Native 代码必须处理 userData 为空、对象已释放和回调晚于页面销毁等情况。

## Native JSBridge

### 接口替代关系

从 API version 18 起，原文引入支持 `bool`、`string` 返回值的替代接口：

| 不推荐接口 | 替代接口 |
| --- | --- |
| `ArkWeb_OnJavaScriptProxyCallback` | `ArkWeb_OnJavaScriptProxyCallbackWithResult` |
| `ArkWeb_ProxyMethod` | `ArkWeb_ProxyMethodWithResult` |
| `ArkWeb_ProxyObject` | `ArkWeb_ProxyObjectWithResult` |
| `registerJavaScriptProxy` | `registerJavaScriptProxyEx` |
| `registerAsyncJavaScriptProxy` | `registerAsyncJavaScriptProxyEx` |

`registerJavaScriptProxyEx` 和 `registerAsyncJavaScriptProxyEx` 增加 `permission` 字段，用于 URL/方法权限控制。

### H5 调用 Native

Native 侧构造 `ArkWeb_ProxyMethodWithResult`、方法数组和 `ArkWeb_ProxyObjectWithResult`，再调用 Controller API 注册。H5 页面通过注入对象名调用对应方法。

返回值和入参通过 `ArkWeb_JavaScriptValueAPI` 与 `ArkWeb_JavaScriptBridgeData` 传递。文档示例包含基础类型、数组、对象和返回 string/bool，但项目协议必须明确类型和长度，不能按日志字符串猜测。

### Native 调用 H5

Native 侧构造 `ArkWeb_JavaScriptObject`，通过 Controller API 的 `runJavaScript` 执行脚本，并在回调中读取 `ArkWeb_JavaScriptBridgeData`。

调用需要：

- 使用正确的 `webTag`；
- 保证脚本缓冲区在 API 使用期间有效；
- 处理执行结果为空、对象释放和回调晚到；
- 页面已加载到可以执行脚本的阶段。

## Native PostWebMessage

Native PostWebMessage 用于 Native 侧与 H5 侧传递消息，原文强调：

- 需要 `ArkWeb_ControllerAPI`、`ArkWeb_WebMessageAPI` 和 `ArkWeb_WebMessagePortAPI`；
- 当前只支持 string 和 buffer 数据类型；
- `createWebMessagePorts`、`postWebMessage`、`close` 需要运行在 UI 线程；
- 调用 API 前仍建议使用 `ARKWEB_MEMBER_MISSING`；
- Native 侧创建端口后，将一个端口通过 `postWebMessage` 发送给 H5，另一个端口留在 Native；
- 设置消息回调、发送消息、关闭端口和销毁端口必须有明确顺序。

## 资源释放顺序

原文示例体现的生命周期顺序：

1. 创建两个 WebMessagePort；
2. 将一个端口发送到网页；
3. 在应用侧端口设置消息回调；
4. 发送 string 或 buffer；
5. 关闭端口；
6. 调用 `destroyWebMessagePorts` 释放端口数组；
7. 页面或组件销毁时清除全局指针和业务对象。

Native 线程发送消息时，必须确认该版本 API 是否允许在目标线程调用，并保证消息对象、webTag 和端口在整个发送期间有效。原文仅对特定 Native PostWebMessage 接口给出线程要求，不能外推到所有 ArkWeb API。

## 工程联动边界

- ArkWeb Native API、`webTag`、回调与消息契约：本切片；
- N-API 导出、`index.d.ts`、CMake、`libohweb.so` 链接：`harmonyos-native-module-integration-skill`；
- C++ 线程、锁、生命周期和内存安全：按工程 Native 规范处理；
- ArkTS 宿主状态、消息展示和页面生命周期：`arkts-state-management-v2` 与 `arkts-grammar-standards`；
- Native 崩溃证据：`arkts-runtime-fix`、DevTools/Crashpad 切片。
