# 兼容性矩阵

本页汇总宿主、工具链、操作系统与设备的支持状态，是兼容性承诺的唯一入口。

0.8.9-rc.1 的范围见[候选验收记录](acceptance/0.8.9-rc.1.md)。0.8.8 正式版本的安装包、真机、窗口形态和宿主逐格状态见 [0.8.8 验收记录](acceptance/0.8.8.md)。下表中的既有结果按原产物身份记录。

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
| DevEco CLI | 推荐稳定版 `1.3.12` | 已验证 | macOS 临时用户目录实测官方归档下载、离线安装、自检及失败保留旧版本；Windows 实机仍未验证 |
| HarmonyOS SDK | API26 工具链 | 已验证 | 用于构建、示例编译与组件文档 |
| JDK | 21 | 已验证 | IDE 插件与 Gradle 构建 |
| pnpm | 8.15.9 | 已验证 | 仅源码开发需要，发行包不需要 |

JetBrains Marketplace 的二进制检查与 DevEco 实机走查分别记录。提交的 ZIP 必须使用 [官方 Plugin Verifier](https://plugins.jetbrains.com/docs/intellij/verifying-plugin-compatibility.html)，在声明范围内用原版 IntelliJ 平台 SDK 检查兼容性和内部 API。当前用于复测的构建为 `IU-261.22158.277` 与 `IU-262.13037.15`。Verifier 进程退出 0 不等于通过；须检查每个构建的 `verification-verdict.txt`，并确认没有缺失的必需依赖、二进制兼容问题或内部 API 调用。IntelliJ 二进制检查不证明 DevEco 262、其它 JetBrains 产品的运行体验或 Marketplace 审核通过。

原生 Previewer 由 DevEco 的可选 `com.huawei.ohos` 插件提供。宿主未安装该插件时，QualLens 仍可加载；原生预览不可用，可打开示例源码。

## 操作系统

| 系统 | CLI | IDE 插件 | 状态 |
|---|---|---|---|
| macOS | 支持 | 支持 | 已验证（主要开发环境） |
| Linux | 已接入 | 不适用 | Ubuntu CI 配置用于源码 Node 回归；目标 Linux 上安装分发包并执行 CI 门禁仍待验 |
| Windows | 已接入 | 已接入 | 逻辑查验 62 项通过，缺实机证据；详见 [Windows 兼容矩阵](user/windows-compatibility.md) |

## HarmonyOS 与设备

| 项目 | 要求 | 状态 |
|---|---|---|
| Debug Kit 最低版本 | HarmonyOS 6.0.0（API20） | `compatibleSdkVersion` 保持 API20；两档各 19 步是历史开关中心回归，本轮业务验证须另看同包运行记录 |
| 内置 HTTP 适配器 | API23+ | API20–22 的系统 HTTP 没有禁止重定向的参数，内置适配器在发起真实请求前返回 `HTTP_REDIRECT_CONTROL_UNAVAILABLE`。内存 Mock、宿主自行登记的传输及 ArkWeb 不由该适配器发送 |
| 验证 Demo 本地 GET | API20–22 | 若设备具有 `SystemCapability.Collaboration.RemoteCommunication`，Demo 使用 RCP 访问登记的回环服务，明确禁止重定向；无此能力时显示上述降级。此例不扩大 HAR 默认网络能力 |
| 推荐验证环境 | API26 SDK、真机或模拟器 | 0.8.8 的消费调试包已用 API26 工具链实编；手机、平板、物理机与不同宿主的结果分列在[同版验收矩阵](acceptance/0.8.8.md)。[旧版 19 步运行](acceptance/0.6.0.md)仅作历史参考。 |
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

请在设置中录入 API Key，模型和 Key 在当前用户的本机设置中跨工程共用。旧版 Key 需重新录入一次。

## 鸿蒙生态版本核对台账

每次版本启动与候选冻结前复核；记录来源、核对日期、适用版本、影响入口与处理决定，区分已同步资料、已实现、已验证和暂不接入。

| 项目 | 来源 | 核对日期 | 版本 / API | 影响入口 | 处理决定 |
|---|---|---|---|---|---|
| DevEco CLI | <https://registry.npmjs.org/@deveco%2Fdeveco-cli> | 2026-12-09 | 本机 `1.3.12`；npm `latest=1.3.14-alpha`、`stable=1.3.1-stable` | 受管安装、环境检查、工具链探测 | 默认同离线包，固定 `1.3.12` 及依赖；预发布仅允许用户显式指定准确版本；命令按本机帮助探测 |
| DevEco Studio | <https://developer.huawei.com/consumer/cn/deveco-studio/> | 2026-12-02 | 261 已验证；262 已接入、缺实机走查 | 插件 `since-build=261`、`until-build=262.*`；工作台 UI | 262 按 E3 走查；不可得时标记不支持，不以逻辑测试替代 |
| HarmonyOS SDK | <https://developer.huawei.com/consumer/cn/harmonyos/> | 2026-12-02 | 构建 target API26；兼容底线 API20 | 扫描解析、示例编译、Debug Kit 运行 | E2 分别执行 API20/API26 运行回归；API26 编译不替代 API20 运行 |
| Hvigor | DevEco 工具链自带；工程 `hvigor-config.json5` | 2026-12-02 | `modelVersion` 26.0.0 | 同步、构建、质量任务与门禁 | 不手改官方锁文件；构建经 `hvigorw.js` 固定命令 |
| AppGallery 审核规则 | <https://developer.huawei.com/consumer/cn/doc/app/50104> | 2026-12-02 | 规则快照版本 `2026-11-10.2`，49 条 | 上架审核、发布素材 | 规则快照随版本复核；条目数不等于已验证检测器数 |

## 变更策略

支持范围变化时同步更新本页与[能力矩阵](acceptance/STATUS.md)；新增宿主或 API 版本必须先取得对应证据，再修改状态。历史证据不随版本自动重绑。
