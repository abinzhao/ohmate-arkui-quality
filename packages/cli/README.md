# OHMate CLI 接入包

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
```

退出码为0完成、1失败、2不完整/待批准、130取消；普通输出为 JSON，`agent --events` 为 NDJSON。模型可选，扫描、资料和工具诊断不要求模型。资料引用、规则候选与现场事实分别核对。

`runtime/manifest.json` 保存资源 SHA-256；许可及第三方归属在 `runtime/LICENSE`、`runtime/NOTICE`。标准包不包含 Node、DevEco CLI 或 SDK。完整配置、能力边界、验证和交付计划见产品仓库根 README。
