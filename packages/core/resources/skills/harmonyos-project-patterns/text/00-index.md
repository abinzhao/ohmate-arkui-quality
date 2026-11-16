# 范式总览与参考工程对照

## 本技能解决什么问题

鸿蒙官方最佳实践工程 `sample_in_harmonyos-master` 给出了一套可复用的工程形态。本技能的职责是让新代码与它**同构**，而不是每次重新发明目录、路由、启动和 Mock 方案。

## 职责边界

- 本技能：结构与约定（目录、模块、路由封装、启动编排、资源与 Mock、主题门控、构建与混淆、验证入口）。
- 不负责：API 签名与版本（`hmos-one-sdk-skill`）、HDS 组件细节（`harmonyos-ui-design-kit`）、MVVM 方法论（`hmos-arkui-mvvm-pattern`）、V1→V2 迁移步骤（`hmos-arkui-statemgt-migration`）。

## 参考工程关键路径对照

| 主题 | 参考工程路径 | 本技能切片 |
| --- | --- | --- |
| 多产品分层与构建目标 | `build-profile.json5`、`VersionFile.json5` | 01 / 05 |
| 公共能力出口 | `common/Index.ets` | 01 |
| 路由封装 | `common/src/main/ets/routermanager/PageContext.ets` | 02 |
| 路由名枚举 | `common/src/main/ets/model/PageEnum.ets` | 02 |
| 页面注册 | `products/phone/src/main/resources/base/profile/*.json`、各模块 `router_map.json` | 02 |
| VM 契约 | `common/src/main/ets/viewmodel/BaseVM.ets`、`BaseState.ets`、`BaseVMEvent.ets` | 03 |
| 启动编排 | 入口模块 `*/ability/*Ability.ets`、`common/src/main/ets/util/WindowUtil.ets` | 03 |
| 外部入口解析 | `common/src/main/ets/util/PullUpManager.ets` | 03 |
| 断点 | `common/src/main/ets/util/BreakpointSystem.ets` | 04 |
| Mock 数据 | `common/src/main/ets/storagemanager/MockRequest.ets`、各模块 `resources/rawfile/mockdata/<deviceType>/*.json` | 04 |
| 首选项缓存 | `common/src/main/ets/storagemanager/PreferenceManager.ets`、`PreferenceCacheHelper.ets` | 04 |
| 日志 | `common/src/main/ets/util/Logger.ets` | 04 |
| 埋点 | `common/src/main/ets/trackmanager/TrackManager.ets` | 04 |
| 材质门控与回退 | `common/src/main/ets/util/HdsUtil.ets`、`MaterialUtil.ets` | 04 |
| 混淆 | 各模块 `obfuscation-rules.txt`、`consumer-rules.txt` | 05 |

## 使用顺序

1. 先读 `01` 判定分层与目录。
2. 再按任务读 `02`（路由）或 `03`（启动与 VM）。
3. 接数据、做主题或统一日志时读 `04`。
4. 改依赖、调包体、交付验证时读 `05`。
5. 评审或整改时读 `06`；按官方做法实现同等 UI/UX 与功能时读 `07`。
6. 搭工程骨架直接用 `templates/single-product-skeleton.md` 或 `templates/multi-product-skeleton.md`。

## 硬性边界

- 参考工程状态装饰器为 V1 存量；新增实现必须 V2（见 SKILL.md「状态管理 V1/V2 边界」）。
- 参考工程的 `bundleName`、权限、签名、`app.products`、模块清单不得复制到其它工程。
- 结构约定与当前工程真实配置冲突时，以真实配置为准并在交付说明中记录差异。
