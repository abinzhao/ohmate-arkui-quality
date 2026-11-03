---
name: build-verification
description: 通过登记的官方工具同步并构建选定产品。在依赖同步和构建验证时使用；不把构建成功当作设备功能验收。
---

读取 project.context 与 toolchain.doctor，确认选定 product、debug 或 release 以及质量接入状态。
未保存文档由 IDE 提示用户处理；不要静默保存，也不要绕过已有阻断。
按用户任务先调用 toolchain.sync，再调用 toolchain.build。每次副作用按宿主显示的实际范围审批，工作流文字不构成批准。
保留真实命令身份、退出码、缺口和有界输出。取消后等待进程清理；清理未确定时不要重试。
ReleaseGuard 缺少排除证据时保持阻断，不能通过关检查或移除测试制造成功。
结果写明构建范围和产物；真机、API20、交互及独立性能指标另行验证。
