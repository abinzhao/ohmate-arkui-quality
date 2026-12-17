# QualLens Debug Kit HAR 接入指南

适用于 QualLens Debug Kit 0.8.0，最低兼容 API20，推荐使用 API26 工具链。

## 目录

- [1. 产物说明](#1-产物说明)
- [2. 环境要求](#2-环境要求)
- [3. 添加依赖](#3-添加依赖)
- [4. 初始化](#4-初始化)
- [5. 面板使用](#5-面板使用)
- [6. 配置与扩展](#6-配置与扩展)
- [7. 生产构建](#7-生产构建)
- [8. 数据与隐私](#8-数据与隐私)
- [9. 常见问题](#9-常见问题)
- [10. 当前限制](#10-当前限制)

## 1. 产物说明

`quallens-debug-kit-0.8.0.har` 是 HarmonyOS byteCodeHar，包含：

- 应用内调试面板与悬浮入口；
- 网络请求记录、Mock 规则和 HAR 导出；
- 日志、事件、存储、ArkWeb、组件树、性能和设计证据采集；
- 会话记录、崩溃前时间线、问题包导出与导入；
- 面板扩展和插件注册。

Debug Kit 是应用内调试工具，不替代 DevEco Profiler、FaultLog 或系统日志工具。

## 2. 环境要求

- HarmonyOS 6.0.0（API20）及以上。
- 推荐 DevEco Studio 261.* 和 API26 SDK。
- 消费工程需要自行声明业务所需权限；HAR 不声明网络权限。
- 需要采集网络信息时，在 `module.json5` 声明 `ohos.permission.INTERNET` 和 `ohos.permission.GET_NETWORK_INFO`，并在初始化时传入 `networkInfoPermission: true`。
- Debug Kit 不进入生产构建；请在 debug 构建中接入，并在 release 构建中排除依赖或禁止初始化。

## 3. 添加依赖

Debug Kit 发布到 ohpm 中心仓后，可直接在消费模块的 `oh-package.json5` 中声明版本，再执行 `ohpm install`：

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "^0.8.0"
  }
}
```

```sh
ohpm install
```

可以用 `ohpm info @quallens/debug-kit@0.8.0` 确认中心仓版本；若查不到，改用下面的本地 HAR 方式。

未使用中心仓或需要固定本地文件时，可从 [AtomGit 发行页](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases) 下载已发布的 HAR，对照发行页校验 SHA-256，放到工程内，例如 `entry/libs/quallens-debug-kit-0.8.0.har`，然后在消费模块的 `oh-package.json5` 中声明：

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "file:./libs/quallens-debug-kit-0.8.0.har"
  }
}
```

保存后执行：

```sh
ohpm install
```

也可以使用 IDE 插件的工程接入流程添加依赖和启动代码。接入后先执行 `ohpm install` 或 Hvigor sync，再构建。

## 4. 初始化

在 UIAbility 或页面上下文中创建运行时，并挂载悬浮面板：

```ts
import { common } from '@kit.AbilityKit';
import { UIContext } from '@kit.ArkUI';
import {
  createDebugKit, attachDebugOverlay, createDefaultEnvironments
} from '@quallens/debug-kit';

export async function startDebugKit(context: common.UIAbilityContext, ui: UIContext) {
  const environments = createDefaultEnvironments({
    test: [{ key: 'apiBaseUrl', value: 'http://127.0.0.1:8080' }],
    staging: [{ key: 'apiBaseUrl', value: 'https://staging.example.com' }],
    prod: [{ key: 'apiBaseUrl', value: 'https://example.com' }]
  });
  const runtime = await createDebugKit(context, {
    scope: 'entry',
    buildMode: 'debug',
    buildId: 'local-debug',
    allowed: true,
    startedAt: Date.now(),
    defaultEnvironment: 'test',
    environments,
    flags: [
      { key: 'feature.newHome', label: '新首页', defaultValue: false, effect: 'hot' }
    ],
    networkInfoPermission: true
  });
  if (!runtime) return;
  await attachDebugOverlay(runtime, ui, context, {
    windowId: 'main',
    rootId: 'main-root',
    hiddenPages: ['PrivatePage']
  });
}
```

说明：

- `allowed: false` 时 `createDebugKit` 返回 `undefined`，用于在非调试构建中关闭运行时。
- `buildMode`、`buildId` 和 `startedAt` 用于会话与崩溃关联；请传入真实构建信息。
- `environments` 只描述环境和配置项，不内置真实地址。
- `hiddenPages` 中的页面不会显示悬浮入口。
- `activationEntry: true` 可在宿主没有独立启用开关时显示入口；仍然需要用户点击后才开始采集。

首次接入可直接运行仓库中的 `packages/QualLensDebugKit`：选择 `default/entry` 的 debug 构建，启动后点「启用调试」并打开悬浮面板。先在「环境与配置」核对开关，再从「轨迹与问题」导出一份测试问题包。遇到缺少设备、签名或 SDK 的提示时，分别在 DevEco 中核对设备列表、本机 debug 签名和 SDK，不必先配置 AI。

在按上例接入发行 HAR 的应用里，打开「环境与配置 → 功能开关」，切换「新首页」并确认 `hot` 开关的当前值变化。结束后可再次切换回默认关闭；要恢复整套调试状态，可在「数据与存储 → 恢复默认调试态」选择「执行」并确认。恢复操作可能调用宿主注册的资源重置钩子。

## 5. 面板使用

面板首页按三组展示：

| 分组 | 内容 |
|---|---|
| 环境与请求 | 环境与配置、设计核验、网络请求、Mock、数据与存储、Web 调试 |
| 运行观察 | 日志、性能、内存/Heap、崩溃与会话 |
| 工具与资料 | 组件检查、扩展、问题包与导出 |

顶部状态卡显示采集状态、当前环境、事件数量与体积、会话/构建/设备信息。没有采集到的数值显示“—”，不会用 0 或推测值替代。

### 5.1 环境与配置

- 切换 `test` / `staging` / `prod` 环境；只读环境不能编辑。
- 配置修改按 `hot`、`restart`、`next-launch` 三种时机生效。
- 同进程重建会应用等待重启的配置，并保留已生效的值。新设置的「下次启动」值会继续等待下一个应用进程，期间旧值仍生效。
- `hot` 立即写入当前运行时；`restart` 在重建调试运行时后应用；`next-launch` 在应用下次冷启动后应用。
- 环境覆盖只影响 Debug Kit 注册的配置键，不修改系统网络或业务全局配置。

### 5.2 网络请求

- 通过宿主注册的 `NetworkAdapter` 采集请求；未注册适配器时不会自动 Hook 系统 HTTP。
- 默认保留 200 条 / 2 MiB，最多 16 个并发请求，15 秒超时。
- 请求详情包含方法、URL、状态码、耗时、头和正文；正文按上限截断。
- 在请求详情选择「同 Trace 日志」，或在日志详情选择「同 Trace 请求」，可查看本会话中精确匹配的留存记录。关联页只读，返回保留原详情和筛选，不发送或重放请求。
- TraceID 缺失、脱敏或可能已截断时不匹配；HAR 导入、关联条目淘汰或无匹配时显示空态。可在请求头或响应头中选择、复制单个脱敏后的值。
- HAR 导出使用 HAR 1.2 格式；未提供的字段保持为空，不补造。
- 支持按接口、方法、URL 通配、query、body、header 和命中次数配置 Mock 规则。
- Mock 只影响进入 Debug Kit 的请求；不会修改系统网络或其它应用的请求。

### 5.3 数据与存储

- 支持 Preferences、RDB 表和已登记的映射资源。
- 资源列表按 100 行分页；删除或清空需要确认。
- 只管理通过 `StorageRegistry` 显式登记的资源，不扫描未登记的数据库或文件。
- 可写资源在确认后修改；生产环境资源建议以只读方式登记。

### 5.4 Web 调试

- 宿主需要把 `Web` 组件的 `onConsole`、`onError`、`onResourceLoad` 和 `onInterceptRequest` 转发给 Debug Kit。
- 支持页面信息、页面快照、Cookie、Storage 和 DOM 只读查看。
- Web 页签空间不足时自动换行，当前页签有勾选标记。DOM、存储与请求摘要的长字段可换行、选取并复制到本机；敏感 Storage 和 Cookie 值仍显示遮罩。生成快照后可在独立大预览中查看。
- 页面内控制台默认关闭；开启后重新注入已启用页面。
- 任意脚本执行需要宿主显式开启 `allowScriptEval`，并在每次执行前确认；脚本和结果都有大小上限。
- 页面快照可能包含敏感信息，导出前请确认。

### 5.5 日志

- 默认保留 1000 条 / 1 MiB / 60 秒。
- 支持按级别、模块和 TraceID 筛选。
- 日志正文按上限截断，导出前进行凭证脱敏。
- 暂停只停止新增采集，不删除已有日志。

### 5.6 性能与内存

- 指标包括 PSS、VSS、Native PSS/RSS、Shared/Private、Native heap、图形内存、系统可用内存、应用上限、电池和 GC。
- PSS 和 GC 默认 5 秒采样；重指标、图形和电池默认 30 秒采样。
- API 不支持的指标返回 `-1`，界面显示“—”。
- Heap 快照最多 3 份，每份最多 32 MiB；可用空间不足 64 MiB 时拒绝导出。
- Heap 另存通过系统 Picker，以 64 KiB 块复制，最多 32 MiB。
- `onMemoryLevel` 只记录内存压力事件，不自动导出 Heap，也不判定泄漏。

### 5.7 崩溃与会话

- `SessionJournal` 保存当前会话和上一会话，默认每 2 秒批量落盘。
- `SystemFaultCollector` 只关联 bundle、构建、会话和时间匹配的系统崩溃事件；缺失字段时标记为未关联。
- 系统投递 `APP_FREEZE` 时，当前轨迹会优先保留回调返回的故障时间、包名、进程、PID、会话及构建标识，即使后续诊断正文被截断。缺字段时留空；事件的接收时间不等同于故障时间，当前会话或构建也不会自动补入。
- 在「轨迹与问题 → 系统 Crash → 查看堆栈」中选择「查看崩溃前轨迹」。仅查看匹配会话中崩溃前最多 120 秒的留存事件，显示实际覆盖、缓冲区窗口和最后落盘时间。默认缓冲区仍为 60 秒；上一会话只显示已落盘的片段，网络事件仅展示当时的摘要。
- 「时间相关」不表示因果关系。会话不匹配或已被置换时显示「无可关联会话」。堆栈可局部选择和复制，不会自动复制整份报告。
- 点击「导出关联会话」后，再点页头「另存」将问题包保存到本机。在同一构建对应的源码工程打开 DevEco QualLens「分析故障」，选择问题包导入。先看系统原始记录、构建与会话，随后核对候选和缺失证据。不能匹配构建时补充对应源码或 SourceMap；没有匹配 Trace 时保留原始请求和日志两条线索。
- 另存前先校验沙箱中的问题包，只写入系统选择器返回的空目标。取消或写入失败会保留原件，可选新文件名重试。外部文件提供方可能留下未写完的目标，面板会明确提示；该目标不能作为可用问题包。
- Native 关联问题包若只有 HiAppEvent 回调，桌面分析会显示回调提供的故障线程 PC 帧，并提示补交完整系统 faultlog。回调可能缺少 ArkTS 混合帧；不会用其他线程补齐，也不据此确认业务根因。有完整系统日志时以该日志为准。
- 问题包只包含 schema1 字段；ZIP 最大 16 MiB，单附件 8 MiB，解压后 32 MiB，最多 32 项。
- 导入有故障证据的问题包后，面板先打开「系统 Crash」展示堆栈；可切换到「轨迹」按包中步骤手动复现。导入不写入当前会话、不执行代码、不重放网络请求。仅含设备故障日志的包没有应用会话，不能恢复原来的环境、请求、操作或构建身份。
- 旧 Crash 的会话已淘汰，或缺少系统会话标识时，仍可导出仅含故障证据的包。有关联的历史会话也不会附上当前会话的性能采样。按次点「另存」保留多个独立 ZIP。
- 导入通过系统 Picker 选择，只读取数据，不执行压缩包内内容。

### 5.8 组件检查

- 快速模式默认 256 个节点、32 层、12 ms；完整模式 2000 个节点、64 层、50 ms。
- 选中节点后按需读取属性和样式，各最多 256 行。
- 支持最多 4 个 rootId。
- 数据流只来自宿主显式登记的状态定义，不自动推断依赖。

### 5.9 设计核验

“设计核验”读取当前窗口尺寸、可绘制区域、系统/挖孔/导航条/键盘避让区、横纵断点、字体缩放和颜色模式，并从 ComponentInspector 快速快照补充组件数量、布局溢出、裁切线索、同级疑似重叠、小于 44vp 的可疑触控目标和安全区交叠。调整窗口、旋转或分屏后再次刷新，会记录断点、尺寸、字体缩放与布局计数的前后差值；对比度、读屏顺序、焦点移动和实际视觉质量仍需目标设备复核。

## 6. 配置与扩展

### 6.1 网络适配器

```ts
import { createHttpNetworkAdapter } from '@quallens/debug-kit';

runtime.network.registerAdapter(
  createHttpNetworkAdapter('app.http', ['https://api.example.com'])
);
```

只有通过已注册适配器发出的请求才会被采集。业务应把请求统一收口到适配器，而不是直接散落调用系统 HTTP。

### 6.2 存储资源

```ts
runtime.storage.register(
  createPreferencesResource('app.prefs', 'app_settings', 'entry', preferences, context, true, false)
);
```

`writable` 和 `allowDelete` 控制编辑和删除能力。未登记的资源不会出现在面板中。

### 6.3 状态登记

```ts
runtime.states.register({
  id: 'app.counter',
  label: '计数器',
  componentId: 'counter',
  model: 'V2',
  value: String(counter),
  affectedComponents: ['counter'],
  apply: (value: string) => { counter = Number(value); }
});
```

只有登记了 `apply` 的状态才支持时间旅行；没有写回函数时保持只读。已脱敏或截断的历史值也只供查看，不能写回宿主。

### 6.4 面板扩展

- 最多 16 个扩展，单个扩展超时 3 秒，输出上限 16 KiB。
- 扩展可以贡献 schema 段落或宿主自定义 UI。
- 扩展失败后保留失败状态，只有显式重试才恢复。
- 自定义 UI 由宿主代码渲染，Debug Kit 提供独立视口和导航。自定义 Builder 应自行管理滚动、焦点、读屏名称与内容宽度；标准扩展由 Debug Kit 管理滚动、加载、空态和失败重试。

## 7. 生产构建

Debug Kit 只用于调试。发布前请确认：

1. release 构建不包含 `@quallens/debug-kit` 依赖，或通过构建策略排除；
2. `createDebugKit` 在 release 中不会被调用；
3. 业务权限只保留实际需要的权限；
4. 不把调试面板、Mock 规则或测试地址带入生产包。

使用 IDE 插件或 Hvigor 接入时，构建策略会在生产构建中排除 Kit。手工接入时需要在工程构建配置中自行处理。

## 8. 数据与隐私

- 调试数据保存在应用沙箱内，不上传。
- 会话、网络、日志、存储和 Heap 数据只在本机读取。
- 导出通过系统 Picker，由用户选择保存位置。
- 应用关闭系统备份时，调试数据不会进入备份或跨设备恢复。
- 页面快照、请求头和正文可能包含敏感信息；导出前请确认。
- 日志和 HAR 导出会进行凭证脱敏，但不能替代业务侧的敏感数据治理。

## 9. 常见问题

**面板没有出现？**

确认 `createDebugKit` 返回了运行时、`attachDebugOverlay` 已调用、`allowed` 为 `true`，并检查当前页面是否在 `hiddenPages` 中。

**网络请求为空？**

确认业务请求经过已注册的 `NetworkAdapter`；Debug Kit 不会自动 Hook 系统 HTTP。

**Web 页面没有日志或请求？**

确认宿主已转发 `onConsole`、`onError`、`onResourceLoad` 和 `onInterceptRequest`。

**存储页面没有数据？**

确认资源已通过 `StorageRegistry` 登记，并且模块和资源标识正确。

**组件树为空或属性不完整？**

确认页面已挂载、rootId 正确；完整模式需要手动触发。部分自定义节点可能不返回属性。

**性能指标显示“—”？**

当前设备或 API 不支持该指标，或尚未完成首次采样。Debug Kit 不会用 0 代替缺失值。

**Heap 导出失败？**

检查可用空间是否不少于 64 MiB、是否超过 32 MiB 上限，以及当前 HAP 作用域是否已有 3 份快照。

**问题包导入失败？**

确认文件来自 Debug Kit 导出、schema 和身份字段完整、压缩包和附件未超过限制。

## 10. 当前限制

- Debug Kit 不是 DevEco Profiler 的替代品，性能数据以面板采样为准。
- 网络、Web、存储和扩展能力依赖宿主适配器或登记；未接入时不会自动产生数据。
- 缺失的指标和字段保持“—”，不会补造。
- Heap、FD、功耗和系统崩溃关联需要设备侧证据；单次采样不能证明泄漏或根因。
- API20 设备运行需要在目标 API20 设备上单独确认。
- 服务卡片等系统渲染能力不在 Debug Kit 控制范围内。
