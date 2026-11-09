# QualLens CLI 使用指南

适用于 QualLens 0.1.0。

## 1. 环境要求

- Node.js 22 或更高版本。
- macOS 或 Linux 终端；Windows 尚未验证。
- 执行扫描、诊断和构建时，需要本机存在 HarmonyOS 工程、DevEco CLI 和对应 SDK。
- 只使用资料检索和故障事实分析时，不要求模型。

## 2. 安装与升级

在发行文件所在目录执行：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.1.0.tgz
quallens --version
quallens --help
```

安装包包含完整运行资源，不需要检出源码，也不会在安装时联网下载其他依赖。确保 npm 全局 bin 目录在 `PATH` 中。

升级时安装新的 TGZ 覆盖旧版本。卸载：

```sh
npm uninstall --global @quallens/cli
```

## 3. 快速开始

```sh
quallens doctor --project "/path/to/project"
quallens environment check --project "/path/to/project"
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens docs search "ArkUI 状态管理"
```

`quallens doctor` 检查 Node、DevEco CLI、SDK 和工程识别状态。缺少依赖时按提示安装；QualLens 不修改全局 PATH、npm、Studio 或 SDK。

## 4. 公共参数

| 参数 | 说明 |
|---|---|
| `--project <路径>` | 工程绝对路径；默认当前目录 |
| `--format json\|text` | 输出格式；交互终端默认文本，管道默认 JSON |
| `--apply` | 仅对带副作用的命令开启真实终端审批；不会自动批准 |
| `--help` | 查看当前命令帮助 |

退出码：

| 退出码 | 含义 |
|---:|---|
| 0 | 完成 |
| 1 | 失败 |
| 2 | 不完整或待批准 |
| 130 | 取消 |

`agent --events` 输出 Bridge 2.1 NDJSON；`stream` 增量与结构化事件分开。

## 5. 常用命令

### 5.1 代码检查

```sh
quallens scan --project "/path/to/project"
quallens scan --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens scan --project "/path/to/project" --format json
```

结果包含文件、范围、规则、说明、建议和证据。支持安全修复的规则会附带修复计划。

### 5.2 修复预览与应用

```sh
quallens fix preview --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens fix apply --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
quallens fix revert --project "/path/to/project" --file "entry/src/main/ets/pages/Index.ets"
```

`fix` 只处理当前文件中的安全修复计划：

- 每次执行前重新扫描并核对文件内容哈希；
- 按从后往前应用，拒绝重叠修改；
- `apply` / `revert` 默认只返回计划，必须加 `--apply` 并在真实终端批准；
- 备份写入 `.quallens/fix-backups`，最多保留 20 份；
- 源码已经变化时拒绝执行。

### 5.3 故障分析

```sh
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens analyze --kind crash --input "/path/to/faultlog.txt" --no-model
quallens analyze --kind diagnostics --input "/path/to/log.txt"
quallens analyze --kind build --input "/path/to/build.log"
```

Crash 结果包含日志事实、可能机制、八字段复现报告和证据缺口。`--no-model` 只使用确定性规则。

### 5.4 统一诊断

```sh
quallens diagnose --project "/path/to/project"
quallens diagnose --project "/path/to/project" --input "/path/to/faultlog.txt"
quallens diagnose --project "/path/to/project" --artifact trace --artifact-input "diagnostics/app.htrace"
```

`diagnose` 固定按无模型执行：工程上下文、静态扫描、资源生命周期、依赖质量，并按输入追加变更影响、崩溃日志或深度分析。结果标记覆盖、发现、证据和缺口。

### 5.5 深度分析

```sh
quallens deep sourcemap --project "/path/to/project" --input "diagnostics/crash.log" --map "build/default/intermediates/sourceMap.json"
quallens deep freeze --project "/path/to/project" --input "diagnostics/appfreeze.txt"
quallens deep fd --project "/path/to/project" --input "diagnostics/fd.txt"
quallens deep heap --project "/path/to/project" --input "diagnostics/heap.rawheap"
quallens deep trace --project "/path/to/project" --input "diagnostics/app.htrace"
```

输入文件必须是工程内的普通文件。缺失符号、映射、采样或时间信息时，结果会明确标记为不完整。

### 5.6 资料与规则

```sh
quallens docs search "AppFreeze 日志规格"
quallens docs catalog --source builtin
quallens docs read <文档ID> --source builtin
quallens rules catalog
quallens rules read <规则ID>
```

资料和规则结果带来源、版本范围和内容哈希。

### 5.7 质量治理

```sh
quallens govern impact --project "/path/to/project" --changed "entry/src/main/ets/pages/Index.ets"
quallens govern tests --project "/path/to/project" --changed "entry/src/main/ets/pages/Index.ets" --report "reports/junit.xml"
quallens govern privacy --project "/path/to/project"
quallens govern size --project "/path/to/project"
quallens govern dependencies --project "/path/to/project"
quallens govern accessibility --project "/path/to/project"
quallens govern lifecycle --project "/path/to/project"
quallens govern power --project "/path/to/project"
```

八类治理均为只读分析。报告只给出静态证据和缺口，不替代真实测试、设备交互或功耗测量。

### 5.8 工程接入、同步与构建

```sh
quallens init --project "/path/to/project"
quallens init --project "/path/to/project" --apply
quallens sync --project "/path/to/project" --product default --mode debug
quallens build --project "/path/to/project" --product default --mode debug
```

`init` 默认只展示计划；`--apply` 需要真实终端批准。可用 `--plan-hash` 防止计划漂移。同步和构建只影响本次请求的产品与构建模式。

### 5.9 设备与日志

```sh
quallens device list
quallens emulator list
quallens emulator start --name "设备名称"
quallens emulator stop --name "设备名称"
quallens logs --device "<设备ID>" --bundle "com.example.app"
```

只接受已连接设备或已有模拟器实例。日志默认最近 60 秒、最多 200 条；上限 2000 条 / 256 KiB；`follow` 最多 300 秒。空日志不证明没有故障。

### 5.10 报告与 Agent

```sh
quallens report summary --input "run.json"
quallens agent --project "/path/to/project" --prompt "分析当前检查结果"
quallens agent --project "/path/to/project" --events
```

Agent 需要模型配置。没有模型时仍可使用 `scan`、`diagnose`、`docs`、`rules` 和 `deep`。

## 6. 审批与安全

带副作用的命令先展示动作、对象、请求 ID 和有效期。批准必须输入当次请求 ID；管道、重定向和外部 Agent 不能自动批准。

QualLens 不提供任意 Shell 执行，不自动写业务源码（安全修复除外），不跨文件修复，不自动提交或推送。

## 7. 配置

共享配置位于工程 `.quallens/agent/config.json`。常用环境变量：

| 环境变量 | 用途 |
|---|---|
| `QUALLENS_NODE` | 显式 Node 可执行文件 |
| `QUALLENS_DEVECO_CLI` | 显式 DevEco CLI |
| `DEVECO_HOME` | DevEco 宿主目录 |
| `DEVECO_SDK_HOME` | HarmonyOS SDK |
| `DEEPSEEK_API_KEY` | 可选 DeepSeek 凭据，仅在调用时读取 |
| `QUALLENS_AI_DEFAULT` | 设置 `on` / `off` 覆盖默认模型策略 |

模型配置示例：

```json
{
  "models": [{
    "id": "local",
    "name": "本地模型",
    "provider": {
      "type": "local",
      "endpoint": "http://127.0.0.1:11434/v1",
      "model": "qwen3",
      "capabilities": { "tools": true, "reasoning": true, "contextTokens": 32768 }
    }
  }]
}
```

远程模型只接受显式 DeepSeek 官方 HTTPS 端点或本地回环端点。凭据不进入配置、报告、协议和日志。

## 8. 数据与隐私

- 质量报告：`.quallens/runs/`，最多 100 份。
- 深度分析输出：`.quallens/analysis/`，最多 32 次 / 512 MiB。
- 修复备份：`.quallens/fix-backups/`，最多 20 份。
- 工程记忆与规则：`.quallens/agent/`。
- 默认不上传源码、日志或报告；配置远程模型后，脱敏上下文会发送到所选服务。

## 9. 故障排查

**`NODE_VERSION` 错误**

升级到 Node.js 22 或更高版本。

**找不到 DevEco CLI 或 SDK**

执行 `quallens doctor`，按提示设置 `QUALLENS_DEVECO_CLI`、`DEVECO_HOME` 或 `DEVECO_SDK_HOME`。

**工程未被识别**

确认 `--project` 指向包含 `build-profile.json5`、`oh-package.json5`、`hvigorfile.ts` 和 `AppScope/app.json5` 的工程根。

**结果不完整**

查看 `missing`、`coverage` 和 `gaps`。缺失解析器、SDK、符号、设备或证据时，QualLens 不会补造结论。

**无法批准**

审批需要真实交互终端。在 CI、管道或外部 Agent 中，副作用命令保持待批准状态。

**日志为空**

确认设备、bundle 和时间范围正确。空日志只说明本次过滤范围没有记录，不证明没有故障。

## 10. 当前限制

- Windows 进程树关闭策略尚未验证，相关执行入口会阻断。
- API20 设备运行需要在目标设备上单独确认。
- 静态扫描、Heap 增长、帧耗时和 Native 栈候选不能独立证明业务根因。
- 功耗、FD 申请栈和服务卡片渲染需要设备侧证据。
- 深层分析有输入数量、单文件大小和总大小限制，超出时返回不完整。
