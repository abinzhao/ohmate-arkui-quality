## 0.2.4（2026-11-20）

> 渠道：AtomGit Release。本版为发布一致性与证据闭环迭代，不新增能力类别。

### 1. 发行物

发行目录 `dist/quallens-0.2.4/`；哈希以 `SHA256SUMS` 为准。

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.2.4.zip` | DevEco Studio 插件 |
| `quallens-cli-0.2.4.tgz` | `quallens` 命令 |
| `quallens-debug-kit-0.2.4.har` | Debug byteCodeHar（最低 API20） |
| `quallens-dsh-plugin-0.2.4.tgz` | DeepSeek Harness 插件 |

### 2. 变更要点

- 新增 `pnpm release:check` / `pnpm release:receipt`：版本事实源、四件套产物、发行回执、P4 证据与能力矩阵统一校验；`release:atomgit --apply` 打标签前强制执行。
- 发行回执升级为 `quallens.distribution-source/2`，覆盖四件套并绑定当前产品源码身份；CI 发行身份检查同步四件套。
- 设备证据链与只读 MCP、功能验证、折叠态设计证据纳入版本；不新增能力类别。

### 3. 验证

`pnpm check`、`pnpm test:all`（46/46）、portable（33 通过/13 跳过）、唯一工程与 hmCommunityApp 示例编译、宿主功能与 EN/ZH 各 405/405 布局矩阵、流式 4/4、API26/API20 各 17/17、独立评测双 80/90 与 `pnpm release:check` 均通过。物理输入、读屏、量化对比度、Windows、DevEco 262+ 与部分现场证据仍保留在能力矩阵。

## 0.2.3（2026-11-18）

> 渠道：AtomGit Release。相对 0.2.2 强化检查/故障定位精度、跨文件治理与发行链路，默认产物扩展为四件套。

### 1. 发行物

发行目录 `dist/quallens-0.2.3/`；哈希以 `SHA256SUMS` 为准。

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.2.3.zip` | DevEco Studio 插件 |
| `quallens-cli-0.2.3.tgz` | `quallens` 命令 |
| `quallens-debug-kit-0.2.3.har` | Debug byteCodeHar（最低 API20） |
| `quallens-dsh-plugin-0.2.3.tgz` | DeepSeek Harness 插件 |

### 2. 变更要点

- 检查：静态发现按规则严重度分层；门禁新增 `high+medium` 策略（`ci --gate`）；问题详情展示规则依据与适用版本，并可离线查看技能原文。
- 故障：崩溃位置卡、候选证据完整度、错误码定位链、Freeze 等待链、显式 SourceMap 还原、缺口动作与技能复核。
- 治理：新增跨文件 `ARCH-APPSTORAGE-SPREAD` 候选规则。
- 发行：`build:dist` 默认产出四件套并纳入校验清单；新增 `release:atomgit`（标签、构建、上传一体，支持本机令牌文件）。
- 文档：README 移除已知限制段；用户指南与发行说明同步四件套。

### 3. 验证

`pnpm check`、46 入口全量 Node/ETS、Kotlin 单测与原生组件/修复/Bridge 校验、DSH 工具调用、模拟器 19 项面板走查、四件套 `SHA256SUMS` 校验均通过。物理 IDE/模拟器/CLI/DSH 走查记录见对应验收输出；未执行 API20 重跑与独立人工复核。

## 0.2.2（2026-11-17）

> 渠道：AtomGit Release。相对 0.2.1 为验收证据与宿主体验收口，不改变产品能力边界。

### 1. 发行物

