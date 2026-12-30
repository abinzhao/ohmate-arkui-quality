import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { inspectMatrix, sha256, CAPABILITIES, readLocal, renderMatrix, inspectIndependent, matrixDocumentCurrent, inspectTopic4 } from '../../../scripts/acceptance-status.mjs';
import { auditReview, reviewTruthHash, reviewerMessage, verifyReviewerSignature } from '../../../scripts/independent-review.mjs';
import * as status from '../../../scripts/acceptance-status.mjs';
import * as release from '../../../scripts/release-preparation.mjs';
import { DEMO_BUNDLE, DEVICE_CANDIDATE_SCHEMA, deviceHapIdentity, deviceSwitchSteps, sameFixtureOhpmLock } from '../../../scripts/device-evidence.mjs';
import { zipBuffer } from '../../../scripts/zip-archive.mjs';
const digest = sha256('product-source'), suiteHash = sha256('suite');
function manifest() {
  return { schemaVersion: 'quallens.capability-matrix/1', baselineCommit: 'a'.repeat(40), assessedAt: '2026-11-15',
    productSource: { sha256: digest }, artifacts: [], evidence: [{ id: 'logic', level: 'logic', status: 'verified',
      scope: 'logic only', boundary: 'not physical or accuracy acceptance', productSourceHash: digest,
      artifactIds: [], files: [{ path: 'evidence.json', sha256: sha256('{"status":"passed"}'), checks: [{ pointer: '/status', equals: 'passed' }] }] }],
    capabilities: CAPABILITIES.map(id => ({ id, title: id, scope: 'current behavior', entrypoints: ['entry.ts'],
      gaps: ['independent review missing'], evidence: { logic: ['logic'], host: [], device: [], independent: [] } })) };
}
function withRoot(action) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-matrix-'));
  try { fs.writeFileSync(path.join(root, 'entry.ts'), 'export const a=1;'); fs.writeFileSync(path.join(root, 'evidence.json'), '{"status":"passed"}'); return action(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('候选构建只容许 OHPM 增删本地包的布尔记账字段', () => {
  const local = { version: '0.8.7-rc.1', resolved: '../debugkit', registryType: 'local', addonSdk: false };
  const lock = pkg => Buffer.from(JSON.stringify({ lockfileVersion: 3,
    specifiers: { '@quallens/debug-kit@../debugkit': '@quallens/debug-kit@../debugkit' },
    packages: { '@quallens/debug-kit@../debugkit': pkg } }, null, 2));
  const source = lock(local);
  const synchronized = lock({ ...local, maskedByOverrideDependencyMap: true });
  assert.equal(sameFixtureOhpmLock(source, synchronized), true);
  assert.equal(sameFixtureOhpmLock(synchronized, source), true);
  assert.equal(sameFixtureOhpmLock(source, lock({ ...local, version: '0.8.8', maskedByOverrideDependencyMap: true })), false);
  assert.equal(sameFixtureOhpmLock(source, lock({ ...local, resolved: '../other', maskedByOverrideDependencyMap: true })), false);
  assert.equal(sameFixtureOhpmLock(source, lock({ ...local, maskedByOverrideDependencyMap: 'true' })), false);
});

test('非本地包的记账字段和无效锁文件都不能豁免依赖身份核对', () => {
  const remote = { registryType: 'ohpm', version: '1.0.0', integrity: '固定校验值' };
  const lock = pkg => Buffer.from(JSON.stringify({ lockfileVersion: 2, packages: { 'remote@1.0.0': pkg } }));
  assert.equal(sameFixtureOhpmLock(lock(remote), lock({ ...remote, maskedByOverrideDependencyMap: true })), false);
  assert.equal(sameFixtureOhpmLock(lock(remote), Buffer.from('{"lockfileVersion":2,"packages":[]}')), false);
  assert.equal(sameFixtureOhpmLock(lock(remote), Buffer.from('{invalid')), false);
});

test('matrix validity is distinct from independent or overall acceptance', () => withRoot(root => {
  const report = inspectMatrix(root, manifest(), { sha256: digest, files: 1 });
  assert.equal(report.matrixValid, true); assert.equal(report.exits.capabilityMatrix, 'passed');
  assert.equal(report.exits.overall, 'incomplete'); assert.equal(report.capabilities[0].levels.independent, 'unverified');
  assert.match(renderMatrix(report), /P0 整体：\*\*incomplete/);
}));

test('验收刷新只登记当前分发回执的四件套，拒绝历史版本、缺包和变更字节', () => withRoot(root => {
  const version = '0.8.2', directory = path.join(root, 'dist', 'quallens-0.8.2');
  fs.mkdirSync(directory, { recursive: true });
  const names = { plugin: 'quallens-deveco-plugin-0.8.2.zip', har: 'quallens-debug-kit-0.8.2.har',
    cli: 'quallens-cli-0.8.2.tgz', dsh: 'quallens-dsh-plugin-0.8.2.tgz' };
  const files = Object.entries(names).map(([id, name]) => {
    fs.writeFileSync(path.join(directory, name), id);
    return { id, name, sha256: sha256(id), bytes: id.length };
  });
  const current = { sha256: digest, files: 1, packaging: { sha256: suiteHash } };
  const receipt = { schemaVersion: 'quallens.distribution-source/2', version, productSource: current, files };
  const read = payload => status.currentDistributionArtifacts(root, payload, version, current);
  assert.deepEqual(read(receipt), files.map(({ id, name, sha256 }) => ({ id, path: `dist/quallens-0.8.2/${name}`, sha256 })));
  assert.throws(() => read({ ...receipt, version: '0.8.0' }), /ACCEPTANCE_REFRESH_DISTRIBUTION/);
  assert.throws(() => read({ ...receipt, productSource: { sha256: suiteHash } }), /ACCEPTANCE_REFRESH_DISTRIBUTION/);
  assert.throws(() => read({ ...receipt, productSource: { ...current, packaging: { sha256: digest } } }), /ACCEPTANCE_REFRESH_DISTRIBUTION/);
  assert.throws(() => read({ ...receipt, files: files.slice(1) }), /ACCEPTANCE_REFRESH_DISTRIBUTION/);
  fs.writeFileSync(path.join(directory, names.cli), 'new');
  assert.throws(() => read(receipt), /ACCEPTANCE_REFRESH_ARTIFACT:cli/);
}));

test('验收刷新明确接收同次宿主收据，不从旧版目录找默认值', () => {
  assert.deepEqual(status.hostRefreshInputs([]), {});
  assert.deepEqual(status.hostRefreshInputs(['--dsh-host', 'build/current/dsh.json', '--host-summary',
    'build/current/dev.json', '--host-acceptance', 'build/current/host.json']),
    { dshHostPath: 'build/current/dsh.json', hostSummaryPath: 'build/current/dev.json', hostAcceptancePath: 'build/current/host.json' });
  assert.throws(() => status.hostRefreshInputs(['--host-summary', 'build/current/dev.json']), /ACCEPTANCE_REFRESH_HOST_ARGS/);
  assert.throws(() => status.hostRefreshInputs(['--dsh-host', 'a.json', '--dsh-host', 'b.json']), /ACCEPTANCE_REFRESH_HOST_ARGS/);
});

test('topic 4 cannot pass on accuracy alone without current compile, rule-library and API20 evidence', () => withRoot(root => {
  const m = manifest(), report = inspectMatrix(root, m, { sha256: digest, files: 1 });
  report.independent = { status: 'passed' };
  const missing = inspectTopic4(report, m);
  assert.equal(missing.status, 'incomplete');
  assert.ok(missing.requirements.some(r => r.id === 'docsExamples' && r.status === 'unverified'));
  m.topic4 = { docsExamples: ['logic'], faultLibrary: ['logic'], debugKitDevice: ['logic'], api20Device: ['logic'] };
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'logic records cannot prove device execution');
  const device = { ...report.evidence[0], id: 'device', level: 'device' };
  report.evidence.push(device);
  m.topic4.debugKitDevice = ['device']; m.topic4.api20Device = ['device'];
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'generic pass metadata proves neither compilation nor API20');
  report.evidence[0].files = [{ checks: [{ pointer: '/compilation/exitCode', equals: 0 }, { pointer: '/counts/total', equals: 144 }] }];
  device.deviceApis = [26];
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'API26 execution cannot satisfy API20');
  device.deviceApis = [20];
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'API20 execution cannot satisfy API26');
  report.evidence.push({ ...device, id: 'device26', deviceApis: [26] });
  m.topic4.debugKitDevice.push('device26');
  assert.equal(inspectTopic4(report, m).status, 'incomplete', '只有总条数不能证明唯一 ID 和直接机制数');
  report.evidence[0].files[0].checks.push({ pointer: '/faultLibrary', equals: {
    runtimeSha256: digest, sourceHash: suiteHash, uniqueIds: 144, categoryTotal: 144, counts: { total: 144, mechanisms: 60,
      signals: 25, faultClassifications: 2, staticRisks: 35, procedures: 22, team: 0 } } });
  report.evidence[0].artifactIds = ['cli-runtime'];
  m.artifacts = [{ id: 'cli-runtime', sha256: digest }];
  assert.equal(inspectTopic4(report, m).status, 'passed');
  device.status = 'historical';
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'old device records cannot satisfy the current release');
}));

