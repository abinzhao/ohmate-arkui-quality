# QualLens 里程碑

- 0.8.0（进行中）：主题「宿主升级 · 统一体验 · 可信加速」，主支持最新稳定 DevEco 和 DSH，旧 DevEco 261 与原 DSH 0.2 支持线继续可用。M1 按插件分别验收，新宿主缺证不阻塞共享核心开发；M4 B1/B2、M5（AGENT-01…07）与 M3 双端本地实装（令牌矩阵/无障碍/新 DSH 工具）已完成本地实现与回归，M6 只读冻结准备检查（`pnpm release:readiness`）已补齐且当前 8 项 pending；M2 长测待恢复签收，M3 真实宿主/读屏/真机待补，下一阶段为补齐外部取证并冻结最终候选 C-REL。见 [0.8.0 迭代合同](iteration-0.8.0.md)、[剩余对账](iteration-0.8.0-remaining.md)和 [M0 双基线与回归协议](iteration-0.8.0-m0-baseline.md)。
- 0.6.0（已发布并合并 `master`）：可信收口、工作台体验修复、宿主与设备回归；四件套、AtomGit Release 与平台分发已完成，独立评测仍待非作者人工复核。详见 [迭代方案](iteration-0.6.0.md) 与 [验收记录](../acceptance/0.6.0.md)。
- 后续：补齐非作者独立评测、真机与物理输入证据、Windows/DevEco 262+ 宿主复验与平台审核可见性；按 [路线图](../roadmap.md) 推进。

[产品设计](product-design.md) 说明目标，[技术方案](technical-design.md) 定义实现边界；当前状态以 [能力矩阵](../acceptance/STATUS.md) 为准。
