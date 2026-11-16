# 分层与目录约定

## 一、先判定分层形态

| 条件 | 结论 |
| --- | --- |
| 单产品、单设备形态、业务域少、单人维护 | 单 Entry 模块，模块内按业务 Feature 组织；不预建空 HAR/HSP |
| 多产品形态（phone/pc/tv/wearable 等） | 按产品形态拆 Entry HAP：`products/<形态>`，各自声明 `deviceTypes`、入口 Ability、窗口适配、权限与产品资源 |
| 存在可独立部署或多人并行维护的业务域 | 业务下沉到 `features/<业务域>`（默认 HAR，需要独立部署时 Feature HAP，需跨 HAP 动态共享时才 HSP） |
| 存在两个以上真实复用点的公共能力 | 提升到 `common` |

判定依据是业务边界、部署单元、依赖方向与复用关系，不是页面数量；不得按页数机械拆包。

## 二、参考工程实测形态

```
sample_in_harmonyos-master/
├── build-profile.json5          # app.products（default/dev/uat/uat_mirror/icsl/beta/prod）+ modules[].srcPath/targets
├── VersionFile.json5            # 统一依赖版本，经 parameterFile 注入
├── AppScope/                    # app.json5 与全局资源
├── products/
│   ├── phone/                   # type: "entry"，承载首屏与主页
│   ├── pc/  tv/  wearable/      # 各形态入口（type: "har" 或 entry）
├── features/
│   ├── abilitycommon/           # Splash、HomeView、环境 rawfile
│   ├── commonbusiness/  componentlibrary/  devpractices/  exploration/  mine/  widgetcommon/
└── common/                      # 公共能力层（HAR）
```

要点：

- **没有 `entry/` 目录**是合法结构；`type: "entry"` 的 HAP 在 `products/` 下，以根 `build-profile.json5` 的 `modules[].srcPath` 为准。
- 只有 product 模块声明 `targets` 与 `applyToProducts`；feature/common 模块通常只声明 `srcPath`。
- 环境差异通过 target 绑定独立资源根目录（如 `src/main/resources_dev`、`resources_prod`）。

## 三、模块内部目录职责

| 目录 | 职责 | 边界 |
| --- | --- | --- |
| `component/` | 可复用 UI 组件（跨页面/跨 Feature 复用） | 不直接调用网络、数据库、设备权限 API |
| `view/` | 页面级视图（页面骨架、组合组件） | 只读状态、只发事件 |
| `viewmodel/` | 页面状态与用例编排 | 不含底层 Kit 细节 |
| `model/` | 具名契约、数据类型、枚举 | 不含 UI 与 I/O |
| `service/` | 数据源、网络、文件、系统 Kit 边界 | 对外只暴露具名请求/返回类型 |
| `constant/` | 常量、设计变量、键名枚举 | 禁止裸字符串散落 |
| `util/` | 无状态纯工具 | 无 UIContext、无隐式全局副作用；用 `index.ets` 桶导出 |
| `storagemanager/` | Preferences、Mock 请求、缓存 | 与 `database/`（RDB）分开 |
| `database/` | RDB 表定义与访问 | 事务、结果集关闭、失败回滚 |
| `routermanager/` | `PageContext` 等导航封装 | 与页面解耦 |
| `trackmanager/` | 埋点入口 | 集中事件与页面枚举 |

命名禁止 `misc`、`temp`、`common2`、`utils2` 等模糊名称。

## 四、模块出口 `Index.ets`

参考工程把出口放在**模块根目录**：`common/Index.ets`、`features/<域>/Index.ets`。

```
// common/Index.ets（节选）
export { MockRequest as HmosRequest } from './src/main/ets/storagemanager/MockRequest';
export { PreferenceManager } from './src/main/ets/storagemanager/PreferenceManager';
export { IPageContext, PageContext } from './src/main/ets/routermanager/PageContext';
export { BaseState } from './src/main/ets/viewmodel/BaseState';
export { BaseVM } from './src/main/ets/viewmodel/BaseVM';
export { BaseVMEvent } from './src/main/ets/viewmodel/BaseVMEvent';
export * from './src/main/ets/util';
```

约定：

- 只具名导出（枚举、类、接口、常量），禁止 `export default` 兜底导出公共能力。
- 命名冲突时用 `export { X as Y }` 显式改名，不改变内部实现命名。
- 被模块公开 API 暴露的三方类型必须由出口再导出，并在该模块 `oh-package.json5` 显式声明版本。
- 消费者只能从模块出口导入，禁止 `@ohos/common/src/main/ets/...` 深层路径。

## 五、依赖方向

```
products  →  features  →  common
```

- 禁止反向依赖与循环依赖；Feature 之间通过 `common` 的公开契约或显式接口协作。
- 依赖版本统一走 `VersionFile.json5` + `parameterFile`（见 `05`）。
- 新增模块必须有真实消费者或需求依据。

## 六、检查清单

- [ ] 分层判定有明确依据，未按页数拆包。
- [ ] `modules[].srcPath` 与实际目录一致；产品形态 `deviceTypes` 与入口 Ability 自洽。
- [ ] 新增公共能力满足"≥2 个真实复用点 / 稳定公开契约 / 统一治理"之一。
- [ ] 每个模块有根级 `Index.ets`，消费者未使用深层路径。
- [ ] 依赖方向未被破坏，无循环依赖。
