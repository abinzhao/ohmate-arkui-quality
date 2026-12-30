## 0.8.8

[发行说明](../releases/0.8.8.md) · [验收记录](../acceptance/0.8.8.md) · [安装渠道](../user/README.md#安装四个产物)

## 0.8.7

[发行说明](../releases/0.8.7.md) · [附件下载与校验](../user/README.md#获取发行文件) · [安装渠道](../user/README.md#安装四个产物) · [验收记录](../acceptance/0.8.7.md)

## 0.8.6

本版变更见[发行说明](../releases/0.8.6.md)，验证边界见[验收记录](../acceptance/0.8.6.md)。

## 0.8.5

本版变更见[发行说明](../releases/0.8.5.md)。正式验收未完成；已知内存限制及证据边界见[验收记录](../acceptance/0.8.5.md)。

## 0.8.5-rc.2

候选变更见[发行说明](../releases/0.8.5-rc.2.md)。候选通过代码托管平台预发行附件分发，正式渠道版本不变。

## 0.8.5-rc.1

候选变更见[发行说明](../releases/0.8.5-rc.1.md)。候选只通过代码托管平台预发行附件分发。

## 0.8.4

本版变更见[发行说明](../releases/0.8.4.md)。对外分发以各渠道实际公开版本为准。

## 0.8.2

本版变更见[发行说明](../releases/0.8.2.md)。对外分发以各渠道实际公开版本为准。

## 0.8.2-rc.2

本版变更见[候选发行说明](../releases/0.8.2-rc.2.md)，验证边界见[候选验收记录](../acceptance/0.8.2-rc.2.md)。本版通过托管平台预发行附件提供。

## 0.8.2-rc.1

本版变更见[候选发行说明](../releases/0.8.2-rc.1.md)，验证边界见[候选验收记录](../acceptance/0.8.2-rc.1.md)。本版通过托管平台预发行附件提供。

## 0.8.1

本版变更见[发行说明](../releases/0.8.1.md)，验证和渠道状态见 [0.8.1 验收记录](../acceptance/0.8.1.md)。JetBrains Marketplace 的 Source Code 指向 Apache-2.0 公开源码仓。按用户 2026-12-21 授权跳过设备验收与独立复核直接发布；正式门禁未通过，跳过项与残余风险见验收记录。

## 0.8.0

本版变更见[发行说明](../releases/0.8.0.md)，最终验收证据与边界见[0.8.0 验收记录](../acceptance/0.8.0.md)。本版已完成 0.8.0 本地全量验收（12 类发行性能收据、双本地 CI 分线、隔离 DevEco 宿主中英文各 405 组合、API20/API26 模拟器、真实模型探测与按用户授权模拟的非作者独立复核）；2 小时长测按用户决策不作为阻塞项。对外发行与平台审核/可见性以实际发布回执为准。

## 0.7.1

本版变更见[发行说明](../releases/0.7.1.md)，证据与缺口见[0.7.1 标签中的验收记录](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.7.1/docs/acceptance/0.7.1.md)。平台可见性以实际发布回执为准。

## 0.7.0

本版变更见[发行说明](../releases/0.7.0.md)，证据与缺口见[0.7.0 标签中的验收记录](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/v0.7.0/docs/acceptance/0.7.0.md)。平台可见性以实际发布回执为准。

## 0.6.0

- 可信收口：DSH 兼容窗口改为 `>=0.2.0 <0.7.0`；排除测试发现不再进入缺证；扫描置信度按规则分级；API26 编译期规则按高严重度阻断。
- 崩溃与上架：hstack 在日志、mapping 与构建声明哈希一致时认证 `caller-manifest`；SourceMap 还原率改用符号帧与事实帧较大值作分母；AppAnalyzer 官方 fail 与本地 compliant 冲突时新增 `:conflict` 候选。
- 设计审阅与工作台：无单位字号按 fp 处理；V1 状态规则降为中级；首页 4 列网格、最近报告含失败任务、双击打开、状态色、设置页脚反馈、删除确认、快捷键、深色对比度与无障碍名称修复。
- 验证：`pnpm check`、`pnpm test:all`（59 入口）、`pnpm performance:gate`、`pnpm build:node` 与插件 `compileKotlin` 通过；隔离 DevEco 英文/中文各 405 个展示组合、API20/API26 模拟器冒烟 20 项与开关中心 19 项通过；独立评测与真机回归未执行，见 [0.6.0 验收记录](../acceptance/0.6.0.md)。

[完整发行说明](../releases/0.6.0.md) · [AtomGit Release](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.6.0) · [npm CLI](https://www.npmjs.com/package/@quallens/cli) · [npm DSH 插件](https://www.npmjs.com/package/@quallens/dsh-plugin)