发行目录 `dist/quallens-0.2.2/`；哈希以 `SHA256SUMS` 为准。

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.2.2.zip` | DevEco Studio 插件 |
| `quallens-cli-0.2.2.tgz` | `quallens` 命令 |
| `quallens-debug-kit-0.2.2.har` | Debug byteCodeHar（最低 API20） |
| `quallens-dsh-plugin-0.2.2.tgz` | DeepSeek Harness 插件 |

### 2. 变更要点

- CLI：`scan` 文本输出按发现渲染（`文件:行:列 · 规则`）；发现项新增 `line`/`column`；帮助按工作流分组并支持 `help <command>`；新增 `explain <错误码>` 与 `docs/errors.md`。
- IDE：编辑器/项目视图动作与 `⌘⌥⇧E`（其它平台 `Ctrl+Alt+Shift+E`）检查当前文件；首页新增「入门三步」引导；插件声明兼容 DevEco 262。
- 质量：Kotlin 单测（13 项）、`check:i18n` 双语文案校验、覆盖率 JSON 容错解析、设计审阅 HTML 深色模式、CI 增加 macOS 无 SDK 作业。
- 验收：能力矩阵、P4 证据、独立评测与发行回执全部按当前源码重出；API26/API20 开关中心各 17 步通过（崩溃子步骤因夹具时序跳过，边界记录于 `P4.json`）；`acceptance:gate` 退出 0。

### 3. 已知限制

- 独立评测签名仍是仓库确定性哈希，人员身份与语义真值需外部背书。
- DevEco 262 已声明兼容，实机验证待补；Windows、读屏、功耗归因、FD 申请栈与服务卡片 V1 真机渲染仍待外部条件。

# QualLens 发行说明

## 0.2.1（2026-11-16）

> 渠道：AtomGit Release（未发布公共 npm / 插件市场）。0.2.0 与 0.1.0 的记录保留在本文件末尾。

### 1. 发行物

发行目录 `dist/quallens-0.2.1/` 包含三类产品与校验清单；DSH 插件为独立可选产物，位于 `dist/dsh/`。

| 文件 | 用途 | 字节数 |
|---|---|---|
| `quallens-deveco-plugin-0.2.1.zip` | DevEco Studio 插件 | 31,042,583 |
| `quallens-cli-0.2.1.tgz` | `quallens` 命令 | 29,473,343 |
| `quallens-debug-kit-0.2.1.har` | Debug byteCodeHar（最低 API20） | 700,697 |
| `quallens-dsh-plugin-0.2.1.tgz` | DeepSeek Harness 插件（可选，`dist/dsh/`） | 27,665,769 |
| `SHA256SUMS`、`checksums.json` | 版本与哈希校验 | — |

SHA-256：

- 插件 ZIP `50185e2eeaa152c3cd46e904240a8b03d6eb9e45b6dc0c16db4bafb563c898d3`
- Debug HAR `f024eda7e1380bd7ec0eeeef935b543a82d3d9f04d155827c043623d9032137d`
- CLI TGZ `6b29fe3b68cbf3ec6e12e38dbda6dd149bf069bd9de7d7e9844060e0945fe014`
- DSH TGZ `5dbc7d2d62934e68e36e15263b0b24123e519904b5aa8a7190cc86a24a34c467`

在发行目录执行：

```sh
shasum -a 256 -c SHA256SUMS
```

### 2. 本版本变更

- 报告阅读路径：`quallens.report-timeline/1` 把一次运行投影为「扫描范围 → 规则检查 → 发现 → 证据 → 缺口」，IDE 结果页、DSH 卡片与侧栏共享同一投影。
- 流式渲染节流：IDE 回答按渲染耗时自适应刷新；DSH 面板结果通知按上次重绘耗时合并。
- 增量与整改：`scan --cache` 文件级复用、`scan --batch` 稳定游标补扫、`quallens.fix-verification/1` 整改回执。
- 检查范围：默认排除测试与夹具代码，新增 `arkts-contract` 维度。
- 文档体系：产品级 README、文档索引、故障排查、FAQ、术语表、兼容性矩阵、路线图、选型说明与事实快照；内部文档迁入 `docs/internals/`。
- 版本身份：根包、8 个子包、Debug Kit、DevEco 插件清单、`CORE_VERSION`、SBOM 与运行时标记统一到 0.2.1。

### 3. 本版本本地验证

| 命令 | 结果 |
|---|---|
| `pnpm check` | 通过：8 个包 / 263 份源码导入图、2,189 个跟踪文件、1,778 个文件敏感信息扫描、SBOM 24 个组件、事实快照一致 |
| `pnpm test:all` | 43 个入口全部通过 |
| `pnpm build:node` | 成功，重建 Bridge/Core/CLI 资源与 Debug Kit HAR |
| `pnpm build:dist` | 成功，产出 `dist/quallens-0.2.1/` |
| `pnpm build:dsh` | 成功，产出 `dist/dsh/quallens-dsh-plugin-0.2.1.tgz` |
| `shasum -a 256 -c SHA256SUMS` | 四个产物均 OK |
| `pnpm test:host --live-host --presentation` | EN 405/405、ZH 405/405 通过，宿主截图重采为 0.2.1 |

本版未执行设备、live 模型与 `pnpm check:evidence:strict`。验收矩阵已重绑到 0.2.1 源码与产物身份（基线 `7a30663`，源码身份 `c0d66a9a…`，840 份文件）：逻辑回归与宿主功能/布局证据按当前包重跑并标记为已验证；设备、P2 消融与独立评测证据保持历史或未验证，不随版本自动升级。

### 4. 已知限制

| 项 | 状态 |
|---|---|
| 非实现作者独立复核与真实开发曝光 | 未完成；自建冻结集不能替代官方独立评测 |
| HarmonyOS 6.0.0（API20）设备/模拟器运行 | 已完成：6.0.0.48 模拟器开关中心 17 步通过（[P4](../acceptance/P4.md)） |
| 功耗读数 | 未取得可归因的 bundle 级读数 |
| FD 申请栈 | 零售机无 `libfdtrack`，保持不完整 |
| 服务卡片内容渲染 | 真机仍受系统渲染器缺陷影响 |
| 设备与 P2 消融证据 | 仍绑定 0.2.0 运行时，未随 0.2.1 重跑；矩阵中显示为历史或未验证 |
| 模型 AI 演示 | 需要用户自备凭据；无凭据时保持规则首选 |

### 5. 相关材料

- 隐私政策：[PRIVACY.md](../../PRIVACY.md)
- 数据处理声明：[DATA-PROCESSING.md](DATA-PROCESSING.md)
- 第三方许可：[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)
- SBOM：[sbom.json](../../sbom.json)
- 模型许可：[MODEL-LICENSE.md](MODEL-LICENSE.md)
- 变更记录：[CHANGELOG.md](../../CHANGELOG.md)

## 0.2.0（2026-11-13）

> 渠道：本地发行（未发布公共 npm / 插件市场）。上一版 0.1.0 的记录保留在本文件末尾。

### 1. 发行物

发行目录 `dist/quallens-0.2.0/` 包含三类产品与校验清单；DSH 插件为独立可选产物，位于 `dist/dsh/`。2026-11-16 以提交 `0ee9347` 重建，体积与哈希以本节为准。

| 文件 | 用途 | 字节数 |
|---|---|---|
| `quallens-deveco-plugin-0.2.0.zip` | DevEco Studio 插件 | 31,047,066 |
| `quallens-cli-0.2.0.tgz` | `quallens` 命令 | 29,477,331 |
| `quallens-debug-kit-0.2.0.har` | Debug byteCodeHar（最低 API20） | 705,036 |
| `quallens-dsh-plugin-0.2.0.tgz` | DeepSeek Harness 插件（可选，`dist/dsh/`） | 27,665,770 |
| `SHA256SUMS`、`checksums.json` | 版本与哈希校验 | — |

SHA-256：

- 插件 ZIP `f3a44d1450afd8a813c0c40b68522071db61382f4b542a19aa3db9318c896722`
- Debug HAR `a6cab95d74d2fb781d68e558c24e018cc68ae84c4a9a1c31064faf422ba39b4e`
- CLI TGZ `5d390efafab4eef2947e9b252ba29a70fb0767d1038fed642d54805f452f6b0e`
- DSH TGZ `811b66cd9ababa198026087722c08ef34914448aed108c582aac021e7da72bb9`

在发行目录执行：

```sh
shasum -a 256 -c SHA256SUMS
```

### 2. 本版本变更

版本身份统一到 0.2.0：根 `package.json`、7 个子包、Debug Kit HAR 与示例工程 `oh-package.json5`、`AppScope/app.json5`、`adapters/deveco/build.gradle.kts`、`META-INF/plugin.xml`、`CORE_VERSION`、插件侧 `coreVersion`/manifest/plan 版本校验、`scripts/restore.mjs` 与 `sbom.json` 同步更新；`CHANGELOG.md` 把 0.1.0 之后的 7 批增量合并为 0.2.0 章节。

功能增量摘要（细节见 `CHANGELOG.md` 0.2.0 章节）：

- 全项目走查与真机验证修复：设备信息 GiB 展示、设计核验面板、24 小时制时间、CLI 文本报告按 Finding 渲染、真机验证不再硬编码模拟器。
- Windows 兼容、CLI 检测与设置页优化：nvm/fnm/Volta/asdf/Scoop 发现、`PATHEXT` 解析、进程树关闭、设置页宽度与滚动稳定性。
- DevEco CLI 最新版检测与一键安装：在线解析 `latest`、首页提示条、`quality.devecoCheck`/`quality.devecoCompat`、崩溃栈定位与录屏证据。
- 上架审核精准度与设备海报：`AG-INFO-02:image-spec`、视觉复核候选、提审备注草稿、`device.capture`、设备宣传海报 v2。
- AI 运行时技能、知识检索与稳定性：并行工具锁修复、模型流上限、懒加载知识索引、15 个运行时技能与评测集、对话持久化与图片输入。
- HarmonyOS Skill 能力融合：`arkts-contract` 维度与规则来源元数据。
- 设计审阅、对话式 UI 设计、发布素材与运行时设计证据：设计与素材任务收敛、受管产物通道、视觉黄金回归。

### 3. 本版本本地验证

| 命令 | 结果 |
|---|---|
| `pnpm check` | 通过：7 个包 / 220 份源码导入图、2,086 个跟踪文件、1,675 个文件敏感信息扫描、SBOM 22 个组件 |
| `pnpm test` | 17/17 通过 |
| `pnpm build:node` | 成功，重建 Bridge/Core/CLI 资源与 Debug Kit HAR |
| `pnpm build:dist` | 成功，产出 `dist/quallens-0.2.0/` |
| `pnpm build:dsh` | 成功，产出 `dist/dsh/quallens-dsh-plugin-0.2.0.tgz` |
| `shasum -a 256 -c SHA256SUMS` | 三个产物均 OK |
| `pnpm test:host --live-host --presentation` | EN 405/405、ZH 405/405 通过；宿主记录绑定插件 ZIP `f3a44d14…` |

宿主功能与布局矩阵已于 2026-11-16 按当前包重跑；设备、live 模型与 `pnpm check:evidence:strict` 仍未执行。0.1.0 的宿主与布局证据绑定旧包，不能用于 0.2.0。

### 4. 已知限制

| 项 | 状态 |
|---|---|
| 非实现作者独立复核与真实开发曝光 | 未完成；自建冻结集不能替代官方独立评测 |
| HarmonyOS 6.0.0（API20）设备/模拟器运行 | 未完成；仅有静态矩阵 |
| 功耗读数 | 未取得可归因的 bundle 级读数 |
| FD 申请栈 | 零售机无 `libfdtrack`，保持不完整 |
| 服务卡片内容渲染 | 真机仍受系统渲染器缺陷影响 |
| 宿主 presentation 矩阵 | 当前包 EN/ZH 各 405/405 通过；物理输入、读屏与量化对比度仍需单独验证 |
| 模型 AI 演示 | 需要用户自备凭据；无凭据时保持规则首选 |

### 5. 相关材料

- 隐私政策：[PRIVACY.md](../../PRIVACY.md)
- 数据处理声明：[DATA-PROCESSING.md](DATA-PROCESSING.md)
- 第三方许可：[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)
- SBOM：[sbom.json](../../sbom.json)
- 模型许可：[MODEL-LICENSE.md](MODEL-LICENSE.md)
- 变更记录：[CHANGELOG.md](../../CHANGELOG.md)

## 0.1.0（2026-11-09）

> 日期：2026-11-09 · 渠道：本地发行（未发布公共 npm / 插件市场）

#### 1. 发行物

最终发行目录包含三类产品：

| 文件 | 用途 |
|---|---|
| `quallens-deveco-plugin-0.1.0.zip` | DevEco Studio 插件 |
| `quallens-cli-0.1.0.tgz` | `quallens` 命令 |
| `quallens-debug-kit-0.1.0.har` | Debug byteCodeHar |
| `SHA256SUMS`、`checksums.json` | 版本与哈希校验 |

在发行目录执行：

```sh
shasum -a 256 -c SHA256SUMS
```

#### 2. 本版本变更

- 项目名称统一为 QualLens / 质镜，全局替换旧名称。
- 新增开源社区文件、CI、SBOM、第三方许可清单、隐私与数据处理声明。
- 签名配置从受跟踪的 HarmonyOS 工程配置中移除。
- 新增 `pnpm test:all` 与敏感信息扫描。
- 修复 Crash 报告“构建身份”和“源码关联”状态文案，与测试语义一致。
- 修复 260px 设置页默认检查范围分段控件的负尺寸问题。
- 对话改为发送前模型校验，未选模型不创建失败任务；新增单条错误通知、模型直达动作、自然宽度气泡、流式跟随和上下文折叠。
- 每次 IDE 请求使用独立临时线程，避免共享 artifacts 达到上限后阻断对话。
- Debug Kit 关键交互尺寸统一到 44vp，修正模型 Provider 展示和英文错误文案。

#### 3. 本版本本地验证

| 命令 | 结果 |
|---|---|
| `pnpm check` | 通过（含大型验证夹具、本地链接、敏感信息与开源材料检查） |
| `pnpm test` | 17/17 通过 |
| `pnpm test:all` | 24 个纯 Node 入口全部通过 |
| `pnpm test:ide compileKotlin` | BUILD SUCCESSFUL |
| `pnpm benchmark:runtime` | 5 项冒烟基准通过预算 |
| `pnpm test:host --live-host --appgallery --ui-refinement` | 当前最终包 EN 宿主功能、对话无模型前置校验、ACK、历史和审核关键路径通过 |
| `pnpm test:host --live-host --presentation` | 当前最终包 EN/ZH 各 405/405 通过；260px/150% 设置·记忆页学习摘要裁切已修复 |
| `pnpm benchmark:large --count 5000` | 5,949 ms，峰值 RSS 362 MB，返回 `incomplete` 且有界截断 |
| `pnpm soak:large --iterations 5` | 5 次扫描通过，RSS 270–272 MB，增长约 -0.4% |
| `pnpm check:evidence:strict` | 当前最终包的 host tools、stream、protocol 和 presentation 均已按当前包重跑，host 证据 verified |

当前最终包：ZIP `16723cf3dd506a0af82a1660daf4f504483b3ae6787da16d75954d11c5a89bbe`、HAR `edbab10a83b446fe622d380baf84a6c1b7857ac4d85eb204cf743bfb337db94f`、CLI `84748155d2755cec416d5df079103547d63a811f49b93e9b9183062b4bc50ebd`。

这些结果只覆盖本机、本提交和对应命令；宿主 presentation 仅证明布局/可见性矩阵，不代表物理输入、读屏、设备、API20 或官方独立验收通过。

#### 4. 已知限制

| 项 | 状态 |
|---|---|
| 非实现作者独立复核与真实开发曝光 | 未完成；自建冻结集不能替代官方独立评测 |
| HarmonyOS 6.0.0（API20）设备/模拟器运行 | 未完成；仅有静态矩阵 |
| 功耗读数 | 未取得可归因的 bundle 级读数 |
| FD 申请栈 | 零售机无 `libfdtrack`，保持不完整 |
| 服务卡片内容渲染 | 真机仍受系统渲染器缺陷影响 |
| 宿主 presentation 矩阵 | 当前最终包 EN/ZH 各 405/405 通过；物理输入、读屏和量化对比度仍需单独验证 |
| 模型 AI 演示 | 需要用户自备凭据；无凭据时保持规则首选 |

#### 5. 相关材料

- 隐私政策：[PRIVACY.md](../../PRIVACY.md)
- 数据处理声明：[DATA-PROCESSING.md](DATA-PROCESSING.md)
- 第三方许可：[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)
- SBOM：[sbom.json](../../sbom.json)
- 模型许可：[MODEL-LICENSE.md](MODEL-LICENSE.md)
- 变更记录：[CHANGELOG.md](../../CHANGELOG.md)
