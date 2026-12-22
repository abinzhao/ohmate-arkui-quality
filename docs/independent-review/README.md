# 独立真实工程复核

当前流程与命令见 [验收出口](../acceptance/README.md)，当前分层状态见 [能力矩阵](../acceptance/STATUS.md)。

`review:prepare` 默认在忽略的 `build/independent-review/` 生成 v2 私有复核包；`review:audit` 要求全部案例逐项复核、真值/hash一致、真实项目来源和非作者人工签署。旧 v1 模板和历史自建套件不计作独立真实工程验收。

结构审计检查记录和样本是否齐全。要进入正式门禁，由组织在评测包之外核对非作者身份及利益冲突，将其 Ed25519 SPKI 公钥与 `reviewerId` 通过可信渠道交给验收者。验收者将 `QUALLENS_REVIEWER_TRUST` 指向本地 JSON：`schemaVersion` 为 `quallens.reviewer-trust/1`，`reviewers` 为包含 `id` 与 PEM `publicKey` 的列表。不要使用评测包自带的公钥作为信任依据。

复核者用自己的私钥对 `scripts/independent-review.mjs` 的 `reviewerMessage(record)` 返回字节签名，将 `ed25519:` 加 Base64 签名写到 `signature`。签名绑定套件、真值、逐例结论和评测输入哈希，私钥不进入评测包。正式计分复用冻结评测器；失败、拒答、缺结果、超时仍在分母内。模拟签署与结构审计结果不得用于声称独立通过。

评测 JSON 中的 `product` 单列补充指标，不改变双 80 / 双 90 或评测退出码：

- ArkUI：标注时保留用于检出的 `start` / `end`，另用 `actionable: { start, end }` 标注同一文件中的精确表达式、属性或调用点（UTF-16 半开区间，须落在检出区间内）。可行动定位只认同规则、同文件和精确范围；完全相同的重复告警单列。只要正例有未标注的定位锚点，定位比率留空。
- Harmony：发现精确率以命中数除以带证据的计分告警数，按 API 和场景列出；无计分告警留空。缺证主张单列。执行覆盖区分未返回、失败、取消、未结束、不完整和已完成。

当前准入与缺口见 [独立复核状态](STATUS.md)。计分前先对待评测样本盲审、去重并冻结全部真值。

历史复核包仅用于追溯，不修改原冻结名单、真值或套件字节。
