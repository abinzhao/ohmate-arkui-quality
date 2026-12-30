# DevEco Code 与 DevEco CLI 接入

## DevEco Code 工程接入

解开 QualLens CLI 分发包，将 `package/skills/quallens-harmonyos/SKILL.md` 复制到目标工程的 `.deveco/skills/quallens-harmonyos/SKILL.md`。该文件从 DSH 共用意图生成，只包含 Code 可通过只读 MCP 执行的映射。用户可将以下条目合并到工程的 `deveco.json`，替换三个绝对路径：

```json
{
  "mcp": {
    "quallens": {
      "type": "local",
      "enabled": true,
      "command": ["<Node路径>", "<解包目录>/package/runtime/quallens.mjs", "serve", "mcp", "--project", "<鸿蒙工程路径>"],
      "timeout": 20000
    }
  }
}
```

在工程目录运行 `deveco debug skill` 核对技能名及来源，运行 `deveco mcp list` 核对连接状态。Code 工具名使用“服务别名 + 下划线 + MCP 原名”，例如 `quallens_quality_projectScan`；以当次目录为准。

| 意图 | QualLens MCP 原名 | 参数依据 |
| --- | --- | --- |
| 工程扫描 | `quality_projectScan` | 选定工程及产品 |
| 故障诊断 | `diagnosis_run` | 工程中的显式日志或故障输入 |
| 知识查询 | `knowledge_search`、`knowledge_rules` | 查询文本或具体规则 ID |
| 设计审阅 | `design_review` | 可选页面与设备 |

## 三个执行入口

| 执行入口 | 本机参考版本 | 实际能力与核验命令 |
| --- | --- | --- |
| DevEco Code | `v0.2.6@64c1a6c9` | `debug skill`、`mcp list`。真实会话工具派发与取消另验。 |
| Code 随包 DevEco CLI | 1.3.4 | 从 Code 的安装目录运行子命令帮助；在本机 `design2arkts --help` 回落到顶层帮助。 |
| 独立 DevEco CLI | `latest/v1.3.12@48dd3361` | `design2arkts|d2a` 已注册；Testing、AppAnalyzer 的外部工具依赖另验。符号服务清单按当次 `tools/list` 读取。 |

官方符号 MCP、QualLens 只读 MCP、DSH 工具目录有各自的宿主和权限。官方共享 socket 模式没有 `restart`。项目 Skill 的本地可见性、Code 会话运行、市场可查、区域不可达分别登记。此前本机 `skills find quallens` 的回执为当前区域不可用，市场分发状态待验证。

来源：[DevEco Code](https://atomgit.com/openharmony-sig/deveco-code)、[DevEco CLI](https://atomgit.com/openharmony-sig/deveco-cli)。
