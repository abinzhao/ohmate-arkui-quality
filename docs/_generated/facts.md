<!-- 由 scripts/docs-facts.mjs 生成，请勿手工编辑；更新：pnpm docs:facts -->

# 事实快照

README、用户文档与发行说明中的可量化描述以本表为准，不再各自手写。
故障规则库的运行时条目总数由 `quallens rules catalog` 输出，随规则增删变化，不在文档中固定。

| 事实 | 值 | 来源 |
|---|---|---|
| 产品版本 | 0.8.6-rc.1 | `package.json` |
| 静态检查维度 | 13 | `packages/core/src/quality-analysis.ts` |
| 静态规则 | 35 | `packages/core/src/fault-static-rules.ts` |
| 故障规则库版本 | 1.6.0 | `packages/core/src/fault-rules.ts` |
| 质量治理命令 | 16 | `packages/cli/src/arguments.ts` |
| AppGallery 规则条目 | 49 | `packages/core/src/appgallery/appgallery-rules.ts` |
| AppGallery 规则版本 | 2026-11-10.2 | `packages/core/src/appgallery/appgallery-rules.ts` |
| 离线知识文档 | 562 | `packages/core/resources/knowledge/manifest.json` |
| 离线知识来源 | 562 | `packages/core/resources/knowledge/manifest.json` |
| 离线知识技能包 | 33 | `packages/core/resources/knowledge/manifest.json` |
| 运行时技能 | 33 | `packages/core/resources/skills/catalog.json` |
