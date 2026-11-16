# 单产品工程骨架模板

适用：单产品、单设备形态（或少量形态共享同一入口）、业务域边界清晰。不预建空 HAR/HSP。

```
<project>/
├── AppScope/
│   ├── app.json5
│   └── resources/base/{element,media}/
├── entry/
│   ├── src/main/
│   │   ├── ets/
│   │   │   ├── entryability/EntryAbility.ets      # 极薄，仅委托
│   │   │   ├── page/                              # @Entry 页面（Splash、Main）
│   │   │   ├── view/                              # 页面级视图
│   │   │   ├── viewmodel/                         # 页面 VM 与状态类
│   │   │   ├── component/                         # 跨 Feature 复用组件
│   │   │   ├── service/                           # 数据源与系统能力边界
│   │   │   ├── model/                             # 具名契约、枚举
│   │   │   ├── constant/                          # 常量与 StorageKey
│   │   │   └── util/                              # 无状态工具
│   │   ├── resources/
│   │   │   ├── base/{element,media,profile}/
│   │   │   ├── dark/element/
│   │   │   ├── en_US/element/  zh_CN/element/
│   │   │   └── rawfile/
│   │   └── module.json5
│   ├── build-profile.json5
│   ├── hvigorfile.ts
│   ├── oh-package.json5
│   ├── obfuscation-rules.txt
│   └── consumer-rules.txt
├── build-profile.json5            # app.products + modules[].srcPath
├── oh-package.json5               # parameterFile: VersionFile.json5
├── VersionFile.json5
├── code-linter.json5              # lint 前置
├── hvigorfile.ts
└── AGENTS.md                      # 项目基线（见 鸿蒙工程基线规则.md）
```

必需文件与内容：

| 文件 | 关键内容 |
| --- | --- |
| `AppScope/app.json5` | `bundleName`、`vendor`、`versionCode`、`versionName`、`icon`、`label` |
| `entry/src/main/module.json5` | `name`/`type: entry`/`deviceTypes`/`abilities`（入口 Ability 与 `skills`）/`pages` |
| `entry/src/main/resources/base/profile/main_pages.json` | 只登记自身 `@Entry` 页面 |
| `build-profile.json5` | `app.products`（`compatibleSdkVersion`/`targetSdkVersion`/`buildOption`）+ `modules[].srcPath` |
| `AGENTS.md` | 按 `鸿蒙工程基线规则.md` 填写，至少含 SDK 基线、路由方案、命令、权限与验证矩阵 |

落地顺序（配合 `deveco-create-project` 生成后按此调整）：

1. 生成工程 → 核对根标记与 `AGENTS.md`。
2. 建 `model/constant/util/view/viewmodel/component/service` 目录，只建真实需要的。
3. 实现 `PageContext` + `PageEnum`（见 `02-router-and-pages.md`）。
4. 实现 `BaseVM/BaseState/BaseVMEvent` 与 `Logger`（见 `03`、`04`）。
5. 实现 Splash → Main 的启动链路与 `router_map.json`。
6. 建资源目录与 `mockdata/<deviceType>`（如需 Mock）。
7. 用 `.trae/scripts/verify-hmos.mjs` 跑 preflight + arkts + lint + build。
