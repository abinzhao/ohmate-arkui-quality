# P5 故障日志来源

**评测对象**：故障分析链路的 Top1 根因候选。本轮全部替换为真实系统日志（非官方场景样例）。

| 用例 | 真实来源 | 内容哈希 | 期望 Top1（人工固定） | 实际 Top1 | 运行状态 |
|---|---|---|---|---|---|
| fault-js-001 | hmCommunityApp 生产运行 JS 崩溃（设备 faultlogger 拉取） | `ebd2758f…` | `JS-UNDEFINED-READ` | `JS-UNDEFINED-READ` | completed |
| fault-native-001 | QualLens DebugKit 示例 API20 模拟器实机 CppCrash（runtime-faults 现场采集） | `cecc99a1…` | `NATIVE-SIGABRT` | `NATIVE-SIGABRT` | completed |
| fault-freeze | 用户提供的 hmCommunityApp 真实 AppFreeze 日志 | `5bf64bc2…` | `FREEZE-THREAD-BLOCK` | `FREEZE-THREAD-BLOCK` | incomplete（根因需同时间采样；机制计入检出） |

## JS 崩溃（hmCommunityApp 生产日志）

- 设备：HUAWEI Pura 70 Pro+，HBN-AL80 6.1.0.135(SP8C00E120R5P5)
- 错误：`TypeError: Cannot read property code of null`
- 栈：`getAvatarOperationError` → `entry/src/main/ets/pages/utils/photoPicker.ets:21:21`
- 来源：设备 `/data/log/faultlog/faultlogger/jscrash-com.example.opensourcecommunityapp-…`，经 `hdc file recv` 原样拉取

## Native 崩溃（QualLens 示例现场采集）

- 设备：QualLensApi20Current 模拟器（API20 / emulator 6.0.0.48）
- 触发：`runtime-faults.mjs --live-device` 通过示例 FaultLab 触发原生中止，系统生成 cppcrash
- 分析：`NATIVE-SIGABRT`，completed

## AppFreeze（hmCommunityApp 真实日志）

- 事件 `THREAD_BLOCK_6S`，目标帧 `#00 pc 00000000000a4bdc /system/lib/ld-musl-aarch64.so.1`
- 工具识别 `FREEZE-THREAD-BLOCK`；单份日志无法确认根因，运行 `incomplete`，但机制计入检出（见 [P5](P5.md)）

逐例运行原件在 `build/independent-review/current/runs/`，输入清单 `manifests/real-project-fault-logs.json` 与 `manifests/hmCommunityApp-appfreeze.json` 记录文件哈希。
