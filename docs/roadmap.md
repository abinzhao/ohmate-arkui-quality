# 路线图

本页表达方向与状态，不承诺日期。任何能力的当前结论以[能力矩阵](acceptance/STATUS.md)为准；范围变化时同步更新本页与[里程碑计划](internals/milestones.md)。

## 现在

当前正式版为 [0.8.7](releases/0.8.7.md)。IDE 工作台、CLI、Debug Kit HAR 和 DSH 插件继续独立使用。下载和渠道状态见[安装指南](user/README.md#安装四个产物)，本版验证范围见 [0.8.7 验收记录](acceptance/0.8.7.md)。旧版结论按[历史验收索引](acceptance/README.md#历史验收)追溯。

## 进行中

按对结论可信度的影响排序：

1. **非实现者独立盲标**：使用未曝光真实工程与真实故障日志，逐例冻结真值并由非作者签署；模拟画像与自建冻结集不计入独立准确率。
2. **真机与物理输入**：真机安装、物理读屏、IME 候选与完整设备业务路径仍需复验。
3. **平台审核可见性**：继续跟踪 Debug Kit 0.8.7 在 OHPM 中心仓的审核与索引。
4. **Windows 与 DevEco 262+**：Windows 逻辑查验已有，实机待补；插件已声明 262 兼容，缺少真实宿主验证。
5. **现场证据补齐**：可归因功耗读数、FD 申请栈与服务卡片系统渲染仍受环境限制。
6. **知识库内存**：检索索引已改为列式存储，整包语料仍随进程常驻；[0.8.0 迭代快照](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.8.0/docs/internals/iteration-0.8.0.md)记录了增量 RSS 的历史预算。

## 已完成

| 方向 | 状态 |
|---|---|
| 统一任务合同 | IDE、CLI、Hvigor 与外部 Agent 共用 `TaskSpec` / `TaskReport` |
| 发布与证据一致性 | `release:check` / `release:receipt` 覆盖四件套、发行回执、P4 与能力矩阵 |
| 静态检查 | 含 ArkTS 契约、结构、状态、属性、性能、并发与废弃 API；维度见[事实快照](_generated/facts.md) |
| 故障与深度分析 | JS/Native/Freeze 事实、SourceMap、Heap、FD、Trace |
| 设计能力 | 设计审阅、对话式 UI 设计、真机抓图与发布素材 |
| 上架预检 | 沿依赖链的确定性检查、候选与材料缺口 |
| 质量治理 | 14 类只读分析 |
| 离线知识 | 来源、正文 hash 与按行读取 |
| 设备运行 | 同一候选 HAP 在 API20/API26 模拟器完成冒烟 20 项与开关中心 19 项 |
| 0.6.0 可信收口 | DSH 兼容窗口、门禁缺证口径、置信度分级、hstack 身份认证、AppAnalyzer 冲突候选与工作台体验修复 |

## 明确不做

- 跨文件自动修复、语义 Diff、状态管理迁移的自动执行。
- 自动上传或发布商店素材。
- 用设计预览、海报预览或构造数据代替真机、读屏、审核或独立评测结论。
- 让模型补造事实、自行批准副作用或扩大权限。

## 如何影响路线图

需求与缺陷分别使用[功能请求模板](../.github/ISSUE_TEMPLATE/feature_request.yml)与[缺陷报告模板](../.github/ISSUE_TEMPLATE/bug_report.yml)提交；空白 Issue 已关闭，缺少版本、入口或复现步骤的报告会被退回补充。实现约束见[贡献指南](../CONTRIBUTING.md)。
