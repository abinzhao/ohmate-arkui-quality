# Changelog

## 0.7.0

- 另存前校验问题包；拒绝覆盖非空目标，失败保留沙箱原件。
- 面板关闭后丢弃旧订阅刷新和迟到的设计采集结果。

## 0.6.0

- 与 QualLens 0.6.0 同步：HAR 版本、ohpm 元数据与发行说明统一为 0.6.0；功能接口不变。
- 验证回归新增：排除测试发现不进入缺证、启发式规则置信度分级、DSH CLI 兼容窗口、hstack 身份认证、AppAnalyzer 官方冲突候选与无语数字号判定。
- 修复 `BuildProfile.HAR_VERSION` 落后于工程版本的问题。

## 0.5.0

- 与 QualLens 0.5.0 同步：新增 API26 容器/装饰器与 `systemMaterial` 冲突规则样例、启动性能样例、PC/2in1 与真实 C++ 模块验证入口；HAR 版本、ohpm 元数据与发行说明统一为 0.5.0。
- 修复 OHPM 中心仓对 changelog 当前版本段落的校验。

## 0.4.1

- 元数据修正：补齐 author/repository 与 LICENSE、readme、changelog，满足 OHPM 中心仓校验；功能不变。

## 0.4.0

- 应用内调试面板、环境切换、测试开关、Mock 与网络/日志观察。
- 问题包导入导出、崩溃前轨迹与系统 Crash 关联。
- 组件树、性能与内存采样、Web 调试与设计核验。
- 兼容 HarmonyOS 6.0.0（API20），推荐 API26 工具链。
