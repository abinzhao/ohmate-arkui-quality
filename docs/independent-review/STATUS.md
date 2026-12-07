# 独立复核状态

0.6.0 的验收矩阵、P4、产物与当前产品源码已一致，`release:check` 通过；`acceptance:gate` 仅剩 `independent-real-project: unverified`。

## 当前缺口

- 独立评测要求非实现者对未曝光样本逐例盲标、提供真实工程真值并完成人工签署；本次未取得，不能由实现者或 AI 代签。
- 当前冻结集 `quallens-self-acceptance`（31 例：ArkUI 11、Harmony 6、Crash 14）为开发者自建集，不能升级为独立真实工程样本；`frozenAt` 仍为空。
- 真实工程观察已刷新：hmCommunityApp 267 文件、253 条发现、38 条高严重度；JinYeYue 139 文件、85 条发现、0 条高严重度；`sourceObservation=true`，但仍无人工真值与独立计分。

## 外部复核步骤

1. 按 [复核流程](README.md) 准备非作者、未曝光的真实工程/真实故障日志样本。
2. 在运行前冻结真值，逐例填写 `reviewer-record.json` 的 reviewed、verdict、disagreements 与 signature。
3. 运行 `pnpm review:audit <record>`，结构审计必须通过。
4. 用同一记录运行 `node scripts/acceptance-status.mjs --record <record> --require-complete`，双 80/双 90 与 P0 出口通过后才可改写独立评测结论。

在上述记录齐备前，`pnpm acceptance:gate` 按规则退出 1；这不影响已通过的发行一致性门禁 `pnpm release:check`。详见 [0.6.0 验收记录](../acceptance/0.6.0.md)。
