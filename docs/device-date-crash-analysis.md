# 手机日期 Crash 与拒答分析

结论：开发实验中，非法日期调用 `toISOString()` 触发未捕获 `RangeError` 并终止应用。手机日志只报告通用 `range error`，当前机制规则要求 `Invalid time value`，因此保守拒答。该例在冻结的九例开发统计中保留为失败，Top 1 为 8/9，不修改真值或分母。

## 故障信息与证据

设备：HUAWEI Pura 70 Pro+，HarmonyOS `7.0.0.111`，API26。进程为 `io.ohmate.debug.demo`，debug `1.0.0` / `1000000`。时间为 `2026-10-31 23:53:12.427`。日志存在 Fingerprint、PID/UID 和页面历史；未执行 SourceMap 反解或系统库符号反解。

| 层级 | 根因 | 依据 |
| --- | --- | --- |
| 一级 | JSError | 系统上报未捕获 ArkTS 异常并结束进程 |
| 二级 | RangeError | `Reason:RangeError`、`Error name:RangeError` |
| 三级 | 时间值非法，日志自动匹配未完成 | 源码实验为 `new Date('not-a-date').toISOString()`；实际 `Error message:range error` 不等于知识来源的 `Invalid time value` |

原始应用栈有三帧，完整列出：

```text
at crashInvalidTime entry (entry/src/main/ets/utils/FaultCases.ets:64:67) ← 非法日期格式化实验
at triggerLabCrash entry (entry/src/main/ets/utils/FaultCases.ets:96:29) ← 实验ID分发
at anonymous entry (entry/src/main/ets/DemoSession.ets:244:30) ← 确认并落盘后的独立事件
```

调用方向：确认操作 → 会话 flush → 定时事件 → `triggerLabCrash` → `crashInvalidTime` → 日期格式化 → Ark Runtime 抛出并传播 RangeError → 系统终止进程。HybridStack 含 Runtime、Timer、UV 和 NAPI 传播帧；库名只说明传播路径，不证明系统缺陷。超出上述三条应用帧的系统帧保留在原始日志中。

## 根因与改进边界

在同源码身份的受控实验中，直接原因是非法日期转 ISO，业务责任在演示应用故障入口。真实业务应在格式化前检查 `Number.isFinite(date.getTime())`，并在外部输入边界处理格式化异常。该实验保留故障调用用于测试，不把它改成正常路径。

分析器不能将所有 `RangeError: range error` 自动归为日期问题。改进需额外取得与原始栈位置一致的源码调用证据或匹配系统库符号，并为其它 RangeError 添加反例；不能依据实验函数名或事前标签补造结论。本轮未放宽规则或用标签提示模型。

## 补充说明

Error code 未提供；源码位置来自 raw stack，与本轮签名 Demo 源码核对，未声称执行了 SourceMap 反解。对该受控实验的触发原因可信度为 HIGH；对于只有通用消息和缺源码的外部日志，日期责任判断为 LOW，应保留多个 RangeError 原因候选。当前自动匹配缺少来源认可的消息/调用语义证据，拒答正确保留这一局限。

原始证据：`build/kit-ui-verification/1793461576416-fault-lab/date-faultlog.txt`、`date-before.json`、`date-fault.json`；机器分析：`build/device-fault-analysis/1793462305633/date-analysis.json`。
