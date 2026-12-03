# DevEco Code / DevEco CLI Skills 接入预研（0.5.0）

状态：预研完成（接口边界与命令映射）；已在 `devecocli 1.3.12` 核对技能/插件目录，未在 DevEco Code 实机加载 QualLens 技能。

## 结论

- QualLens 不把分析逻辑复制进 Skill，也不在插件内自动写入 DevEco Code 配置。只通过稳定边界暴露能力：
  - CLI：`quallens scan|diagnose|appgallery|preflight|skill inspect`。
  - MCP：`quallens serve mcp`，仅暴露 `effect: read` 工具，stdout 为 JSON-RPC 2.0。
- 外部 Agent 调用必须走宿主审批；QualLens 不提供自批参数，不修改源码。
- 官方 DevEco Code 的技能安装目录、签名与市场流程未在本机核对，本版不宣称已完成接入。

## 已验证接口

| 能力 | CLI | MCP 工具名（只读，点号会归一为下划线） |
|---|---|---|
| 静态检查 | `quallens scan` | `quality.projectScan` → `quality_projectScan` |
| 统一诊断 | `quallens diagnose` | `diagnosis.run` → `diagnosis_run` |
| 上架自查 | `quallens appgallery check` | `appgallery.check` → `appgallery_check` |
| 发布前体检 | `quallens preflight` | 本版未注册 MCP 工具；只走 CLI |
| 设计审阅 | `quallens design preview` | `design.review` → `design_review` |
| Skill 材料预检 | `quallens skill inspect <目录>` | 本版不暴露（需要目录输入） |

证据：`packages/QualLensDebugKit/validation/cli.mjs` 的 `serve mcp exposes only read-only tools over stdio JSON-RPC` 用例启动真实 CLI 子进程，验证 `initialize`、`tools/list`、`knowledge_search`、设备写工具拒绝与未知方法错误。该用例只证明 MCP 协议与只读边界，不证明 DevEco Code 实机加载。

## Skill 草案（未安装）

```yaml
name: quallens-harmonyos-quality
description: 对 HarmonyOS/ArkUI 工程执行只读质量检查、故障诊断、设计审阅、上架自查与发布前体检，并返回可追溯证据。
intents:
  - 检查 ArkUI 性能与规范风险
  - 分析崩溃、Freeze 与资源泄漏
  - 检查 HarmonyOS 7 设计适配
  - 发布前汇总代码、设计、上架与故障证据
```

草案只描述只读意图；写入、修复、设备启停与发布仍需在真实终端由用户批准。

## 未验证

- DevEco Code 技能加载、市场签名与审核流程。
- DevEco CLI 是否直接消费 MCP 配置；本机未找到可核对的入口。
- 外部 Agent 的真实会话、权限继承与配额。

## 本机核对结果（2026-12-03）

- `devecocli 1.3.12` 提供 `skills list/find/add` 与 `plugin list/install`，但 `skills find quallens` 无结果，`skills list` 与 `plugin list` 均不包含 QualLens。
- `quallens serve mcp --project packages/QualLensDebugKit` 的真实 JSON-RPC `tools/list` 返回只读工具目录（含 `quality_projectScan`、`diagnosis_run`、`appgallery_check` 等），说明 MCP 边界可用；这不等于 DevEco CLI 已列出或加载。
- 证据：`build/e3-deveco-cli-0.5.0/deveco-cli.txt`、`mcp.jsonl`。
- 结论：技能/插件未发布到 DevEco 市场或白名单前，E3 的“在 DevEco CLI 中可列出并调用”不能通过；不伪造加载结果。

## 下一步

1. 在官方文档确认 DevEco Code 技能目录与 MCP 配置格式后，再提供安装脚本。
2. 用真实 DevEco Code 会话验证 `scan`/`diagnose` 的 JSON 消费与取消。
3. 不把本预研写成已交付能力；未通过前保持“未接入”。
