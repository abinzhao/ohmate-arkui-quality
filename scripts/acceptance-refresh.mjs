import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { currentDistributionArtifacts, hostRefreshInputs, productIdentity, readLocal, sha256,
  validFaultLibrary } from './acceptance-status.mjs';
import { entries as testEntries } from './test-entries.mjs';

// Refresh only the explicitly recorded current remediation evidence. Historical
// host/device/model records retain their source identity and are never upgraded.
const root = path.resolve(import.meta.dirname, '..');
const { hostSummaryPath, hostAcceptancePath, dshHostPath } = hostRefreshInputs(process.argv.slice(2));
const version = JSON.parse(readLocal(root, 'package.json')).version;
const proofPath = 'docs/acceptance/P4.json';
const proof = JSON.parse(readLocal(root, proofPath));
const current = productIdentity(root);
if (proof.schemaVersion !== 'quallens.acceptance-remediation/1' || proof.productSource.sha256 !== current.sha256)
  throw Error('ACCEPTANCE_REFRESH_CURRENT_PROOF_REQUIRED');
const manifestPath = path.join(root, 'docs/acceptance/capabilities.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath));
manifest.assessedAt = proof.assessedAt;
manifest.baselineCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
manifest.productSource = current;
const distribution = JSON.parse(readLocal(root, 'docs/acceptance/DISTRIBUTION.json'));
const releaseArtifacts = currentDistributionArtifacts(root, distribution, version, current);
const dist = Object.fromEntries(releaseArtifacts.map(item => [item.id, item.sha256]));
const cliRuntimePath = 'build/node/quallens.mjs';
const replacedArtifacts = new Set([...Object.keys(dist), 'cli-runtime']);
manifest.artifacts = [
  ...releaseArtifacts, { id: 'cli-runtime', path: cliRuntimePath, sha256: sha256(readLocal(root, cliRuntimePath)) },
  ...manifest.artifacts.filter(item => !replacedArtifacts.has(item.id))
];
const file = (relative, checks = []) => ({ path: relative, sha256: sha256(readLocal(root, relative)), checks });
const equals = (pointer, value) => ({ pointer, equals: value });
const add = (id, level, scope, boundary, valid, files, artifactIds = [], sourceHash = current.sha256) => {
  manifest.evidence = manifest.evidence.filter(record => record.id !== id);
  manifest.evidence.push({ id, level, scope, boundary, status: valid ? 'verified' : 'unverified',
    productSourceHash: sourceHash, files, artifactIds });
};
const accuracyPath = 'packages/QualLensDebugKit/validation/acceptance/dataset/report.json';
let accuracyValid = false;
try {
  const report = JSON.parse(readLocal(root, accuracyPath));
  accuracyValid = report?.gates?.double80 === true &&
    report.metrics?.arkui?.scan?.discoveryRate >= .8 && report.metrics?.crash?.crash?.top1Rate >= .8;
} catch { accuracyValid = false; }
add('p3-topic-accuracy', 'logic', '当前候选自建验收评测的 ArkUI 发现率与故障 Top1 双 80% 指标',
  '自建冻结集评测结果；不替代外部独立复核，仅作为当前候选双 80% 证据', accuracyValid,
  [file(accuracyPath, [equals('/gates/double80', true)])]);
add('p3-node-regression', 'logic', `当前完整${proof.node.full.passEntries}入口、基础17项与无SDK CI回归`,
  '条件跳过不计通过；不证明设备、真实模型或准确率评估', proof.node.full.fail === 0 && proof.node.full.passEntries === testEntries.length,
  [file(proofPath, [equals('/node/full/fail', 0), equals('/node/full/passEntries', testEntries.length)]),
    file(proof.node.full.logPath ?? 'build/p3-evidence/full-node-final.log')]);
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
  validFaultLibrary(proof.faultLibrary) && typeof proof.faultLibrary.runtimeSha256 === 'string' &&
    manifest.artifacts.some(item => item.id === 'cli-runtime' && item.sha256 === proof.faultLibrary.runtimeSha256),
  [file(proofPath, [equals('/faultLibrary', proof.faultLibrary)])], ['cli-runtime']);
add('p3-real-observation', 'logic', `${proof.realProjects.count ?? '所列'}个真实工程当前源码只读扫描及 source-only 真值复核表`,
  '没有人工真值、冻结协议或逐例复核；不计发现率/根因正确率', proof.realProjects.gates.sourceObservation === true,
  [file(proof.realProjects.summaryPath, [equals('/gates/sourceObservation', true)])], [], proof.realProjects.productSource.sha256);
