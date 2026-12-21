# 本机共享 AI 工具入口

## 项目规则保持有效

- 本文件仅补充本机共享技能接入，不替代项目约束。执行任务前，若尚未读取，先读取仓库根 `AGENTS.md` 及目标文件适用的更近层级规则；原有产品、权限、构建、测试和单一验证工程约束保持有效。
- 根目录是 QualLens Kotlin / TypeScript 产品 Monorepo，不是 HarmonyOS APP/HAR 工程。ArkTS/ArkUI 规则只应用于相关源码，IDE、Hvigor、Debug HAR 的应用验证仍只使用 `packages/QualLensDebugKit`。

## 共享技能与规则

- `.agent` 指向父工作区共享目录；`.claude/skills`、`.agents/skills`、`.trae/skills` 指向同一份 `.agent/skills`，`.trae/rules` 指向 `.agent/rules`。
- 按任务在 `.agent/rules/鸿蒙技能路由表.md` 检索能力归属，再按需读取相应 `.agent/skills/<技能名>/SKILL.md` 和切片，不全量加载技能正文。
- 修改 HarmonyOS APP 或 ArkTS/ArkUI 源码时，按需读取 `.agent/rules/鸿蒙工程基线规则.md`、`.agent/rules/鸿蒙项目规则.md`；涉及 HAR/HSP/ohpm 模块时叠加 `.agent/rules/鸿蒙模块包规则.md`。当前项目的具体约束和真实 SDK / 配置优先于共享默认建议。
- 共享目录只服务开发用 AI 工具，不成为 QualLens 构建、发行、产品运行时或知识资源的输入；不得改写仓库内固定知识来源或产品技能导入流程。
- 某项技能、TRAE 专属子代理或 MCP 工具不可用时，明确说明并按现有工具能力降级验证，不假称执行，不自动安装、配置外部服务或扩大权限。

## 本机维护

- 这些符号链接与本文件、`CLAUDE.md` 都是本机配置，不修改项目 `.gitignore`；不得提交指向仓库外的链接或把本机入口作为产品发行内容。
- 共享技能与规则统一维护在父工作区 `.agent`；不得从子仓库入口维护第二份副本。
- 共享结构校验：`node .agent/scripts/verify-skills.mjs --strict`；设计规则校验：`node .agent/scripts/verify-design-system.mjs --strict`。项目验证仍执行原 `AGENTS.md` 的相关命令，结构检查不代表应用运行通过。
