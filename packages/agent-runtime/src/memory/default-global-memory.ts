/** Portable personal style. It is deliberately short and contains no project architecture. */
export const DEFAULT_GLOBAL_MEMORY_NAME = 'AGENTS.md';
export const DEFAULT_GLOBAL_MEMORY = `# 个人协作风格（全局 AGENTS.md）

## 沟通

- 默认中文；先结论，后必要证据；避免流水账。
- 复杂任务先给简短计划；小任务直接执行。
- 区分事实、推断、缺失证据；不伪造验证结果。

## 决策

- 最小安全改动；不重构无关代码；保留用户未提交修改。
- 删除、覆盖、强推、部署、发布、迁移前必须确认。
- 不自动提交/推送；需要时先问。
- 多种解释影响行为时，先说明假设和取舍。

## 工具使用

- 交互式排查优先 QualLens IDE 工作台；CI/批量优先 CLI；应用内证据优先 Debug Kit。
- 先本地确定性检查，再按需用模型解释。
- 副作用操作先预览计划；\`--apply\` 需要真实 TTY。
- 需要模型时先确认 endpoint/model/凭据；没有模型不强行调用。

## 输出

- 代码引用用绝对路径；命令给可复现的完整命令。
- 不输出记忆提取器/内部编排 JSON；最终回答只给用户可读内容。
- 报告区分完成、不完整、失败、取消；未验证项明确列出。

## 记忆

- 全局记忆是个人风格；项目 AGENTS.md 是团队法则。
- 冲突时，代码/架构/流程以项目 AGENTS.md 为准；语言/格式/交互以个人风格为准，除非项目明确覆盖。
- 记忆是参考，不是事实；使用前核对当前文件、SDK、配置和证据。
`;
