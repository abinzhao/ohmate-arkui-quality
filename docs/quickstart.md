# QualLens 10 分钟评审快速路径

本文给评审者一条不依赖设备的最短验证路径。需要 DevEco Studio、API20 设备或真实模型的步骤单独标注。

## 1. 环境

- Node.js 22.18+（源码脚本使用 Node 原生 TypeScript 类型剥离）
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

从 [AtomGit 发行页](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases) 获取已公开版本并核对 SHA-256。以下以候选 0.8.5-rc.2 为例；自行构建时使用 `dist/quallens-0.8.5-rc.2/` 中的同名文件：

```sh
npm install --global --ignore-scripts ./quallens-cli-0.8.5-rc.2.tgz
quallens --version
quallens doctor --project "/path/to/harmony-project"
quallens project --project "/path/to/harmony-project"
quallens scan --project "/path/to/harmony-project" --file "<工程内 ArkTS 文件的相对路径>" --archive
quallens report list --project "/path/to/harmony-project"
```

`doctor` 先确认工具路径，`project` 确认打开的是包含 `build-profile.json5` 的应用工程根以及正确的产品和 API。Node 低于 22 时先切换 Node；缺 DevEco CLI 时按提示安装；找得到 CLI 但没有 SDK 时补齐 DevEco Studio/SDK 后重跑。完整静态检查不需要连接设备，也不需要选择 AI 模型。

首次扫描选一个源码文件，便于确认结果和位置。`scan` 和 `ci` 的工程报告保留扫描实际得到的所有发现和位置；模型工具的摘要有独立上限。整工程门禁可用 `quallens ci --project "/path/to/harmony-project" --output - --report-format junit`，退出码 `1` 表示门禁失败，`2` 表示达到扫描上限或证据不完整。

在 IDE 打开同一工程，在 QualLens 首页点「检查代码」，从发现详情预览并确认 `safe-local` 修复，查看复验结果。需要对比前后报告时，用同一产品和扫描范围再归档一次：

```sh
quallens scan --project "/path/to/harmony-project" --file "<第一次扫描的同一个 ArkTS 文件>" --archive
quallens report compare "<本次运行ID>" --project "/path/to/harmony-project"
```

未找到完整可比报告时，比较会说明原因。没有 DevEco 时可以先执行 `quallens docs search "ArkUI 状态管理"`；`scan` 会返回缺少解析器或 SDK 的不完整结果。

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
- 本版验证范围见 [0.8.5-rc.2 候选验收](acceptance/0.8.5-rc.2.md)；系统选择器保存和 CLI 导入的历史模拟器验证见 [0.8.2-rc.2 记录](acceptance/0.8.2-rc.2.md)。
- 完整设备走查和故障采集需要真实运行环境；`runtime-faults.mjs --live-device --output <唯一工程内空目录>` 只采开发者触发的真实日志，不计独立准确率。
- 可归因功耗读数、FD 申请栈、服务卡片系统渲染。

这些项目不能由本快速路径替代；详见[验收报告](internals/acceptance-report.md)和[发行说明](legal/RELEASE-NOTES.md)。
