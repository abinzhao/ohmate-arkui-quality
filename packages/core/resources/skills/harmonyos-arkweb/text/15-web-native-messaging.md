# WebNativeMessagingExtensionAbility 与浏览器扩展通信

## 能力定义

`WebNativeMessagingExtensionAbility` 用于浏览器扩展与应用交换消息。典型场景是密码管理器等由应用提供加密存储或系统能力、浏览器扩展提供网页侧入口的功能。

通信方式：

- 浏览器扩展使用 WebExtensions runtime API；
- 浏览器应用创建两组 pipe；
- 浏览器应用通过 `webNativeMessagingExtensionManager.connectNative` 拉起应用扩展；
- 应用扩展从文件描述符读取、写入消息；
- 应用可通过 `WebNativeMessagingExtensionContext.startAbility` 拉起本应用 UIAbility。

该能力只用于浏览器扩展与应用通信，不用于一般后台服务。

## 设备与权限限制

- API version 21-23：仅支持 2in1；
- API version 24 起：增加平板支持；
- WebNativeMessagingExtensionAbility 本身不需要额外权限；
- 浏览器拉起方需要 `ohos.permission.WEB_NATIVE_MESSAGING`，该权限仅对浏览器类应用开放；
- 扩展内不支持 Window 相关 API；
- 只支持拉起本应用的 UIAbility，不支持其他应用 UIAbility 或其他类型 ExtensionAbility；
- `startAbilityForResult()` 仅支持拉起本应用 UIAbility，且 API version 26.0.0 起支持并受 Stage 模型约束；
- 应用包名只允许小写英文字母、数字、下划线和点。

## 消息连接模型

### 生命周期

- `onConnectNative`：每次 `runtime.connectNative` 创建连接时触发；
- `onDisconnectNative`：每条连接断开时触发；
- `onDestroy`：全部连接断开后，扩展能力销毁前触发；
- `stopNativeConnection`：扩展主动断开指定连接；
- API version 26.0.0 起，`WebNativeMessagingExtensionContext.startAbilityForResult()` 可拉起本应用 UIAbility 并获取返回结果；
- `terminateSelf`：扩展主动退出并销毁所有连接。

该 ExtensionAbility 是单实例独立进程。多次 `connectNative` 会复用一个实例但触发多次 `onConnectNative`，应用必须按 `connectionId` 管理多会话。

### 消息格式

每条消息：

1. 使用 JSON 序列化；
2. 编码为 UTF-8；
3. 前置 32 位消息长度，采用原生字节序。

大小限制：

- 扩展发送到 WebNativeMessagingExtensionAbility：最多 64MB；
- 应用发送到浏览器扩展：单条消息最多 1MB。

## 应用侧实现

应用继承：

```typescript
import { WebNativeMessagingExtensionAbility, ConnectionInfo } from '@kit.ArkWeb';

export default class MyWebNativeMessageExtAbility
  extends WebNativeMessagingExtensionAbility {
  onConnectNative(info: ConnectionInfo): void {
    // 使用 info.fdRead / info.fdWrite 建立读写流程
  }

  onDisconnectNative(info: ConnectionInfo): void {
    // 按 connectionId 清理会话
  }

  onDestroy(): void {
    // 清理所有会话资源
  }
}
```

原文示例通过 Core File Kit 的文件描述符读写 pipe，并使用 `TextEncoder` 生成 UTF-8 响应。写入时需要按消息长度格式构造 4 字节长度头和消息体。

应用侧必须：

- 校验 fd 和读取长度；
- 处理半包、空包、超过上限和连接关闭；
- 按连接维护读写状态；
- 在断开和销毁时关闭/释放文件、任务和缓冲区；
- 不把不可信扩展消息直接当作应用命令执行。

扩展上下文的 `startAbility()`、`startAbilityForResult()`、`terminateSelf()` 和 `stopNativeConnection()` 属于 ArkWeb 扩展连接点；Ability 启动参数、生命周期和错误码仍需联动 `harmonyos-ability-kit-stage`，不能在本切片重复定义通用 Ability 行为。

## module.json5 配置

注册扩展能力：

```json
{
  "module": {
    "extensionAbilities": [
      {
        "name": "MyWebNativeMessageExtAbility",
        "description": "webNativeMessaging",
        "type": "webNativeMessaging",
        "exported": true,
        "srcEntry": "./ets/MyWebNativeMessageExtAbility/MyWebNativeMessageExtAbility.ets"
      }
    ],
    "crossAppSharedConfig": "$profile:shared_config"
  }
}
```

`crossAppSharedConfig` 指向 `resources/base/profile/shared_config.json`。

## shared_config.json

配置通过固定 URI 向浏览器暴露：

```json
{
  "crossAppSharedConfig": [
    {
      "uri": "datashareproxy://com.example.app/browserNativeMessagingHosts",
      "value": "{\"name\":\"com.example.myapplication\",\"description\":\"Send message to native app.\",\"abilityName\":\"MyWebNativeMessageExtAbility\",\"allowed_origins\":[\"chrome-extension://example/\"]}",
      "allowList": [
        "browser-app-identifier"
      ]
    }
  ]
}
```

字段：

- `name`：应用包名；
- `description`：说明；
- `abilityName`：唯一 WebNativeMessagingExtensionAbility 名称；
- `allowed_origins`：允许访问的扩展来源；
- `allowList`：允许读取共享配置的浏览器 appIdentifier。

扩展来源和浏览器标识必须按实际环境配置，不能使用示例值。

## 浏览器侧流程

浏览器侧需要：

1. 通过 DataShare 读取 `datashareproxy://[包名]/browserNativeMessagingHosts`；
2. 解析 `abilityName` 和 `allowed_origins`；
3. 校验当前扩展 origin；
4. 创建双向 pipe；
5. 构造包含 bundleName、abilityName、读写 fd 和 extension origin 的 Want；
6. 调用 `webNativeMessagingExtensionManager.connectNative`；
7. 使用连接回调处理 connect/disconnect/fail；
8. 销毁时调用 `disconnectNative(connectionId)`。

浏览器扩展 manifest 需要 `nativeMessaging` 权限，并由 background service worker 调用：

- `chrome.runtime.connectNative(bundleName)`：建立持续连接；
- `chrome.runtime.sendNativeMessage(bundleName, message, callback)`：发送一次消息并接收一次回复。

## 安全边界

- `allowed_origins` 必须最小化，不使用任意来源；
- `allowList` 只允许可信浏览器 appIdentifier；
- 服务器或应用侧必须校验消息格式、长度、连接 ID 和会话状态；
- 不能因为扩展已经连接就跳过应用内部权限和业务授权；
- 不能把该能力描述为通用后台任务或跨应用任意 IPC；
- DataShare、Ability、文件描述符和配置文件 API 分别联动 `harmonyos-arkdata`、`harmonyos-ability-kit-stage`、`harmonyos-core-file-kit` 和 `harmonyos-app-config`。
