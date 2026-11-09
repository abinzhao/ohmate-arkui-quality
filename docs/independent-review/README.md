# 独立复核流程

本目录用于非实现作者对 QualLens 冻结评测集进行独立复核，并记录真实开发曝光核对结果。

## 1. 生成复核包

```sh
pnpm review:prepare
```

输出到 `docs/independent-review/packet-<时间>/`：

- `suite-summary.json`：套件身份、冻结时间、协议 hash、数据集和案例数。
- `reviewer-record.json`：复核记录模板。
- `README.md`：复核步骤和边界。

## 2. 复核人要求

- 不是本需求的实现作者，且不存在直接利益冲突。
- 先独立运行冻结审计，再阅读样本和真值。
- 逐数据集记录复核例数、确认发现、误报、拒答和分歧。
- 不修改 `suite.json`、冻结真值或 `suite-summary.json`。

## 3. 记录与审计

填写 `reviewer-record.json` 后运行：

```sh
pnpm review:audit docs/independent-review/packet-<时间>/reviewer-record.json
```

审计检查：

- `independent=true`、`reviewMode=independent`、`officialEligible=true`
- `reviewerId`、`reviewedAt`、`truthHash`、`signature` 完整
- `suiteHash` 与当前 `suite.json` 一致
- 每个数据集的复核例数不超过总数

审计通过只代表记录结构完整，不认证复核人身份或语义正确性。正式的准确率结论仍需人工签署、真实开发曝光核对和 `acceptance/acceptance.mjs` 的冻结审计。

## 4. 真实开发曝光

独立评测要求输入、来源、上下文和开发曝光不重叠。真实开发工程应保留：

- 工程身份、源码/依赖锁 hash 和采集时间。
- `.quallens/agent/development-exposure.json` 的持久曝光记录。
- 结果文件中的 `inputHash / runHash / contextHash`。
- 非作者复核人对重叠项的确认。

开发 fixture、内置知识、已暴露样本和构造回放不能作为独立样本；它们可以用于回归，但必须从正式分母排除。

## 5. 当前状态

见 [STATUS.md](STATUS.md)。外部复核人签署前，官方验收结论保持“未通过”。
