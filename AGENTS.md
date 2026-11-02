# OHMate 开发协作基线

## 工程身份与结构

- 本仓库是 OHMate IDE 产品的 Git Monorepo，根目录不是 HarmonyOS APP/HAR 工程，不创建伪工程标记。
- 插件 ID 为 `io.ohmate.arkui.quality`，版本由根 `package.json` 和 Gradle 配置共同核对。
- `adapters/deveco` 是 Kotlin 原生 IntelliJ 插件，编译依赖真实 DevEco 261 SDK，不分发平台 JAR；编译目标 JVM21。
- `packages/contracts` 定义 schema、任务状态、文本范围和输入身份。
- `packages/core` 提供确定性分析，不反向依赖 adapter、Bridge、Hvigor 或运行时，不直接修改用户源码。
- `packages/core-bridge` 提供本地 Node stdio 协议和受限 Agent 编排；stdout 仅协议，stderr 限量脱敏。
- `packages/hvigor-plugin` 提供质量任务、构建门禁、缓存、生产排除、接入与恢复。
- `packages/OHMateDebugKit` 是 target API26、compatible API20 的单 HAR 工程，仅包含 `debugkit` 模块，无 Entry、消费 Demo 或设备测试目标。具体约束见 [HAR 基线](./packages/OHMateDebugKit/AGENTS.md)。
- 产品官方知识输入位于 `packages/core/resources/official/deveco`；来源 URL 与正文哈希必须保持可校验。

## 产品行为约束

- 任务状态仅为 queued/running/completed/incomplete/failed/cancelled，Bridge 连接状态独立；取消终态不得被迟到结果覆盖。
- UI、Inspection 和读写锁内不等待外部分析；Inspection 只消费有效缓存，缺解析器或证据必须表示不完整。
- Factory 只装配，WorkbenchController 编排服务，Panel 展示；报告投影在后台生成，回 EDT 核对任务、输入身份与世代。
- 工作台历史与草稿保留；新任务不清空或隐式取消服务历史。结果正文单一滚动，输入区固定；800逻辑px及以下历史收为抽屉，二级页使用统一返回。
- 设置提供模型/工具/记忆/规则/关于五个 Tab。模型最多16组数字回环配置，表单确认后即时持久化，取消或保存失败不改变配置；开关即时保存。
- 修复只允许 safe-local，预览无副作用；执行前重核原文与版本，原生可撤销事务管理整次修改，Undo/Redo 后复查。
- 工程接入先预览；质量检查与 Kit 独立，`kitModules` 未传保留现状、空数组仅移除 Kit。只修改受管理片段，保留用户正文与冲突。
- 接入不静默保存已有 Document；后台完成磁盘核验和日志落盘，EDT 只核对身份与原文。应用完成不代表依赖同步或构建通过。
- 当前 Studio Node 调用 `pm-cli.js install --all` 与 `hvigorw.js --sync` 进行依赖同步，构建与同步共用任务取消边界。
- Kit 发行物为最低 API20 的 byteCodeHar，metadata.debug=true；选中模块全部消费产品的 target/compatible API 必须>=20，不自动提高工程 API。
- Hvigor 在内存中设置 runtimeOnly 和 BuildProfile，release/生产产品排除 Kit；不得手工回写官方锁文件或伪造设备证据。
- ReleaseGuard 在标准 HAP/HSP 打包后、签名前核对有效依赖图、资源与反汇编；行为/体积证据必须绑定 contentHash、policyIdentity 和原件 hash，缺失时阻断。
- Core 资源嵌入发行 JAR。BundledCore 校验 manifest/hash 后释放到宿主缓存，修复损坏文件并拒绝符号链接；JAR 内外使用同一资源身份。
- Node、SDK 与模型由本机提供。Node 需要22+；ArkTS 解析器来自当前工具链，版本与元数据 hash 进入缓存身份，不随插件分发。
- 默认模型只允许 loopback，禁止远端重定向；TRAE CLI 通道默认关闭，认证由 CLI 管理，凭证不进入设置和日志。
- Agent 每 Bridge 同时一个，最多10轮/180秒/100000字符上下文、12条历史；模型不能执行 Shell、写源码、安装或改变权限，伪造引用和重复/超限工具调用必须拒绝。
- Crash 导入仅数据，不执行或落地解压附件；旧格式保持2MiB日志/8MiB ZIP，Kit保持16MiB ZIP/8MiB附件/32MiB解压/32项。会话、构建、bundle 与时间身份一致后才关联。
- 用户工程报告位于 `.ohmate/runs`，最多100份有效报告，损坏记录排除；历史不恢复为当前 Inspection 或门禁缓存。
- 组件文档和示例依赖真实源码与 SDK；未知/不支持内容明确标记，HTML 离线且动态文本转义，预览由用户显式触发。

## 构建与验证

- Node22+、pnpm8.15.9、Gradle Wrapper9.1.0、Kotlin2.2.0；宿主目录来自 `DEVECO_HOME` 或本机发现。
- `pnpm check` 执行产品类型检查、依赖边界及 Git 跟踪范围检查；`pnpm build:dist` 构建并打包插件、HAR 与接入包。
- `scripts/build-knowledge.mjs` 读取 `OHMATE_SKILLS_ROOT`（默认上级工作区 `.trae/skills`）及产品官方资源，跳过依赖和符号链接、内容去重，压缩包24MiB/解压100MiB上限。
- `scripts/build-kit.mjs` 在系统临时目录复制产品 HAR 源码，用官方 CLI 构建；成功和失败均回收副本，缓存核对源码/工具/插件身份及 HAR hash。
- `scripts/package-dist.mjs` 校验实际文件、manifest、内嵌资源与包身份，拒绝缺失、过期或多余内容。
- 修改前读取最近 AGENTS、Git 状态与相关 Diff，保护既有产品改动。修改后按影响范围验证，不以删除测试或降低断言制造通过。
- 功能与设备验证在仓库外的消费工程中执行；最低宿主/API20运行、UI、Heap/Profiler及独立指标不能由类型检查和构建结果代替。

## Git 与清理边界

- Git 仅保留产品源码、产品资源、许可证、依赖锁文件、必要构建工具及最小 README/AGENTS。
- 测试源码、fixture、消费 Demo、验收资料、计划文档、日志、HAR/HAP/HSP/ZIP 和临时脚本不进入 Git；在仓库外完成验证后删除。
- `.gitignore` 仅允许11个产品构建/维护脚本；`pnpm check:repo` 必须拒绝 Git 中仍跟踪的被忽略文件，不能仅依赖忽略规则。
- `pnpm clean` 默认删除构建目录、dist 和误留的开发验证内容，保留依赖；`--dependencies` 可删除依赖。不得跟随符号链接或遍历用户消费工程。
- 清理不授权提交、推送、合并、安装或发布；这些动作需要对应的明确授权。
- AGENTS 仅保存当前有效契约，不累计验收流水账、个人路径、凭证、设备标识或未经验证的结论。
