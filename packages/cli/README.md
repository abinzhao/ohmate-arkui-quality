# QualLens CLI

QualLens 本地 HarmonyOS 质量工具，提供代码检查、故障分析、资料检索、深度分析和构建辅助。

## 安装

候选版 0.8.9-rc.1 使用本地附件：`npm install --global --ignore-scripts ./quallens-cli-0.8.9-rc.1.tgz`。运行 `quallens status --project .` 查看 Debug Kit 接入范围，完整用法见包内 `docs/cli.md`。

需要 Node.js 22 或更高版本。从 npm 安装正式版：

```sh
npm install --global --ignore-scripts @quallens/cli
quallens --version
quallens --help
```

离线或固定版本安装见 [CLI 用户指南](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/master/docs/user/cli.md)。安装包包含完整运行资源，安装时无需执行生命周期脚本。确保 npm 全局 bin 目录在 `PATH` 中。

## DevEco Code 项目 Skill

本地 CLI 包的 `skills/quallens-harmonyos/SKILL.md` 可复制到项目 `.deveco/skills/quallens-harmonyos/`。在项目 `deveco.json` 配置 stdio 工具后，运行 `deveco debug skill`、`deveco mcp list` 核对状态。配置示例见[接入指南](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/master/docs/internals/deveco-skill-integration.md)。

## 快速开始

```sh
quallens doctor --project "/path/to/project"
quallens project --project "/path/to/project"
quallens environment check --project "/path/to/project"
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens docs search "ArkUI 状态管理"
```

扫描、资料检索和故障事实分析不需要模型。需要对话分析时，在 `.quallens/agent/config.json` 中配置本地或远程模型。

## 常用命令

| 命令 | 用途 |
|---|---|
| `doctor`、`environment check/install` | 检查工具链、安装受管依赖 |
| `project` | 读取工程上下文（产品、模块、SDK），不执行扫描 |
| `scan [--file <相对路径>]` | 检查当前文件或整个工程 |
| `ci --project <工程目录> --official` | 对本轮扫描涉及的 ArkTS 源码追加本机 DevEco 官方检查，报告保留编译错误和未完成的检查 |
| `analyze --kind crash\|diagnostics\|build` | 分析崩溃日志、诊断日志或构建输出 |
| `diagnose [--input <日志>] [--compact]` | 无模型统一诊断；`--compact` 输出有界结果 |
| `fix preview\|apply\|revert` | 安全修复预览、应用、撤销 |
| `test run` | 执行 Local/Instrument Test 并生成 `quallens.tests/1` 报告；需 `--apply` 与真实 TTY |
| `govern impact/tests/.../web-security` | 十四类只读质量治理 |
| `docs catalog/search/read`、`rules catalog/read` | 资料与故障规则 |
| `deep sourcemap/freeze/fd/heap/trace` | 深度分析 |
| `govern impact/tests/privacy/size/dependencies/accessibility/lifecycle/power` | 八类只读治理 |
| `init`、`sync`、`build` | 工程接入、同步与构建 |
| `device list`、`device capture`、`emulator list/start/stop`、`logs` | 设备、抓图与日志 |
| `assets poster/validate` | 抓图后生成或校验按设备出图的宣传海报 |
| `report summary --input <run.json>` | 汇总已有报告 |
| `agent` | 可选模型对话分析 |

公共参数：

```text
--project <工程绝对路径>
--format json|text
--apply
--help
```

退出码：`0` 完成，`1` 失败，`2` 不完整或待批准，`130` 取消。

## 审批与安全

带副作用的命令先展示动作、对象、请求 ID 和有效期。批准必须输入当次请求 ID；管道、重定向和外部 Agent 不能自动批准。

QualLens 不提供任意 Shell，不自动写业务源码（安全修复除外），不跨文件修复，不自动提交或推送。

## 配置与数据

工程配置、记忆和规则保存在 `.quallens/agent/`；质量报告保存在 `.quallens/runs/`；深度分析输出保存在 `.quallens/analysis/`；修复备份保存在 `.quallens/fix-backups/`。

默认不上传源码、日志或报告。配置远程模型后，脱敏上下文会发送到所选服务。凭据不进入配置、报告或日志。

## 说明

- 完整命令和示例见 [CLI 用户指南](https://atomgit.com/qq_44924880/ohmate-arkui-quality/blob/master/docs/user/cli.md)。
- 当前支持 macOS/Linux；Windows 尚未验证。
- 模型凭据可通过 `DEEPSEEK_API_KEY` 或 macOS 钥匙串提供。
- `runtime/manifest.json` 保存资源 SHA-256；许可与第三方归属见 `runtime/LICENSE` 和 `runtime/NOTICE`。
