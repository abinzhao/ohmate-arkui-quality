# 多产品分层工程骨架模板

适用：多设备形态（phone / pc / tv / wearable 等）、多个独立业务域、需要独立部署或多人并行维护。参考工程为 `sample_in_harmonyos-master`。

```
<project>/
├── AppScope/
├── products/                       # 产品定制层：每个形态一个入口 HAP
│   ├── phone/
│   │   ├── src/main/ets/
│   │   │   ├── entryability/EntryAbility.ets        # 极薄，委托 BaseAbilityHelper
│   │   │   ├── page/{SplashPage,MainPage}.ets
│   │   │   ├── phoneformability/                    # 该形态卡片（如有）
│   │   │   └── component/  viewmodel/
│   │   ├── src/main/resources/                      # 该形态资源与 profile
│   │   └── module.json5                             # type: entry, deviceTypes: ["phone"]
│   ├── pc/  tv/  wearable/                          # 各自入口、窗口适配、权限、资源
├── features/                       # 基础特性层：业务能力（默认 HAR）
│   ├── abilitycommon/              # 启动编排、Splash、主页壳、环境 rawfile
│   │   ├── src/main/ets/{util,view,viewmodel,model}/
│   │   ├── src/main/resources{,_dev,_beta,_prod}/rawfile/env.json
│   │   └── Index.ets               # 对外导出 BaseAbilityHelper 等
│   ├── commonbusiness/             # 通用业务组件与状态
│   ├── componentlibrary/  devpractices/  exploration/  mine/  widgetcommon/
└── common/                         # 公共能力层（HAR）
    ├── src/main/ets/{component,view,viewmodel,model,constant,util,storagemanager,database,routermanager,trackmanager,accountservice,pushservice,updateservice,widget}/
    ├── src/ohosTest/               # 设备侧测试
    └── Index.ets                   # 具名导出公共能力
```

根配置要点：

| 文件 | 关键内容 |
| --- | --- |
| `build-profile.json5` | `app.products`（如 `default/dev/uat/beta/prod`，含 `compatibleSdkVersion`/`targetSdkVersion`）+ `modules[]`（`srcPath`，仅 product 声明 `targets` 与 `applyToProducts`） |
| `VersionFile.json5` | 统一依赖版本；各模块 `oh-package.json5` 用 `parameterFile` + `@param:dependencies.<name>-version` |
| 各 product `module.json5` | `type: entry`、`deviceTypes`、入口 Ability、`routerMap` |
| 各 feature/common `module.json5` | `type: har`（或 hsp）、`deviceTypes`、`routerMap`（如有页面） |

依赖与出口：

- 依赖只能 `products → features → common`；同仓库模块用 `file:` 相对路径引用。
- 每个模块根目录 `Index.ets` 具名导出公开能力，消费者禁止深层路径。
- 环境差异通过 target 绑定 `resources_dev` / `resources_beta` / `resources_prod`，业务代码不写环境分支。

构建与验证：

```
# 多产品/多 target 必须显式指定 product 与 module@target
node .trae/scripts/verify-hmos.mjs --project <工程绝对路径> \
  --module phone@default --build-mode debug --steps preflight,lint,build
```

- 单个形态与 target 的验证结论不得代表整个工程。
- 每个形态需单独验证窗口适配、安全区、方向与交互方式（配合 `hmos-multidevice-scenario-entry` 及其场景技能）。
- 每个模块应有自己的 `obfuscation-rules.txt` / `consumer-rules.txt`，公开契约必须 keep。
