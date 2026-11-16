import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectMatrix, sha256, CAPABILITIES, readLocal, renderMatrix, inspectIndependent, matrixDocumentCurrent, inspectTopic4 } from '../../../scripts/acceptance-status.mjs';
import { auditReview, reviewTruthHash } from '../../../scripts/independent-review.mjs';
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
test('matrix validity is distinct from independent or overall acceptance', () => withRoot(root => {
  const report = inspectMatrix(root, manifest(), { sha256: digest, files: 1 });
  assert.equal(report.matrixValid, true); assert.equal(report.exits.capabilityMatrix, 'passed');
  assert.equal(report.exits.overall, 'incomplete'); assert.equal(report.capabilities[0].levels.independent, 'unverified');
  assert.match(renderMatrix(report), /P0 整体：\*\*incomplete/);
}));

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
  device.files = [{ checks: [{ pointer: '/status', equals: 'passed' }, { pointer: '/device/apiVersion', equals: '26.0.0' }] }];
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'API26 execution cannot satisfy API20');
  device.files[0].checks[1].equals = '20';
  assert.equal(inspectTopic4(report, m).status, 'passed');
  device.status = 'historical';
  assert.equal(inspectTopic4(report, m).status, 'incomplete', 'old device records cannot satisfy the current release');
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
