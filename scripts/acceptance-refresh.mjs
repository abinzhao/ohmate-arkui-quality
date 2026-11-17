import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { productIdentity, readLocal, sha256 } from './acceptance-status.mjs';
import { entries as testEntries } from './test-entries.mjs';

// Refresh only the explicitly recorded current remediation evidence. Historical
// host/device/model records retain their source identity and are never upgraded.
const root = path.resolve(import.meta.dirname, '..');
const proofPath = fs.existsSync(path.join(root, 'docs/acceptance/P4.json')) ? 'docs/acceptance/P4.json' : 'docs/acceptance/P3.json';
const proof = JSON.parse(readLocal(root, proofPath));
const current = productIdentity(root);
if (proof.schemaVersion !== 'quallens.acceptance-remediation/1' || proof.productSource.sha256 !== current.sha256)
  throw Error('ACCEPTANCE_REFRESH_CURRENT_PROOF_REQUIRED');
const manifestPath = path.join(root, 'docs/acceptance/capabilities.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath));
manifest.assessedAt = proof.assessedAt;
manifest.baselineCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
manifest.productSource = current;
for (const artifact of manifest.artifacts) artifact.sha256 = sha256(readLocal(root, artifact.path));
const file = (relative, checks = []) => ({ path: relative, sha256: sha256(readLocal(root, relative)), checks });
const equals = (pointer, value) => ({ pointer, equals: value });
const add = (id, level, scope, boundary, valid, files, artifactIds = [], sourceHash = current.sha256) => {
  manifest.evidence = manifest.evidence.filter(record => record.id !== id);
  manifest.evidence.push({ id, level, scope, boundary, status: valid ? 'verified' : 'unverified',
    productSourceHash: sourceHash, files, artifactIds });
};
add('p3-node-regression', 'logic', `当前完整${proof.node.full.passEntries}入口、基础17项与无SDK CI回归`,
  '条件跳过不计通过；不证明设备、真实模型或独立准确率', proof.node.full.fail === 0 && proof.node.full.passEntries === testEntries.length,
  [file(proofPath, [equals('/node/full/fail', 0), equals('/node/full/passEntries', testEntries.length)]), file(proof.node.full.logPath ?? 'build/p3-evidence/full-node-final.log')]);
for (const [key, id, scope] of [['unique', 'p3-docs-compile', '唯一验证工程当前全部安全示例真实编译'],
  ['real', 'p3-real-docs-compile', 'hmCommunityApp真实工程公共组件全覆盖及安全示例真实编译']]) {
  const result = proof.docs[key];
  const valid = result.compilation.exitCode === 0 && !result.summary.examples.failed && !result.summary.examples.unverified &&
    result.summary.publicComponents === result.summary.publicComponentsWithExample && result.negativeControl === 'passed';
  add(id, 'logic', scope, '不支持契约单列；两个编译入口均保留类型错误负向控制；不证明设备交互', valid,
    [file(result.manifestPath, [equals('/compilation/exitCode', 0), equals('/summary/examples/failed', 0),
      equals('/summary/examples/unverified', 0)]), file(result.logPath)]);
}
add('p3-fault-library', 'logic', `构建态${proof.faultLibrary.counts.total}条、${proof.faultLibrary.counts.mechanisms}个机制与唯一ID/字段回归`, '条数不能替代根因正确率',
  proof.faultLibrary.counts.total >= 50 && proof.faultLibrary.counts.mechanisms >= 50,
  [file(proofPath, [equals('/faultLibrary/counts/total', proof.faultLibrary.counts.total),
    equals('/faultLibrary/counts/mechanisms', proof.faultLibrary.counts.mechanisms)])], ['cli-runtime']);
add('p3-real-observation', 'logic', '三个真实工程当前源码只读扫描及source-only真值复核表',
  '没有人工真值、独立冻结或签署；不计发现率/根因正确率', proof.realProjects.gates.sourceObservation === true,
  [file(proof.realProjects.summaryPath, [equals('/gates/sourceObservation', true)])], [], proof.realProjects.productSource.sha256);
if (proof.deviceRuntime.api26.reportPath) add('p3-device-api26', 'device', '当前API26开关中心与实际UI业务流程',
  '仅记录实际API和已执行步骤；不证明API20或独立准确率', proof.deviceRuntime.api26.status === 'passed',
  [file(proof.deviceRuntime.api26.reportPath, [equals('/status', 'passed'),
    equals('/device/apiVersion', proof.deviceRuntime.api26.device.apiVersion)])], ['har'], proof.deviceRuntime.api26.productSource.sha256);
if (proof.deviceRuntime.api20.reportPath) add('p3-device-api20', 'device', '当前API20开关中心实际运行',
  '仅本次HAP、设备及已执行步骤', proof.deviceRuntime.api20.status === 'passed',
  [file(proof.deviceRuntime.api20.reportPath, [equals('/status', 'passed'), equals('/device/apiVersion', '20')])], ['har'], proof.deviceRuntime.api20.productSource.sha256);
for (const capability of manifest.capabilities) {
  capability.evidence.logic = ['p3-node-regression'];
  if (capability.id === 'docs') {
    capability.evidence.logic.push('p3-docs-compile', 'p3-real-docs-compile');
    capability.gaps = [];
  }
  if (capability.id === 'scan') capability.evidence.logic.push('p3-real-observation');
  if (capability.id === 'fault') capability.evidence.logic.push('p3-fault-library');
  if (capability.id === 'debug-kit') capability.evidence.device = proof.deviceRuntime.api26.reportPath ? ['p3-device-api26'] : [];
}
manifest.topic4 = { docsExamples: ['p3-docs-compile', 'p3-real-docs-compile'], faultLibrary: ['p3-fault-library'],
  debugKitDevice: proof.deviceRuntime.api20.status === 'passed' ? ['p3-device-api20'] : ['p3-device-api26'], api20Device: ['p3-device-api20'] };
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Refreshed current source/artifacts and recorded evidence; independent/historical outcomes preserved');
