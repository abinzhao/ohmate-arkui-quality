# SDK 可选的 CI

AtomGit 使用 `.gitcode/workflows/ci.yml`，GitHub 镜像使用 `.github/workflows/ci.yml`。两者执行同一 `scripts/ci-verify.mjs`：有API26 SDK时执行完整验证，无SDK时执行portable验证并明确记录SDK用例为SKIP/未验证。SDK缺失不阻断其余检查，也不把未执行用例记为通过。

## 开通 AtomGit Actions

1. 先确认已取得代码化流水线准入。[官方快速开始](https://docs.atomgit.com/docs/help/home/org_project/pipeline/quick-start/)目前列明需申请内测名额；仓库没有流水线入口时，请通过AtomGit客服申请或确认。
2. 在仓库“流水线 / Actions”页查看推送后的 `QualLens CI`。本流程使用官方默认Ubuntu Runner、`checkout` 与 `setup-node`，不要求自托管Runner或SDK下载配置。
3. 默认直接运行portable检查。有真实API26 SDK的运行环境可设置 `DEVECO_SDK_HOME` 并执行共享验证脚本；SDK缺失不会阻断CI。
4. GitHub镜像保留可选SDK下载步骤：从华为[命令行工具下载入口](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-commandline-get)取得Linux Command Line Tools 26.0.0+ ZIP及SHA-256，归档须包含API26的OpenHarmony/HMS ETS SDK和ETS解析器。在Actions设置中配置 `DEVECO_CI_SDK_URL`、`DEVECO_CI_SDK_SHA256`；含授权参数的地址必须用密钥，SHA-256使用变量。不配置时走portable。
5. 推送master或在流水线页手动运行，确认实际运行commit与最终状态。有SDK时检查17/17和完整SDK入口；无SDK时应看到16通过、1跳过，以及31入口通过、13个SDK入口跳过。后者不是完整SDK验收。

Runner及工作流规则见[平台总览](https://docs.atomgit.com/docs/help/home/org_project/pipeline/overview/)与[自托管Runner文档](https://docs.atomgit.com/docs/help/home/org_project/pipeline/runner-management/using-self-hosted-runners/)。平台准入和实际运行未确认前，不能声称远端已经绿灯。

## 必过项与证据

- Node主版本必须为22；完整SDK验证使用API26。
- 未配置SDK时不安装SDK，直接执行portable检查。配置了SDK但归档损坏或SHA不匹配时仍失败，不能把错误校验伪装成SDK缺失。
- 有SDK时基础必须17通过、0失败、0跳过，完整入口均执行；无SDK时执行portable检查并准确报告跳过项。两种模式均要求已执行检查0失败。
- `.ci/evidence/result.json`绑定实际commit、源码hash、SDK元数据和测试日志；真实模型/Trace等条件性测试仍不计为通过。
- [DISTRIBUTION.json](acceptance/DISTRIBUTION.json)绑定本机实际重建发行产物的源码、版本与包hash，源码变化而未重建会阻断CI。该回执不声称云端重建或下载验真发行包。
- SDK仅安装在忽略的 `.ci/sdk`，不进入Git或产品发行物。
- 独立准确率、设备与API20证据仍走单独验收，不能由CI绿色替代。

## 本机预检

```sh
DEVECO_SDK_HOME=/Applications/DevEco-Studio.app/Contents/sdk node scripts/ci-verify.mjs
```

本机预检能验证相同的严格命令链，但不能替代远端成功记录。
