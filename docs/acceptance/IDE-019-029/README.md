# 工作台与 Crash 阶段证据

- `node-tests.log`：Core 18/18、Crash 7/7、真实 Bridge 4/4、类型及依赖方向，退出 0。
- `kotlin-tests.log`：原始输入、局部修复、真实进程取消/关闭/重试、归档、命令/阅读与设置，共 13 项；Gradle 退出 0。
- `knowledge-index.json`：当前实际78条记录：50条独立机制（43 JS、7 Native），另28条信号分类。
- `knowledge-review.json`：来源内容hash、对应原文、计数与边界以及每条正例/排除例/逐项缺证据复核；`pnpm verify:knowledge`通过。具名导入和重导出合为同一导出契约机制，信号分类不计入50条。Crash新增3项失败回归后通过10项；GWP-ASan违规访问栈与释放/申请栈分离，fatal精确匹配。文档和开发用例复核不等同第三方独立评测或专家签字。

这些证据记录早期自动验证，不证明模型质量或官方独立指标。最新候选真实宿主工作台、取消/重试、历史、主题/窄面板、源码/导出与设置验证见[宿主证据](../IDE-host/README.md)。

本机常见 loopback 模型端点 11434、1234、8080 未连接成功，ollama 命令未发现。测试使用本地 HTTP 合同服务器，明确不是 LLM。

`pnpm exec tsx scripts/verify-local-model.mts`真实推理两项通过，见`real-model-result.json`。Qwen2.5-1.5B-Instruct公开固定revision及Apache-2.0许可，9文件内容hash；arm64/36GiB、PyTorch2.8、Transformers4.57.6、MPS。隔离venv的MIT lm-format-enforcer0.10.6用核心token筛选接公开generate回调，仅实现json_object语法，不提供预制答案、候选值或字段名。解码后原文直接交给产品schema/引用校验。

`real-model-before-prompt-fix.json`、`real-model-0.5b-strict-result.json`、`real-model-1.5b-before-json-decoding.json`保留早期格式失败。0.11.3/Python3.9与0.10.6旧Transformers诊断适配器分别不兼容；最终未改第三方库或系统依赖，仅在临时venv使用兼容核心。模型与解码依赖不进入发行ZIP。该开发用例通过不代表独立Top1指标。

状态栏/Project View刷新、多产品切换、Crash定位、接入同步、Build/Commit真实面板与异常回调、真实模型完整IDE路径均已验证。另一最低支持宿主与独立指标仍未验。阶段日志不代表最新源码版本；最新自动回归见`../IDE-final`，真实宿主见[证据索引](../README.md)。
