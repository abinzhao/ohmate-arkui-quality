# QualLens 质镜 用户文档

候选 0.8.9-rc.1 使用带完整版本后缀的离线附件。下载或拷贝同一套四件套后，运行 `shasum -a 256 -c SHA256SUMS` 再安装；本轮变化及验证范围见[候选发行说明](../releases/0.8.9-rc.1.md)与[验收记录](../acceptance/0.8.9-rc.1.md)。

QualLens（质镜）面向 HarmonyOS 开发者提供四个产物。0.8.8 的功能与兼容边界见[发行说明](../releases/0.8.8.md)和[验收记录](../acceptance/0.8.8.md)。

| 产物 | 适用场景 | 文档 |
|---|---|---|
| IDE 插件 | 在 DevEco Studio 内检查代码、分析故障、查看组件/方法文档、运行调试和上架预检 | [IDE 插件使用指南](ide-plugin.md) |
| CLI | 在终端、脚本或外部 Agent 中执行检查、诊断、资料检索和构建操作 | [CLI 使用指南](cli.md) |
| Debug Kit HAR | 在应用内查看网络、日志、存储、ArkWeb、组件树和性能数据 | [Debug Kit HAR 接入指南](debug-kit-har.md) |
| DeepSeek Harness 插件 | 在 DSH 中调用 QualLens 确定性检查、文档和规则 | [DSH 插件说明](dsh-plugin.md) |

## 选择指南

- 日常在 DevEco Studio 内开发：优先使用 **IDE 插件**，首页提供检查、故障分析、组件/方法文档、设计审阅、UI 设计、运行调试和上架审核七个任务。
- 准备应用市场材料：查看 [上架审核材料指南](appgallery.md)，未配置模型也可运行本地预检。
- 需要在 CI、脚本、远程终端或外部 Agent 中执行：使用 **CLI**。
- 需要在 DeepSeek Harness 中使用结构化 QualLens 工具：安装可选的 **DSH 插件**。
- 需要在应用运行过程中查看真实请求、日志、存储、Web 页面或性能数据：接入 **Debug Kit HAR**。
- 默认四个产物可以独立使用，也可以组合使用；DSH 插件复用同一 CLI 运行资源。IDE 插件的工程接入流程可以帮助添加 Debug Kit 依赖。
- 评审者先看 [10 分钟快速路径](../quickstart.md)；隐私和数据处理见 [PRIVACY.md](../../PRIVACY.md) 与 [数据处理声明](../legal/DATA-PROCESSING.md)。
- 遇到报错、`incomplete` 或构建阻断，先看[故障排查](../troubleshooting.md)。
- 想了解与 IDE 内置检查的分工、支持范围或术语，见[为什么选择 QualLens](../why-quallens.md)、[兼容性矩阵](../compatibility.md)与[术语表](../glossary.md)。

## 安装前准备

- **IDE 插件**：声明兼容 DevEco Studio 261.* / 262.*，262 实机验证待补。
- **CLI**：Node.js 22 或更高版本；macOS、Linux 或 Windows 终端；Windows 代码路径已接入，实机验证待补（见 [Windows 兼容矩阵](windows-compatibility.md)）。
- **Debug Kit HAR**：HarmonyOS 6.0.0（API20）及以上；推荐使用 API26 工具链构建；消费工程需要自行声明 INTERNET 等业务权限。
- **DSH 插件**：已安装 DeepSeek Harness，并能打开 DSH Desktop 或使用 `dsh` CLI。
- **模型**：扫描、资料检索、故障事实分析和大多数诊断不需要模型。需要对话分析或模型辅助解释时，再配置本地或远程模型。

## 安装四个产物