test('故障库回执逐页核对分类、唯一 ID 和目录身份', () => {
  const items = Array.from({length: 100}, (_, i) => ({id: 'rule-' + i, faultRule: true, sourceHash: digest,
    classification: i < 60 ? 'mechanism' : 'procedure'}));
  const counts = {total: 100, mechanisms: 60, signals: 0, faultClassifications: 0, staticRisks: 0, procedures: 40, team: 0};
  const collect = (rows, declared = counts, changeHash = false) => status.collectFaultLibrary(offset => ({
    ruleCatalog: true, sourceHash: changeHash && offset ? suiteHash : digest, offset, total: rows.length, counts: declared,
    items: rows.slice(offset, offset + 40) }));
  assert.deepEqual(collect(items), {sourceHash: digest, uniqueIds: 100, categoryTotal: 100, counts});
  assert.throws(() => collect([...items.slice(0, 99), items[60]]), /FAULT_LIBRARY/);
  assert.throws(() => collect(items, {...counts, procedures: 39}), /FAULT_LIBRARY/);
  assert.throws(() => collect(items.map((r, i) => i === 59 ? {...r, classification: 'procedure'} : r),
    {...counts, mechanisms: 59, procedures: 41}), /FAULT_LIBRARY/);
  assert.throws(() => collect(items, counts, true), /FAULT_LIBRARY/);
});

