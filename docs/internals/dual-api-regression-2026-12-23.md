# QualLens 双 API 设备与全量回归记录 · 2026-12-23

验证工作树以 `master@82ed81d` 为基线，工程配置版本为 `0.8.2-rc.1`。产品源码 SHA-256：`98b5dea073da12b3fd6d147c5ccc9a08d5293ece2d9008adb2b559d835d59868`。开发验证使用 Node 22.22.0、pnpm 8.15.9、DevEco CLI 1.3.14-alpha 和 ETS SDK 26。同一份产品源码分别用于原 Demo 和本次测试模块；额外逐文件比较了签名副本内 HAR、Demo 和测试模块的 99 个源码及资源文件。

## 设备验收

原 Demo 调试 HAP SHA-256 为 `a6b2c40f52ccd393a1f4a6a7a28963a812a7a7b7137a7183688152c87db354b4`，两端均读取到构建 ID `ql-build-f5d2d0a2-93c3-4f09-8451-c4009bec2770`。传输失败回退专项使用同一份独立的 `entry_test` 调试签名 HAP，SHA-256 为 `2d972228880814c386b322591addcec16d614b4572210f16a1257985bb4a6492`。

| 场景 | API20：QualLensApi20Current | API26：QualLensApi26Verify |
|---|---|---|
| 安装与启动 | 通过，系统属性核对为 API20 | 通过，系统属性核对为 API26 |
| HTTP 真实请求、HTTP Mock | 真实请求 `network · 200`，宿主 Mock `mock · 200`；HAR 来源一致 | 同左 |
| Web Mock、单次规则耗尽后回源 | 真实正文 → Mock 独有值 → 再次请求恢复真实正文 | 同左 |
| 关闭回退，真实 GET 连接断开 | 保留 `HTTP_RCP_1007900052`，来源 `network`，规则 0 次 | 保留 `HTTP_2300052`，来源 `network`，规则 0 次 |
| 开启回退，真实 GET 连接断开 | 保留同一底层错误，来源 `fallback`，规则 1 次，Mock 返回 209 和 `QL_DEVICE_FALLBACK` | 同左，保留 API26 自身的底层错误 |
| 同进程重建调试运行时、冷启动 | 重建只消费待重启队列；结束应用再启动，进程换代，只在此时消费待启动队列；重启值保留 | 同左 |
| 系统另存与 CLI 回读 | 使用系统选择器保存到 Download；问题 ZIP 校验通过，CLI 匹配原件哈希、构建 ID、会话 ID 和 9 个附件 | 同左 |

两台设备各执行 1 次探测、1 次关闭回退和 1 次开启回退。每次由回环夹具先收下真实 GET，经独立请求确认到达，再断开原连接且不写响应。在确认到达与断开之间注册精确匹配刚测得错误的规则，避免请求发出前被普通 Mock 命中。两端 Hypium 回退专项共 **4/4**；分别断言保留原始错误、响应与次数，并将 HAR 的记录 ID、来源、原始错误和规则 ID 与运行时记录对账。夹具六次连接均有「到达 → 确认 → 断开」证据。API26 的原有设备套件另通过 **3/3**。

原 Demo 的页面和另存记录见本地 `build/local-dual-api-debug-20261223/`。系统另存 ZIP 使用 `unzip -t` 和清单内的 SHA-256 校验；`quallens analyze --no-model` 成功导入原件，因样本无关联 Crash，诊断预期返回 `INCOMPLETE`（退出 2）。这只计入系统保存与 CLI 回读验收。

## 本地全量回归

| 命令 | 退出码 | 实际结果 |
|---|---:|---|
| `pnpm test:all` | 0 | 60/60 入口通过，0 个 SDK 入口跳过。TAP 共 1,066 项：1,058 通过、0 失败、8 条件跳过。资产入口 11/11，由实际 Chrome 栅格化本地测试素材，保留 Chrome 自身沙箱。 |
| `pnpm check`、`git diff --check` | 0 / 0 | 类型、依赖边界、仓库、凭据、开源材料、事实快照、错误码、双语、技能及 diff 检查通过。 |
| DevEco ArkTS 检查引擎（两份测试文件） | 0 | 0 错误，141 条依赖源码警告，两份目标测试文件无诊断。CLI 包装层先输出同一诊断结果，再因外层隔离报 `spawn EPERM`（退出 1）；在隔离下直接调用同一引擎复核。 |
| `node --check`（断连夹具） | 0 | 语法通过。六次实际设备请求均验证了夹具行为。 |

八项条件跳过：真实 DeepSeek 回合；真实编译映射、模拟器 Trace 和分发 CLI 深度分析三项；分发 CLI 工程身份、真实工程治理操作和原生报告字节回验三项；CodeScanner C++ 集成一项。它们不计为通过。完整 TAP、60 个入口耗时和逐项跳过名称见本地 `test-all.log` 与 `full-suite-summary.json`；回归前后产品源码身份相同。Kotlin 24/24 与宿主包构建结果沿用[此前同产品源码的补验记录](quallens-followup-2026-12-23.md)，本轮没有重复运行。

## 复跑与原始证据

1. 从仓库根运行 `node packages/QualLensDebugKit/validation/device-fallback-server.mjs`。夹具只监听 `127.0.0.1:18767`，不访问外部服务。
2. 对已核对系统 API 的指定设备执行 `hdc -t <目标> rport tcp:18767 tcp:18767`。使用 `hvigorw --no-daemon --mode module -p product=default -p buildMode=debug -p module=entry@ohosTest assembleHap` 生成并安装同一调试签名测试 HAP，设备上应已有同签名 Demo。
3. 执行 `hdc -t <目标> shell aa test -b io.quallens.quality.validation -m entry_test -s unittest OpenHarmonyTestRunner -s class QualLensRealTransportFallback -s timeout 20000 -w 55`。预期每设备 2 通过、0 失败、0 错误、0 跳过。夹具套件只在显式选中时注册。

本地原件位于 `build/local-device-fallback-20261223/`：`device-evidence.json` 保存六轮交叉断言，`fixture.jsonl` 保存实际到达和断连事件，`api20-instrument.log`、`api26-instrument.log` 是设备运行器原始汇总，`api20-hilog.log`、`api26-hilog.log` 仅提取测试标记，`source-match.json` 绑定测试输入；`SHA256SUMS` 供复核原件。验证结束时两台模拟器与夹具均已停止，18767 端口与 HDC 映射均无残留。

## 验收边界

本记录是当前开发源码上的回归证据。未验证物理真机、自然系统故障完整分诊、隔离原生宿主的剩余交互、独立盲评或正式 REL-01；此前的宿主、性能和发布门禁详情见 [本地工程补验](quallens-followup-2026-12-23.md)。候选版本号、四件套和发布回执仍需确认和冻结，未提交、推送或发布。