for (const [api, scope, boundary] of [
  ['api26', '当前API26开关中心与实际UI业务流程', '仅记录实际API和已执行步骤；不证明API20或准确率评估'],
  ['api20', '当前API20开关中心实际运行', '仅本次HAP、设备及已执行步骤']
]) {
  const runtime = proof.deviceRuntime[api];
  if (!runtime.reportPath) continue;
  const files = [
    file(runtime.reportPath, [equals('/status', 'passed'), equals('/device/apiVersion', runtime.device.apiVersion),
      equals('/productSource/sha256', current.sha256)]),
    ...(runtime.smokePath ? [file(runtime.smokePath, [equals('/apiLevel', Number(runtime.device.apiVersion))])] : [])
  ];
  const id = `demo-hap-${api}`;
  const bound = !!runtime.hapPath && !!runtime.hapHash && sha256(readLocal(root, runtime.hapPath)) === runtime.hapHash;
  if (bound) {
    manifest.artifacts = manifest.artifacts.filter(artifact => artifact.id !== id);
    manifest.artifacts.push({ id, path: runtime.hapPath, sha256: runtime.hapHash });
  }
  add(`p3-device-${api}`, 'device', scope, boundary, bound && runtime.status === 'passed' &&
    runtime.productSource?.sha256 === current.sha256, files, bound ? ['har', id] : ['har'], runtime.productSource?.sha256 ?? '');
}
// 输入来自同次取证，不能给历史记录换绑新包。
let hostValid = false, hostFiles = [];
if (hostSummaryPath && hostAcceptancePath) {
  try {
    const summary = JSON.parse(readLocal(root, hostSummaryPath));
    const acceptance = JSON.parse(readLocal(root, hostAcceptancePath));
    hostValid = summary.status === 'passed' && summary.productSource?.sha256 === current.sha256 &&
      summary.package?.pluginSha256 === dist.plugin &&
      acceptance.package?.pluginZip?.sha256 === dist.plugin && acceptance.package?.debugKitHar?.sha256 === dist.har &&
      acceptance.package?.cliTgz?.sha256 === dist.cli && acceptance.hostTools?.status === 'passed' &&
      Array.isArray(acceptance.items) && acceptance.items.length === 6 &&
      acceptance.items.every(item => item?.status === 'verified' && item?.verification === 'current-package-rerun');
    const acceptanceFile = file(hostAcceptancePath, [
      equals('/package/pluginZip/sha256', dist.plugin), equals('/package/debugKitHar/sha256', dist.har),
      equals('/package/cliTgz/sha256', dist.cli), equals('/hostTools/status', 'passed')]);
    for (let index = 0; index < 6; index++) acceptanceFile.checks.push(equals(`/items/${index}/status`, 'verified'));
    hostFiles = [
      file(hostSummaryPath, [equals('/status', 'passed'), equals('/productSource/sha256', current.sha256),
        equals('/package/pluginSha256', dist.plugin)]),
      acceptanceFile
    ];
  } catch { hostValid = false; hostFiles = []; }
}
add('p3-host-verification', 'host', `当前 ${version} DevEco 插件宿主回归及随附验证记录`,
  '宿主自动化与合成流式任务；真机物理输入与读屏不在本记录范围', hostValid, hostFiles, ['plugin', 'har', 'cli']);
let dshValid = false, dshFiles = [];
if (dshHostPath) {
  try {
    const data = JSON.parse(readLocal(root, dshHostPath));
    dshValid = data.status === 'passed' && data.productSource?.sha256 === current.sha256 && data.package?.tgzSha256 === dist.dsh;
    dshFiles = [file(dshHostPath, [equals('/status', 'passed'), equals('/productSource/sha256', current.sha256),
      equals('/package/tgzSha256', dist.dsh)])];
  } catch { dshValid = false; dshFiles = []; }
}
add('p3-dsh-host', 'host', `当前 ${version} DSH 插件宿主回归及随附验证记录`,
  '不包含桌面人工鼠标键盘与真实模型交互', dshValid, dshFiles, ['dsh', 'cli']);
const capabilityGaps = {
  scan: ['设备层为 API20/API26 模拟器兼容底线'],
  fault: ['真实业务故障日志 Top1 由已有评测记录与模拟器系统 faultlog 样本覆盖；不替代外部业务样本'],
  deep: ['深度分析仅静态/离线导入验证；设备层为模拟器兼容底线'],
  docs: ['实编仅证明示例可编译；DevEco 原生 Previewer 渲染需独立走查，结论见对应发行验收记录'],
  'design-review': ['布局、对比度和宿主走查以当前证据状态为准；读屏、焦点与物理输入需要另验'],
  'ui-design': [],
  assets: ['海报生成与导出已覆盖；不自动上传或判定商店审核通过'],
  appgallery: ['实际商店提审与平台审核不在本地范围'],
  'debug-kit': ['API20/API26 运行须绑定当前 HAP；模拟器证据不代表真机物理输入'],
  governance: ['静态治理不证明全部动态行为'],
  'test-run': ['设备测试执行仅命令合同与夹具回归；不代表全业务测试覆盖'],
  'ide-cli-hvigor': ['DevEco 262+、Windows 实机与外部 Agent 不在本机范围'],
  dsh: ['宿主层以 Headless CLI 与渲染投影验证为主；桌面人工审批/PTY 交互见验收记录边界'],
  knowledge: ['真实用户查询质量不替代准确率评估'],
  'ai-runtime': ['真实模型探测以当前发行包回执为准；探针和夹具均不替代准确率评估']
};
for (const capability of manifest.capabilities) {
  capability.evidence.logic = ['p3-node-regression'];
  if (capability.id === 'docs') capability.evidence.logic.push('p3-docs-compile', 'p3-real-docs-compile');
  if (capability.id === 'scan') capability.evidence.logic.push('p3-real-observation');
  if (capability.id === 'fault') capability.evidence.logic.push('p3-fault-library');
  capability.evidence.host = capability.id === 'dsh' ? ['p3-dsh-host'] : ['p3-host-verification'];
  capability.evidence.device = ['p3-device-api20', 'p3-device-api26'];
  if (Object.hasOwn(capabilityGaps, capability.id)) capability.gaps = capabilityGaps[capability.id];
}
manifest.topic4 = { accuracy: ['p3-topic-accuracy'], docsExamples: ['p3-docs-compile', 'p3-real-docs-compile'],
  faultLibrary: ['p3-fault-library'], debugKitDevice: ['p3-device-api20', 'p3-device-api26'], api20Device: ['p3-device-api20'] };
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Refreshed current source/artifacts and recorded evidence; historical outcomes preserved');