test('替换 CLI 后刷新清单不能把另一产物生成的故障库回执重新绑定', () => withRoot(root => {
  const m = manifest(), proof = { runtimeSha256: sha256('build A'), sourceHash: suiteHash, uniqueIds: 60,
    categoryTotal: 60, counts: {total: 60, mechanisms: 60, signals: 0, faultClassifications: 0, staticRisks: 0, procedures: 0, team: 0} };
  fs.writeFileSync(path.join(root, 'runtime.mjs'), 'build B');
  fs.writeFileSync(path.join(root, 'evidence.json'), JSON.stringify({faultLibrary: proof}));
  m.artifacts = [{ id: 'cli-runtime', path: 'runtime.mjs', sha256: sha256('build B') }];
  m.evidence[0].artifactIds = ['cli-runtime'];
  m.evidence[0].files = [{ path: 'evidence.json', sha256: sha256(JSON.stringify({faultLibrary: proof})),
    checks: [{pointer: '/faultLibrary', equals: proof}] }];
  m.topic4 = {faultLibrary: ['logic']};
  const row = () => inspectTopic4(inspectMatrix(root, m, {sha256: digest, files: 1}), m).requirements.find(r => r.id === 'faultLibrary');
  assert.equal(row().status, 'unverified');
  fs.writeFileSync(path.join(root, 'runtime.mjs'), 'build A'); m.artifacts[0].sha256 = proof.runtimeSha256;
  assert.equal(row().status, 'verified');
}));

