# OHMate CLI / Agent 接入包

需要 Node.js 22+。CLI TGZ 在安装包所在目录执行：

```sh
npm install --global --ignore-scripts ./ohmate-cli-0.1.0.tgz
```

Agent ZIP 完整解压后，在解包目录执行：

```sh
npm install --global --ignore-scripts .
```

两种方式均安装同一 `ohmate` 命令，包含完整离线资源，无在线运行依赖和安装 hook。npm 的全局 bin 目录需在 PATH 中。

```sh
ohmate --version
ohmate --help
ohmate doctor --project "/path/to/project"
ohmate docs search "ArkUI 状态管理"
ohmate init --skill --agent codex --project "/path/to/project"
ohmate init --mcp --agent codex --project "/path/to/project"
ohmate init --plugin --agent qoder --path "/path/to/ohmate-qoder" --project "/path/to/project"
```

接入默认只展示计划，退出码2；在自己的交互终端添加 `--apply`，审阅后输入当次批准请求。外部 Agent 不应模拟 TTY 或自动批准。

Codex 的 Skill 位于工程 `.agents/skills/ohmate-*`，MCP 仅管理 `.codex/config.toml` 的 OHMate 段。Qoder 导出后通过 `qoder --plugin-dir "/path/to/ohmate-qoder"` 加载；格式生成不代表宿主验收通过。通用宿主使用 `--path` 导出，再按宿主约定加载。

接入在执行 `init` 时绑定安装后的 Node、CLI 和工程路径；移动安装位置后需按收据移除旧接入再生成。MCP 仅本地 stdio，不提供任意 Shell、自动批准或递归转发。外部宿主读取磁盘源码，无法读取 IDE 未保存的草稿。

退出码为0完成、1失败、2不完整/待批准、130取消；普通输出为 JSON，`agent --events` 为 NDJSON，`serve mcp` 为 JSON-RPC。模型可选，扫描、资料和工具诊断不要求模型。资料引用、规则候选与现场事实分别核对。

`runtime/manifest.json` 保存资源 SHA-256；许可及第三方归属在 `runtime/LICENSE`、`runtime/NOTICE`。标准包不包含 Node、DevEco CLI 或 SDK。完整配置、能力边界、验证和交付计划见产品仓库根 README。
