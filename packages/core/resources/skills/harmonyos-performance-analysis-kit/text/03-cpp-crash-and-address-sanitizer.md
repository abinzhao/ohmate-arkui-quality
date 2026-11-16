# 03 Cpp Crash 与地址越界

## Cpp Crash

Native 代码未处理 POSIX 崩溃信号时会产生 Cpp Crash 日志。日志用于还原 Native 调用栈、信号、寄存器、Maps、线程及可能的 ArkTS/JS 混合调用关系。

- 应优先从应用自身动态库帧开始分析，再结合信号、崩溃线程和调用栈判断。
- x86 模拟器不支持采集 JS 混合栈，且没有提交者线程栈字段；不能与真机日志等同。
- 与 `APP_CRASH` 事件和故障日志关联的字段、订阅和配置由 `hiAppEvent` 切片维护。

## 地址越界与 Sanitizer

文档将地址越界检测作为故障检测能力，覆盖 ASan、GWP-ASan、HWASan、TSan 和 UBSan 的日志识别与约束。它们用于发现 C/C++ 非法内存访问、释放后使用、堆缓冲区溢出、数据竞争或未定义行为，不可替代 ArkTS GC 问题分析。

`hiAppEvent.event.ADDRESS_SANITIZER` 为地址越界系统事件。API 24 起可通过 `EventPolicy.addressSanitizerPolicy.pageSwitchLogEnable` 配置该事件页面切换日志；该配置只按系统事件策略生效，不推断为通用页面日志能力。

## HiDebug GWP-ASan 边界

HiDebug 文档定义了 GWP-ASan 灰度使能、状态查询和相关选项。它们属于高开销调试能力，具体接口、调用配额、Stage 限制和可恢复选项见 `13-hidebug.md`。不能将其作为正式版本中默认开启的通用防护措施。

## 不可推断项

文档未定义具体 Native 修复方案、Sanitizer 构建参数、所有设备覆盖范围或自动恢复策略。Native CMake、Node-API 和混合栈代码修复应继续转相应 Native 专项能力。
