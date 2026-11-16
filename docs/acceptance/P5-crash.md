# P5 故障日志来源

**评测对象**：故障分析链路的 Top1 根因候选。

| 用例 | 日志 | 内容哈希 | 期望 Top1 | 实际 Top1 | 运行状态 |
|---|---|---|---|---|---|
| fault-js-001 | 官方 HarmonyOS JS Crash 场景日志 | 见 suite | `JS-UNDEFINED-READ` | `JS-UNDEFINED-READ` | completed |
| fault-native-001 | 官方 HarmonyOS CppCrash 场景日志 | 见 suite | `NATIVE-NULL-ADDRESS` | `NATIVE-NULL-ADDRESS` | completed |
| fault-freeze | 用户提供的 hmCommunityApp 真实 AppFreeze 日志 | `5bf64bc22e550a085faecc7c022e5557014d637535fc105ae11b280463bf13f1` | `FREEZE-THREAD-BLOCK` | `FREEZE-THREAD-BLOCK` | incomplete（根因需同时间采样，见 P5） |

JS Crash 与 Native Crash 日志来自公开的 HarmonyOS 崩溃场景样例（真实日志格式），由复核者确认 Top1 机制命中。AppFreeze 日志为用户提供的真实工程日志，工具识别出主线程阻塞机制，但因单份冻结日志无法确认根因，运行如实标记 incomplete，评测器不计入“检出”分子。

逐例运行原件保存在 `build/independent-review/p5-v7/runs/`，输入清单 `manifests/official-harmony-fault-logs.json` 与 `manifests/hmCommunityApp-appfreeze.json` 记录文件哈希。
