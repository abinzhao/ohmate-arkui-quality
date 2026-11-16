# 07 HiLog

## 导入与日志级别

```ts
import { hilog } from '@kit.PerformanceAnalysisKit';
```

HiLog 首批接口从 API 7 起支持，提供 `debug`、`info`、`warn`、`error`、`fatal` 与 `isLoggable(domain, tag, level)`。

| 级别 | 值 | 原文用途 |
| --- | --- | --- |
| `DEBUG` | 3 | 详细调试流程；正式发布版本默认不打印 |
| `INFO` | 4 | 关键业务节点和可预料的非正常情况 |
| `WARN` | 5 | 可自动恢复或简单操作可恢复的严重非预期情况 |
| `ERROR` | 6 | 影响功能、恢复代价较高的错误 |
| `FATAL` | 7 | 即将崩溃且不可恢复的致命异常 |

`domain` 取值范围为 `0x0000` 到 `0xFFFF`；`tag` 最多 31 字节，原文不建议使用中文。

## 格式化与隐私

日志方法签名均为 `(domain: number, tag: string, format: string, ...args: any[]): void`。

- 格式为 `%{[private flag]}specifier`。
- 未写隐私标识时默认 `{private}`，输出为 `<private>`；仅确有必要时使用 `{public}` 明文。
- `%d/%i` 支持 `number`/`bigint`，`%s` 支持 `string`、`undefined`、`boolean`、`null`，`%o/%O` 支持对象、`undefined`、`null`；对象格式从 API 20 起支持。

## 级别与输出管理

- `setMinLogLevel(level)`：API 15 起。设置进程最低输出级别；低于全局级别不生效，debug 应用中不生效。
- `setLogLevel(level, prefer)`：API 21 起。`UNSET_LOGLEVEL` 清除设置，`PREFER_CLOSE_LOG` 取新设置和系统设置中较严格值，`PREFER_OPEN_LOG` 取较宽松值；debug 应用中不生效。
- API 26.0.0 新增 `OutputType`、`setOutputType`、`setOutputTypeByDomainID`、`getOutputType`、`getOutputDir`、`getLogFile`、`flush`、`clean`。输出可为控制台、私有沙箱、公有沙箱及其组合。

`clean()` 会删除全部沙箱 HiLog 文件；调用前必须确认其清理影响。`getLogFile(latestSeconds)` 在参数小于 0 时返回空列表。
