# QualLens 10 分钟评审快速路径

本文给评审者一条不依赖设备的最短验证路径。需要 DevEco Studio、API20 设备或真实模型的步骤单独标注。

## 1. 环境

- Node.js 22+
- pnpm 8.15.9
- 可选：DevEco Studio 261 SDK、JVM 21、HarmonyOS API26 工具链

```sh
node -v
pnpm -v
```

## 2. 安装与静态检查

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
```

`pnpm check` 会执行类型检查、依赖边界、仓库链接和敏感信息扫描。成功只代表源码级检查通过，不代表宿主或设备功能通过。

## 3. 纯 Node 回归

```sh
pnpm test
pnpm test:all
```

- `pnpm test`：默认基础回归。
- `pnpm test:all`：完整 Node 回归，覆盖规则、协议、知识、CLI、治理、深分析和 Debug Kit 模型。ETS/SDK 集成入口需要真实 DevEco 工具链；不需要设备或真实模型。
- `pnpm run test:all --list`：输出当前完整入口清单，避免固定数量随新增用例过期。
- `pnpm run test:all --portable`：无 SDK 的 CI 路径，明确输出 SDK 集成入口的 `SKIP`；已执行通过不代表集成入口通过。
- `pnpm run test regression.mjs --portable`：无 SDK 的基础算法回归；实际渲染/高频回调检测保留在默认 `pnpm test` 中。

如果只想跑一个入口：

```sh
pnpm run test regression.mjs
pnpm run test contracts.mjs
pnpm run test repair.mjs
```

## 4. CLI 快速体验

如果已有发行目录 `dist/quallens-0.2.1/`：

```sh
npm install --global --ignore-scripts ./dist/quallens-0.2.1/quallens-cli-0.2.1.tgz
quallens --version
quallens docs search "ArkUI 状态管理"
```

扫描真实工程需要 DevEco CLI 和 SDK：

```sh
quallens environment check --project "/path/to/harmony-project"
quallens scan --project "/path/to/harmony-project"
quallens diagnose --project "/path/to/harmony-project"
```

没有 DevEco 时，`docs search` 和部分纯 Node 分析仍可用；`scan` 会返回缺少解析器/SDK 的不完整结果，不会伪造发现。

## 5. 组件文档

在工作台“组件/方法文档”或 Hvigor 任务中生成。输出包括：

- `components.html`
- `components.md`
- `components.json`
- `site/` 多页静态站
- 示例编译状态：`passed / failed / unverified / unsupported`

示例编译需要 DevEco 261 + API26 工具链。

## 6. Debug Kit 示例

示例工程位于 `packages/QualLensDebugKit`。需要 DevEco Studio 261、API26 设备和本机签名：

```sh
# 在 packages/QualLensDebugKit 下执行
devecocli build --modules debugkit entry --build-mode debug
devecocli run --device "<device>" --skip-build
```

在示例应用首页打开调试面板，依次检查：

1. 环境切换：本机服务 / 断网验证。
2. `hot` 开关立即生效。
3. `next-launch` 开关重启应用后生效。
4. Mock 成功、空、错误、超时。
5. 日志暂停/恢复/导出。
6. 性能图、请求抓包、问题包导出。
7. 恢复默认。

设备脚本：

```sh
node packages/QualLensDebugKit/validation/device-switch.mjs \
  --live-device --output <已存在目录> --hap <签名 HAP> --skip-crash
```

## 7. 评审时需要区分的边界

| 能力 | 无 DevEco | 有 DevEco | 有设备 |
|---|---|---|---|
| 类型/边界/仓库检查 | 可验证 | 可验证 | 可验证 |
| 纯 Node 回归 | 可验证 | 可验证 | 可验证 |
| CLI 资料检索 | 可验证（需发行 CLI） | 可验证 | 可验证 |
| 静态扫描 | 不完整 | 可验证 | 可验证 |
| 组件文档/示例编译 | 不可验证 | 可验证 | 可验证 |
| IDE 工作台 | 不可验证 | 可验证 | 可验证 |
| Debug Kit 开关中心 | 不可验证 | 可构建 | 可验证 |
| API20 运行 | 不可验证 | 取决于 SDK | 需 API20 设备/模拟器 |

## 8. 已知未完成项

- 非实现作者独立复核与真实开发曝光。
- HarmonyOS 6.0.0（API20）设备/模拟器运行。
- 完整设备走查和故障采集需要真实运行环境；`runtime-faults.mjs --live-device --output <唯一工程内空目录>` 只采开发者触发的真实日志，不计独立准确率。
- 可归因功耗读数、FD 申请栈、服务卡片系统渲染。

这些项目不能由本快速路径替代；详见[验收报告](internals/acceptance-report.md)和[发行说明](legal/RELEASE-NOTES.md)。