test('a current device report must match a real HAP file and the build ID observed in the app', () => withRoot(root => {
  const buildId = 'ql-build-3327c203-a5b7-4725-9d76-aac18f2e2fec';
  const bytes = zipBuffer([
    { name: 'module.json', data: Buffer.from(JSON.stringify({ app: { bundleName: DEMO_BUNDLE, debug: true, versionName: '1.2.3' } })) },
    { name: 'ets/modules.abc', data: Buffer.from('fixture:' + buildId) }
  ]);
  const hap = deviceHapIdentity(bytes);
  fs.writeFileSync(path.join(root, 'package.json'), '{"version":"1.2.3"}');
  fs.writeFileSync(path.join(root, 'candidate.hap'), bytes);
  const m = manifest();
  m.artifacts = [{ id: 'demo', path: 'candidate.hap', sha256: hap.sha256 }];
  const device = { status: 'passed', bundle: DEMO_BUNDLE, productSource: { sha256: digest }, hap,
    buildReceipt: { schemaVersion: DEVICE_CANDIDATE_SCHEMA, sourceHash: digest, hap },
    applicationBuildObserved: buildId, device: { apiVersion: '26.0.0' }, skipped: [],
    steps: deviceSwitchSteps.map(id => ({ id, status: 'passed' })) };
  m.evidence[0].level = 'device';
  m.evidence[0].artifactIds = ['demo'];
  for (const capability of m.capabilities) { capability.evidence.logic = []; capability.evidence.device = ['logic']; }
  function verify(report) {
    const data = JSON.stringify(report);
    fs.writeFileSync(path.join(root, 'evidence.json'), data);
    m.evidence[0].files[0].sha256 = sha256(data);
    return inspectMatrix(root, m, { sha256: digest }).evidence[0];
  }
  assert.equal(verify({ ...device, applicationBuildObserved: undefined }).status, 'unverified');
  assert.equal(verify({ ...device, buildReceipt: { ...device.buildReceipt, sourceHash: suiteHash } }).status, 'unverified');
  assert.equal(verify({ ...device, skipped: ['crash-previous-session-package'] }).status, 'unverified');
  assert.equal(verify({ ...device, hap: { ...hap, sha256: suiteHash } }).status, 'unverified');
  assert.deepEqual(verify(device).deviceApis, [26]);
  assert.equal(verify(device).status, 'verified');
}));
test('missing capabilities, wrong-level references and duplicate identities fail the matrix check', () => withRoot(root => {
  for (const mutate of [m => m.capabilities.pop(), m => m.capabilities.push(m.capabilities[0]),
    m => m.capabilities[0].evidence.host.push('logic'), m => m.evidence.push(m.evidence[0])]) {
    const m = manifest(); mutate(m); assert.equal(inspectMatrix(root, m, { sha256: digest }).matrixValid, false);
  }
}));
test('changed evidence cannot retain verified status and source changes become historical', () => withRoot(root => {
  fs.writeFileSync(path.join(root, 'evidence.json'), '{"status":"failed"}');
  assert.equal(inspectMatrix(root, manifest(), { sha256: digest }).evidence[0].status, 'unverified');
  fs.writeFileSync(path.join(root, 'evidence.json'), '{"status":"passed"}');
  const report = inspectMatrix(root, manifest(), { sha256: sha256('new') });
  assert.equal(report.matrixValid, false); assert.equal(report.evidence[0].status, 'historical');
}));
test('evidence result is checked beyond a valid file hash', () => withRoot(root => {
  const m = manifest(); m.evidence[0].files[0].checks[0].equals = 'failed';
  assert.equal(inspectMatrix(root, m, { sha256: digest }).evidence[0].status, 'unverified');
}));
test('symlink ancestors and traversal are rejected without reading their target', () => withRoot(root => {
  fs.symlinkSync(root, path.join(root, 'link'));
  assert.throws(() => readLocal(root, 'link/evidence.json'), /SYMLINK/);
  assert.throws(() => readLocal(root, '../evidence.json'), /PATH/);
}));
test('independent acceptance cannot be set through a matrix declaration', () => withRoot(root => {
  const m = manifest(); m.evidence[0].level = 'independent';
  for (const c of m.capabilities) { c.evidence.logic = []; c.evidence.independent = ['logic']; }
  const report = inspectMatrix(root, m, { sha256: digest });
  assert.equal(report.matrixValid, false); assert.equal(report.capabilities[0].levels.independent, 'unverified');
}));
function reviewFixture() {
  const datasets = Object.fromEntries(['arkui', 'crash', 'harmony'].map(id => [id, { denominatorHash: sha256(id), cases: [{ id,
    inputHash: sha256(id), provenance: { truthHash: sha256('truth-' + id), independent: true, reviewerId: 'human-fixture-reviewer', url: 'https://example.org/project/' + id },
    realProject: { id: 'fixture-project', manifestPath: 'manifest.json', manifestHash: sha256('manifest'),
      kind: id === 'crash' ? 'real-fault-log' : 'real-project-source' } }] }]));
  const suite = { schemaVersion: 'quallens.acceptance/1.0', id: 'algorithm-fixture-not-acceptance', protocolHash: sha256('protocol'), datasets };
  const record = { schemaVersion: 'quallens.reviewer-record/2', suiteId: suite.id, suiteHash, protocolHash: suite.protocolHash,
    truthHash: reviewTruthHash(suite), reviewerId: 'human-fixture-reviewer', reviewerType: 'human', independent: true,
    reviewMode: 'independent', reviewedAt: '2026-10-01', method: 'test fixture only', signature: 'test fixture only', conflictOfInterest: 'none',
    datasets: Object.entries(datasets).map(([id, d]) => ({ id, totalCases: 1, reviewedCases: 1, denominatorHash: d.denominatorHash,
      disagreements: [], cases: d.cases.map(c => ({ id: c.id, inputHash: c.inputHash, truthHash: c.provenance.truthHash, reviewed: true, verdict: 'confirmed' })) })) };
  return { record, suite };
}
test('complete synthetic metadata verifies only the audit algorithm, not independent accuracy', () => {
  const { record, suite } = reviewFixture(); const report = auditReview(record, suite, { suiteHash, authorIds: ['author'] });
  assert.equal(report.structurallyVerified, true); assert.match(report.boundary, /not accuracy acceptance/);
});

