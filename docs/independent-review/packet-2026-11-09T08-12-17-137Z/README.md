# 独立复核包

- 套件：quallens-self-acceptance
- 冻结时间：2026-11-04T13:56:47.797Z
- 协议 hash：`4e947e4b58795ba1fa14daedb04e1ed8a2214100dd8a6525ff831d2a47dee293`
- 套件 hash：`807752697e21c038cf3e7a0530441a799e53531f2095d03b95df1d9e2a188110`
- 数据集：arkui（6 例）、crash（14 例）、harmony（6 例）

## 复核人要求

1. 不是本需求的实现作者，且不存在直接利益冲突。
2. 先阅读冻结真值，再独立运行 `pnpm run test acceptance/acceptance.mjs --audit-only`。
3. 逐数据集记录复核例数、确认发现、误报和分歧。
4. 填写 `reviewer-record.json`，设置 `independent=true`、`officialEligible=true`，并填写 `reviewedAt`、`truthHash`、`signature`。
5. 不得修改 `suite.json`、冻结真值或本包内的 `suite-summary.json`。

完成后运行：

```sh
pnpm review:audit docs/independent-review/packet-2026-11-09T08-12-17-137Z/reviewer-record.json
```

该命令只检查记录完整性和身份声明，不替代人工语义复核。
