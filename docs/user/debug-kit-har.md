# QualLens Debug Kit HAR 接入指南

以下适用于 QualLens Debug Kit，声明最低兼容 API20，推荐使用 API26 工具链。候选产物和运行证据见[0.8.9-rc.1 验收](../acceptance/0.8.9-rc.1.md)。

安装 0.8.9-rc.1 时将对应 HAR 放在消费模块的 `libs/`，将本地依赖设置为 `file:./libs/quallens-debug-kit-0.8.9-rc.1.har`，在该模块执行 `ohpm install` 并重建调试 HAP。

## 目录

- [1. 产物说明](#1-产物说明)
- [2. 环境要求](#2-环境要求)
- [3. 添加依赖](#3-添加依赖)
- [4. 初始化](#4-初始化)
- [5. 面板使用](#5-面板使用)
- [6. 配置与扩展](#6-配置与扩展)
  - [6.1 环境与功能开关](#61-环境与功能开关)
  - [6.2 网络适配器与 Mock](#62-网络适配器与-mock)
  - [6.3 存储资源](#63-存储资源)
  - [6.4 状态登记](#64-状态登记)
  - [6.5 面板扩展](#65-面板扩展)
  - [6.6 调试插件](#66-调试插件)
  - [6.7 组件检查](#67-组件检查)
  - [6.8 性能与内存](#68-性能与内存)
  - [6.9 日志与事件](#69-日志与事件)
  - [6.10 会话、崩溃与问题包](#610-会话崩溃与问题包)
  - [6.11 运行时信息、能力矩阵与资源事件](#611-运行时信息能力矩阵与资源事件)
  - [6.12 页面上下文与生命周期](#612-页面上下文与生命周期)
- [7. 生产构建](#7-生产构建)
- [8. 数据与隐私](#8-数据与隐私)
- [9. 常见问题](#9-常见问题)
- [10. 当前限制](#10-当前限制)

## 1. 产物说明

`quallens-debug-kit-0.8.8.har` 是 HarmonyOS byteCodeHar，包含：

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
- 需要延迟故障订阅时，宿主在 API21+ 使用与 Demo 相同的 `faultLog` 扩展及观察者名 `quallens_faultlog`，再由主进程唯一一个调试运行时传入 `faultLogExtension: true`。默认不预订阅；启用调试后登记，停用时注销。
- Debug Kit 不进入生产构建；请在 debug 构建中接入，并在 release 构建中排除依赖或禁止初始化。

## 3. 添加依赖

需要离线安装或 OHPM 中心仓尚未显示 0.8.8 时，从[正式发行入口](README.md#获取发行文件)下载 HAR，或使用同版本本地构建包。校验 SHA-256 后放到工程内，例如 `entry/libs/quallens-debug-kit-0.8.8.har`，然后在消费模块的 `oh-package.json5` 中声明：

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "file:./libs/quallens-debug-kit-0.8.8.har"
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
      { key: 'feature.newHome', label: '新首页', defaultValue: false, effect: 'hot' },
      { key: 'feature.newCheckout', label: '新结算页', defaultValue: false, effect: 'restart' },
      { key: 'shop.pageSize', label: '每页数量', defaultValue: 20, effect: 'next-launch' }
    ],
    networkInfoPermission: true
  });
  if (!runtime) return;
  const overlay = await attachDebugOverlay(runtime, ui, context, {
    windowId: 'main',
    rootId: 'main-root',
    hiddenPages: ['PrivatePage']
  });
  return { runtime, overlay };
}
```

说明：

- `allowed: false` 时 `createDebugKit` 返回 `undefined`，用于在非调试构建中关闭运行时。
- `buildMode`、`buildId` 和 `startedAt` 用于会话与崩溃关联；请传入真实构建信息。
- `environments` 只描述环境和配置项，不内置真实地址；环境定义中的 `editableKeys` 可限制面板可编辑的键（空数组表示只读）。
- `flags` 的 `effect` 取 `hot`、`restart`、`next-launch`，分别对应立即生效、重建调试运行时后生效、应用下次冷启动后生效。
- `environmentAllowlist` 可限制读取的环境变量名，默认空数组，不读取任何环境变量。
- `hiddenPages` 中的页面不会显示悬浮入口。
- `activationEntry: true` 可在宿主没有独立启用开关时显示入口；仍然需要用户点击后才开始采集。
- `attachDebugOverlay` 返回 `DebugOverlay`，页面或 Ability 销毁时应调用 `overlay.dispose()`；完整释放顺序见 6.12。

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
- Mock 总开关关闭后，HTTP、Web 和网络失败回退均不会命中或累计次数。应用重启可恢复规则，开关仍保持保存值；主动添加或导入规则时会启用 Mock。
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

宿主注册与事件转发示例：

```ts
// 在 Web 组件所在页面注册；页面销毁时调用返回的注销函数
const unregisterWeb = runtime.web.register({
  id: 'shop.web',
  label: '活动页',
  controller: webController,
  authorizedPages: ['https://example.com/activity/'],
  traceId: 'shop-web'
});

Web({ src: 'https://example.com/activity/', controller: webController })
  .onPageBegin(() => runtime.web.pageBegin('shop.web'))
  .onPageEnd(() => { runtime.web.pageEnd('shop.web'); })
  .onConsole((event) => {
    runtime.web.ingestPageEvent('shop.web', 'console', event.message.getMessage());
    return false;
  })
  .onErrorReceive((event) => {
    runtime.web.ingestPageEvent('shop.web', 'error',
      event.request.getRequestUrl() + ' · ' + event.error.getErrorCode() + ' · ' + event.error.getErrorInfo());
  })
  .onResourceLoad((event) => {
    // onResourceLoad 只提供 URL；未知的状态、耗时和字节按约定传 0 或 -1，面板显示“—”。
    runtime.web.ingestResource('shop.web', {
      url: event.url, method: 'GET', status: 0, durationMs: -1, bytes: -1
    });
  })
  .onInterceptRequest((event) => {
    const mock = runtime.web.intercept('shop.web', {
      url: event.request.getRequestUrl(),
      method: event.request.getRequestMethod()
    });
    if (!mock) { return null; }
    const response = new WebResourceResponse();
    response.setResponseCode(mock.status);
    response.setResponseHeader(mock.headers.map((entry): Header => {
      return { headerKey: entry.key, headerValue: entry.value };
    }));
    response.setResponseData(mock.body);
    response.setResponseIsReady(true);
    return response;
  });
```

说明：

- `authorizedPages` 必须是完整的页面 URL（不含查询串），面板中的快照、Storage、DOM 和脚本执行只对授权页面生效。
- 需要任意脚本执行时，在注册项中显式设置 `allowScriptEval: true`，且每次执行仍需用户确认。
- 未注册、未启用或页面已导航离开时，对应操作返回空态或错误提示，不会伪装成功。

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
- 点击「导出关联会话」，核对证据清单并确认，再点页头「另存」。在系统选择器中选择目标文件夹，例如 Download，记下文件名并等待「已保存到选定位置」。若要在设备上回读，从「轨迹 → 导入问题包」进入；最近列表为空时，在「浏览」下进入刚才选择的文件夹（如「我的手机 → Download」），选同一个 ZIP。
- 将保存的 ZIP 复制到电脑。在同一构建对应的源码工程打开 DevEco QualLens「分析故障」，选择该包导入。先看系统原始记录、构建与会话，再核对候选和缺失证据。不能匹配构建时补充对应源码或 SourceMap；没有匹配 Trace 时保留原始请求和日志两条线索。
- 另存前先校验沙箱中的问题包，只写入系统选择器返回的空目标。取消或写入失败会保留原件，可选新文件名重试。外部文件提供方可能留下未写完的目标，面板会明确提示；该目标不能作为可用问题包。
- Native 关联问题包若只有 HiAppEvent 回调，桌面分析会显示回调提供的故障线程 PC 帧，并提示补交完整系统 faultlog。回调可能缺少 ArkTS 混合帧；不会用其他线程补齐，也不据此确认业务根因。有完整系统日志时以该日志为准。
- 问题包只包含 schema1 字段；ZIP 最大 16 MiB，单附件 8 MiB，解压后 32 MiB，最多 32 项。
- 导入有故障证据的问题包后，面板先打开「系统 Crash」展示堆栈；可切换到「轨迹」按包中步骤手动复现。导入不写入当前会话、不执行代码、不重放网络请求。仅含设备故障日志的包没有应用会话，不能恢复原来的环境、请求、操作或构建身份。
- 旧 Crash 的会话已淘汰，或缺少系统会话标识时，仍可导出仅含故障证据的包。有关联的历史会话也不会附上当前会话的性能采样。按次点「另存」保留多个独立 ZIP。
- 导入通过系统 Picker 选择，只读取数据，不执行压缩包内内容。

### 5.8 组件检查

- 快速模式默认 256 个节点、32 层、12 ms；完整模式 2000 个节点、64 层、50 ms。
- 选中节点后按需读取属性和样式，各最多 256 行。
- 在节点详情中点「高亮」，详情和调试面板收起后会显示该节点的轮廓，可直接拖动或点击应用页面。节点已移除或被替换时，面板会提示重新读取组件树。
- 支持最多 4 个 rootId。
- 数据流只来自宿主显式登记的状态定义，不自动推断依赖。

宿主接入与 API 调用示例见 6.7 组件检查。

### 5.9 设计核验

“设计核验”读取当前窗口尺寸、可绘制区域、系统/挖孔/导航条/键盘避让区、横纵断点、字体缩放和颜色模式，并从 ComponentInspector 快速快照补充组件数量、布局溢出、裁切线索、同级疑似重叠、小于 44vp 的可疑触控目标和安全区交叠。调整窗口、旋转或分屏后再次刷新，会记录断点、尺寸、字体缩放与布局计数的前后差值；对比度、读屏顺序、焦点移动和实际视觉质量仍需目标设备复核。

## 6. 配置与扩展

本节示例中的 `runtime` 为第 4 节 `createDebugKit` 返回的运行时实例，`context` 为 `UIAbilityContext`，`ui` 为 `UIContext`。

### 6.1 环境与功能开关

初始化时通过 `environments` 与 `flags` 注册环境、配置项和开关；`createDefaultEnvironments` 只生成 `test` / `staging` / `prod` 三套模板，不内置真实地址。需要自定义环境或限制可编辑键时，可直接传入环境定义，`editableKeys` 为空数组 `[]` 表示只读环境：

```ts
import { EnvironmentDefinition } from '@quallens/debug-kit';

const environments: EnvironmentDefinition[] = [
  {
    id: 'test',
    label: '测试环境',
    kind: 'test',
    values: [{ key: 'apiBaseUrl', value: 'http://127.0.0.1:8080' }],
    editableKeys: ['apiBaseUrl']
  },
  {
    id: 'prod',
    label: '线上环境',
    kind: 'prod',
    values: [{ key: 'apiBaseUrl', value: 'https://example.com' }],
    editableKeys: []
  }
];
```

```ts
import { ConfigSnapshot, ConfigValue, ResetParticipant } from '@quallens/debug-kit';

// 读取当前环境与配置
const snapshot: ConfigSnapshot = runtime.configuration.getCurrentConfig();
const apiBaseUrl: ConfigValue | undefined = runtime.configuration.get('apiBaseUrl');
const environments = runtime.configuration.listEnvironments();
const flags = runtime.configuration.listFlags();

// 切换环境
await runtime.configuration.switchEnvironment('staging');

// 环境级覆盖：只影响指定环境，切换环境后仍保留
await runtime.configuration.setEnvironmentValue('test', 'apiBaseUrl', 'http://127.0.0.1:9000');
await runtime.configuration.resetEnvironmentValues('test');

// 功能开关：hot 立即生效，restart 等待调试运行时重建，next-launch 等待进程下次冷启动
await runtime.configuration.setFlag('feature.newHome', true);
await runtime.configuration.setFlag('feature.newCheckout', true);
await runtime.configuration.setFlag('shop.pageSize', 50);

// 订阅配置变化
const unsubscribeConfig = runtime.configuration.subscribe((next: ConfigSnapshot) => {
  // 根据 next.values 与 next.overrides 刷新业务配置
});
unsubscribeConfig();

// 恢复默认调试态前执行的宿主重置钩子（prepare / commit / rollback）
class ShopResetParticipant implements ResetParticipant {
  id: string = 'shop.reset';
  async prepare(previous: ConfigSnapshot, next: ConfigSnapshot): Promise<void> {}
  async commit(): Promise<void> {}
  async rollback(): Promise<void> {}
}
const unregisterReset = runtime.configuration.onReset(new ShopResetParticipant());
unregisterReset();
```

说明：

- 配置修改按 `hot`、`restart`、`next-launch` 三种时机生效；`restart` 在同进程重建调试运行时后应用，`next-launch` 在应用下次冷启动后应用，期间旧值继续生效。
- `runtime.setEnabled(true)` / `runtime.setEnabled(false)` 启用或停用采集；`runtime.configuration.restoreDefaults()` 恢复默认配置并触发已登记的重置钩子。
- 环境覆盖只影响 Debug Kit 注册的配置键，不修改系统网络或业务全局配置；只读环境的覆盖会在恢复时被拒绝。

### 6.2 网络适配器与 Mock

```ts
import {
  createHttpNetworkAdapter, MockRule, NetworkRecord, NetworkRequest
} from '@quallens/debug-kit';

// 1. 注册适配器：只有经过该适配器发出的请求才会被采集
const unregisterAdapter = runtime.network.registerAdapter(
  createHttpNetworkAdapter('app.http', ['https://api.example.com'])
);

// 2. 业务请求统一经由 runtime.network.request 发出
const request: NetworkRequest = {
  adapterId: 'app.http',
  interfaceId: 'shop.items',
  url: 'https://api.example.com/items?page=1',
  method: 'GET',
  headers: [{ key: 'Accept', value: 'application/json' }],
  body: '',
  traceId: 'shop-001'
};
const record: NetworkRecord = await runtime.network.request(request);
const status: number = record.response.status;
const allRecords: NetworkRecord[] = runtime.network.records({ domain: 'api.example.com' });

// 3. 模拟网络条件：normal / slow / offline，只影响已注册适配器
runtime.network.setCondition('slow');
runtime.network.setCondition('normal');

// 4. 场景 Mock：先启用 mock.enabled，再按 interfaceId 切换 scenario
await runtime.configuration.setFlag('mock.enabled', true);
runtime.network.registerMock({
  interfaceId: 'shop.items',
  scenario: 'empty',
  response: { status: 200, headers: [], body: '[]' },
  fallbackErrors: ['NETWORK_OFFLINE', 'NETWORK_TIMEOUT']
});
runtime.network.selectScenario('shop.items', 'empty');

// 5. 规则 Mock：按接口、方法、URL 通配、query、body、header 与命中次数匹配
const rule = new MockRule();
rule.id = 'rule-shop-items';
rule.name = '商品列表兜底';
rule.priority = 10;
rule.match = {
  interfaceId: 'shop.items',
  method: 'GET',
  urlPattern: 'https://api.example.com/items*'
};
rule.response = {
  status: 200,
  headers: [{ key: 'Content-Type', value: 'application/json' }],
  body: '{"items":[]}'
};
rule.maxHits = 5;
runtime.network.upsertMockRule(rule);

// 宿主只读规则：面板不可编辑或删除，不写入 mocks.json
const hostRule = new MockRule();
hostRule.id = 'host-shop-items';
hostRule.name = '宿主规则';
hostRule.source = 'host';
hostRule.match = { interfaceId: 'shop.items', method: 'GET' };
hostRule.response = { status: 200, headers: [], body: '{"items":[],"source":"host"}' };
runtime.network.rules.upsert(hostRule);

// 6. 规则导入导出与 HAR 1.2 导出/导入（导入只登记历史，不重放、不注册适配器）
const exportedRules: string = runtime.network.exportMockRules();
const importedRules: number = runtime.network.importMockRules(exportedRules);
const har: string = runtime.network.exportHar();
const imported: number = runtime.network.importHar(har);

// 7. 注销适配器
unregisterAdapter();
```

说明：

- `urlPattern` 支持 `*` 通配（最多 2 个），不使用正则；规则按 `priority`、`updatedAt`、`id` 排序，场景 Mock 优先于规则 Mock。
- `upsertMockRule` 写入的规则进入面板并可保存到沙箱 `mocks.json`；`source: 'host'` 的规则只存在于当前运行时，面板只读。
- 请求 URL 必须命中适配器的 `allowedOrigins`；默认保留 200 条 / 2 MiB，最多 16 个并发请求，15 秒超时。
- 内置真实 HTTP 传输从 API23 起可用；API20–22 无法保证系统库不跟随重定向，因此该适配器不会发出请求。这个限制不影响内存 Mock。取消、超时或切换配置之后，迟到结果不会再消耗有限次数规则。
- 唯一 Demo 在 API20–22 且有 RCP 能力时，另行注册只访问已登记本机端口的 GET 适配器。它关闭代理及自动重定向，遇到 3xx 不请求 `Location`。业务宿主使用自己的传输时应自行保证相同的来源限制。
- 本地规则配置按整个序列化文件的 UTF-8 字节计算 256 KiB 上限；新增、编辑或导入超限时保留上次可恢复的配置。多字节文本和 JSON 转义都占用预算。
- `runtime.network.rules` 为 `MockRuleEngine`，同时导出 `wildcardMatch`、`matchesMockRule`、`copyMockRule` 可供宿主预校验规则。

### 6.3 存储资源

Debug Kit 只管理通过 `runtime.storage.register` 显式登记的资源；未登记的资源不会出现在面板中。`register` 返回注销函数（异步）。

**Preferences：**

```ts
import { preferences } from '@kit.ArkData';
import { createPreferencesResource } from '@quallens/debug-kit';

const prefs = await preferences.getPreferences(context, { name: 'app_settings' });
const unregisterPrefs = runtime.storage.register(
  createPreferencesResource('app.prefs', 'app_settings', 'entry', prefs, context, true, false)
);
```

`createPreferencesResource(id, name, module, store, context, writable, allowDelete)`：`writable` 控制是否允许在面板中修改，`allowDelete` 控制是否允许删除整个 Preferences 文件。

**RDB 表：**

```ts
import { relationalStore } from '@kit.ArkData';
import { createDatabaseTableResource } from '@quallens/debug-kit';

const rdb = await relationalStore.getRdbStore(context, {
  name: 'app.db',
  securityLevel: relationalStore.SecurityLevel.S1
});
await rdb.executeSql('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, title TEXT)');
const unregisterTable = runtime.storage.register(
  createDatabaseTableResource(rdb, {
    id: 'app.notes',
    database: 'app.db',
    table: 'notes',
    primaryKey: 'id',
    module: 'entry',
    writable: true
  })
);
```

表资源按主键查询与过滤（`filter` 精确匹配主键值），支持 `delete` 与 `clear`，不支持按行写入；`schema()` 可读取 `PRAGMA table_info` 列信息。

**Cache 目录：**

```ts
import { fileIo } from '@kit.CoreFileKit';
import { createCacheDirectoryResource } from '@quallens/debug-kit';

// 只登记 cacheDir 下已存在的单层目录，不递归子目录或符号链接
const cacheDir = context.cacheDir + '/app_cache';
if (!await fileIo.access(cacheDir)) { await fileIo.mkdir(cacheDir); }
const unregisterCache = runtime.storage.register(
  createCacheDirectoryResource('app.cache', context.cacheDir, 'app_cache', true)
);
```

缓存资源只读展示文件名与大小，可写时支持 `delete` / `clear`；备份仅支持不超过 32 KiB 的 `.json` / `.txt` / `.log` 文件且总备份不超过 64 KiB。

**AppStorage V1 / V2 映射：**

```ts
import { ConfigValue, StorageMapping, createMappedStorageResource } from '@quallens/debug-kit';

@ObservedV2
class MappedState {
  @Trace count: number = 0;
}
const mappedState = new MappedState();

class CounterMapping implements StorageMapping {
  key: string = 'counter';
  private state: MappedState;
  constructor(state: MappedState) { this.state = state; }
  read(): ConfigValue { return this.state.count; }
  write(value: ConfigValue): void { this.state.count = Number(value); }
  remove(): void { this.state.count = 0; }
}

const unregisterMapped = runtime.storage.register(
  createMappedStorageResource('app.state', 'appstorage-v2', 'entry', [new CounterMapping(mappedState)], true)
);
```

映射资源要求显式提供 `read` / `write` / `remove`，不反射任意组件状态；`kind` 取 `appstorage-v1` 或 `appstorage-v2`。

**读取与修改 API：**

```ts
// 读取资源列表与分页内容（limit 1–100，结果上限 256 KiB）
const resources = runtime.storage.list();
const rows = await runtime.storage.read('app.prefs', { offset: 0, limit: 50, filter: '' });

// 修改必须先 prepare 生成 60 秒有效的计划，再显式确认 execute
const plan = await runtime.storage.prepare('app.prefs', 'set', 'greeting', 'Hello', true);
const result = await runtime.storage.execute(plan.id, true);

await unregisterPrefs();
```

说明：

- `prepare` 的 `operation` 支持 `set` / `delete` / `clear` / `delete-resource`；`backup` 为 `true` 时先读取并脱敏备份，超过 64 KiB 会拒绝执行。
- 面板中的删除、清空和写入均需二次确认；敏感键值（如 token、secret、password、cookie、authorization）在读取时显示为 `[redacted]`。
- `PreferencesPersistence` 与 `SandboxFiles` 是导出给独立使用 `Configuration`、`SessionJournal` 或自定义运行时的底层实现；常规接入由 `createDebugKit` 自动创建。

### 6.4 状态登记

只登记宿主显式声明的状态，不反射未登记的组件状态；每个状态保留最近 50 条历史，只有登记了 `apply` 写回函数的状态才支持时间旅行。

```ts
import { StateDefinition } from '@quallens/debug-kit';

@ObservedV2
class CounterState {
  @Trace count: number = 0;
}
const counterState = new CounterState();

const definition: StateDefinition = {
  id: 'app.counter',
  label: '计数器',
  componentId: 'counter',
  model: 'V2',
  value: String(counterState.count),
  affectedComponents: ['counter', 'counterButton'],
  apply: (value: string) => {
    const next = Number(value);
    if (Number.isFinite(next)) { counterState.count = next; }
  }
};
const unregisterState = runtime.states.register(definition);

// 值变化后同步给 Debug Kit，供面板查看历史与时间旅行
counterState.count = 3;
runtime.states.update('app.counter', String(counterState.count));

// 读取列表与历史；时间旅行必须显式确认
const states = runtime.states.list();
const history = runtime.states.history('app.counter');
runtime.states.travel('app.counter', 0, true);

// 组件布局/绘制计数
runtime.states.recordLayout('counter');
runtime.states.recordDraw('counter');

unregisterState();
```

说明：

- `model` 取 `V1` 或 `V2`，`affectedComponents` 最多 128 个组件标识。
- 状态值在记录前会做脱敏；被脱敏或截断的历史值标记为不可回放，`travel` 会拒绝写回。
- 没有提供 `apply` 的状态在面板中保持只读；最多登记 256 个状态。

### 6.5 面板扩展

- 最多 16 个扩展，单个扩展超时 3 秒，输出上限 16 KiB。
- 扩展可以贡献 schema 段落或宿主自定义 UI。
- 扩展失败后保留失败状态，只有显式重试才恢复。
- 自定义 UI 由宿主代码渲染，Debug Kit 提供独立视口和导航。自定义 Builder 应自行管理滚动、焦点、读屏名称与内容宽度；标准扩展由 Debug Kit 管理滚动、加载、空态和失败重试。

标准扩展（schema 段落）示例：

```ts
import {
  ExtensionContext, ExtensionPermission, ExtensionSnapshot, PanelExtension
} from '@quallens/debug-kit';

class OrderPanelExtension implements PanelExtension {
  id: string = 'shop.order';
  version: number = 1;
  title: string = '订单面板';
  subtitle: string = '宿主业务扩展';
  group: 'tools' = 'tools';
  order: number = 10;
  permissions: ExtensionPermission[] = ['config', 'network', 'record'];

  async initialize(context: ExtensionContext): Promise<void> {
    context.record('订单扩展已初始化');
  }

  async snapshot(): Promise<ExtensionSnapshot> {
    const result = new ExtensionSnapshot();
    result.status = 'ready';
    result.subtitle = '最近一次本地检查';
    result.updatedAt = Date.now();
    result.sections = [
      { id: 'summary', title: '摘要', kind: 'status', text: '待支付 3 单，异常 1 单' },
      { id: 'detail', title: '详情', kind: 'fields', fields: [
        { key: 'pending', label: '待支付', value: '3' },
        { key: 'failed', label: '异常', value: '1' }
      ] },
      { id: 'ops', title: '操作', kind: 'actions', actions: [
        { id: 'refresh', label: '重新检查', primary: true }
      ] }
    ];
    return result;
  }

  async action(actionId: string, payload: string): Promise<ExtensionSnapshot | void> {
    if (actionId === 'refresh') {
      return this.snapshot();
    }
  }
}

await runtime.extensions.register(new OrderPanelExtension());
```

自定义 UI 示例（宿主 `@Builder` 通过 `render` 挂载）：

```ts
@Builder
function orderExtensionBuilder() {
  Column({ space: 8 }) {
    Text('订单面板').fontSize(16).fontColor($r('sys.color.font_primary'))
    Text('此内容由宿主 @Builder 渲染，滚动、焦点与读屏名称由宿主自行管理。')
      .fontSize(12).fontColor($r('sys.color.font_secondary'))
  }
  .width('100%')
  .padding(12)
}

class CustomOrderExtension implements PanelExtension {
  id: string = 'shop.order.custom';
  version: number = 1;
  title: string = '订单面板';
  subtitle: string = '宿主自定义 UI';
  group: 'custom' = 'custom';
  order: number = 20;
  permissions: ExtensionPermission[] = ['record'];
  render: WrappedBuilder<[]> = wrapBuilder(orderExtensionBuilder);
}

await runtime.extensions.register(new CustomOrderExtension());
```

说明：

- `group` 取 `request` / `observe` / `tools` / `custom`，`order` 决定同组排序。
- `permissions` 声明扩展可调用的上下文能力：`config`、`logs`、`network`、`storage`、`performance`、`record`；未声明时调用对应方法会抛出 `EXTENSION_PERMISSION`。
- `snapshot` 返回的段落 `kind` 支持 `status`、`fields`、`table`、`code`、`json`、`notice`、`actions`；`action` 的 `payload` 不超过 16 KiB。
- 扩展在采集启用前处于暂停状态；失败后状态保留为失败，需在面板中显式重试。

### 6.6 调试插件

`runtime.plugins` 用于注册带生命周期钩子的调试模块；与面板扩展不同，插件通过 `open()` / `content()` 返回文本内容，由宿主决定展示位置。

```ts
import { DebugPlugin, DebugPluginContext, PluginDescriptor } from '@quallens/debug-kit';

class OrderPlugin implements DebugPlugin {
  id: string = 'shop.order';
  version: number = 1;
  label: string = '订单诊断';
  order: number = 10;
  permissions: string[] = ['config', 'network', 'record'];

  async initialize(context: DebugPluginContext): Promise<void> {
    context.record('订单诊断插件已初始化');
  }

  async open(): Promise<void> {}

  async content(): Promise<string> {
    return '订单诊断内容（最多 16 KiB）';
  }

  async close(): Promise<void> {}

  async dispose(): Promise<void> {}
}

await runtime.plugins.register(new OrderPlugin());
const descriptors: PluginDescriptor[] = runtime.plugins.list();
const content: string = await runtime.plugins.open('shop.order');
await runtime.plugins.close('shop.order');
await runtime.plugins.unregister('shop.order');
```

说明：最多 32 个插件，单次钩子超时 3 秒、输出上限 16 KiB，权限仅支持 `config` / `logs` / `network` / `record`；插件失败后保留失败状态，需调用 `runtime.plugins.retry(id)` 显式恢复。

### 6.7 组件检查

`attachDebugOverlay` 会为传入的 `windowId` 注册窗口与 `rootId`；之后可通过 `runtime.inspector(windowId)` 获取该窗口的组件检查器。

```ts
import { ComponentInspector, ComponentRecord, ComponentTree } from '@quallens/debug-kit';

const inspector: ComponentInspector = runtime.inspector('main');

// 快速模式默认 256 节点 / 32 层 / 12 ms；完整模式 2000 节点 / 64 层 / 50 ms
const tree: ComponentTree = inspector.snapshot('fast');
const nodes: ComponentRecord[] = tree.nodes;

if (nodes.length > 0) {
  // 选中节点后按需读取属性和样式（各最多 256 行）
  const detail: ComponentRecord = inspector.detail(nodes[0].uniqueId);
  inspector.select(nodes[0].uniqueId);
  // 监听布局/绘制，累计次数并关联到已登记状态
  inspector.watch(nodes[0].uniqueId, true);
  inspector.watch(nodes[0].uniqueId, false);
}

// 清空选择与全部监听
inspector.clear();
```

多窗口或多根节点时，可直接注册窗口（最多 4 个窗口，每个窗口最多 4 个 `rootIds`）：

```ts
import { ComponentRecord, RuntimeSurface } from '@quallens/debug-kit';

class DialogSurface implements RuntimeSurface {
  visible(enabled: boolean, available?: boolean): void {}
  close(): void {}
  highlight(component: ComponentRecord | undefined): void {}
  dispose(): void {}
}

const unregisterWindow = runtime.registerWindow(
  'dialog', ui, 'dialog-root', new DialogSurface(), ['PrivatePage'], ['dialog-root', 'dialog-list']
);
unregisterWindow();
```

说明：

- 快速模式与完整模式的节点、深度和耗时预算不同，超限时 `tree.truncated` 为 `true` 并在 `tree.missing` 中说明。
- 数据流只来自 `runtime.states` 中显式登记的状态定义，不自动推断依赖。
- API20–22 的节点监听要求节点具有唯一 `componentId`，否则会返回 `COMPONENT_WATCH_REQUIRES_ID_API20`。

### 6.8 性能与内存

`runtime.performance` 提供采样、业务计时、内存快照与原始 Heap 导出；采样指标按 API 级别门控，不支持的指标为 `-1`，面板显示“—”。

```ts
import { CaptureRecord, PerformanceSample, TimingRecord } from '@quallens/debug-kit';

// 采样预算需在启用采集前配置；采集启用后 configure 会抛出 PERFORMANCE_BUDGET
runtime.performance.configure({
  intervalMs: 1000,
  maxSamples: 300,
  maxBytes: 131072,
  maxWorkPercent: 5,
  heapThresholdBytes: 0
});
runtime.performance.setOptions({ heavy: true, gc: true, graphics: true, battery: true });
runtime.performance.setHeapThreshold(256 * 1024 * 1024);

// 业务计时：名称与起止说明必填，单次最长 24 小时，最多保留 100 条
runtime.performance.recordTiming('详情页构建', 120, '点击详情', 'NavDestination.onReady');

// 内存摘要快照与原始 Heap 快照（raw 需要显式 confirmed=true）
const summary: CaptureRecord = await runtime.performance.capture('手动检查', false);
const heap: CaptureRecord = await runtime.performance.capture('内存对比', true, true);

const samples: PerformanceSample[] = runtime.performance.samples();
const timings: TimingRecord[] = runtime.performance.timings();
const captures: CaptureRecord[] = runtime.performance.snapshots();
const hint: string = runtime.performance.heapGrowthHint();

// HiDebug Trace：开始/停止成对调用，默认上限 8 MiB，API 12+ 可用
const started = runtime.startSystemTrace();
const stopped = runtime.stopSystemTrace();
```

说明：

- PSS 与 GC 默认 5 秒采样，重指标、图形和电池默认 30 秒采样；`onMemoryLevel` 只记录内存压力事件，不自动导出 Heap。
- Heap 快照最多保留 3 份，每份不超过 32 MiB；可用空间不足 64 MiB 时拒绝导出；两次捕获间隔至少 60 秒。
- `heapGrowthHint()` 只描述观察窗口内的 VM 堆变化，不据此判定泄漏。
- `PerformanceMonitor`、`PerformanceAdapter`、`ProcessMetrics`、`PerformanceBudget` 同时导出，可在自定义运行时中独立使用。

### 6.9 日志与事件

```ts
import { attachConsole, RuntimeEvent } from '@quallens/debug-kit';

// 写入日志、标记与自定义事件
runtime.events.log('info', 'shop', '订单列表加载完成', 'shop-001');
runtime.events.mark('开始结算');
runtime.events.record('shop', '提交订单', 'shop-001');

// 筛选、导出与缓冲控制
const logs: RuntimeEvent[] = runtime.events.logs({ level: 'warn', module: 'shop', traceId: 'shop-001' });
const timeline: RuntimeEvent[] = runtime.events.timeline();
const text: string = runtime.events.exportLogs();
const stats = runtime.events.stats();
runtime.events.configure(2000, 2 * 1024 * 1024); // 条数 16–5000，字节 4 KiB–4 MiB
runtime.events.clearLogs();

const unsubscribeEvents = runtime.events.subscribe(() => {
  // 刷新日志列表
});
unsubscribeEvents();

// 独立接入 console 转发（运行时启用采集时会自动接管 console）
const detachConsole = attachConsole((level: string, text: string) => {
  // level 为 info / warn / error / debug，console.log 归一化为 info
});
detachConsole();
```

说明：默认保留 1000 条 / 1 MiB / 60 秒；`record` 支持 `traceId`、`relatedId`、`level`、`module`，日志正文会截断与脱敏。`attachConsole` 返回的函数用于恢复原始 console，同一进程重复接管会抛出 `CONSOLE_ALREADY_ATTACHED`。

### 6.10 会话、崩溃与问题包

```ts
import {
  CrashCase, ImportedIssue, IssueArchive, SessionRecord, SystemArchiveCodec
} from '@quallens/debug-kit';

// 当前会话与上一会话（运行时默认每 2 秒批量落盘）
const current: SessionRecord = runtime.journal.snapshot();
const previous: SessionRecord | undefined = runtime.journal.previous();
await runtime.journal.flush();

// 系统 Crash 列表（仅关联 bundle、构建、会话和时间匹配的事件）
const crashes: CrashCase[] = runtime.faults.list();

// 导出前预览；结果写入沙箱 last-issue.zip 并返回路径
const preview: string = runtime.exporter.preview(
  runtime.journal, runtime.events, runtime.performance, runtime.faults, false, ''
);
const zipPath: string = await runtime.exporter.create(
  runtime.journal, runtime.events, runtime.network, runtime.performance,
  runtime.faults, runtime.infoSnapshot
);

// 关联指定 Crash 导出；包含原始 Heap 附件时必须显式确认
if (crashes.length > 0) {
  const crashZip: string = await runtime.exporter.create(
    runtime.journal, runtime.events, runtime.network, runtime.performance,
    runtime.faults, runtime.infoSnapshot, true, true, crashes[0].id
  );
}

// 导出单个日志 / HAR / 设备信息文件到沙箱
const logPath: string = await runtime.exporter.writeText('logs', runtime.events.exportLogs());
const harPath: string = await runtime.exporter.writeText('network', runtime.network.exportHar());

// 读回最近一次问题包（只读校验，不执行包内内容；无文件时会抛出）
const issue: ImportedIssue = await runtime.exporter.openLast();
const manifest = issue.manifest;
const files = issue.files;

// 独立解析 ZIP 字节
const archive = new IssueArchive(new SystemArchiveCodec());
const parsed: ImportedIssue = await archive.open(bytes);
```

说明：

- `runtime.exporter.writeText` 的 `kind` 支持 `logs`、`network`、`device`、`backup`、`mock`、`performance`。
- 问题包只含 schema1 字段；ZIP 最大 16 MiB，单附件 8 MiB，解压后 32 MiB，最多 32 项。
- 导入只读取数据，不写入当前会话、不执行代码、不重放网络请求；面板中的导入通过系统 Picker 选择文件。

### 6.11 运行时信息、能力矩阵与资源事件

```ts
import { deviceInfo } from '@kit.BasicServicesKit';
import {
  CapabilityRow, JsonNode, JsonOutline, ResourceEvent, ResourceEventSite,
  ResourceEventSummary, capabilityMatrix, canUseLeakWatcher, normalizeApiLevel
} from '@quallens/debug-kit';

// 设备与应用信息（首次启用采集时自动读取，可显式刷新）
await runtime.refreshInfo();
const info = runtime.infoSnapshot; // fields / missing
const infoText: string = runtime.info.template(info);

// API 能力矩阵：按设备 API 级别与探测结果返回 available / unavailable / not-applicable
const apiLevel: number = normalizeApiLevel(deviceInfo.sdkApiVersion);
const rows: CapabilityRow[] = capabilityMatrix(apiLevel, { trace: true, leakWatcher: true });
const leakReady: boolean = canUseLeakWatcher(apiLevel);

// 资源事件：记录应用侧申请/释放/持有，仅作排查线索
const allocateSite: ResourceEventSite = {
  file: 'entry/src/main/ets/pages/Index.ets', line: 10, column: 5
};
const releaseSite: ResourceEventSite = {
  file: 'entry/src/main/ets/pages/Index.ets', line: 42, column: 5
};
runtime.resourceEvents.record('allocate', 'alloc-1', 'res-1', 'file', allocateSite);
runtime.resourceEvents.record('release', 'alloc-1', 'res-1', 'file', releaseSite);
const summary: ResourceEventSummary = runtime.resourceEvents.summary();
const snapshot = runtime.resourceEvents.snapshot('capture-hash');

// JSON 树工具：有界解析（默认 3000 节点 / 64 层），供自建详情页复用
const outline: JsonOutline = JsonOutline.parse('{"items":[{"id":1}]}');
const root: JsonNode | undefined = outline.root;
```

说明：

- 缺失或当前 API 不支持的能力在能力矩阵中标记为 `unavailable`，数值字段保持“—”，不补造。
- 资源事件最多保留 500 条；未观测到释放或仍持有不能单独证明泄漏，需结合等待/GC、Heap 或 FD 原件复核。
- `runtime.info.copy(info)` 可将问题信息模板复制到系统剪贴板。

### 6.12 页面上下文与生命周期

```ts
// 页面切换时通知运行时，用于页面轨迹、hiddenPages 判断与事件标注
runtime.pageChanged('main', 'pages/Detail');

// 记录业务错误（写入 warn 日志并通知订阅者）
runtime.report(error);

// 销毁顺序：先释放悬浮层，再释放运行时
overlay.dispose();
await runtime.dispose();
```

说明：

- `runtime.subscribe(listener)` 可订阅运行时状态变化（最多 32 个订阅），返回取消函数。
- 销毁后 `createDebugKit` 的 `scope` 会被释放，可在同进程内重新创建；`dispose` 会停止 Trace、清理定时器与所有注册资源。
- `overlay` 为第 4 节 `attachDebugOverlay` 的返回值；通过 `runtime.registerWindow` 注册的窗口使用其返回的注销函数单独释放。

## 7. 生产构建

Debug Kit 只用于调试。发布前请确认：

1. release 构建不包含 `@quallens/debug-kit` 依赖，或通过构建策略排除；
2. `createDebugKit` 在 release 中不会被调用；
3. 业务权限只保留实际需要的权限；
4. 不把调试面板、Mock 规则或测试地址带入生产包。

使用 IDE 插件或 Hvigor 接入时，构建策略会在生产构建中排除 Kit。手工接入时需要在工程构建配置中自行处理。`debugKitVersion()` 返回固定的运行时标记，可用于核验产物中是否仍包含 Debug Kit。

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