test('candidate identity tracks Demo and native packaging inputs separately from release text', () => withRoot(root => {
  const sh = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  const put = (name, value) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), value);
  };
  sh('init');
  put('package.json', '{"version":"1.2.3"}');
  const demo = 'packages/QualLensDebugKit/entry/src/main/ets/Index.ets';
  put(demo, '// demo');
  put('packages/QualLensDebugKit/build-profile.json5', '{}');
  const harReadme = 'packages/QualLensDebugKit/debugkit/readme.md';
  put(harReadme, 'original');
  put('CHANGELOG.md', 'first');
  sh('add', '.');
  const before = status.productIdentity(root);
  put('CHANGELOG.md', 'second');
  const doc = status.productIdentity(root);
  assert.equal(doc.sha256, before.sha256);
  assert.notEqual(doc.packaging.sha256, before.packaging.sha256);
  put(harReadme, 'changed HAR readme');
  const repack = status.productIdentity(root);
  assert.equal(repack.sha256, doc.sha256);
  assert.notEqual(repack.packaging.sha256, doc.packaging.sha256);
  put(demo, '// changed');
  const app = status.productIdentity(root);
  assert.notEqual(app.sha256, doc.sha256);
  assert.notEqual(app.demo.sha256, doc.demo.sha256);
  put('packages/QualLensDebugKit/build-profile.json5', '{ changed: true }');
  const build = status.productIdentity(root);
  assert.notEqual(build.sha256, app.sha256);
  assert.notEqual(build.build.sha256, app.build.sha256);
}));

