# OHMate Agent 接入包

这是离线接入工具包。`runtime/` 包含经过同一 manifest 校验的 CLI、知识、工作流及调试资源；需要本机 Node.js 22+。IDE 插件安装包另行提供，Agent 不加载 IDE JAR。

在解包目录中核对版本及可用命令：

```sh
node runtime/ohmate.mjs --version
node runtime/ohmate.mjs --help
node runtime/ohmate.mjs doctor --project "/absolute/path/to/project"
node runtime/ohmate.mjs docs search "ArkUI 状态管理"
```

将本目录保留在稳定路径后，为实际工程生成宿主配置。以下命令默认只展示计划，退出码为2；在用户自己的交互终端中添加 `--apply`，审阅目标及文件差异后输入当次批准请求。

```sh
node runtime/ohmate.mjs init --skill --agent codex --project "/absolute/path/to/project"
node runtime/ohmate.mjs init --mcp --agent codex --project "/absolute/path/to/project"
node runtime/ohmate.mjs init --plugin --agent qoder --path "/absolute/path/to/ohmate-qoder" --project "/absolute/path/to/project"
```

- Codex：Skill 写入工程 `.agents/skills/ohmate-*`，MCP 仅管理 `.codex/config.toml` 中 OHMate 段。安装后重新加载宿主；以实际 Skill 列表、MCP 工具目录和调用结果确认接入。
- Qoder：在指定目录生成 `.qoder-plugin/plugin.json`、`skills/` 和 `.mcp.json`，通过 `qoder --plugin-dir "/absolute/path/to/ohmate-qoder"` 加载。格式生成不代表宿主已安装或验证。
- 通用宿主：使用 `init --skill --path` 或 `init --mcp --path` 导出声明式资源，再按该宿主文档接入。

宿主资源在执行 `init` 时绑定实际 Node、CLI 和工程绝对路径，因此解包后可以迁移一次再配置。之后移动目录会使旧配置失效；先按安装收据移除旧目标，再从新路径重新生成。接入包不包含开发机器路径、不自动下载依赖、不改全局 PATH、不运行安装 hook。

`ohmate-cli` 工作流指导外部 Agent 检查、调用及预览安装；待批准操作交回用户，Agent 不应模拟 TTY 或自动输入批准。安装不会启用 OHMate 内部扩展，内部 MCP 启用和启动也分别确认。

退出码：0完成、1失败、2不完整/待批准、130取消。普通输出为 JSON，`serve mcp` 仅输出 JSON-RPC，`agent --events` 输出 NDJSON。无模型也可使用确定性扫描、资料检索和工具检查；模型只支持本地数字回环或显式 DeepSeek 官方服务。

MCP 为本地 stdio，按真实 `tools/list` 调用，不提供自动批准或递归 MCP 转发。CLI/MCP读取磁盘源码，不自动保存 IDE 草稿。结果中的资料引用、规则候选与现场事实分别核对；模型回答完成不证明真实根因。

许可证及第三方归属位于 `runtime/LICENSE`、`runtime/NOTICE`；逐资源 SHA-256 位于 `runtime/manifest.json`。源码构建及兼容边界见产品仓库 README。
