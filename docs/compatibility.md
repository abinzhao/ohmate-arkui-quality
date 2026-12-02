# 兼容性矩阵

本页汇总宿主、工具链、操作系统与设备的支持状态，是兼容性承诺的唯一入口。

状态只有三种：

- **已验证**：有绑定当前版本的证据，说明范围见[能力矩阵](acceptance/STATUS.md)。
- **已接入**：代码路径存在并通过静态或单元检查，缺少目标环境实机证据。
- **未支持**：不在当前范围。

「已接入」不等于「已验证」；缺少实机证据的能力不会写成通过。

## 宿主与工具链

| 项目 | 要求 | 状态 | 说明 |
|---|---|---|---|
| DevEco Studio | 261.\* / 262.\* | 261 已验证，262 已接入 | 插件 `since-build=261`、`until-build=262.*`；262 宿主验证待补 |
| Node.js | 22 或更高 | 已验证 | 低于 22 会拒绝启动并提示 |
| DevEco CLI | 官方 npm 最新版 | 已验证 | 检测与安装流程已在 macOS 验证；缺失时可从首页或 `quallens doctor` 安装 |
| HarmonyOS SDK | API26 工具链 | 已验证 | 用于构建、示例编译与组件文档 |
| JDK | 21 | 已验证 | IDE 插件与 Gradle 构建 |
| pnpm | 8.15.9 | 已验证 | 仅源码开发需要，发行包不需要 |

## 操作系统

| 系统 | CLI | IDE 插件 | 状态 |
|---|---|---|---|
| macOS | 支持 | 支持 | 已验证（主要开发环境） |
| Linux | 已接入 | 不适用 | Ubuntu CI 配置用于源码 Node 回归；目标 Linux 上安装分发包并执行 CI 门禁仍待验 |
| Windows | 已接入 | 已接入 | 0.2.6 逻辑查验 62 项通过，缺实机证据；详见 [Windows 兼容矩阵](user/windows-compatibility.md) |

## HarmonyOS 与设备

| 项目 | 要求 | 状态 |
|---|---|---|
| Debug Kit 最低版本 | HarmonyOS 6.0.0（API20） | `compatibleSdkVersion` 保持 API20；0.2.6 模拟器业务 17 步与单独崩溃取证通过 |
| 推荐验证环境 | API26 SDK、真机或模拟器 | 0.2.6 编译通过，并在 API26 手机模拟器通过 17 步；见 [回归记录](acceptance/0.2.6.md) |
| 设备类型 | 手机、平板、2in1（素材模板） | 部分验证；见能力矩阵 |
| 构建与同步 | HarmonyOS SDK、hvigor、ohpm | 已验证 |

## 模型提供方

模型是可选能力，未配置时扫描、检索与故障事实分析照常工作。

| 类型 | 配置键 | 用途 |
|---|---|---|
| 本地 OpenAI 兼容服务 | `local` | 本机推理，例如 Ollama |
| DeepSeek | `deepseek` | 远端对话与复核 |
| OpenAI | `openai` | 远端对话与复核 |
| Anthropic | `anthropic` | 远端对话与复核 |

凭据只从环境变量或系统钥匙串读取，不写入工程配置、报告或日志。

## 鸿蒙生态版本核对台账

每次版本启动与候选冻结前复核；记录来源、核对日期、适用版本、影响入口与处理决定，区分已同步资料、已实现、已验证和暂不接入。

| 项目 | 来源 | 核对日期 | 版本 / API | 影响入口 | 处理决定 |
|---|---|---|---|---|---|
| DevEco CLI | <https://atomgit.com/openharmony-sig/deveco-cli> · npm `@deveco/deveco-cli` | 2026-12-02 | 本机与 npm `latest` 均为 `1.3.12`；`develop` HEAD `c5c655de` 未发布 | 工具链探测、`check lint/arkts/compat`、`log`、`serve mcp`、`ui`、`testing` | 只按稳定版接入；`profiler/workflow/debug` 仅探测并标记不可用；0.3.0 接入 `serve mcp` 与 `ui wait/scrollsearch` |
| DevEco Studio | <https://developer.huawei.com/consumer/cn/deveco-studio/> | 2026-12-02 | 261 已验证；262 已接入、缺实机走查 | 插件 `since-build=261`、`until-build=262.*`；工作台 UI | 262 按 E3 走查；不可得时标记不支持，不以逻辑测试替代 |
| HarmonyOS SDK | <https://developer.huawei.com/consumer/cn/harmonyos/> | 2026-12-02 | 构建 target API26；兼容底线 API20 | 扫描解析、示例编译、Debug Kit 运行 | E2 分别执行 API20/API26 运行回归；API26 编译不替代 API20 运行 |
| Hvigor | DevEco 工具链自带；工程 `hvigor-config.json5` | 2026-12-02 | `modelVersion` 26.0.0 | 同步、构建、质量任务与门禁 | 不手改官方锁文件；构建经 `hvigorw.js` 固定命令 |
| AppGallery 审核规则 | <https://developer.huawei.com/consumer/cn/doc/app/50104> | 2026-12-02 | 规则快照版本 `2026-11-10.2`，49 条 | 上架审核、发布素材 | 规则快照随版本复核；条目数不等于已验证检测器数 |

## 变更策略

支持范围变化时同步更新本页与[能力矩阵](acceptance/STATUS.md)；新增宿主或 API 版本必须先取得对应证据，再修改状态。历史证据不随版本自动重绑。