需要固定版本或离线安装时，使用[正式发行附件与校验清单](#获取发行文件)。

2026-12-30 18:11（北京时间）核验：三个托管平台的 0.8.8 发行附件均可下载。CLI 和 DSH 插件已在官方 npm 公开，两个 `latest` 均为 0.8.8，下载内容与发行包一致；DSH 稳定索引已更新。JetBrains Stable 的 0.8.8 已上架。OHPM 已受理审核，审核期间可下载同版本 HAR 离线安装。

| 产物 | 0.8.8 在线安装 | 同版本离线安装 |
|---|---|---|
| IDE 插件 | 在 DevEco Marketplace 搜索 **QualLens**，或打开 [Stable 版 0.8.8](https://plugins.jetbrains.com/plugin/36714-quallens-arkui-quality/versions/stable/1244236) | **Install Plugin from Disk** → `quallens-deveco-plugin-0.8.8.zip` |
| CLI | [npm](https://www.npmjs.com/package/@quallens/cli/v/0.8.8)：`npm install --global --ignore-scripts @quallens/cli@0.8.8` | `npm install --global --ignore-scripts ./quallens-cli-0.8.8.tgz` |
| Debug Kit HAR | 在 OHPM 中心仓核对 `@quallens/debug-kit@0.8.8`；审核期间使用右侧 HAR | 声明 `"@quallens/debug-kit": "file:./libs/quallens-debug-kit-0.8.8.har"` 后执行 `ohpm install` |
| DSH 插件 | [npm](https://www.npmjs.com/package/@quallens/dsh-plugin/v/0.8.8)。在 **插件 → 添加插件** 搜索 `@quallens/dsh-plugin` 并核对版本 | `dsh plugin --profile desktop add ./quallens-dsh-plugin-0.8.8.tgz` |

各产物的完整步骤、首次启动配置与卸载方式见对应文档。

## 发布到 AtomGit

候选与正式发布都须先由维护者确认本轮版本号，同步项目和文档，并按 [QualLens 双阶段发布规则](../internals/release-policy.md) 核对各渠道。候选只通过三个托管平台的预发行附件安装。下列命令说明现有正式发行入口；其运行结果不代替三平台发行版核验。

维护者可在仓库根目录执行：

```sh
pnpm release:atomgit            # 只输出计划，不创建标签、不构建、不上传
pnpm release:all --prepare      # 在已提交候选及四件套齐备后，运行准备检查并写回执
pnpm release:atomgit --apply    # 真实 TTY + ATOMGIT_TOKEN；发布回执绑定的这批文件
```

独立复核记录保存在单独的私有目录时，可执行 `pnpm release:all --prepare --review-record <复核记录路径>`。发行一致性、能力矩阵与独立复核会核对同一份记录；签署、产品身份、已保存矩阵及完整性检查均适用。执行阶段使用冻结的准备回执。

准备前先构建 `dist/quallens-<version>`、生成 `release:receipt` 并提交候选、发行说明和验收材料。准备命令核验项目检查、发行一致性、课题验收、CI、宿主、设备、性能和独立复核；全部通过后写入 `build/release-prepared-<version>.json`。`release:all`、`release:atomgit` 和单独重试的 `publish:dist` 都在 `--apply` 前核对回执、提交和文件哈希。执行阶段直接发布该批文件；提交、发行说明或文件变化后须重新准备。仓库可用 `ATOMGIT_OWNER`/`ATOMGIT_REPO` 或 `--owner/--repo` 指定，默认从 AtomGit 远程地址解析。

## 获取发行文件

从 [AtomGit](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.8.8)、[Gitee](https://gitee.com/abinzhao/ohmate-arkui-quality/releases/tag/v0.8.8) 或 [GitHub](https://github.com/abinzhao/ohmate-arkui-quality/releases/tag/v0.8.8) 下载下列同版本附件。安装前在附件目录核对同版校验清单。

```text
quallens-deveco-plugin-0.8.8.zip
quallens-cli-0.8.8.tgz
quallens-debug-kit-0.8.8.har
quallens-dsh-plugin-0.8.8.tgz
SHA256SUMS
```

将五个附件下载到同一目录，执行以下命令校验四个包：

```sh
shasum -a 256 -c SHA256SUMS
```

校验失败时不要安装，重新获取发行文件。

## 数据与隐私

QualLens 默认在本机处理工程源码、日志和知识资料。模型为可选能力：未配置模型时，扫描、规则匹配和资料检索仍可工作；配置远程模型后，脱敏后的上下文会发送到所选服务。凭据不写入工程配置、报告或日志。

各产物的数据目录、网络行为和权限说明分别见对应文档。

## 维护与验证

仓库根目录的 [README](../../README.md) 提供产品定位、快速开始与文档地图；本目录只面向最终用户，不包含内部测试或开发流程。事实类数字统一见[事实快照](../_generated/facts.md)。
