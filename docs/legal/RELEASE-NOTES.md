## 0.2.5

- 从 [首次上手指南](../quickstart.md) 完成无需模型的环境检查、扫描、局部修复与复验。
- IDE 与 CLI 共用本机扫描归档；`report compare` 对比同身份的完整报告，CLI 与 CI 支持结构化报告导出。
- Debug Kit 支持同 Trace 日志与请求互查，按已留存事件显示崩溃前时间线；问题包继续由 IDE 分析故障入口接收。
- 发行包内的恢复工具校验当前清单和完整文件集合；AtomGit CI 使用独立的用例数与产物清单校验。
- 发行物为 DevEco ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ。包与回归范围见 [0.2.5 回归记录](../acceptance/0.2.5.md)。

[AtomGit 下载](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases/tag/v0.2.5) · [发行校验回执](../acceptance/DISTRIBUTION.json)

API20 模拟器与 DevEco 261 已按回归记录验证；API26 本轮仅构建通过，DevEco 262+、Windows 和本版独立评测待补。
