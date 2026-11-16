# 17 错误码、废弃接口与术语

## 已停止维护的接口

以下接口只用于识别存量代码和迁移边界，不能作为新实现方案：

- `@ohos.bytrace`：性能打点。
- `@ohos.hiAppEvent`：应用打点。
- `@ohos.faultLogger`：故障日志获取。

新代码按各主题切片使用明确的 `@kit.PerformanceAnalysisKit` 导入和替代 API。

## 高优先级错误码

| 范围 | 错误码 | 处理方向 |
| --- | --- | --- |
| FaultLogger | `10600001` | Hiview 服务未启动或异常；不得假定日志可用 |
| HiAppEvent | `11100001` | 打点已禁用，检查 `configure({ disable: false })` |
| HiAppEvent | `11101001` 至 `11101007` | 修正 domain/name/参数名称、数量、字符串或数组长度 |
| HiAppEvent | `11102001` 至 `11102005` | 修正 Watcher 名称、过滤领域、row/size/timeOut |
| HiAppEvent | `11103001` | 修正存储配额格式 |
| HiAppEvent | `11104001` | `setSize`/`setRow` 参数无效 |
| HiAppEvent | `11105001` | Processor 配置名称/格式/长度无效 |
| HiDebug | `11400101` | serviceId 对应系统服务不存在 |
| HiDebug | `11400102` 至 `11400302` | trace 已开启、未开启、目录/配额/资源或存储限制；按原文停止、等待配额或清理 |
| HiCollie | `29800001` 至 `29800006` | 线程、远程调用、timer 名称/超时、进程上下文或 timer 容量错误 |
| jsLeakWatcher | `10801001` 至 `10801003` | 检查 enable 参数、监控对象配置和回调数组结构 |
| HiRetrieval | `36000001` | 调用其他 API 前先 `init()` |
| HiRetrieval | `36000002` | 多实例应用不支持 `init()` |

## 常用术语

- `PSS`：按共享进程分摊后的实际物理内存。
- `RSS`：常驻物理内存。
- `VSS`：进程虚拟地址空间大小。
- `minidump`：崩溃现场的微型转储文件。
- `AppFreeze`：用户操作无响应、应用卡死。
- `log` / `nolog`：分别表示记录或不记录系统日志的系统版本。

错误码的完整原因、限制和处置以所属主题切片为准。不得把“建议重试”扩展为无上限自动重试，也不得绕过配额、权限或设备限制。
