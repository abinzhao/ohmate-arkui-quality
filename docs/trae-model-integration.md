# TRAE 模型接入与 DSH 实现依据

适用读者：OHMate 插件维护者与验收复核者。依据为 [TRAE 模型接入 DeepSeek Harness：快速上手](https://bytetech.info/articles/7673952308581171209?from=skill)、取得的 `@ad/dsh-llm-trae 0.2.4` / plugin `0.0.4` 适配源码和本机 TRAE CLI `0.211.1` 帮助及调用结果。

## DSH 适配原理

DSH 将应用的统一 LLM 请求交给 TRAE 适配器。适配器映射消息、工具结果和模型配置，将 `config_name`、`model_name`、`session_id`、`conversation_id` 等字段发送到 `POST /api/ide/v2/llm_raw_chat`。随后把 SSE 的 `output`、`token_usage`、`done`、`error` 事件转成框架的响应和结束状态。

模型目录中的用户可选 ID 与后端模型/config 名称分别管理，不能将展示名直接当作网关参数。凭证在请求前读取并检查类型和过期时间；长驻进程不应永久缓存首次登录态。源码包含 `credential_kind` 与 `expires_at` 校验、操作身份及超时/流错误处理。文章中的安装配置是接入入口，消息转换、认证刷新与流生命周期才是适配工作的主体。

这些网关和凭证格式属于对应适配包的实现依据，不是稳定公开接口承诺。OHMate 不直接复制认证文件或自行缓存网关 Token。

## OHMate 的接入链路

`OhmateProjectService` 根据当前设置中的 `activeModelId` 选择本地模型或 `trae-cli`；首次调用和重试均重核 TRAE 开关、路径和模型。Crash 请求与 Agent 请求共享 CLI 文本传输，Crash 继续由 Core 校验机制候选和必要证据，避免通道可用被误认为诊断正确。

Bridge 在独立 Worker 中执行。`traeTextModel` 自动发现 `trae-cli` / `traecli` / `traex`，或使用用户明确配置的绝对路径。本机 `gpt-5.4` 已返回真实结构化结果。请求通过 stdin 发送，工作目录为临时目录，使用 CLI 的 `--ephemeral`、`--ignore-user-config`、`--ignore-rules`、`--sandbox read-only`、`--disallowed-tool '*'` 和输出 schema。认证由 CLI 自管。

每轮限时 45 秒；输入、stdout 和诊断均设上限。CLI 终态、结构化 JSON、返回工具事件及引用 ID 分别核对。取消由 Bridge 终止本次拥有的 CLI 进程组，旧 Worker 结果不再发布；关闭通道后旧任务重试也必须拒绝。CLI stderr 不向用户回显原文。

Core 不依赖 Bridge：传输以 `modelTransport` 注入，共用的 schema/候选/证据验证仍在 Core 内部。无候选或缺必要证据时不调用模型；不存在机制、伪造引用和超时不能算 Top 1 正确。

## 验证与边界

- `test:agent`：发现路径、NDJSON、输出限额、工具拒绝、取消和模型错误。
- `test:crash`：外部传输依旧校验机制和必要证据，未知日志拒答。
- `test:bridge`：真实 stdio、任务身份、Worker 取消与迟到结果隔离。
- `test:ide`：当前模型选择、关闭后的重试及原生设置行为。
- `build/fault-lab-evaluation`：事前冻结的开发样本，经真实 TRAE 得到 10/10 合成 Crash 正确回答；内部样本不能用于独立验收。
- 当前插件 ZIP 的宿主加载与手机日志分析证据见本轮验收报告。文件安装一致性与宿主实际加载分别记录。

TRAE 是远端模型通道，需显式启用；它不满足纯本地模型的权重冻结及数据不离端要求。默认本地通道保持独立。CLI 的模型名不是固定权重身份，真实连接通过不构成独立双 80% 证明。用户确认发送的分析输入经脱敏，但源码、业务描述等上下文仍可能具有敏感性；只有本地通道可保持推理数据不离端。
