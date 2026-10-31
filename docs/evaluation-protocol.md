# 冻结评测协议

`pnpm build:node` 后，组织方填写 [输入草案模板](./evaluation-organizer-template.json)，运行 `pnpm evaluate:prepare <draft.json> <new-manifest.json>` 生成同目录、不可覆盖的冻结候选，再运行 `pnpm evaluate <manifest.json>`。执行器调用实际随附 Bridge，保存每例机器报告和汇总；开发集运行后返回 1，防止误作独立验收。统计、发行变更拒绝和来源重叠检查使用 `pnpm exec tsx scripts/verify-evaluation.mts`。

独立输入须包含合法来源、复核人和冻结时间。独立真值尚未取得，当前不能声明发现率或 Crash Top 1 达到 80%。字段内容由评测组织方填写，不以填写字段本身证明来源有效。

manifest 使用 schema `1.0`，字段如下：

| 字段 | 含义 |
| --- | --- |
| `split` | `development` 或 `independent` |
| `frozenAt` / `reviewer` / `provenance` | 冻结时间、独立复核人与合法来源说明 |
| `environment` | `core`、`rules`、`knowledge`、`knowledgeHash`、`parser`；`artifacts` 冻结实际 Bridge、完整知识包、发行 manifest 的原始字节 SHA-256 与 Node 版本 |
| `environment.sourceExclusionsHash` | 独立集须冻结知识来源与内部测试源文件的排除名单哈希 |
| `environment.model` | 独立 Crash 必填本地 `endpoint`、`model` 和 `identityHash`，禁止只以可变模型名作为身份 |
| `cases` | 运行前冻结的全部案例数组，1～10000 例 |
| `frozenHash` | 删除此字段后的完整 manifest，以 Contracts 的 `stableHash` 计算 |
| `timeoutMs` | 单例超时，执行时约束在 100～120000 ms |

每例包含唯一 `id`、`task: scan|crash`、相对路径 `input` 和原始 UTF-8 输入文件的 SHA-256 `inputHash`。禁止越界、符号链接和大于 4 MiB 的输入文件。输入文件是 Bridge payload JSON，须指定 `projectRoot`，不得包含 `importPath` 或模型覆盖；模型统一来自冻结环境。

扫描输入的 `files` 包含文件相对路径、原始 `text`、`revision` 与 `contentHash`。每例另有 `contextHash`，取 `projectContext(projectRoot, configurationFiles).inputHash`，运行前及返回后核对工程配置身份。真值 `expectedFindings` 包含 `ruleId`、`file`、UTF-16 左闭右开 `start/end`；合法反例使用空数组。Crash 真值使用 `expectedPattern`；答案取通过 schema 与引用校验的真实模型输出 `patternId`，确定性候选不代替模型答案。

第一例运行前核对所有输入、配置、parser 和知识身份；变更使评测失败。结果在 `build/evaluation/<frozenHash>/`，包括 manifest、逐例 JSON 和 `result.json`。单例失败、超时、不支持和拒答保留在固定名单中。

每个独立案例另含 `provenance.partition=independent`、`sourceId`、`license`、`reviewer`、`reviewedAt`、`sourceHashes` 和 `truthHash`。复核人必须与总清单一致，复核时间不得晚于冻结时间；`sourceHashes` 必须覆盖全部原始扫描正文或 Crash 正文。`truthHash` 是 `expectedFindings` 或 `expectedPattern` 的 `stableHash`，准备器不会编写或修改真值。

执行器排除已入完整知识包的来源哈希和路径，以及内部 `tests` 与 `packages/OHMateDebugKit/entry/src` 中源码、日志、JSON 和文档的原始哈希。字节核对能拒绝已知来源直接复用；改写、近似重复、同一问题的变体、许可有效性和复核人是否独立，仍须组织方审查。填写元数据不证明上述条件成立，内部合成 smoke 与手机受控故障实验永远属于开发集。

本轮独立来源候选、固定上游revision/许可/原字节哈希和未签署复核表位于 `acceptance/IDE-expansion-20261031-independent`。TC39 Test262 断言提供语言边界依据，尚需独立复核其在鸿蒙运行时的原始故障证据；仅有性能issue标题而无源码/Trace的条目不进入验收分母。不得由内部实验结果反写独立真值。

独立 Crash 运行前后核对本地服务 `endpoint/ohmate-identity` 返回的稳定身份，限制数字回环、禁止重定向、5秒及64KiB上限。身份需包含模型版本、全部权重/配置文件哈希、运行库、设备/dtype、采样设置、格式约束与服务源码哈希。仓库的隔离 `local-model-server.py` 在加载前校验真实文件，提供此接口；其他服务需提供同一身份契约，否则保留未验。该身份是服务声明与文件校验，不是第三方质量认证。开发 smoke 可不配置模型，不以确定性候选代替回答。

每例开始及结束重新核对发行物，独立 Crash 同时重新核对模型身份。冻结后的规则/知识/发行/模型变化中止整轮，不能出具通过的汇总。

发现率为命中真值 Finding 数 / 全部冻结真值 Finding 数，同时报告误报、漏报和 precision。匹配要求同规则、同文件、范围相交，单个 Finding 只匹配一个真值，重复返回结果去重。Crash Top 1 为正确模型回答数 / 全部冻结 Crash 例数，另报回答覆盖率和拒答率。扫描没有正例或没有 Crash 时，指标为 null，不通过双 80% 门禁。

独立集只用于最终验收，不用于调参。修改规则、知识、配置或模型后应建立新冻结版本；已有报告不可更换分母后继续声称同一评测。
