# 路由与页面封装

统一使用 `Navigation` / `NavPathStack`（或 HDS 的 `HdsNavigation` / `HdsNavDestination`）；禁止 `@ohos.router`，禁止页面内并存多套导航实现。

## 一、路由名集中为枚举

```
// common/src/main/ets/model/PageEnum.ets
export enum PageEnum {
  MAIN_PAGE = 'MainPage',
  MINE_VIEW = 'MineView',
  MINE_SETTINGS_VIEW = 'MineSettingsView',
}
```

禁止在业务代码中散落字符串路由名。

## 二、`PageContext` 封装（参考工程实现）

```
import { PageEnum } from '../model/PageEnum';
import Logger from '../util/Logger';

export interface RouterParam {
  routerName: PageEnum;
  param?: object;
}

export interface IPageContext {
  openPage(data: RouterParam, animated?: boolean): void;
  popPage(animated?: boolean): void;
  replacePage(data: RouterParam, animated?: boolean): void;
}

const TAG = '[PageContext]';

export class PageContext implements IPageContext {
  private readonly pathStack: NavPathStack = new NavPathStack();

  public get navPathStack(): NavPathStack {
    return this.pathStack;
  }

  public openPage(data: RouterParam, animated: boolean = true): void {
    try {
      this.pathStack.pushPath({ name: data.routerName, param: data.param }, animated);
    } catch (err) {
      Logger.error(TAG, `Open Page ${data.routerName} failed. ${err.code} ${err.message}.`);
    }
  }

  public popPage(animated: boolean = true): void {
    try {
      this.pathStack.pop(animated);
    } catch (err) {
      Logger.error(TAG, `Pop Page failed. ${err.code} ${err.message}.`);
    }
  }

  public replacePage(data: RouterParam, animated: boolean = true): void {
    try {
      this.pathStack.replacePath({ name: data.routerName, param: data.param }, animated);
    } catch (err) {
      Logger.error(TAG, `Replace Page ${data.routerName} failed. ${err.code} ${err.message}.`);
    }
  }

  public popPageByIndex(index: number, animated: boolean = true): void {
    try {
      this.pathStack.popToIndex(index, animated);
    } catch (err) {
      Logger.error(TAG, `PopToIndex failed. ${err.code} ${err.message}.`);
    }
  }

  public clear(animated: boolean = true): void {
    try {
      this.pathStack.clear(animated);
    } catch (err) {
      Logger.error(TAG, `Clear Page failed. ${err.code} ${err.message}.`);
    }
  }
}
```

约定：

- 所有导航方法必须 try/catch 并统一日志，不向页面抛原始错误。
- `NavPathStack` 生命周期与页面一致：**在入口 Ability 创建并注册到应用级状态，在销毁回调清理**；禁止在组件内临时 `new NavPathStack()`。
- 按业务域可注册多个 `PageContext`（参考工程按 Tab/业务域注册多个），跨域跳转走对应 context，禁止互相直接持有页面状态。
- 路由参数必须是具名 `interface` / `class`，接收端先校验再使用；禁止用宽泛 `object` 传递隐含结构。

> 状态存储方式：参考工程用 V1 的 `@StorageProp` / `@StorageLink` 读取 AppStorage；新增实现使用 `AppStorageV2`（见 `arkts-state-management-v2`）。

## 三、页面注册

- 入口模块 `src/main/resources/base/profile/main_pages.json` **只登记该模块自身的 `@Entry` 页面**（参考工程仅登记 `page/SplashPage`、`uiextensionability/pages/Index`）。
- 业务页面在所属模块的 `router_map.json` 注册，并在该模块 `module.json5` 中声明 `routerMap`：

```
{
  "routerMap": [
    {
      "name": "MineView",
      "pageSourceFile": "src/main/ets/view/MineView.ets",
      "buildFunction": "MineViewBuilder",
      "data": { "description": "" }
    }
  ]
}
```

- `buildFunction` 必须与页面文件导出的 `@Builder` 函数名一致：

```
@Builder
export function MineViewBuilder() {
  MineView();
}
```

- 路由名、`name`、`buildFunction` 三处必须一致；改一处必须同步另外两处与调用点。

## 四、页面容器与取参

```
@Entry
@ComponentV2
struct MainPage {
  @Local appPathInfo: NavPathStack = new NavPathStack();

  build() {
    HdsNavigation(this.appPathInfo) {
      HomeView()
    }
    .hideTitleBar(true)
    .onReady((context: NavDestinationContext) => {
      const param = context.pathInfo.param as MainPageParam; // 具名类型
      // 校验 param 后再使用
    })
  }
}
```

- 页面级导航优先 `HdsNavigation` / `HdsNavDestination`；HDS 不满足时回退 `Navigation` / `NavDestination`，并记录回退原因与目标设备。
- 冷启动/热启动、App Linking、快捷方式、卡片、推送等外部入口统一走同一解析与校验路径，处理目标不存在、重复进入与参数缺失。

## 五、检查清单

- [ ] 无 `@ohos.router`；无页面内自建 `NavPathStack`。
- [ ] 路由名为 `PageEnum` 常量；参数为具名类型且已校验。
- [ ] `main_pages.json` 只登记自身 `@Entry` 页面；业务页在 `router_map.json` 且 `buildFunction` 与 `@Builder` 一致。
- [ ] `PageContext` 在入口创建、销毁时清理；多个业务域各自独立栈。
- [ ] 外部入口与冷热启动路径统一解析并处理异常分支。
