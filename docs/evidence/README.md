# 证据索引

本轮P1已取得的当前证据与hash见[P1验收报告](../acceptance/P1.md)和[P1.json](../acceptance/P1.json)。新宿主/设备记录位于独立build目录，旧正式证据原件未被普通回归覆盖。

本目录只放可公开、已脱敏、可复核的代表性证据。原始设备日志、完整截图集和一次性验收材料不进入仓库。

## 1. 仓库内证据

| 证据 | 位置 | 说明 |
|---|---|---|
| 宿主 UI 文本与 JSON | `packages/QualLensDebugKit/validation/evidence/host-ui/` | 流式、审批、取消、结果替换、工具页与 presentation 矩阵文本/JSON |
| 宿主截图 | `docs/evidence/host/` | 2026-11-09 QualLens 插件包的首页、设置、工具、历史与浅色/高对比度截图 |
| 宿主验收清单 | `packages/QualLensDebugKit/validation/evidence/host-acceptance.json` | 当前三件套哈希与 presentation 状态 |
| 设备/宿主验证脚本 | `packages/QualLensDebugKit/validation/` | 可复跑的设备、宿主、发行和评测入口 |

## 2. 截图说明

2026-11-09 的截图是历史视觉样本；2026-11-10 当前最终包 `16723cf3…` 的 EN/ZH 各 405/405 结果已写入 `host-ui/presentation-*.json`，并带当前包哈希和 `current-package-rerun` 证明，`presentation-matrix` 为 verified。矩阵截图体积较大，保留在隔离宿主输出目录；真机截图仍需在 API26 设备上重新采集，现有历史设备截图包含旧品牌，已移除。

## 3. 仓库外原始证据

以下材料存在于维护者工作区，但不属于本仓库：

- 外部真机证据目录：开关中心截图与 JSON、报告截图、问题包、Heap/Freeze/FD 原件。
- 外部交付材料目录：历史发行包、布局矩阵和一次性验收附件。
- 外部评审材料目录：官方标准对照、独立评测流程和评审记录。
- 外部评测候选集：历史候选数据，未计入任何指标分母。

其中的原始日志、完整截图、设备标识和一次性报告不应直接公开。需要复核时，应重新采集并脱敏后放入本目录或发行附件。

## 4. 证据边界

- 截图只能证明当时可见的 UI 状态，不证明物理输入、读屏、API20 或当前包身份。
- 构造数据、fixture、内置知识和开发回放不能作为独立评测样本。
- 历史证据不适用于当前发行；当前证据必须绑定源码、构建和产物哈希。
- 未重新采集的项保持 `unverified`，不写成通过。
