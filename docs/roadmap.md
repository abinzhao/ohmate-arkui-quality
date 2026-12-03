# 路线图

本页表达方向与状态，不承诺日期。任何能力的当前结论以[能力矩阵](acceptance/STATUS.md)为准；范围变化时同步更新本页与[里程碑计划](internals/milestones.md)。

## 现在

0.4.0 聚焦故障分诊、官方 CodeScanner 接入、泄漏生命周期与启动性能规则、Native 内存分析及 NAPI/lazy import 治理。四个入口继续独立使用：IDE 工作台、CLI、Debug Kit HAR 与 DSH 插件。验证范围见 [0.4.0 验收记录](acceptance/0.4.0.md)。

后续版本继续按能力增强、功能优化、功能完善、用户体验及鸿蒙生态更新五个方向排期；设备实机、Windows 宿主与 CodeScanner C++ 覆盖仍以对应证据为准。

## 进行中

0.5.0 正在实施，主题为 HarmonyOS 7 / API26 适配与发布前质量闭环：语义化 API 版本、hstack 发布态还原、AppAnalyzer 导入、HarmonyOS 7 设计审阅、发布前体检与官方快照。实现状态与未验证项见 [0.5.0 迭代方案](internals/iteration-0.5.0.md) 与 [官方变化台账](internals/official-change-ledger.md)。

按对结论可信度的影响排序：

1. **首次试用与非实现者盲标**：候选 CLI 用三种模拟画像验证操作与恢复路径；真实新开发者试用和非实现者对未曝光样本盲标分别安排。模拟不能计入任一外部结论。
2. **Windows 实机验证**：0.2.6 逻辑查验 62 项通过；宿主、设备与构建链实机证据待补。
3. **DevEco Studio 262+**：插件已声明 262 兼容，缺少真实宿主验证。
4. **现场证据补齐**：可归因功耗读数、FD 申请栈与服务卡片 V1 系统渲染仍受环境限制。
5. **知识库内存**：检索索引已改为列式存储（堆内存约 47 MB → 24 MB，`docs search` 峰值 RSS 约 270 MB → 220 MB），整包语料仍随进程常驻；≤80 MB 目标需要拆分资源文件或受管磁盘索引。
6. **0.5.0 实施**：HarmonyOS 7 / API26 适配、发布态崩溃还原、AppAnalyzer 上架合规、HarmonyOS 7 设计语言与发布前体检；PC 质量画像、启动性能画像与 Skill 审核预研按 P1/P2 推进。详见 [0.5.0 迭代方案](internals/iteration-0.5.0.md)。

## 已完成

| 方向 | 状态 |
|---|---|
| 统一任务合同 | IDE、CLI、Hvigor 与外部 Agent 共用 `TaskSpec` / `TaskReport` |
| 发布与证据一致性 | `release:check` / `release:receipt` 覆盖四件套、发行回执、P4 与能力矩阵 |
| 静态检查 | 12 个维度，含 ArkTS 契约、结构、状态、属性、性能、并发与废弃 API |
| 故障与深度分析 | JS/Native/Freeze 事实、SourceMap、Heap、FD、Trace |
| 设计能力 | 设计审阅、对话式 UI 设计、真机抓图与发布素材 |
| 上架预检 | 沿依赖链的确定性检查、候选与材料缺口 |
| 质量治理 | 14 类只读分析 |
| 离线知识 | 来源、正文 hash 与按行读取 |
| API20 / API26 运行 | 同一候选 HAP 在两个 API 的手机模拟器各走查 17 步；API20 另有崩溃取证 |
| DevEco 261 桌面结果页 | 真实问题包选择、导入和报告阅读通过，保留缺证 |
| 增量与整改 | 增量扫描、分批补扫与整改验证回执 |

## 明确不做

- 跨文件自动修复、语义 Diff、状态管理迁移的自动执行。
- 自动上传或发布商店素材。
- 用设计预览、海报预览或构造数据代替真机、读屏、审核或独立评测结论。
- 让模型补造事实、自行批准副作用或扩大权限。

## 如何影响路线图

需求与缺陷分别使用[功能请求模板](../.github/ISSUE_TEMPLATE/feature_request.md)与[缺陷报告模板](../.github/ISSUE_TEMPLATE/bug_report.md)提交；实现约束见[贡献指南](../CONTRIBUTING.md)。
