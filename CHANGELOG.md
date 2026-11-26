# 变更记录

## 0.2.5

- 首次使用：补齐无需模型的环境检查、扫描复验和最小 HAR 接入路径。
- 报告：IDE 与 CLI 共读本机扫描归档。支持扫描导出 JSON/SARIF、CI 导出 JSON/SARIF/JUnit；`report compare` 比较同身份的完整扫描，不可比时说明原因。
- Debug Kit：在请求与日志之间按精确 TraceID 互查；崩溃前轨迹显示实际留存和最后落盘时间。问题包可交回 IDE 查看事实、候选与缺口。
- 版本证据和未验证范围见 [0.2.5 回归记录](docs/acceptance/0.2.5.md)。
