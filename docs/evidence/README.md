# 证据索引

本轮P1已取得的当前证据与hash见[P1验收报告](../acceptance/P1.md)和[P1.json](../acceptance/P1.json)。新宿主/设备记录位于独立build目录，旧正式证据原件未被普通回归覆盖。

本目录只放可公开、已脱敏、可复核的代表性证据。原始设备日志、完整截图集和一次性验收材料不进入仓库。

## 1. 仓库内证据

| 证据 | 位置 | 说明 |
|---|---|---|
| 宿主 UI 文本与 JSON | `packages/QualLensDebugKit/validation/evidence/host-ui/` | 流式、审批、取消、结果替换、工具页与 presentation 矩阵文本/JSON |
| 宿主截图 | `docs/evidence/host/` | 2026-11-16 当前源码构建的 0.2.1 插件包，EN/ZH 首页、设置、工具与历史截图 |
| 宿主验收清单 | `packages/QualLensDebugKit/validation/evidence/host-acceptance.json` | 当前三件套哈希与 presentation 状态 |
| 设备/宿主验证脚本 | `packages/QualLensDebugKit/validation/` | 可复跑的设备、宿主、发行和评测入口 |

## 2. 截图说明

`docs/evidence/host/` 的界面截图由 `pnpm test:host --live-host --presentation` 在隔离的 DevEco Studio 261 中直接截取，2026-11-16 基于当前源码重新构建的 0.2.1 插件包采集；英文与中文宿主各 405/405 页面与布局组合通过。

- 英文：`light-1.0-460-home.png`、`dark-1.0-260-home.png`、`dark-1.0-460-settings-0.png`、`dark-1.0-460-tools-0.png`、`dark-1.5-920-history.png`
- 中文：以上文件名加 `zh-` 前缀

文件名格式为 `{主题}-{字号}-{内容宽度}-{页面}.png`。截图只证明当时可见的 UI 状态，不证明物理输入、读屏或设备表现；完整矩阵留在隔离宿主输出目录，不进入 Git。真机截图需在设备上重新采集，含旧品牌的历史设备截图已移除。仓库内 `host-acceptance.json` 与 `host-ui/*.json` 仍是 0.2.0 基线记录，未随本次截图重写；新矩阵结果位于 `build/validation-evidence/`。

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
