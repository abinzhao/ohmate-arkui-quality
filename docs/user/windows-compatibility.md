# Windows 兼容矩阵

> 当前开发机是 macOS，仓库没有 Windows 主机或 CI runner。下表把“代码路径已接入”和“Windows 实机验证”分开记录；没有实机证据的能力不能对外宣称已验收。

0.2.6 执行了 Windows 逻辑查验：`pnpm test toolchain.mjs`、`pnpm test environment.mjs`、`pnpm test test-run.mjs` 共 62 项通过。跨平台测试实际覆盖 Windows 路径解析、`PATHEXT`、`node.exe` 布局及 Windows Node ZIP 提取；Windows 的 `taskkill`、安装、设备和图形界面仍只有代码审阅。

## 目录

- [运行环境](#运行环境)
- [功能矩阵](#功能矩阵)
- [验证命令](#验证命令)
- [已知缺口](#已知缺口)

## 运行环境

- Node.js 22+（`node.exe`）。
- DevEco Studio 安装目录优先读取 `DEVECO_HOME`，否则尝试 `%ProgramFiles%\Huawei\DevEco Studio`、`%LOCALAPPDATA%\Huawei\DevEco Studio` 等常见位置。
- DevEco CLI 优先读取 `QUALLENS_DEVECO_CLI` / 设置中的显式路径，其次读取 `PATH`（含 `PATHEXT` 的 `.cmd/.exe`）、npm 全局目录、Volta/Scoop/fnm 目录和登录 shell 的 PATH。
- SDK 优先读取 `DEVECO_SDK_HOME`，否则使用 `DEVECO_HOME\sdk`。

## 功能矩阵

| 功能 | Windows 代码路径 | 当前证据 | 仍需验证 |
|---|---|---|---|
| IDE 插件启动与安装 | `scripts/install-ide.mjs` 使用 `%APPDATA%` 插件目录和 PowerShell `Expand-Archive`；Swing/JBUI 本身跨平台 | macOS `pnpm build:ide` 通过；Windows 分支静态检查 | Windows DevEco 启动、插件加载、缓存目录 |
| DevEco CLI 自动检测 | `packages/toolchain/src/discovery/resolver.ts`：`PATHEXT`、`.cmd` 解析到 `cli.js`、`node.exe`、Windows Studio 路径、nvm/Volta/Scoop/fnm | 单元测试覆盖 PATHEXT/Studio 路径；本机 macOS 通过 nvm 误报场景已验证 | Windows PATH、`devecocli.cmd`、版本探测 |
| 受管 Node/CLI 安装 | `node-release.json` 增加 `win32-x64/arm64`；`archive.ts` 增加 ZIP32 解压；`environment.ts` 使用 `node/node.exe`；catalog 增加 win32 平台 | ZIP 解压单测通过；catalog 平台列表已更新 | Windows 在线/离线安装、哈希、激活与回滚 |
| 进程执行与取消 | `process/runner.ts` 在 Windows 使用 `taskkill /pid <pid> /T /F`，保留 `windowsHide`、`PATHEXT`、`ComSpec`、`USERPROFILE` 等环境 | macOS 进程组测试通过；Windows 分支通过 TypeScript 检查 | Windows 子进程树、超时、取消、孤儿进程 |
| CLI 构建/设备/日志/文档/崩溃 | `ToolchainResolver` + `ProcessRunner` + `hdc.exe`/`node.exe` 路径 | 现有 CLI 全量测试在 macOS 通过 | Windows 真机/模拟器、日志和崩溃采集 |
| Hvigor 插件 | `packages/hvigor-plugin/src/process.ts` 将 `devecocli.cmd` 解析到 `cli.js`；`stopProcessTree` 使用 `taskkill`；`release-guard` 支持 Windows Studio 路径和 `ark_disasm.exe` | 插件 TypeScript/全量测试通过 | Windows Hvigor 构建、示例编译、release guard |
| Debug Kit HAR 构建 | `scripts/build-kit.mjs` 在 Windows 通过 `shell` 调用 `devecocli`；`scripts/gradle.mjs` 使用 `gradlew.bat` 和 `jbr` | macOS 构建通过；Windows 分支静态检查 | Windows DevEco/Hvigor 构建 HAR |
| Debug Kit 验证脚本 | `validation/cli-path.mjs` 解析 `.cmd`；`device*.mjs` 使用 `hdc.exe`；不再依赖 `/bin/sh` | 脚本语法和 macOS 运行通过 | Windows 设备/模拟器 UI 验证 |
| 重型分析 | `heavy.ts` 支持 `windows/rawheap_translator.exe`、`python.exe`、LLVM `.exe`，用复制目录替代符号链接 | TypeScript 检查通过 | Windows heap/rawheap/native 分析 |
| 资源栅格化 | `assets/raster.ts` 已支持 Edge/Chrome 无头与 ImageMagick；`assets.mjs` 增加 Windows 浏览器路径 | 代码路径存在 | Windows 字体、透明背景、PNG 尺寸 |
| 模型凭据 | `providers/credentials.ts` 支持 Windows Credential Manager（PowerShell `PasswordVault`），环境变量始终可用 | 代码路径新增，TypeScript 检查 | Windows 凭据读取/缺失错误 |
| 分发打包脚本 | `scripts/package-dist.mjs` 使用内置 ZIP 读写；Node tar 读取使用 PATH 中的 `tar`；离线包增加 `quallens.cmd`/`setup.cmd` | macOS `pnpm package:dist` 与 agent ZIP 生成通过 | Windows 打包、离线包解压、`tar.exe` 可用性 |

## 验证命令

在 Windows 主机上至少执行：

```powershell
pnpm check
pnpm test:all
pnpm build:ide
pnpm test:host --live-host
pnpm test:device -- --live-device --output <existing-dir>
```

其中 `test:device` 需要已安装的验证 HAP、`DEVECO_HOME`/`DEVECO_SDK_HOME` 和一台设备或模拟器。没有这些输入时，只能报告“代码路径已接入”，不能报告“Windows 已验收”。

## 已知缺口

1. 没有 Windows CI runner，因此上述“仍需验证”列全部是待补证据。
2. Windows 真机上的 `hdc`、模拟器、日志和崩溃路径需要实际设备验证；静态检查不能替代。
3. `package-dist.mjs` 的 tar 读取依赖系统 `tar.exe`；若目标 Windows 版本没有该命令，需要补内置 tar 读取实现。
4. `host-tools.mjs`、`host-stream.mjs`、`distribution.mjs` 等宿主验收脚本仍以 macOS/Unix 路径为主；它们是开发验收工具，不属于 IDE/CLI/Hvigor/Debug Kit 的运行时链路。
