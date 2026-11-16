---
name: harmonyos-project-patterns
description: 鸿蒙应用工程范式与目录约定：分层结构（products/features/common）、PageContext 路由封装、VM 契约、启动编排、资源与 Mock、主题材质门控、构建依赖与混淆。参考官方最佳实践工程 sample_in_harmonyos-master；新建/重构工程结构、规划目录、封装路由或对齐官方工程惯例时调用。
---

# 鸿蒙应用工程范式

本技能把官方最佳实践工程 `sample_in_harmonyos-master` 的真实做法固化为可复用的工程约定，用于回答"目录怎么分、路由怎么封、启动怎么编排、数据与主题怎么接、构建与混淆怎么配"，避免每次重新发明结构或产出与官方工程不同构的代码。

## 触发规则

- 新建工程后规划目录、模块分层、页面与路由骨架时调用。
- 需要按官方最佳实践对齐现有工程结构（分层、导出、路由、Mock、日志、混淆）时调用。
- 评审工程结构、判断"该不该拆模块""路由封装是否合规"时调用。
- 纯 API 事实（签名、版本、权限）不属本技能，转 `hmos-one-sdk-skill` 或对应 Kit 技能。

## 与其他技能的分工

| 主题 | 归属 |
| --- | --- |
| 工程分层、目录、路由封装、启动编排、资源与 Mock、构建与混淆 | 本技能 |
| MVVM 分层方法、组件职责、数据流规范、架构检视整改 | `hmos-arkui-mvvm-pattern`（官方） |
| 状态管理 V2 装饰器语义与 `@Monitor`/`@Computed` | `arkts-state-management-v2` |
| 存量 V1 → V2 迁移步骤与装饰器对照 | `hmos-arkui-statemgt-migration`（官方） |
| Navigation/NavPathStack 深层 API、路由表语法与错误码 | `harmonyos-navigation` |
| HDS 组件与 `hdsMaterial` 用法 | `harmonyos-ui-design-kit` |
| 默认设计系统（颜色、字号、间距、圆角、动效基线） | `harmonyos-general-design-assistant` |
| 构建、lint、compat 与设备验证 | `harmonyos-deveco-cli` + `.trae/scripts/verify-hmos.mjs` |

## 参考工程

- 最佳实践参考工程：`sample_in_harmonyos-master`（同仓库根目录），具备 `products/{phone,pc,tv,wearable}` + `features/*` + `common` 的真实多产品分层。
- 参考工程是**结构与约定**的事实来源，不是 API 事实来源；其状态装饰器为 V1 存量，不得直接照抄到新代码（见下节）。
- 结构与约定与参考工程冲突时，以当前工程真实配置为准；不得为对齐参考工程而强行重构无关模块。

## 状态管理 V1/V2 边界（强制）

- 参考工程沿用 V1（`@Observed`、`@State`、`@Prop`、`@Link`、`@StorageProp`、`@Watch`），属于存量代码。
- **新增页面、组件、状态类必须使用 V2**：`@ComponentV2`、`@Local`、`@Param`、`@Event`、`@ObservedV2` + `@Trace`、`@Monitor`、`@Computed`、`AppStorageV2` / `PersistenceV2`。
- 仅当任务就是"把 V1 迁移到 V2"时，才按 `hmos-arkui-statemgt-migration` 改动存量装饰器；不得以"参考工程就是这么写的"为由新增 V1。
- 从参考工程借鉴的是**结构与命名**（目录、`PageContext`、`BaseVM` 契约、`Logger` 单例、`BreakpointType` 等），装饰器细节按 V2 重写。

## 核心约定速览

