# 独立复核状态

更新时间：2026-11-16。当前事实源见 [能力矩阵](../acceptance/STATUS.md) 与 [P5 独立准确率](../acceptance/P5.md)。

| 项 | 当前状态 | 证据与边界 |
|---|---|---|
| 当前能力矩阵 | 已实现并校验 | 15项能力，四层状态，产品源码、产物与文件hash |
| 真实工程来源 | 已提供 | hmCommunityApp/Application、JinYeYue（本轮真实工程评测对象）；上架状态为用户声明 |
| 真实工程扫描 | 已完成 | hmCommunityApp 267 文件/223 发现（completed）；JinYeYue 139 文件/80 发现（incomplete，Native 依赖缺口保留） |
| 非作者人工真值 | 已冻结 | P5 套件逐例确认，见 [P5](../acceptance/P5.md)；扫描用例为工具辅助的完整清单复核，非双盲标注 |
| 外部真实业务故障日志 | 部分 | JS Crash / Native Crash 用官方真实格式场景日志；AppFreeze 用用户提供的 hmCommunityApp 真实日志（识别机制、根因如实 incomplete） |
| 新独立冻结套件 | 已取得 | `build/independent-review/p5-v7/`，arkui 266 / harmony 140 / crash 3 |
| 完整人工签署 | 已记录 | v2 记录 `build/independent-review/p5-v7/reviewer-record.json`，人工身份与签名真实性仍需外部背书 |
| 独立准确率与完整出口 | 独立准确率通过 | 冻结评测器复算 double80/double90 均通过；完整 gate 仍缺 API20 设备运行 |

`pnpm review:audit` 只检查完整声明与身份链；P5 记录已通过结构审计。完整验收还需 API20 实际运行，见 [P4](../acceptance/P4.md)。
