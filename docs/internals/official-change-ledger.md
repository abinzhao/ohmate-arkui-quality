# QualLens 官方变化核对台账

最近核对日期：2026-12-23。适用版本：QualLens 0.6.0 至 0.8.2-rc.2 / HarmonyOS 7（API 26）。0.8.0 的宿主与 SDK 实测范围见 [M0 基线](iteration-0.8.0-m0-baseline.md)。
状态含义：**已同步资料**表示仓内已有可校验快照或本地官方文档；**已实现**表示有真实代码与回归；**已验证**只表示对应证据范围内通过，不扩展到其他设备或审核结论；**暂不接入**记录原因与后续落点。

| 日期 | 来源 | 适用版本 | 影响 | 处理结果 |
|---|---|---|---|---|
| 2026-12-23 | [HarmonyOS 版本入口](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2601)、[Hvigor 版本说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-releasenote)、[AppGallery 审核入口](https://developer.huawei.com/consumer/cn/doc/distribution/app/50104)、[DevEco CLI npm 标签](https://registry.npmjs.org/-/package/@deveco/deveco-cli/dist-tags) | 0.8.2-rc.2 | 三个官方入口可达，CLI `latest=1.3.14-alpha`、`stable=1.3.1-stable` | 使用现有 1.3.14-alpha 与 API26 SDK 验证，保留 API20 兼容底线；入口可达不代表规则逐条核验或新 SDK 适配。 |
| 2026-12-23 | [应用审核指南](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50104?docScope=all)（页面更新 2026-09-21）、[审核政策总览](https://developer.huawei.com/consumer/cn/doc/doccenter-submission/50000?docScope=all)（页面更新 2026-10-09） | 本轮上架预检 | 指南涵盖应用信息、隐私、未成年人、知识产权、资质与特殊类型；总览指向专项政策 | 已读取公开页面。预检规则按实际对照标注政策依据；论坛资料仅为辅证。AGC 同渠道、同主体的正式记录未回读 |
| 2026-12-23 | [HarmonyOS 版本入口](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2601)、[DevEco CLI npm 元数据](https://registry.npmjs.org/@deveco%2Fdeveco-cli)、[AppGallery 审核入口](https://developer.huawei.com/consumer/cn/doc/distribution/app/50104)及本机 SDK/宿主 | 0.8.2-rc.1 | CLI `latest=1.3.14-alpha`、`stable=1.3.1-stable`；本机 CLI 1.3.12、DevEco 261、ETS SDK 26.0.0.105 | 本机编译、HAR 消费与 IDE 冒烟通过；保留 API20 兼容底线。网页仅核对入口可访问，未据此判定 SDK/Kit 或审核规则变化，也未升级依赖。 |
| 2026-12-16 | [DeepSeek Harness 官方发布](https://github.com/deepseek-ai/deepseek-harness/releases)与[npm 元数据](https://registry.npmjs.org/@deepseek-ai%2Fdsh) | 本机 Desktop 0.3.0-rc.2，公开发行记录未见稳定版 | DSH 新宿主适配，旧线 0.2 仍须可用 | 已核对渠道和本机版本；RC 不作稳定版验收，候选冻结前复核 |
| 2026-12-16 | [DevEco CLI 官方 npm 元数据](https://registry.npmjs.org/@deveco%2Fdeveco-cli)与单一验证工程预检 | 本机 CLI 1.3.12、Studio 26.0.0.821 / build 261、ETS SDK 26.0.0.105 | 双基线复跑与最低兼容线 | 已实测工具链预检；latest 为 1.3.14-alpha。保持本机版本，26.0.1 或更新稳定宿主的实际安装包与 build 待签收 |
| 2026-12-09 | [DevEco CLI 官方 npm 元数据](https://registry.npmjs.org/@deveco%2Fdeveco-cli) | `latest=1.3.14-alpha` / `stable=1.3.1-stable` / 本机 `1.3.12` | 受管安装、环境检查、离线分发 | 已实现：默认使用固定的 `1.3.12` 闭包，预发布只接受显式确切版本；保持按帮助探测命令能力 |
| 2026-12-09 | [Hvigor 版本说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-hvigor-releasenote) | DevEco Studio 26.0.1 Release | 新构建工具版本兼容 | 已核对官方发布说明；本机仍为 26.0.0 / 261，不据发行号推断插件构建号或上调 API20 底线 |
| 2026-12-03 | [HarmonyOS 26.0.0 版本概览](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2600) | HarmonyOS 7 / API 26 | API 版本改为语义化 `26.0.0`；新增系统材质、生命周期装饰器、懒加载容器等 | 已实现：`parseApiVersion` 支持 `20`/`6.0.0`/`7.0.0`/`26.0.0`；新增 `ARKUI-API26-CONTAINER`、`ARKUI-API26-DECORATOR`、`ARKUI-SYSTEM-MATERIAL-CONFLICT`；待验证：API26 设备真实运行 |
| 2026-12-03 | [DevEco Studio 26.0.0 新增和增强特性](https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/deveco-studio-new-features-2600) | DevEco Studio 26.0.0（build 261.23567） | 宿主 API/插件兼容、Code Scanner 全工程、崩溃 dump、hstack、8 档断点预览 | 已同步资料：本机宿主版本与 SDK 元数据见 [M0 基线](iteration-0.8.0-m0-baseline.md)；已实现宿主声明 `since-build=261`；待验证：隔离宿主走查 |
| 2026-12-03 | [Code Scanner 代码检查](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-code-scanner) | DevEco Studio 26.0.0 | 全工程 ArkTS + C++ 资源泄漏扫描，输出 SARIF | 已同步资料：本地官方文档快照；已实现：`toolchain/commands/codescanner.ts` 探测独立 CLI 与 DevEco 插件代理、SARIF 合并去重；待验证：真实工程 C++ 泄漏检出 |
| 2026-12-03 | [codescanner 命令行工具](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-command-line-codescanner) | DevEco CLI 26.0.1 | `codescanner` 命令面 | 已实现能力探测与降级：本机 `devecocli 1.3.12` 无 `codescanner` 子命令，回退 DevEco 插件代理；不以版本号推断能力 |
| 2026-12-03 | [AppAnalyzer 上架合规体检](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ide-app-analyzer-ag-policy) | DevEco Studio 6.1.0 Beta1+ / 26.0.0 | 质量体验、隐私、生态检查项与报告导入 | 已同步资料：本地官方文档快照；已实现：`APPANALYZER_CHECK_CATALOG` 24 项映射、JSON 报告导入、provenance 合并与去重；待验证：真实 AppAnalyzer 报告与应用/元服务/PC 三工程 |
| 2026-12-03 | [应用审核指南](https://developer.huawei.com/consumer/cn/doc/distribution/app/50104) / [审核 Checklist](https://developer.huawei.com/consumer/cn/doc/app/50170) | AppGallery 当前政策 | 上架材料、隐私、AIGC 标识 | 已同步资料：既有 `official/appgallery` 快照；已实现：49 条 `AG-*` 规则与 AppAnalyzer 映射；暂不接入：自动审核结论 |
| 2026-12-03 | [hstack 6.1.0](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/jscrash-guidelines) | DevEco 26 随附 hstack 6.x | 还原 Release 混淆堆栈 | 已实现：`parseHstackOutput` 区分还原/原始/无法还原，CLI `analyze --hstack --hstack-mapping`；已验证：3 份真实 Release 混淆崩溃还原到 `ReleaseIndex.ets` 13/16/19 行，缺 mapping 标 `incomplete`（历史证据不随仓库发行） |
| 2026-12-03 | 本机 `dump-parser`（DevEco 26 tools/dumpParser） | DevEco Studio 26.0.0 | 线程 dump 与崩溃日志解析 | 已同步资料：`dump-parser --help` 参数（`-s threadDump`、`-e crashLog`、`-o output`）；实测：对模拟器 `faultlogger` 的 jscrash/appfreeze 返回 `ERROR 102 No available parser detected`，缺 DevEco 线程 dump 原件；暂不接入统一报告，保持未验证，未伪造 dump 结论 |
| 2026-12-03 | [HDS 沉浸光感材质](https://device.harmonyos.com/cn/docs/apiref/harmonyos-guides/ui-design-hds-component-material) / [hdsMaterial](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/ui-design-hdsmaterial) | HarmonyOS 6.1.0 (API 23)+ | `systemMaterialEffect`、`materialLevel` 仅适用于 HDS 组件 | 已同步资料：本地官方文档快照；已实现：`DESIGN-MATERIAL-LEVEL`、`DESIGN-HDS-MATERIAL-EFFECT`；待验证：真机材质与降级 |
| 2026-12-03 | [WidthBreakpoint / HeightBreakpoint 枚举](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/ts-appendix-enums) | API 13+ | 宽度 5 档（<320/320–600/600–840/840–1440/≥1440vp）与高度 3 档（高宽比 <0.8/0.8–1.2/≥1.2） | 已同步资料：本地官方文档快照；已实现：8 档断点覆盖矩阵输出；待验证：多设备预览/真机逐档 |
| 2026-12-03 | [沉浸光感最佳实践](https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-spatiality-immersive) | HarmonyOS 7 设计语言 | `systemMaterial` 接管背景、边框与阴影，建议不与同名属性叠加 | 已实现：`ARKUI-SYSTEM-MATERIAL-CONFLICT`（低）与 `DESIGN-SYSTEM-MATERIAL-SCOPE/CAPABILITY`；待验证：真机可读性与功耗 |
| 2026-12-03 | [Skill 信息安全审核与上架规范](https://developer.huawei.com/consumer/cn/doc/service/skill-review-standards-0000002623371049) | 当前政策 | 拟人化 Skill 暂不支持、AIGC 需标识 | 暂不接入：0.6.0 仅保留 A8 预研结论；不自动判定审核结论 |
| 2026-12-03 | [AGC 上架测试](https://developer.huawei.com/consumer/cn/doc/App/agc-help-cloudtest-releasetest-0000002289646673) | 当前服务 | 兼容性/稳定性/性能/功耗/UX/隐私六维 | 暂不接入：需要真实 AGC 账号与提交，0.6.0 不伪造审核通过 |

## 证据与边界

- 官方变化摘要保留在本台账；旧版本机器可读快照已随版本清理移除，历史数据通过 Git 标签追溯。
- 本机 `devecocli` 无 `codescanner` 子命令；CodeScanner 通过 DevEco 插件代理探测。该事实不表示所有 26.0.1 环境相同，运行时仍以实际 `--help` 为准。
- “已实现”不等于“已验证”；设备、宿主、真实报告与审核结论分别绑定证据，未执行项保持未验证。
