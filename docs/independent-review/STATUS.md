# 独立复核状态

[0.8.9-rc.1 候选](../acceptance/0.8.9-rc.1.md)缺少非作者预先冻结的真实样本和签署，性能发现率、业务根因正确率均未计分。[0.8.8 正式版](../acceptance/0.8.8.md)同样缺少独立签署。

上版 [0.8.7 正式版](../acceptance/0.8.7.md)尚无新取得的独立签署记录，未计分。[能力矩阵](../acceptance/STATUS.md)和[历史发行验收记录](../acceptance/0.6.0.md)按各自绑定的身份解释。历史设备走查和本地发行一致性均不能替代独立评测。

## 当前缺口

- 独立评测要求非实现者对未曝光样本逐例盲标、提供真实工程真值并完成人工签署；本次未取得，不能由实现者或 AI 代签。
- 当前冻结集 `quallens-self-acceptance`（31 例：ArkUI 11、Harmony 6、Crash 14）为开发者自建集，不能升级为独立真实工程样本；`frozenAt` 仍为空。
- 0.8.9 只读观察：hmCommunityApp 267 份源码、246 条发现、12 条高严重度；JinYeYue 139 份源码、83 条发现、0 条高严重度。两份均执行完成、错误为 0；对应独立盲评分母仍待提供。

## 外部复核步骤

本次交接对象为 `0.8.9-rc.1`，源码与四包摘要以[候选分发回执](../acceptance/DISTRIBUTION.json)为准。宿主和模型传输已通过本候选的专项检查。独立评测另行记录性能问题发现率和故障业务根因 Top1 正确率。

1. **运行前，复核人冻结真值。** 按[复核流程](README.md)准备三组互不重叠的真实工程、故障和能力样本，核对开发曝光记录。逐例登记来源、输入、期望结果、分母和冻结时间。用该套件运行 `pnpm review:prepare <suite.json> <新私有目录>`。
2. **运行后，复核人核对结果并签署。** 对照同一候选四包产生的逐例结果，登记命中、漏报、错报、失败、拒答及分歧；完成 `reviewer-record.json`。组织在样本包之外提供经核验的复核人公钥配置。
3. **验收方复算。** 运行 `pnpm review:audit <record>` 检查记录结构，将 `QUALLENS_REVIEWER_TRUST` 指向可信配置，用同一记录运行 `node scripts/acceptance-status.mjs --record <record> --require-complete` 和 `pnpm run release:readiness --version 0.8.9-rc.1 --review-record <record>`。测得的两项比率分别对照官方 80% 和项目 90% 门限。

验收矩阵有效但课题证据未齐时，`pnpm acceptance:gate` 退出 2；矩阵或源码身份不一致时退出 1。`pnpm release:check` 只检查本地发行一致性。

## 0.8.2 复核交接

目标为提交 `8949748414d79f59cac55fce8da6181956211c6a` 对应的四件套，可通过 `git show v0.8.2:docs/acceptance/DISTRIBUTION.json` 核对原回执。本轮扫描观察用于验证逻辑链路；同一批已观察的输入不得作为新的盲样。

1. 组织确认非实现作者的复核人和利益冲突声明，并在样本包之外交付其可信 Ed25519 公钥。
2. 复核人准备 ArkUI 源码、真实故障及 Harmony 能力三组互不交叉的样本。登记来源、文件或日志哈希、实际工程版本和依赖锁；核对与知识库及开发曝光记录无重叠。覆盖所选 API 和场景的正例，保留无发现、证据不足的样本。
3. 在计分前逐例锁定真实位置、根因或能力主张、分母和分层协议。使用该套件执行 `pnpm review:prepare <suite.json> <新私有目录>`；之后用目标四件套运行，保留逐例原件、漏报、错误、拒答和不完整结果。
4. 由复核人签署实际完成的 v2 记录。验收方运行 `pnpm review:audit <reviewer-record.json>`，再用可信公钥配置执行 `pnpm run acceptance:gate --record <reviewer-record.json>`，以复算报告确认双 80／双 90。
