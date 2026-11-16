# 启动编排与 ViewModel 契约

## 一、入口 Ability 必须极薄

参考工程 `products/phone/src/main/ets/entryability/EntryAbility.ets` 的全部生命周期方法只做委托：

```
import { AbilityConstant, Configuration, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { Logger, StorageKey } from '@ohos/common';
import { BaseAbilityHelper } from '@ohos/abilitycommon';

export default class EntryAbility extends UIAbility {
  private baseAbilityHelper: BaseAbilityHelper = new BaseAbilityHelper();

  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.baseAbilityHelper.doOnCreate(this.context, want, launchParam);
  }

  onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.baseAbilityHelper.doOnNewWant(this.context, want, launchParam);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    this.baseAbilityHelper.doOnWindowStageCreate(this.context, windowStage);
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    this.baseAbilityHelper.doOnConfigurationUpdate(newConfig);
  }

  onWindowStageDestroy(): void {
    this.baseAbilityHelper.doOnWindowStageDestroy();
  }
}
```

约定：

- 入口 Ability 不写业务逻辑、不直接访问数据库/网络、不做复杂计算。
- 编排下沉到可复用的 Ability 辅助类（参考工程为 `features/abilitycommon` 的 `BaseAbilityHelper`，经模块出口以 `@ohos/abilitycommon` 暴露），多产品形态共用同一套编排。
- 各形态 Ability 的差异通过参数与配置表达，禁止复制多份编排代码。

## 二、辅助类职责清单

| 阶段 | 必须完成 |
| --- | --- |
| `onCreate` | 应用级异常恢复（按需 `appRecovery`）、应用级颜色模式初始化、外部入口 Want 解析与校验、注册应用级 `PageContext` 与只读上下文 |
| `onNewWant` | 热启动入口重新解析并覆盖目标，处理重复进入与参数缺失 |
| `onWindowStageCreate` | `loadContent` 到 Splash、`WindowUtil.initialize(windowStage)`、沉浸式与安全区初始化、埋点初始化、服务初始化 |
| `onConfigurationUpdate` | 比对 `newConfig.colorMode` 同步应用级状态 |
| `onWindowStageDestroy` / `onDestroy` | **成对释放**：注销监听、停止埋点、清理定时器与 PageContext |

- 窗口与全局能力（安全区与断点、深浅色状态、Web 初始化、状态栏内容色）在 `onWindowStageCreate` 集中初始化，并在对应销毁回调释放。
- 只读上下文（`UIContext`、HostContext、屏幕与断点信息）启动时写入应用级状态后统一读取，禁止各页面重复获取。
- 启动路径不得执行非首屏必要工作。

## 三、Splash 与外部入口

- 独立启动页承接资源预加载、首次启动判断、引导与跳转决策；不背负业务主流程。
- 外部入口（短链、卡片、推送、App Linking）统一解析：**冷/热启动 → 校验 → 写入应用级状态 → 重置相关 `PageContext`**（参考工程由 `PullUpManager` 承担该职责，并在进入首页时重置各业务域 PageContext）。
- 参数消费后清理，禁止长期驻留全局状态。

## 四、ViewModel 契约（结构照参考工程，装饰器用 V2）

参考工程 `common/src/main/ets/viewmodel/`：

```
// BaseState：状态基类
export class BaseState {
}

// BaseVMEvent：事件基接口
export interface BaseVMEvent {
}

// BaseVM：VM 基类
export abstract class BaseVM<T extends BaseState> {
  protected state: T;

  public constructor(initialState: T) {
    this.state = initialState;
  }

  getState(): T {
    return this.state;
  }

  abstract sendEvent(baseVMEvent: BaseVMEvent);
}
```

落地要求：

- 每个页面一个 VM（继承 `BaseVM`，其状态类继承 `BaseState`），由模块统一供给单实例；页面只 `getState()` 读状态、只 `sendEvent()` 发意图。
- 页面事件用具名事件类型，禁止字符串裸传：

```
export enum HomeEventType {
  REFRESH = 'refresh',
  LOAD_MORE = 'loadMore',
}

export interface HomeEventParam<T> {
  type: HomeEventType;
  param?: T;
}

export interface HomeEvent extends BaseVMEvent {
  eventParam: HomeEventParam<object>;
}
```

- 状态类字段在**新增实现**中使用 V2 装饰器：

```
@ObservedV2
export class HomeState extends BaseState {
  @Trace public listData: HdsListItemCardData[] = [];
  @Trace public isLoading: boolean = false;
}
```

- 参考工程用 V1 的 `@Observed` + `@StorageProp` / `@Watch` 观察状态，属存量写法；新写页面、组件与状态类必须使用 V2（`@Local` / `@Param` / `@Event` / `@ObservedV2` + `@Trace` / `@Monitor` / `AppStorageV2`）。装饰器对照与迁移步骤见 `hmos-arkui-statemgt-migration`，V2 语义与 `@Computed` 使用边界见 `arkts-state-management-v2`。
- 应用级全局状态键集中定义（参考工程为 `StorageKey`），禁止业务代码散落裸字符串键。
- 页面只读取状态、只发送意图，不得直接修改其它页面的状态对象。

## 五、检查清单

- [ ] 入口 Ability 仅委托，编排集中在辅助类，多形态共用。
- [ ] `PageContext` 与只读上下文在启动阶段注册、销毁阶段清理。
- [ ] Splash 只做启动决策，不承载业务主流程。
- [ ] 外部入口冷/热启动共用同一解析与校验路径。
- [ ] 页面有 VM 契约，页面只发事件不写编排；新增状态使用 V2。
- [ ] 全局状态键集中在常量枚举，无裸字符串。
