# 通用回归与 API26 SDK 回归

AtomGit 的默认作业和 GitHub 的 Linux/macOS 通用作业执行 `scripts/ci-verify.mjs --portable`；GitHub 的独立 Linux SDK 作业执行 `--require-sdk`。通用作业明确列出未执行的 SDK 入口。完整作业一旦启用，缺 SDK、API 不匹配、解析器不支持 ETS 或缺少声明都会失败，不能降级为通用作业。

## 开通 AtomGit Actions

1. 先确认已取得代码化流水线准入。[官方快速开始](https://docs.atomgit.com/docs/help/home/org_project/pipeline/quick-start/)目前列明需申请内测名额；仓库没有流水线入口时，请通过AtomGit客服申请或确认。
2. 在仓库“流水线 / Actions”页查看推送后的 `QualLens CI`。本流程使用官方默认Ubuntu Runner、`checkout` 与 `setup-node`，不要求自托管Runner或SDK下载配置。
3. AtomGit 默认作业独立验证通用能力。另有已配真实 API26 SDK 的 Runner 时，可在该 Runner 执行本页的严格 SDK 命令。
4. GitHub 的独立 SDK 作业由变量 `DEVECO_CI_SDK_SHA256` 启用。从华为[命令行工具下载入口](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-commandline-get)取得 Linux Command Line Tools 26.0.0+ ZIP 和 SHA-256，归档须包含 API26 ETS SDK 和解析器。同时配置 `DEVECO_CI_SDK_URL`；带授权参数的地址用密钥。未启用时 SDK 作业显示跳过，启用但缺 URL、下载失败或摘要不符时作业失败。
5. 在流水线中核对实际 commit、产品源码摘要、作业和各自的报告。`0.8.9-rc.1` 的通用线应执行 41 个入口，另 20 个 SDK 入口由完整线执行；完整线共 61 个入口，基础回归应执行全部 SDK 用例。每版以[实际入口清单](../scripts/test-entries.mjs)为准。回执单列入口内部的条件性跳过。

Runner及工作流规则见[平台总览](https://docs.atomgit.com/docs/help/home/org_project/pipeline/overview/)与[自托管Runner文档](https://docs.atomgit.com/docs/help/home/org_project/pipeline/runner-management/using-self-hosted-runners/)。平台准入和实际运行未确认前，不能声称远端已经绿灯。

## 必过项与证据

- Node主版本必须为22；完整SDK验证使用API26。
- `scripts/ci-verify.mjs` 在安装依赖后先执行 `pnpm build:ci-node`（`scripts/build.mjs --js-only`）生成 Bridge/CLI/Hvigor JS 与知识包，不构建 Debug Kit HAR；缺少 DevEco CLI 的 CI Runner 因此也能运行协议与套件回归。
- 两条分线均要求已执行检查零失败。入口按名称对账，遗漏、重复或错跳时不出通过回执。
- 每次执行单独保存到 `.ci/evidence/<分线>-*/`。成功回执 `result.json` 绑定实际 commit、源码摘要、SDK 元数据摘要，并登记基础回归跳过项、完整套件跳过入口及日志中的条件性子测试。通用回执的 SDK 验证字段为 `not-run`。
- [DISTRIBUTION.json](acceptance/DISTRIBUTION.json)记录实际构建的四件套、源码及打包指纹。CI 核对产品源码摘要、版本和四件套记录；正式发行校验还核对包含随包文档的打包指纹。复核已发布产物时，以对应标签的回执和发行附件为准。
- SDK仅安装在忽略的 `.ci/sdk`，不进入Git或产品发行物。
- 独立准确率、设备与API20证据仍走单独验收，不能由CI绿色替代。

## 本机预检

```sh
node scripts/ci-verify.mjs --portable
DEVECO_SDK_HOME=/Applications/DevEco-Studio.app/Contents/sdk node scripts/ci-verify.mjs --require-sdk
```

本机预检能验证相同的严格命令链，但不能替代远端成功记录。
