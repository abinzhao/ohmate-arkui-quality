# OHMate

面向 HarmonyOS 开发者的本地质量工具，提供 DevEco IDE 工作台、ArkTS 扫描、组件文档、故障分析、Hvigor 质量门禁与应用内 Debug Kit。

本仓库保留产品源码、资源、依赖锁文件及构建所需工具。协作约束见 [AGENTS.md](./AGENTS.md)，HAR 工程约束见 [Debug Kit 基线](./packages/OHMateDebugKit/AGENTS.md)。

## 构建

需要 Node 22+、pnpm 8.15.9、DevEco 261 SDK 和官方 `devecocli` API26 工具链。Gradle Wrapper 9.1.0、Kotlin 2.2.0，编译目标 JVM 21。`DEVECO_HOME` 可指定 DevEco 安装的 `Contents` 目录；macOS 默认使用 `/Applications/DevEco-Studio.app/Contents`。

知识资料通过 `OHMATE_SKILLS_ROOT` 指定，默认使用上一级工作区的 `.trae/skills`；已核验的官方资料保存在 `packages/core/resources/official/deveco` 和 `official/best-practices`，保留来源 URL、采集时间和正文 SHA-256。知识构建依据 `holdout-exclusions.json` 隔离评测保留来源及已知重复代码片段；这不能证明模型预训练未接触公开案例。

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm build:dist
```

`pnpm build:dist` 在 `dist/ohmate-0.1.0/` 生成 DevEco 插件 ZIP、独立 HAR、无 IDE 接入 ZIP 和 SHA-256 清单。构建时核对 HAR 包身份、最低 API20、字节码标记、manifest 与内嵌文件哈希。构建与打包无需设备签名。

通过 DevEco 的本地插件安装入口选择生成的插件 ZIP，或显式运行 `pnpm install:ide`，重启宿主后生效。运行时需要本机 Node 22+ 和 ArkTS 解析工具链，可通过 `OHMATE_NODE` 与 `OHMATE_ARKTS_PARSER` 指定。模型连接为可选能力，默认只允许本机回环地址；TRAE CLI 通道默认关闭。

## 仓库维护

`pnpm check:repo` 检查 Git 跟踪范围、命令依赖与保留的本地链接；任何已跟踪但命中 `.gitignore` 的文件都会导致检查失败。

唯一持久验证工程为 `packages/OHMateDebugKit`，包含 HAR、Entry 消费者、Instrument Test 和 `validation` 中的 Core/运行时纯逻辑回归。不得另建验证工程。候选数据包与评审交付物保留在工作区仓库外；一次性日志、快照、脚本和构建产物不进入 Git。

```bash
pnpm clean --dry-run
pnpm clean
```

清理默认删除构建目录、`dist` 和仓库内误留的开发验证内容；依赖目录默认保留，`pnpm clean --dependencies` 可一并删除。清理命令不修改 Git 索引；已跟踪的遗留产物需单独取消跟踪。

构建成功只证明源码可构建。API20 运行、设备功能、UI、Heap/Profiler 仍需使用上述唯一工程在对应设备验证。

## 检测与评测

扫描覆盖渲染期 JSON/同步文件操作、高频回调同步工作、空回调以及显式 ArkWeb 文件访问配置审查。检测依赖真实 ETS AST 和 SDK 声明；这些是静态风险线索，不是实测卡顿或可利用漏洞结论。诊断入口支持启动、主线程、滑动、CPU、内存、功耗、权限和 ArkWeb 安全信号。

静态性能还包括无状态组件、已解析自定义组件的外部属性、单子项 Row、文本浮层/颜色叠层、GridItem 尺寸、不规则 Grid 索引跳转、瀑布流触底工作与预取时机，以及超过32vp的拖动距离和超过500ms的切换动画。阈值属于人工审查策略；未知组件和截断片段保持证据不足，不自动重写用户源码。

Debug Kit 提供应用进程 CPU/PSS、当前 VM 堆、窗口绘制回调观察、业务计时和 Heap 快照；系统事件包含启动、主线程/滑动卡顿、CPU高负载、功耗和资源超限。事件收到时间、事件发生时间和会话关联分别核对；模拟器不能代替真机性能事件证据。

```bash
node packages/OHMateDebugKit/validation/run.mjs
node packages/OHMateDebugKit/validation/run.mjs repair.mjs
node packages/OHMateDebugKit/validation/run.mjs evaluate.mjs /absolute/path/dataset.json - build/node/knowledge.json.gz
```

前两条执行作者自建开发回归，不计入独立指标。`evaluate.mjs` 校验数据集身份和资格，未冻结、缺少完整真值/独立复核、来源污染或未检查知识包时以退出码2阻断。通过资格后可把 `-` 替换为结果文件，计算性能风险发现率和 Crash Top1 正确率；失败、取消、拒答与缺失输出保留在冻结分母。

`repair.mjs` 同样是开发回归，不需要真实凭据。Crash 报告区分直接故障机制、Native 故障分类和上下文关联；没有会话时间线不再阻止有故障证据的直接分析，但未知机制、缺少栈、导入不完整和模型失败仍返回不完整。模型结构与证据引用通过不代表自由文本中的深层根因已经独立核实。

## DeepSeek

在设置的“模型”页点击“添加 DeepSeek”，默认地址 `https://api.deepseek.com`、模型 `deepseek-flash`，也可填写账号实际可用的模型 ID。保存并选用后，Crash 与对话使用同一服务。仅允许官方 HTTPS 根路径或 `/v1`，不接受任意远端地址或重定向；本地模型仍限数字回环。

Bridge 从进程环境 `DEEPSEEK_API_KEY` 读取凭据；macOS 未设置该变量时，读取钥匙串服务 `io.ohmate.deepseek`、账户 `default`。凭据不进入模型表单、项目文件、历史、日志或模型身份。模型调用使用45秒超时、非流式 JSON 输出及关闭 thinking，拒绝超限、截断和非法结构响应。

选用 DeepSeek 会发送脱敏的日志事实、问题、引用片段和启用的记忆/规则；脱敏不能保证清除所有业务敏感信息。扫描、确定性分析和文档检索无需模型。公开案例经过开发回归后不能继续作为独立“双80%”验收数据。