test('only a configured external Ed25519 public key authenticates a full review record', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const base = { reviewerId: 'fixture-reviewer', reviewMode: 'independent',
    evaluation: { productSourceHash: digest, outcomesHash: sha256('outcomes') } };
  const trust = { schemaVersion: 'quallens.reviewer-trust/1',
    reviewers: [{ id: base.reviewerId, publicKey: publicKey.export({ format: 'pem', type: 'spki' }) }] };
  assert.equal(verifyReviewerSignature({ ...base, signature: '模拟签署' }, trust), false);
  const signature = 'ed25519:' + sign(null, reviewerMessage(base), privateKey).toString('base64');
  const record = { ...base, signature };
  assert.equal(verifyReviewerSignature(record, undefined), false);
  assert.equal(verifyReviewerSignature(record, trust), true);
  assert.equal(verifyReviewerSignature({ ...record, evaluation: { ...base.evaluation, outcomesHash: suiteHash } }, trust), false);
  assert.equal(verifyReviewerSignature({ ...record, reviewMode: 'simulated' }, trust), false);
});

test('apply needs a passed preparation for the same commit, exact bytes and clean tree', () => withRoot(root => {
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  const files = ['package.json', 'docs/releases/1.2.3.md', 'docs/acceptance/DISTRIBUTION.json'];
  const publicBody = '### 问题修复\n\n- 修复切换窗口后取错诊断证据的问题。\n';
  fs.mkdirSync(path.join(root, 'docs/releases'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs/acceptance'), { recursive: true });
  fs.writeFileSync(path.join(root, files[0]), '{"version":"1.2.3"}');
  fs.writeFileSync(path.join(root, files[1]), publicBody);
  fs.writeFileSync(path.join(root, files[2]), 'fixture');
  fs.writeFileSync(path.join(root, '.gitignore'), '/build/\n/dist/\n');
  git('init');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture');
  const dir = path.join(root, 'dist/quallens-1.2.3');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ['quallens-deveco-plugin-1.2.3.zip', 'quallens-debug-kit-1.2.3.har', 'quallens-cli-1.2.3.tgz',
    'quallens-dsh-plugin-1.2.3.tgz', 'dsh-market-index.json', 'SHA256SUMS']) fs.writeFileSync(path.join(dir, name), name);
  assert.throws(() => release.assertPreparedRelease(root, '1.2.3'), /PREPARATION_REQUIRED/);
  const candidate = release.releaseCandidate(root, '1.2.3');
  assert.equal(candidate.stage, 'stable');
  assert.equal(candidate.tag, 'v1.2.3');
  assert.deepEqual(release.releaseScope('1.2.3-rc.1'), { stage: 'candidate', tag: 'v1.2.3-rc.1',
    channels: ['atomgit', 'gitee', 'github'] });
  assert.throws(() => release.releaseScope('1.2.3-rc.0'), /RELEASE_VERSION/);
  const receipts = path.join(root, 'build');
  fs.mkdirSync(receipts);
  const file = path.join(receipts, 'release-prepared-1.2.3.json');
  const receipt = { schemaVersion: 'quallens.release-preparation/1', status: 'ready', candidate, check: 'passed',
    readiness: 'ready', notes: 'docs/releases/1.2.3.md' };
  fs.writeFileSync(file, JSON.stringify({ ...receipt, readiness: 'pending' }));
  assert.throws(() => release.assertPreparedRelease(root, '1.2.3'), /PREPARATION_REQUIRED/);
  fs.writeFileSync(file, JSON.stringify(receipt));
  const prepared = release.assertPreparedRelease(root, '1.2.3');
  assert.equal(prepared.candidate.commit, candidate.commit);
  assert.equal(prepared.publicBody, publicBody, '公开发行正文应保留冻结 Markdown 的原文');
  fs.appendFileSync(path.join(dir, 'quallens-debug-kit-1.2.3.har'), 'changed');
  assert.throws(() => release.assertPreparedRelease(root, '1.2.3'), /PREPARATION_STALE/);
  fs.appendFileSync(path.join(root, files[1]), 'changed');
  assert.throws(() => release.assertPreparedRelease(root, '1.2.3'), /RELEASE_DIRTY/);
}));
test('zero or partial review, forged dataset counts and duplicates never pass', () => {
  for (const mutate of [r => r.datasets[0].reviewedCases = 0, r => r.datasets[0].totalCases = 100,
    r => r.datasets[0].cases = [], r => r.datasets[1] = structuredClone(r.datasets[0])]) {
    const { record, suite } = reviewFixture(); mutate(record);
    assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
  }
});
test('wrong truth, missing human signature, model reviewer and author reviewer are rejected', () => {
  for (const mutate of [r => r.truthHash = sha256('wrong'), r => r.signature = '', r => r.reviewerType = 'model',
    r => r.datasets[0].cases[0].inputHash = sha256('wrong')]) {
    const { record, suite } = reviewFixture(); mutate(record);
    assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
  }
  const { record, suite } = reviewFixture();
  assert.equal(auditReview(record, suite, { suiteHash, authorIds: [record.reviewerId] }).structurallyVerified, false);
});
test('self-built origins cannot pass merely by declaring independent=true', () => {
  const { record, suite } = reviewFixture(); suite.datasets.arkui.cases[0].provenance.url = 'https://quallens.local/self-built/a';
  assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
  suite.datasets.arkui.cases[0].provenance.url = 'https://example.org/real'; delete suite.datasets.arkui.cases[0].realProject;
  assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
});
test('unresolved disagreements and legacy records stay ineligible', () => {
  const { record, suite } = reviewFixture(); record.datasets[0].disagreements.push('needs-review');
  assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
  record.datasets[0].disagreements = []; record.schemaVersion = 'quallens.reviewer-record/1';
  assert.equal(auditReview(record, suite, { suiteHash }).structurallyVerified, false);
});

test('independent gate stays unverified without logs/review and rejects a fake record', () => withRoot(root => {
  assert.equal(inspectIndependent(root, undefined, digest).status, 'unverified');
  fs.writeFileSync(path.join(root, 'fake.json'), JSON.stringify({ schemaVersion: 'quallens.reviewer-record/2', signature: 'fake', suitePath: 'evidence.json' }));
  assert.equal(inspectIndependent(root, path.join(root, 'fake.json'), digest).status, 'failed');
}));

test('saved matrix must match current evidence instead of retaining a stale verified badge', () => withRoot(root => {
  const report = inspectMatrix(root, manifest(), { sha256: digest, files: 1 });
  fs.mkdirSync(path.join(root, 'docs/acceptance'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/acceptance/STATUS.md'), renderMatrix(report));
  assert.equal(matrixDocumentCurrent(root, report), true);
  fs.writeFileSync(path.join(root, 'evidence.json'), '{\"status\":\"failed\"}');
  assert.equal(matrixDocumentCurrent(root, inspectMatrix(root, manifest(), { sha256: digest, files: 1 })), false);
}));
