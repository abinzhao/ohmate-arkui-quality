---
name: fault-diagnosis
description: 分析已提供的 JS、Native、Freeze 与构建日志。在排查崩溃、卡死、错误码时使用；缺少现场日志时只给采集建议。
---

只处理用户输入或本轮工具实际观察的日志；禁止编造日志供工具分析。
调用 crash.analyze 或 diagnostics.analyze，先确定故障类别；Freeze 必须保留独立 family，不能送入 JS 或 Native 机制选择器。
按需加载 [证据边界](references/evidence.md)，再用 knowledge.issues 检索错误码候选，结合 API、模块、版本消歧。
报告分开呈现原始事实、规则候选、模型选中机制、业务根因假设及缺失证据。
未关联 build、bundle、session 和时间的导入，不能声称已证明同一现场或根因。
修复后要求使用同一触发路径复验；工具成功、规则命中与模型调用成功均不等于独立准确率通过。
