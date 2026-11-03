---
name: quality-scan
description: 扫描指定 HarmonyOS 源码并解释静态风险。在检查代码、性能机会或质量问题时使用；不把静态结果当作真机测量。
---

先读取 project.context 核对产品、模块与 SDK；使用用户选择的源码路径及当前 Document 快照。
调用 quality.scan，保留 status、findings、missing 与 errors。缺少解析器或 SDK 时先说明缺口，通过 toolchain.doctor 检查本机工具。
用 source.read 核对命中的原文及 hash；需要 API 依据时用 knowledge.search 再按来源读取正文。
输出位置、规则依据、适用版本、影响与最小建议。未知自定义组件或片段缺少上下文时保持不完整。
修改建议只能进入 IDE 的原生修复预览和可撤销事务；本工作流不写源码，不自动保存 Document。
验证静态问题使用同一范围复扫；卡顿、CPU、内存和功耗结论需要对应设备证据。
