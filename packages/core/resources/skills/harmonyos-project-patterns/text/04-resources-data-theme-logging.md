# 资源、Mock、主题与日志

## 一、资源目录

以当前模块 `src/main/resources` 为根：

| 用途 | 路径 |
| --- | --- |
| 浅色颜色 | `base/element/color.json` |
| 深色颜色 | `dark/element/color.json` |
| 文案 | `base/element/string.json`，多语言加 `en_US/`、`zh_CN/` |
| 尺寸数值 | `base/element/float.json` |
| 图标媒体 | `base/media`、`dark/media` |
| 不编译资源 | `rawfile/`（可再分 `rawfile/mockdata/<deviceType>/`） |

- 颜色、字号、间距、圆角、动效时长使用语义资源或统一设计变量；新增主题色必须同时提供深浅色值，不得简单反色。
- 面向用户文案使用资源与占位符，禁止用字符串拼接构造可翻译句子。
- 资源 key 属兼容性契约，改名必须同步调用点与多语言目录。

## 二、多 target 环境差异

- 环境差异通过 target 绑定独立资源根目录承载（参考工程如 `features/abilitycommon/src/main/resources_dev|resources_beta|resources_prod/rawfile/env.json`）。
- 禁止在业务代码中按 target 或设备名写死分支。
- 多产品/多 target 工程验证时必须显式指定 product 与 target；单次结论只对应一种组合。

## 三、Mock 与数据访问

- 数据访问统一走 Service 层，禁止 UI / VM 直连网络或直接读 `rawfile`。
- 参考工程 `common/src/main/ets/storagemanager/MockRequest.ets` 按设备形态读取 mock：

```
// 约定：rawfile/mockdata/<deviceType>/<trigger>.json
// 例如 phone/new-contents.json、tablet/sample-list.json、2in1/sample-details.json
```

- 请求与响应类型必须具名（`interface` / `class`）；禁止宽泛 `object`。
- 网络请求明确超时、取消、重试条件、幂等性、弱网/无网与错误映射。
- 缓存说明 key 结构、作用域、有效期、失效条件、容量上限与账号切换处理（参考工程 `PreferenceCacheHelper` + `PreferenceManager`）；缓存失败不得破坏主数据。

## 四、主题、材质与沉浸式

- 应用级颜色模式状态在启动阶段从上下文初始化，并以跟随系统为默认：

```
// 跟随系统
applicationContext.setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
// 固定形态（如 tv 常驻深色）
this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_DARK);
```

- 在 `onConfigurationUpdate` 中比对 `newConfig.colorMode` 同步应用级状态；页面订阅该状态刷新状态栏内容色、图标、Web 与媒体占位。
- 局部强制主题用 `WithTheme({ colorMode: ThemeColorMode.DARK | LIGHT | SYSTEM })`；HDS 组件需 `.withTheme({ enableThemeColorMode: true })`。
- **新材质与新系统 UI 能力必须门控 + 回退**（参考工程 `HdsUtil` 用 `deviceInfo.distributionOSApiVersion` 阈值判定，`MaterialUtil` 提供 `CommonModifier` 回退）：

```
// 门控伪代码：满足版本与设备能力才使用 hdsMaterial，否则回退通用 BlurStyle / CommonModifier
const canUseMaterial: boolean = <版本与 SysCap 判定结果>;
```

- 安全区、状态栏、导航条、挖孔区与键盘避让集中获取并缓存：`window.getWindowAvoidArea(TYPE_SYSTEM | TYPE_NAVIGATION_INDICATOR | TYPE_KEYBOARD | TYPE_CUTOUT)`，统一 `px2vp` 后写入应用级全局模型；监听 `avoidAreaChange` / `windowSizeChange` 更新，销毁时注销。
- 页面级沉浸优先导航容器的 `ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [TOP, BOTTOM])` + `hideTitleBar(true)`；全局已避让高度不得与组件级避让叠加。

## 五、日志

统一 Logger 封装（参考工程 `common/src/main/ets/util/Logger.ets`）：

```
class Logger {
  private domain: number = 0xFF00;
  private format: string = '%{public}s, %{public}s';
  private prefix: string;

  public constructor(prefix: string) {
    this.prefix = prefix;
  }

  public info(...args: Object[]): void {
    hilog.info(this.domain, this.prefix, this.format, args);
  }
  // debug / warn / error 同理
}

export default new Logger('[HMOSWorld]');
```

- 每个文件用稳定的 `TAG` 常量（如 `const TAG = '[PageContext]'`）；禁止 `console.*` 与散落 `hilog`。
- 禁止输出密码、Token、证书、原始请求体、完整 URI、个人数据与大对象。

## 六、埋点

- 通过统一埋点管理入口上报（参考工程 `common/src/main/ets/trackmanager/TrackManager.ets` 单例，基于 `uiObserver` 的 `willClick` / `navigationSwitch` 采集，落 RDB）。
- 事件类型、页面与入口枚举集中定义；曝光类埋点基于组件可见性回调（如 `onVisibleAreaApproximateChange`），不可见时注销。
- 禁止在 `build()` 中直接上报；埋点失败不得阻断主业务。
- 初始化与注销成对：`onWindowStageCreate` 初始化、`onWindowStageDestroy` 注销（参考工程由 `BaseAbilityHelper` 统一处理）。

## 七、检查清单

- [ ] 资源全部走资源文件，深浅色与多语言齐全，无硬编码文案与颜色。
- [ ] 环境差异由 target 资源目录承载，业务代码无环境分支。
- [ ] 数据访问经 Service 层，请求/响应具名，Mock 按 `mockdata/<deviceType>` 组织。
- [ ] 新材质做了版本/设备门控并有回退路径。
- [ ] 安全区集中获取、统一换算、监听与注销成对。
- [ ] 日志使用统一 Logger 与 TAG；埋点集中定义且在销毁时注销。