1. 分层：`products`（Entry HAP 与形态适配）→ `features`（业务，HAR 为主）→ `common`（公共能力）；依赖只能向下，禁止反向或循环。
2. 无 `entry/` 目录是合法的：`type: "entry"` 的 HAP 位于 `products/<形态>`，以根 `build-profile.json5` 的 `modules[].srcPath` 为准。
3. 模块出口：每个模块根目录放 `Index.ets`，用具名 `export` 暴露公开能力；消费者禁止依赖模块内部深层路径。
4. 路由：`NavPathStack` 由 `PageContext` 封装，路由名集中为 `PageEnum`，业务页在模块 `resources/base/profile/router_map.json` 注册。
5. VM 契约：`BaseVM<T extends BaseState>` + `getState()` + `sendEvent(event)`；页面只发事件、只读状态。
6. 启动：入口 Ability 极薄，编排下沉到 Ability 辅助类；独立 Splash 承接首启判断、预加载与跳转决策。
7. 资源：`base` / `dark` / `en_US` / `zh_CN` / `rawfile`，环境差异走 target 绑定的 `resources_dev` / `resources_prod`。
8. Mock：`MockRequest` 按设备形态读取 `rawfile/mockdata/<deviceType>/*.json`，可切真实网络。
9. 主题与材质：新材质必须做版本/设备门控，并提供 `CommonModifier` 级回退。
10. 构建：依赖版本走 `VersionFile.json5` + `parameterFile`；模块级 `obfuscation-rules.txt` / `consumer-rules.txt`；运行期 HAR 用 `runtimeOnly.packages`。
11. 验证：统一用 `.trae/scripts/verify-hmos.mjs` 输出证据表。

## 切片索引

| 切片 | 内容 | 何时查看 |
| --- | --- | --- |
| [00-index.md](./text/00-index.md) | 范式总览、职责边界、参考工程对照路径 | 开始任何工程结构决策前 |
| [01-layering-and-structure.md](./text/01-layering-and-structure.md) | 单产品/多产品分层判定、目录约定、模块内部结构与 `Index.ets` 导出 | 规划或评审目录与模块时 |
| [02-router-and-pages.md](./text/02-router-and-pages.md) | `PageContext` + `PageEnum` + `router_map.json` + `NavPathStack` 封装 | 新增页面、改造路由、跨模块跳转时 |
| [03-startup-runtime-and-viewmodel.md](./text/03-startup-runtime-and-viewmodel.md) | 薄入口 Ability、Ability 辅助类、Splash、外部入口解析、VM 契约与事件 | 搭启动链路、写页面 ViewModel 时 |
| [04-resources-data-theme-logging.md](./text/04-resources-data-theme-logging.md) | 资源与多 target、Mock 与缓存、主题/材质门控与回退、日志与埋点 | 接数据源、做主题与材质、统一日志时 |
| [05-build-deps-obfuscation-and-verification.md](./text/05-build-deps-obfuscation-and-verification.md) | 依赖版本统一、`runtimeOnly`、混淆与保留、lint 配置、验证脚本 | 改依赖、调包体、交付前验证时 |
| [06-antipatterns.md](./text/06-antipatterns.md) | 反模式清单与替代做法 | 评审与整改时 |
| [07-uiux-and-feature-checklist.md](./text/07-uiux-and-feature-checklist.md) | 官方示例工程的页面、列表、状态视图、反馈、跨形态、主题实现对照 | 按官方做法实现同等功能、设计校验时 |

## 骨架模板

| 模板 | 用途 |
| --- | --- |
| [templates/single-product-skeleton.md](./templates/single-product-skeleton.md) | 单产品/单形态工程的目录、必需文件与落地顺序 |
| [templates/multi-product-skeleton.md](./templates/multi-product-skeleton.md) | 多产品多设备分层工程的目录、根配置、依赖与验证要求 |

## 输出要求

- 输出本技能结论时必须给出：采用了哪种分层、依据（当前工程配置或参考工程路径）、与参考工程的差异及原因、V1/V2 边界判断。
- 结构改动属于公开契约变更，必须同时给出需要同步更新的调用点、`router_map.json`、`Index.ets` 导出与直接消费者。
