import { createHash } from 'node:crypto';
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法：pnpm review:audit <reviewer-record.json>');
  process.exit(1);
}
const record = JSON.parse(fs.readFileSync(file, 'utf8'));
const issues = [];
if (record.schemaVersion !== 'quallens.reviewer-record/1') issues.push('schemaVersion 不匹配');
if (!record.reviewerId) issues.push('缺少 reviewerId');
if (record.independent !== true) issues.push('independent 必须为 true');
if (record.reviewMode !== 'independent') issues.push('reviewMode 必须为 independent');
if (!record.reviewedAt) issues.push('缺少 reviewedAt');
if (!record.truthHash) issues.push('缺少 truthHash');
if (!record.signature) issues.push('缺少 signature');
if (record.officialEligible !== true) issues.push('officialEligible 必须为 true');
if (!Array.isArray(record.datasets) || !record.datasets.length) issues.push('缺少 datasets 复核记录');
for (const dataset of record.datasets ?? []) {
  if (!dataset.id) issues.push('dataset 缺少 id');
  if (!Number.isInteger(dataset.reviewedCases) || dataset.reviewedCases < 0) issues.push(`${dataset.id}: reviewedCases 非法`);
  if (!Number.isInteger(dataset.totalCases) || dataset.totalCases < 1) issues.push(`${dataset.id}: totalCases 非法`);
  if (dataset.reviewedCases > dataset.totalCases) issues.push(`${dataset.id}: reviewedCases 超过 totalCases`);
  if (!Array.isArray(dataset.disagreements)) issues.push(`${dataset.id}: disagreements 必须是数组`);
}
const suiteFile = new URL('../packages/QualLensDebugKit/validation/acceptance/dataset/suite.json', import.meta.url);
const suiteHash = createHash('sha256').update(fs.readFileSync(suiteFile)).digest('hex');
if (record.suiteHash !== suiteHash) issues.push(`suiteHash 不匹配：记录 ${record.suiteHash ?? '缺失'}，当前 ${suiteHash}`);

if (issues.length) {
  console.error(`独立复核记录未通过 ${issues.length} 项检查：`);
  for (const issue of issues) console.error(`- ${issue}`);
  process.exit(1);
}
console.log(`独立复核记录通过结构检查：${record.reviewerId}，${record.datasets.length} 个数据集。`);
console.log('该检查不认证复核人身份或语义正确性；仍需人工签署和真实开发曝光核对。');
