# QualLens 0.1.0 发行说明

> 日期：2026-11-09 · 渠道：本地发行（未发布公共 npm / 插件市场）

## 1. 发行物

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

## 2. 本版本变更

- 项目名称统一为 QualLens / 质镜，全局替换旧名称。
- 新增开源社区文件、CI、SBOM、第三方许可清单、隐私与数据处理声明。
- 签名配置从受跟踪的 HarmonyOS 工程配置中移除。
- 新增 `pnpm test:all` 与敏感信息扫描。
- 修复 Crash 报告“构建身份”和“源码关联”状态文案，与测试语义一致。
- 修复 260px 设置页默认检查范围分段控件的负尺寸问题。
- 对话改为发送前模型校验，未选模型不创建失败任务；新增单条错误通知、模型直达动作、自然宽度气泡、流式跟随和上下文折叠。
- 每次 IDE 请求使用独立临时线程，避免共享 artifacts 达到上限后阻断对话。
- Debug Kit 关键交互尺寸统一到 44vp，修正模型 Provider 展示和英文错误文案。

## 3. 本版本本地验证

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

## 4. 已知限制

| 项 | 状态 |
|---|---|
| 非实现作者独立复核与真实开发曝光 | 未完成；自建冻结集不能替代官方独立评测 |
| HarmonyOS 6.0.0（API20）设备/模拟器运行 | 未完成；仅有静态矩阵 |
| 功耗读数 | 未取得可归因的 bundle 级读数 |
| FD 申请栈 | 零售机无 `libfdtrack`，保持不完整 |
| 服务卡片内容渲染 | 真机仍受系统渲染器缺陷影响 |
| 宿主 presentation 矩阵 | 当前最终包 EN/ZH 各 405/405 通过；物理输入、读屏和量化对比度仍需单独验证 |
| 模型 AI 演示 | 需要用户自备凭据；无凭据时保持规则首选 |

## 4. 相关材料

- 隐私政策：[PRIVACY.md](../../PRIVACY.md)
- 数据处理声明：[DATA-PROCESSING.md](DATA-PROCESSING.md)
- 第三方许可：[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)
- SBOM：[sbom.json](../../sbom.json)
- 模型许可：[MODEL-LICENSE.md](MODEL-LICENSE.md)
- 变更记录：[CHANGELOG.md](../../CHANGELOG.md)
