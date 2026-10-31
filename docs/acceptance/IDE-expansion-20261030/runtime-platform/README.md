# Debug Kit 平台适配验证

实现范围：Preferences配置、沙箱会话文件、注册Preferences/RDB表/V1-V2映射、原生HTTP、HiDebug进程/VM指标、HiAppEvent故障订阅、console桥接、ZIP问题包。尚无完整运行时初始化、Web、Overlay和原生面板；不构成F1–F12整体验收。

| 命令/证据 | 结果 |
| --- | --- |
| `pnpm test:kit` / behavior.log | 24项同源ArkTS/JS行为测试通过 |
| `pnpm check` / workspace-check.log | 类型和Core依赖方向通过 |
| `devecocli check arkts debugkit/src/main/ets/*.ets` / arkts.log | 14文件无错误；系统API异常传播与INTERNET前提警告保留 |
| `devecocli check lint debugkit/src/main/ets` / lint.log | 正文结果单独核对，不能只看退出码 |
| `devecocli build --modules debugkit --build-mode debug` / build.log | 真实API26源码HAR构建通过 |
| `hvigorw onDeviceTest -p product=default -p buildMode=debug -p module=debugkit -p scope=RuntimePlatformTest -p coverage=false --no-daemon` / instrument-blocked.log | 4项平台测试编译为HAP；无签名配置，00507001阻止设备执行，未取得测试通过结果 |

行为测试覆盖会话轮转/损坏恢复/持久化失败、配置和插件隔离、网络策略、存储备份结构脱敏、性能预算/冷却/迟到结果、ZIP损坏/路径/大小、console原始出口和递归隔离。Node侧使用真实deflate/SHA-256验证归档，不作为系统zlib已运行证据。

原生测试位于HAR的`src/ohosTest`，通过公开Index导入；未进入Entry生产源码。当前测试设备为已存在的API26手机审计模拟器，未修改签名、系统验证开关或安装策略。原生压缩接口行为、真实Crash、Profiler导入、HTTP及UI待设备验证。
