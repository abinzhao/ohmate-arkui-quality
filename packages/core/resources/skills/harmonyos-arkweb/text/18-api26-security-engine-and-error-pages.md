# API26 安全、内核、无白屏加载与错误页

## 文档依据与范围

本切片仅依据历史文档快照（原文已下线，需按事实来源裁决链复核），整理 API version 26.0.0 及其相关的安全开关、内核版本、无白屏加载和错误页接口。

- API26 新增接口均以原文标注的 Stage 模型和设备范围为准；
- 本切片不提供通用安全策略、AI 模型或网页错误页 UI；
- `SecurityParams` 的字段只影响 API02 明确定义的 Web 引擎能力，不替代 Device Security Kit、网络安全或业务合规方案。

## 高级安全模式

### SecurityParams

`SecurityParams` 从 API version 26.0.0 起支持，仅可在 Stage 模型使用。所有字段均为可选，默认值为 `false`，表示不禁用对应能力。

| 字段 | `true` 时行为 | 需要评估的网页影响 |
| --- | --- | --- |
| `disableJITCompilation` | 禁用 JIT 编译 | 原文描述为不影响网页功能，并给出复杂 JavaScript 性能下降约 17% 的经验描述；不能视为所有设备保证 |
| `disableWebAssembly` | 禁用 WebAssembly | 依赖视频编解码或复杂加密的网页可能受影响 |
| `disableWebGL` | 禁用 WebGL | 无法进行 3D 渲染，部分 2D 画布可能回退 CPU 渲染 |
| `disablePDFViewer` | 禁用内置 PDF 查看器 | ArkWeb 无法加载 PDF |
| `disableMathML` | 禁用 MathML | `<math>` 内容无法按 MathML 解析展示 |
| `disableServiceWorker` | 禁用 Service Worker | 离线访问、网页消息推送和预加载能力可能不可用 |
| `disableNonProxyUDP` | 禁用 WebRTC 非代理 UDP | 强制走 TCP 代理可能增加延迟或影响实时通信建立 |

### enableAdvancedSecurityMode

```typescript
webview.WebviewController.enableAdvancedSecurityMode(securityParams);
```

该接口使用 `SecurityParams` 禁用指定 Web 引擎能力。调用前需要：

1. 确认工程为 Stage 模型；
2. 按页面实际依赖逐项评估兼容性；
3. 在 Web 引擎初始化前完成全局配置；
4. 对纯展示、PDF、WebAssembly、WebGL、Service Worker 和 WebRTC 页面分别验证。

API02 没有定义运行时动态切换、回滚接口或应用级策略模板，当前 skill 不补充这些行为。

## ArkWeb 内核版本

`ArkWebEngineVersion` 支持以下取值：

| 值 | 含义 |
| --- | --- |
| `SYSTEM_DEFAULT` | 使用系统默认内核 |
| `M114` | HarmonyOS 6.0 的遗留内核，系统不存在时设置无效 |
| `M132` | HarmonyOS 6.0 的常青内核、HarmonyOS 7.0 的遗留内核 |
| `M144` | HarmonyOS 7.0 的常青内核，系统不存在时设置无效 |
| `ARKWEB_EVERGREEN` | 使用系统最新常青内核；API version 23 及之后的系统版本生效 |

相关接口：

- `setActiveWebEngineVersion(version)`：设置当前应用生效的内核版本；
- `getActiveWebEngineVersion()`：查询当前生效版本；
- `isActiveWebEngineEvergreen()`：查询当前是否使用常青内核。

关键限制：

- `setActiveWebEngineVersion()` 必须在 `initializeWebEngine()` 前调用；
- 已加载 Web 组件后再调用，设置无效；
- 该接口不支持异步线程调用；
- 选择遗留内核只用于兼容性回滚，不能假设所有系统都存在对应内核；
- 具体 API 仍需按目标 ROM、API version 和设备类型验证。

## Blankless 无白屏加载

API02 定义的 Blankless 能力用于页面变化时的历史帧或插帧处理，主要接口包括：

- `getBlanklessInfoWithKey(key)`；
- `setBlanklessLoadingWithKey(key, isStart)`；
- `setBlanklessLoadingWithParams(key, param)`；
- `clearBlanklessLoadingCache()`；
- `setBlanklessLoadingCacheCapacity(capacity)`。

`WebBlanklessErrorCode` 包括：

| 错误码 | 含义 |
| --- | --- |
| `SUCCESS` | 成功 |
| `ERR_UNKNOWN` | 未知或内部状态错误 |
| `ERR_INVALID_PARAM` | 参数不合法 |
| `ERR_CONTROLLER_NOT_INITED` | Controller 未绑定 Web 组件 |
| `ERR_KEY_NOT_MATCH` | key 未匹配 |
| `ERR_SIGNIFICANT_CHANGE` | 页面变化过大，无法启用插帧 |
| `ERR_DURATION_OUT_OF_RANGE` | 插帧持续时间超出范围 |
| `ERR_EXPIRATION_TIME_OUT_OF_RANGE` | 历史帧失效时间超出范围 |

API02 明确的边界：

- `setBlanklessLoadingWithParams` 受 Stage 模型约束；
- key 需要与读取的页面/缓存信息匹配；
- key 长度、插帧持续时间和历史帧过期时间必须按接口范围校验；
- 参数非法时方案不生效，并返回对应 `WebBlanklessErrorCode`；
- Blankless 不是通用加载成功判定，仍需监听页面加载和错误回调。

## 主 frame 与子 frame 错误页

API26 提供：

```typescript
controller.setErrorPageEnabled(enable, includeSubframe);
controller.getSubframeErrorPageEnabled();
```

行为：

- `enable=false`：主 frame 和子 frame 错误页均不启用；
- `enable=true, includeSubframe=false`：只启用主 frame 错误页；
- `enable=true, includeSubframe=true`：同时启用主 frame 和子 frame 错误页；
- 可通过 `onOverrideErrorPage` 的请求信息判断错误来自主 frame 还是子 frame；
- 旧的 `setErrorPageEnabled(enable)` 和 `getErrorPageEnabled()` 仍按对应版本使用。

错误页设计必须与 `harmonyos-general-design-assistant` 和 `harmonyos-ux-standard-validator` 联动，至少覆盖加载中、无网络、重试、返回和子 frame 局部失败。

## 相邻路由

- 通用 Ability、Stage、初始化生命周期：`harmonyos-ability-kit-stage`；
- 运行时崩溃、白屏和内存证据：`arkts-runtime-fix`、`harmonyos-ui-dev-debug-tuning`；
- 错误码和废弃 API：`21-web-errors-deprecations-and-compatibility.md`；
- 页面错误反馈和多端适配：设计与 UX 校验 skill。
