# 贡献指南

QualLens（质镜）面向 HarmonyOS ArkUI 开发质量场景。提交前请先阅读本文件、根目录 [AGENTS.md](AGENTS.md) 和目标模块的 `AGENTS.md`。

## 开发环境

- Node.js 22.18+（仓库提供 `.nvmrc` / `.node-version`；源码脚本使用 Node 原生 TypeScript 类型剥离）
- pnpm 8.15.9
- 源码构建与宿主验证需要 DevEco Studio 261 SDK、JVM 21 和 HarmonyOS API26 工具链
- 设备、签名、模拟器镜像和模型凭据由贡献者自行准备

## 本地验证

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm run test <受影响的入口.mjs>
```

- `pnpm check`：类型检查、依赖边界、仓库链接和敏感信息扫描。
- 以 Git 差异为依据选择对应专项及直接消费者；界面改动只走查受影响页面、状态和宿主。未改动的能力不纳入本轮回归，也不记为本轮实测通过。
- `pnpm test` 是基础集合，`pnpm test:all` 是完整 Node/ETS 集合；都不是每次改动的默认验收。明确需要完整校验且无 SDK 时用 `pnpm run test:all --portable`，按输出记录跳过项。正式 CI 和发行门禁见[发布规则](docs/internals/release-policy.md)。
- `pnpm test:host`、`pnpm test:host-stream`、`pnpm test:device` 和 `pnpm test:live` 需要额外环境，不属于默认 CI 范围。

设备、宿主和真实模型验证必须绑定当前源码或发行包身份；不能把历史截图、旧包证据或构造数据写成当前通过。

## 开发与验证收尾

- 遵守 [中间产物零遗留规则](AGENTS.md#强制收尾中间产物零遗留)：记录本次产物归属，成功、失败或取消后停止自产进程、恢复临时配置并删除无用产物。忽略文件不等于清理完成。
- 先预览清单；有效交付物、验收证据和恢复材料不得当作冗余删除。保留发行物时使用：

```sh
pnpm clean --dry-run --keep-dist
```

- `pnpm clean` 只处理已知构建目录与可再生缓存，不按后缀或忽略状态删除未跟踪的规则、文档、测试、脚本或 `.quallens` 报告；这些材料由创建者核对后逐项清理。目标身份或保护状态变化会报 `CLEAN_TARGET_CHANGED`，需要重新盘点。
- 提交说明列明已清理类别、保留理由和未完成项；历史产物先确认具体清单，不能直接全量清理。源码、持久回归测试、正式文档、用户配置、依赖和锁文件保持完整。

## 发布

从已核验的源码构建四件套并生成发行回执。提交冻结源码、发行说明和验收记录后，再核对发布资格：

```sh
pnpm build:dist
pnpm release:receipt
pnpm release:readiness
pnpm release:all --prepare
pnpm release:all --apply         # 只执行匹配准备回执的 AtomGit 与公开包分发
```

`release:atomgit --apply` 和 `publish:dist --apply` 均只接收已准备的冻结产物，不在执行阶段重建。前者默认继续公开包分发，单独重试使用后者；分发目标为 `npm`（`@quallens/cli`、`@quallens/dsh-plugin`）、`ohpm`（Debug Kit HAR）、`ide`（DevEco/IntelliJ 插件市场）和 `dsh-index`（DSH 市场索引）。GitHub/Gitee Release 及附件需按[发布规则](docs/internals/release-policy.md)用同一提交和同一批字节单独核对。

平台前置：npm 账号需拥有 `@quallens` 作用域并已登录；ohpm 需配置中心仓发布凭据；IDE 插件市场需 `QUALLENS_IDE_MARKET_TOKEN`，且首个版本必须先在市场手动创建，再把数字 ID 设为 `QUALLENS_IDE_PLUGIN_ID`。发布脚本不会把令牌写入仓库或发行产物。

本机可在仓库根创建 `.constant` 并填写上述凭据；该文件已被 Git 忽略，同名环境变量优先。完整变量清单见 `pnpm publish:dist --help`、`pnpm release:atomgit --help` 与 AGENTS.md。

平台发布在 `dist/quallens-<version>/publish-receipt.json` 写入回执。IDE 已上传但公开列表尚不可见时记为待生效。DSH 正式包在公开 npm 仓可见且完整性与冻结 TGZ 一致时，才会将冻结索引写入 `docs/dsh-market-index.json`（DSH「发现」页的索引源）；如果仍待审批，生效后可用 `--targets dsh-index` 补做核对。确认索引写入后再提交该文件，候选版不更新正式索引。

## 提交要求

1. 每个提交只做一件可解释的事，提交信息说明“为什么改”而不是只列文件。
2. 不提交凭据、证书、私钥、设备序列号、真实用户日志、`.env` 或本机绝对路径。
3. 修改共享契约时沿实际调用链核对 CLI、IDE、DSH、Bridge、Hvigor、Agent、Skill、记忆和验证代码，在 PR 中勾选受影响的直接消费者。
4. 新增规则时附正例、反例、适用版本和证据不足场景。
5. 修改 UI 时说明受影响的宽度、字号、主题和验证方式；编译通过不等于 UI 通过。
6. 不删除测试、不放宽断言、不关闭检查来制造通过。

规则复现最少记录：规则 ID、合成的正例和反例、预期与实际的文件及行列、产品与 SDK API、扫描范围、命令及退出码。环境不齐时保留缺证结果；新增告警和位置准确率分别验收。

平台未渲染表单时，提单正文依次填写：版本／入口与能力／环境和设备／实际与预期／最小复现／脱敏回执。模型或记忆异常还须说明模型开关及 Skill 或规则 ID（如适用）。

例如，共用规则同时改变 CLI 输出、DSH 卡片和 IDE 定位时，在 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 勾选三端，并分别填写回执：CLI 的规则与行列、DSH 对同一报告的展示、IDE 的跳转结果。没有宿主或设备就填「未验」及原因，不拿 CLI 结果代替。

报告问题使用已有的[缺陷表单](.github/ISSUE_TEMPLATE/bug_report.yml)，提出改进使用[建议表单](.github/ISSUE_TEMPLATE/feature_request.yml)。是否提交由贡献者决定，只摘录脱敏、可复现的内容，不上传本机原始见证。

本地交接单文件扫描时，可在工程根运行 `quallens scan --file 'entry/src/main/ets/pages/Index.ets' --archive --report-format markdown --output .quallens/review.md`，替换成实际文件；工程扫描省略 `--file`，多产品工程加原 `--product`。输出必须使用新文件名。只摘录末尾「本地整改草稿」交接，不发送整份报告。接手人按草稿复跑后填入新 runId 和实际退出码，对照范围指纹、规则、位置及缺口；标为「待补」的参数先向报告持有人确认。

## 提交签名

本项目采用 Developer Certificate of Origin（DCO）式签名。提交信息末尾请添加：

```text
Signed-off-by: Your Name <your-email@example.com>
```

表示你有权提交该贡献并同意按仓库 [LICENSE](LICENSE) 分发。

## 文档

- 面向用户的安装与操作：`docs/user/`
- 架构与模块边界：`docs/architecture.md`
- 设计理念与取舍：`docs/design.md`
- 评审快速路径：`docs/quickstart.md`
- 第三方许可与再分发边界：`THIRD_PARTY_NOTICES.md`

## 行为规范

参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。
