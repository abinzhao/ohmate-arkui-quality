# 12 HiChecker 检测模式

## 导入与规则

```ts
import { hichecker } from '@kit.PerformanceAnalysisKit';
```

HiChecker 用于开发阶段检查易被忽略的问题。首批接口从 API 8 起支持；线程级规则只在当前线程生效。检测结果可按告警规则记录日志或触发应用退出。

| 规则 | 值/起始版本 | 含义 |
| --- | --- | --- |
| `RULE_CAUTION_PRINT_LOG` | `1ULL << 63` | 记录告警日志 |
| `RULE_CAUTION_TRIGGER_CRASH` | `1ULL << 62` | 告警时让应用退出 |
| `RULE_THREAD_CHECK_SLOW_PROCESS` | `1ULL` | 检查耗时函数调用 |
| `RULE_THREAD_CHECK_NETWORK_USAGE` | `1ULL << 1`，API 26.0.0 | 检查线程网络耗时调用 |
| `RULE_CHECK_ABILITY_CONNECTION_LEAK` | `1ULL << 33` | 检查 Ability 连接泄漏 |
| `RULE_CHECK_ARKUI_PERFORMANCE` | `1ULL << 34` | 检查 ArkUI 性能 |

## API

- `addCheckRule(rule: bigint)`：增加一项或多项规则，可按位或组合；参数错误为 `401`。
- `removeCheckRule(rule: bigint)`：移除规则；参数错误为 `401`。
- `containsCheckRule(rule: bigint): boolean`：判断规则是否已添加；参数错误为 `401`。
- `getRule(): bigint`：返回当前线程、进程及告警规则集合。

`addRule`、`removeRule`、`contains` 从 API 8 支持、API 9 废弃；新增实现使用对应 `*CheckRule` 接口。

## 使用限制

- 原文定义的检测动作只有记录日志和触发应用退出；不得将其描述为自动修复或通用诊断框架。
- 检测到问题时的 Native 回栈只支持关键触发点，暂不支持 JS 回栈。
- 能力涉及 Ability 资源泄漏时，具体生命周期与连接释放由 `harmonyos-ability-kit-stage` 承接；ArkUI 性能根因由 `harmonyos-ui-dev-debug-tuning` 承接。
