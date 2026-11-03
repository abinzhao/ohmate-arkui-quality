---
name: component-docs
description: 从真实 ArkUI 源码提取组件与方法并核对文档。在查询组件接口或生成组件说明时使用；不推测缺失的声明。
---

确认用户选择的文件，调用 quality.docs 提取真实符号。保留提取状态及未解析项。
通过 source.read 核对声明和参数；使用 knowledge.search 查询 API，再用 knowledge.read 按 ID、来源 hash 和行号读取。
说明入口、参数、状态和调用关系，引用当前源码或官方资料，注明资料版本边界。
没有符号或 SDK 时列出待补内容，不生成虚构参数、可运行性或兼容承诺。
HTML 文档与示例预览由 IDE 文档入口显式打开；本工作流只返回结构化说明。
