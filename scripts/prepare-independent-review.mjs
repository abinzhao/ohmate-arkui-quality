import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const suitePath = process.argv[2] ?? path.join(root, 'packages/QualLensDebugKit/validation/acceptance/dataset/suite.json');
const suite = JSON.parse(fs.readFileSync(suitePath, 'utf8'));
const suiteHash = createHash('sha256').update(fs.readFileSync(suitePath)).digest('hex');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = path.join(root, 'docs/independent-review', `packet-${stamp}`);
fs.mkdirSync(output, { recursive: true });

const datasets = Object.entries(suite.datasets ?? {}).map(([id, value]) => ({
  id,
  frozenAt: value.frozenAt,
  denominatorHash: value.denominatorHash,
  cases: (value.cases ?? []).length,
}));
const summary = {
  schemaVersion: 'quallens.review-packet/1',
  generatedAt: new Date().toISOString(),
  suitePath: path.relative(root, suitePath),
  suiteHash,
  suiteId: suite.id,
  frozenAt: suite.frozenAt,
  protocolHash: suite.protocolHash,
  strata: suite.strata ?? [],
  datasets,
};
fs.writeFileSync(path.join(output, 'suite-summary.json'), JSON.stringify(summary, null, 2) + '\n');

const record = {
  schemaVersion: 'quallens.reviewer-record/1',
  suiteId: suite.id,
  suiteHash,
  reviewerId: '',
  reviewerRole: '',
  independent: false,
  reviewMode: 'independent',
  reviewedAt: '',
  conflictOfInterest: '',
  method: '',
  datasets: datasets.map(dataset => ({
    id: dataset.id,
    reviewedCases: 0,
    totalCases: dataset.cases,
    findingsVerified: 0,
    falsePositives: 0,
    disagreements: [],
  })),
  truthHash: '',
  officialEligible: false,
  signature: '',
};
fs.writeFileSync(path.join(output, 'reviewer-record.json'), JSON.stringify(record, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'README.md'), `# 独立复核包

- 套件：${suite.id}
- 冻结时间：${suite.frozenAt}
- 协议 hash：\`${suite.protocolHash}\`
- 套件 hash：\`${suiteHash}\`
- 数据集：${datasets.map(dataset => `${dataset.id}（${dataset.cases} 例）`).join('、')}

## 复核人要求

1. 不是本需求的实现作者，且不存在直接利益冲突。
2. 先阅读冻结真值，再独立运行 \`pnpm run test acceptance/acceptance.mjs --audit-only\`。
3. 逐数据集记录复核例数、确认发现、误报和分歧。
4. 填写 \`reviewer-record.json\`，设置 \`independent=true\`、\`officialEligible=true\`，并填写 \`reviewedAt\`、\`truthHash\`、\`signature\`。
5. 不得修改 \`suite.json\`、冻结真值或本包内的 \`suite-summary.json\`。

完成后运行：

\`\`\`sh
pnpm review:audit docs/independent-review/packet-${stamp}/reviewer-record.json
\`\`\`

该命令只检查记录完整性和身份声明，不替代人工语义复核。
`);
console.log(`独立复核包已生成：${output}`);
