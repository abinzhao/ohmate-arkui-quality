import fs from 'node:fs';
import path from 'node:path';
import { privateJson, reviewTruthHash, ROLES } from './independent-review.mjs';
const root = path.resolve(import.meta.dirname, '..');
const suiteFile = path.resolve(process.argv[2] ?? path.join(root, 'packages/QualLensDebugKit/validation/acceptance/dataset/suite.json'));
const { value: suite, hash: suiteHash } = privateJson(suiteFile);
const output = path.resolve(process.argv[3] ?? path.join(root, 'build/independent-review', `packet-${Date.now()}`));
// A review packet is private intermediate material, not a new persistent validation project.
if (fs.existsSync(output)) throw Error('REVIEW_OUTPUT_EXISTS');
fs.mkdirSync(output, { recursive: true });
const summary = { schemaVersion: 'quallens.review-packet/2', suiteId: suite.id, suiteHash,
  protocolHash: suite.protocolHash, truthHash: reviewTruthHash(suite), frozenAt: suite.frozenAt,
  datasets: ROLES.map(id => ({ id, cases: suite.datasets?.[id]?.cases?.length ?? 0 })),
  boundary: 'Legacy/self-built data stays ineligible for real-project independent acceptance, regardless of declared independent=true.' };
const record = { schemaVersion: 'quallens.reviewer-record/2', suitePath: 'suite.json', suiteId: suite.id, suiteHash,
  protocolHash: suite.protocolHash, truthHash: reviewTruthHash(suite), reviewerId: '', reviewerType: 'human',
  reviewerRole: '', independent: false, reviewMode: 'independent', reviewedAt: '', conflictOfInterest: '', method: '', signature: '',
  datasets: ROLES.map(id => ({ id, denominatorHash: suite.datasets?.[id]?.denominatorHash,
    reviewedCases: 0, totalCases: suite.datasets?.[id]?.cases?.length ?? 0, disagreements: [],
    cases: (suite.datasets?.[id]?.cases ?? []).map(c => ({ id: c.id, inputHash: c.inputHash,
      truthHash: c.provenance?.truthHash, reviewed: false, verdict: null })) })) };
fs.copyFileSync(suiteFile, path.join(output, 'suite.json'));
const sourceBase = path.dirname(suiteFile);
let copiedBytes = 0;
for (const relative of new Set(ROLES.flatMap(role => (suite.datasets?.[role]?.cases ?? [])
  .flatMap(c => [c.input, c.realProject?.manifestPath].filter(Boolean))))) {
  if (['suite.json', 'suite-summary.json', 'reviewer-record.json', 'README.md'].includes(relative) ||
    !/\.(ets|ts|log|txt|json)$/.test(relative) || path.isAbsolute(relative) || relative.includes('\\') ||
    relative.split('/').some(p => !p || p.startsWith('.'))) throw Error('REVIEW_INPUT_PATH');
  const source = path.join(sourceBase, relative), stat = fs.lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024 ||
    !fs.realpathSync(source).startsWith(fs.realpathSync(sourceBase) + path.sep)) throw Error('REVIEW_INPUT_FILE');
  copiedBytes += stat.size; if (copiedBytes > 32 * 1024 * 1024) throw Error('REVIEW_INPUT_BUDGET');
  const target = path.join(output, relative); fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}
fs.writeFileSync(path.join(output, 'suite-summary.json'), JSON.stringify(summary, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'reviewer-record.json'), JSON.stringify(record, null, 2) + '\n');
fs.writeFileSync(path.join(output, 'README.md'), '# 待人工独立复核\n\n模板未签署，不代表验收通过。人工真值须在运行前冻结；报告复核在运行后进行。自建/已曝光资料不能升级为独立真实工程样本。\n\n逐例核对真实项目 manifest、输入 hash、真值 hash、实际运行报告与遗漏；保留所有失败/拒答/超时和分歧。完整填写 v2 记录后运行 pnpm review:audit。结构检查不能认证签名或人员身份；还需冻结审计和指标门禁。\n');
console.log(`待复核包：${output}`);
