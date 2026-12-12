# 故障排查

适用于 QualLens 0.6.0。本页只做入口路由：具体判断与恢复步骤留在各产品指南，避免同一问题出现两套口径。

## 先做三步

```sh
quallens --version
quallens environment check
quallens doctor
```

`environment check` 检查 Node、DevEco CLI 与 SDK；`doctor` 显示当前与最新 DevEco CLI 版本。IDE 用户可在首页 **配置诊断环境** 看到同一结果。

拿到错误码时先执行：

```sh
quallens explain PROJECT_PATH
```

它会给出含义与下一步；完整目录见[错误码目录](errors.md)。

## 按现象定位

| 现象 | 先看 | 常见原因 |
|---|---|---|
| 工作台提示 Core 不可用或需要 Node 22+ | [IDE 插件 · 首次启动](user/ide-plugin.md) | Node 未安装或版本过低；可显式指定 `QUALLENS_NODE` |
| 提示未检测到 DevEco CLI | [IDE 插件 · 首次启动](user/ide-plugin.md)、[CLI · 故障排查](user/cli.md) | 未安装、版本过旧或路径未显式指定 |
| 扫描返回 `incomplete` | [CLI · 故障排查](user/cli.md)、[设计理念](design.md) | 缺少解析器、SDK、构建身份或范围超限；已有发现仍可查看 |
| 命令退出码为 `2` | [CLI · 公共参数](user/cli.md)、[CLI · 审批与安全](user/cli.md) | 结果不完整或副作用操作待批准，不是执行失败 |
| `--apply` 被拒绝 | [CLI · 审批与安全](user/cli.md) | 非真实 TTY、源码已变化或计划 hash 不匹配 |
| Debug Kit 数值显示 `—` | [Debug Kit · 常见问题](user/debug-kit-har.md) | 该数据未采集或当前设备不支持，不补造数值 |
| release 构建被 ReleaseGuard 阻断 | [Debug Kit · 生产构建](user/debug-kit-har.md) | 依赖、产物、行为或体积证据缺口，不能靠关闭检查绕过 |
| DSH 插件安装后看不到工具 | [DSH 插件 · 边界](user/dsh-plugin.md) | 未在 HarmonyOS 工程内、插件未加载或需新会话 |
| Windows 上路径或进程异常 | [Windows 兼容矩阵](user/windows-compatibility.md) | 代码路径已接入但缺少实机验证 |
| 上架预检结果与预期不符 | [上架审核材料](user/appgallery.md) | 材料缺失、模块被默认排除或规则需人工核验 |

## 提交问题前

请附最小复现，并按[缺陷报告模板](../.github/ISSUE_TEMPLATE/bug_report.yml)提供环境、现象、复现步骤与脱敏证据。不要粘贴凭据、设备序列号或真实用户日志；安全问题的报告方式见[安全策略](../SECURITY.md)。
