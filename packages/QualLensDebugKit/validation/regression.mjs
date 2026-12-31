import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import * as evaluation from '../../core/src/evaluation.ts';
import { scan } from '../../core/src/scan.ts';
import { docs } from '../../core/src/docs.ts';
import { analyzeGovernance } from '../../core/src/governance/index.ts';
import { discoverParser } from '../../core/src/parser.ts';
import { createRequire } from 'node:module';
import { PerformanceMonitor } from '../debugkit/src/main/ets/Performance.ets';
import { EventStore } from '../debugkit/src/main/ets/EventStore.ets';
import * as consoleHook from '../debugkit/src/main/ets/ConsoleHook.js';
import * as officialLint from '../../../scripts/lint-coverage.mjs';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { encodeIndexedKnowledge } from '../../core/src/knowledge-pack.ts';
import { packKnowledgeIssues } from '../../core/src/knowledge-issues.ts';
import { buildKnowledgeSearch, packKnowledgeSearch } from '../../core/src/knowledge-search.ts';
import { analyzeDiagnostics } from '../../core/src/diagnostics.ts';
import { crash } from '../../core/src/crash.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { inspectReleaseEntries, validateReleaseEvidence } from '../../hvigor-plugin/src/release-guard.ts';

test('validation Release rejects packaged fault and mock fixtures without banning consumer URLs', () => {
  const artifact = (bundleName, payload) => [
    { name: 'module.json', data: Buffer.from(JSON.stringify({ app: { bundleName, debug: false } })) },
    { name: 'ets/modules.abc', data: Buffer.from(payload) }
  ];
  const demo = 'FaultLab DemoSession http://127.0.0.1:18765 https://example.com';
  assert.ok(inspectReleaseEntries(artifact('io.quallens.quality.validation', demo)).length);
  assert.deepEqual(inspectReleaseEntries(artifact('io.quallens.quality.validation', 'ReleaseIndex')), []);
  assert.deepEqual(inspectReleaseEntries(artifact('example.consumer', demo)), []);
  const elf = Buffer.from('\x7fELF\0saveJSObject\0napi_create_reference\0', 'latin1');
  const native = { name: 'libs/arm64-v8a/renamed.so', data: elf };
  assert.ok(inspectReleaseEntries([...artifact('io.quallens.quality.validation', 'ReleaseIndex'), native])
    .some(reason => reason.includes('Native')));
  assert.deepEqual(inspectReleaseEntries([...artifact('example.consumer', 'Entry'), native]), []);
});

test('production packaging does not accept a static audit as device behavior evidence', () => {
  const facts = { contentHash: 'a'.repeat(64), policyIdentity: 'b'.repeat(64), uncompressedBytes: 1024 };
  const checks = ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'];
  const measuredAt = '2026-11-30T00:00:00Z';
  const behavior = { status: 'passed', checks, measuredAt, receiptFile: 'behavior.json', evidenceFiles: ['behavior.json'] };
  const evidence = { schemaVersion: '1.0', contentHash: facts.contentHash, policyIdentity: facts.policyIdentity, behavior };
  const staticAudit = { schemaVersion: 'quallens.release-behavior/1.0', method: 'static-artifact', deviceRun: false,
    measuredAt, candidateContentHash: facts.contentHash, policyIdentity: facts.policyIdentity,
    checks: Object.fromEntries(checks.map(key => [key, true])) };
  assert.throws(() => validateReleaseEvidence(facts, evidence, staticAudit), /EVIDENCE_BEHAVIOR/);
  assert.throws(() => validateReleaseEvidence(facts, evidence), /EVIDENCE_BEHAVIOR/);
  const runtimeShape = { ...staticAudit, method: 'device-runtime', deviceRun: true };
  assert.throws(() => validateReleaseEvidence(facts, evidence,
    { ...runtimeShape, candidateContentHash: 'c'.repeat(64) }), /EVIDENCE_BEHAVIOR/);
  assert.throws(() => validateReleaseEvidence(facts, evidence,
    { ...runtimeShape, checks: { ...runtimeShape.checks, 'business-smoke': false } }), /EVIDENCE_BEHAVIOR/);
  assert.deepEqual(validateReleaseEvidence(facts, evidence, runtimeShape), ['size']);
  assert.deepEqual(validateReleaseEvidence(facts, { ...evidence, behavior: undefined }), ['behavior', 'size']);
});

// Author-created development regressions. Never part of the independent acceptance denominator.
const finding = (start, end) => ({ ruleId: 'risk', file: 'case.ets', start, end });
const scanCase = (id = 'scan') => ({ id, task: 'scan', input: 'case.ets', inputHash: contentHash(id),
  expectedFindings: [finding(0, 10), finding(0, 4)] });
test('overlapping truth uses maximum one-to-one matching, independent of finding order', () => {
  const result = evaluation.evaluateOutcomes([scanCase()], [{ id: 'scan', status: 'completed',
    findings: [finding(0, 4), finding(5, 9)].map(({ start, end, ...rest }) => ({ ...rest, range: { start, end } })) }]);
  assert.equal(result.scan.detected, 2);
});
test('product scoring separates exact ArkUI locations, extra findings and execution gaps', () => {
  const exact = { ruleId: 'risk', file: 'case.ets', range: { start: 0, end: 4 } };
  const broad = { ...exact, range: { start: 0, end: 100 } };
  const wrong = { ...exact, file: 'other.ets' };
  const cases = [scanCase(), { ...scanCase('clean'), expectedFindings: [] }, scanCase('missing'),
    scanCase('failed'), scanCase('partial')].map(c => ({ ...c, expectedFindings: c.expectedFindings.map(f =>
    ({ ...f, actionable: { start: f.start, end: f.end } })) }));
  const outcomes = [{ id: 'scan', status: 'completed', findings: [exact, broad, wrong, exact] },
    { id: 'clean', status: 'completed', findings: [] },
    { id: 'failed', status: 'failed', findings: [exact] },
    { id: 'partial', status: 'incomplete', findings: [exact] }];
  const { scan, product } = evaluation.evaluateOutcomes(cases, outcomes);
  assert.equal(scan.detected, 2);
  assert.equal(scan.falsePositives, 1);
  assert.deepEqual(product.arkui, {
    actionable: 1, annotated: 8, detected: 2, expected: 8, locationRate: .5, discoveryAndLocationRate: .125, duplicateFindings: 1
  });
  assert.deepEqual(product.coverage[0], { task: 'scan', total: 5, completed: 2, incomplete: 1,
    failed: 1, cancelled: 0, queued: 0, running: 0, missing: 1, completionRate: .4 });
  assert.equal(product.harmony.precision, null);
});
test('legacy discovery ranges do not silently become actionable location truth', () => {
  const c = scanCase();
  const found = { ruleId: 'risk', file: 'case.ets', range: { start: 0, end: 4 } };
  const result = evaluation.evaluateOutcomes([c], [{ id: c.id, status: 'completed', findings: [found] }]);
  assert.equal(result.scan.detected, 1);
  assert.equal(result.product.arkui.annotated, 0);
  assert.equal(result.product.arkui.locationRate, null);
  assert.throws(() => evaluation.evaluateOutcomes([{ ...c, expectedFindings: [
    { ...finding(0, 4), actionable: { start: 2, end: 5 } }
  ] }], []), /EVALUATION_FINDING_TRUTH/);
});
test('malformed/duplicate inputs and missing truth cannot silently enter a denominator', () => {
  assert.throws(() => evaluation.evaluateOutcomes([{ ...scanCase(), expectedFindings: undefined }], []));
  assert.throws(() => evaluation.evaluateOutcomes([{ ...scanCase(), expectedFindings: [finding(4, 4)] }], []));
  assert.throws(() => evaluation.evaluateOutcomes([scanCase(), { ...scanCase('other'), inputHash: contentHash('scan') }], []));
  assert.throws(() => evaluation.evaluateOutcomes([scanCase()], [{ id: 'scan', status: 'invented' }]));
});
test('missing, incomplete and refused outcomes stay in both fixed denominators', () => {
  const cases = [scanCase(), { id: 'crash', task: 'crash', input: 'crash.log', inputHash: contentHash('crash'),
    expectedPattern: 'null-dereference' }];
  const result = evaluation.evaluateOutcomes(cases, [{ id: 'crash', status: 'completed', modelStatus: 'refused' }]);
  assert.equal(result.scan.falseNegatives, 2); assert.equal(result.crash.top1Rate, 0);
  assert.equal(result.crash.refusalRate, 1); assert.equal(result.denominatorHash, stableHash(cases));
});
test('Crash scores only explicit evidence-backed rule or completed model decisions', () => {
  const c = { id: 'crash', task: 'crash', input: 'c.log', inputHash: contentHash('c'), expectedPattern: 'JS-NOT-CALLABLE' };
  const answer = { id: c.id, status: 'completed', pattern: c.expectedPattern,
    top1Source: 'rule', evidenceIds: ['fact:message', 'fact:frame:0'], modelStatus: 'not-configured' };
  assert.equal(evaluation.evaluateOutcomes([c], [answer]).crash.top1Rate, 1);
  for (const change of [{ status: 'incomplete' }, { evidenceIds: [] }, { top1Source: undefined },
    { modelStatus: 'failed' }, { modelStatus: 'refused' }, { top1Source: 'model', modelStatus: 'invalid' }])
    assert.equal(evaluation.evaluateOutcomes([c], [{ ...answer, ...change }]).crash.top1Rate, 0);
  assert.equal(evaluation.evaluateOutcomes([c], [{ ...answer, top1Source: 'model', modelStatus: 'completed' }]).crash.top1Rate, 1);
});
test('Crash business truth stays separate from Top1 and keeps missing cases in the denominator', () => {
  const source = { kind: 'frame', identity: 'src/Import.ets:23:4' };
  const rootCause = { responsibility: 'Import.parsePayload', trigger: 'truncated response',
    evidenceIds: ['fact:response', 'fact:frame'] };
  const truth = { incidentHash: contentHash('incident'), source, rootCause, repairRequired: true };
  const make = (id, businessTruth) => ({ id, task: 'crash', input: `${id}.log`, inputHash: contentHash(id),
    expectedPattern: 'JS-JSON-PARSE', businessTruth });
  const cases = [make('correct', truth), make('wrong', truth), make('missing', truth),
    make('insufficient', { incidentHash: truth.incidentHash, rootCause: null, repairRequired: false })];
  const observation = { incidentHash: truth.incidentHash, source, rootCause, suggestion: 'specific',
    repair: { triggerHash: cases[0].inputHash, receiptHash: contentHash('receipt'),
      originalPassed: true, normalPassed: true, negativePassed: true, observationPassed: true } };
  const answer = (id, business) => ({ id, status: 'completed', pattern: 'JS-JSON-PARSE',
    top1Source: 'rule', evidenceIds: ['fact:message'], modelStatus: 'not-configured', business });
  const { crash } = evaluation.evaluateOutcomes(cases, [answer('correct', observation),
    answer('wrong', { ...observation, incidentHash: contentHash('different-incident'),
      rootCause: { ...rootCause, trigger: 'other input' }, repair: { ...observation.repair,
        triggerHash: cases[1].inputHash, negativePassed: false } }),
    { ...answer('insufficient', { suggestion: 'specific' }), status: 'incomplete' }]);
  assert.equal(crash.top1Rate, .5);
  assert.deepEqual(crash.business.acquisition, { total: 4, correct: 1, wrong: 1, correctRate: .25, wrongRate: .25 });
  assert.equal(crash.business.sourceLocation.rate, 1 / 3);
  assert.equal(crash.business.rootCause.rate, 1 / 3);
  assert.equal(crash.business.repair.rate, 1 / 3);
  assert.equal(crash.business.insufficientEvidence.wrongSuggestionRate, 1);
  assert.notEqual(evaluation.truthHash(cases[0]), evaluation.truthHash(make('correct', {
    ...truth, rootCause: { ...rootCause, trigger: 'changed' } })));
});
test('independent acceptance requires prior frozen truth, separate reviewer and clean provenance', () => {
  const cases = [scanCase()];
  const dataset = { schemaVersion: '1.0', id: 'development', frozenAt: null, cases };
  const audit = evaluation.auditDataset(dataset, { evaluatedAt: new Date().toISOString(),
    knowledgeHashes: [], knowledgeUrls: [], developmentHashes: [], authorIds: ['rule-author'] });
  assert.equal(audit.eligible, false);
  assert.ok(audit.blockers.length);
});
test('developer self-review is explicit and is never reported as official independent acceptance', () => {
  const { suite, outcomes } = acceptanceFixture();
  suite.reviewMode = 'developer-self-review';
  suite.reviewerId = 'rule-author';
  for (const dataset of Object.values(suite.datasets)) {
    dataset.reviewMode = 'developer-self-review';
    for (const c of dataset.cases) {
      c.provenance.independent = false;
      c.provenance.reviewerId = 'rule-author';
      c.provenance.reviewMode = 'developer-self-review';
    }
    dataset.denominatorHash = stableHash(dataset.cases);
  }
  suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
  const result = evaluation.evaluateAcceptance(suite, outcomes, { ...evalContext, authorIds: ['rule-author'] });
  assert.equal(result.audit.eligible, true);
  assert.equal(result.audit.independent, false);
  assert.equal(result.audit.officialEligible, false);
  assert.equal(result.status, 'passed-self-review');
});
test('reviewed truth cannot be changed after review, and known knowledge sources block acceptance', () => {
  const c = scanCase();
  c.provenance = { url: 'https://example.com/independent/case', sourceHash: contentHash('independent-source'),
    acquiredAt: '2026-10-01T00:00:00Z', independent: true, contamination: [],
    reviewerId: 'separate-reviewer', reviewedAt: '2026-10-02T00:00:00Z', truthHash: evaluation.truthHash(c) };
  const dataset = { schemaVersion: '1.0', id: 'audit-fixture', frozenAt: '2026-10-03T00:00:00Z',
    cases: [c], denominatorHash: stableHash([c]) };
  const context = { evaluatedAt: '2026-10-04T00:00:00Z', knowledgeHashes: [], knowledgeUrls: [],
    developmentHashes: [], authorIds: ['rule-author'] };
  assert.equal(evaluation.auditDataset(dataset, context).eligible, true);
  assert.equal(evaluation.auditDataset(dataset, { ...context, knowledgeUrls: [c.provenance.url] }).eligible, false);
  c.expectedFindings[0].end = 11;
  assert.equal(evaluation.auditDataset(dataset, context).eligible, false);
});
const evalContext = { evaluatedAt: '2026-10-05T00:00:00Z', knowledgeHashes: [], knowledgeUrls: [],
  developmentHashes: [], authorIds: ['rule-author'] };
function acceptanceFixture() {
  const cases = {
    arkui: [{ ...scanCase('arkui'), expectedFindings: [finding(0, 10)] }],
    crash: [{ id: 'crash', task: 'crash', input: 'c.log', inputHash: contentHash('c'), expectedPattern: 'JS-NOT-CALLABLE' }],
    harmony: [20, 26].map(api => ({ id: `h${api}`, task: 'harmony', input: `h${api}.log`,
      inputHash: contentHash(`h${api}`), system: { api, scenario: 'freeze' },
      expectedIssues: [{ mechanism: 'mutex-cycle', location: { kind: 'resource', identity: 'mutex:42' } }] }))
  };
  const datasets = Object.fromEntries(Object.entries(cases).map(([name, items]) => {
    for (const c of items) c.provenance = { url: `https://example.com/${c.id}`,
      sourceHash: contentHash(`source-${c.id}`), acquiredAt: '2026-10-01', independent: true,
      contamination: [], reviewerId: 'independent-reviewer', reviewedAt: '2026-10-02', truthHash: evaluation.truthHash(c) };
    return [name, { schemaVersion: '1.0', id: name, frozenAt: '2026-10-03',
      cases: items, denominatorHash: stableHash(items) }];
  }));
  const suite = { schemaVersion: 'quallens.acceptance/1.0', id: 'algorithm-fixture-not-real-acceptance',
    frozenAt: '2026-10-04', reviewerId: 'independent-reviewer', reviewedAt: '2026-10-03',
    datasets, strata: [20, 26].map(api => ({ api, scenario: 'freeze', minCases: 1 })) };
  const outcomes = {
    arkui: [{ id: 'arkui', status: 'completed', findings: [{ ruleId: 'risk', file: 'case.ets', range: { start: 2, end: 4 } }] }],
    crash: [{ id: 'crash', status: 'completed', pattern: 'JS-NOT-CALLABLE', top1Source: 'rule',
      modelStatus: 'not-configured', evidenceIds: ['fact:message', 'fact:frame:0'] }],
    harmony: [20, 26].map(api => ({ id: `h${api}`, status: 'completed',
      issues: [{ mechanism: 'mutex-cycle', api, location: { kind: 'resource', identity: 'mutex:42' }, evidenceIds: ['wait-line:3'] }] }))
  };
  return { suite, outcomes };
}
test('separate frozen datasets and reviewed strata govern double80 and double90, never a mixed list', () => {
  assert.equal(typeof evaluation.acceptanceProtocolHash, 'function');
  const { suite, outcomes } = acceptanceFixture();
  suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
  const result = evaluation.evaluateAcceptance(suite, outcomes, evalContext);
  assert.equal(result.status, 'passed');
  assert.equal(result.gates.double80, true);
  assert.equal(result.gates.double90, true);
  assert.equal(result.metrics.harmony.byStratum.length, 2);
  outcomes.harmony[1].issues[0].location.identity = 'mutex:99';
  const wrongLocation = evaluation.evaluateAcceptance(suite, outcomes, evalContext);
  assert.equal(wrongLocation.metrics.harmony.harmony.discoveryRate, 1);
  assert.equal(wrongLocation.metrics.harmony.harmony.localizationRate, .5);
  assert.equal(wrongLocation.gates.double90, false);
  // A run that produced no evidenced result (failed) must not inflate discovery.
  outcomes.harmony[1].status = 'failed';
  const partial = evaluation.evaluateAcceptance(suite, outcomes, evalContext);
  assert.equal(partial.metrics.harmony.harmony.discoveryRate, .5);
  assert.equal(partial.metrics.harmony.harmony.localizationRate, .5);
  // An `incomplete` run still credits evidenced mechanisms (e.g. a freeze log identifies the
  // blocking mechanism without confirming root cause).
  outcomes.harmony[1].status = 'incomplete';
  const identified = evaluation.evaluateAcceptance(suite, outcomes, evalContext);
  assert.equal(identified.metrics.harmony.harmony.discoveryRate, 1);
  assert.equal(evaluation.evaluateAcceptance(suite, undefined, evalContext).gates.double80, null);
});
test('qualification blocks overlap, protocol edits, empty strata, version drift and unreviewed truth', () => {
  assert.equal(typeof evaluation.evaluateAcceptance, 'function');
  for (const change of [
    s => { s.datasets.crash.cases[0].inputHash = s.datasets.arkui.cases[0].inputHash; },
    s => { s.datasets.crash.cases[0].provenance.sourceHash = s.datasets.arkui.cases[0].provenance.sourceHash; },
    s => { s.datasets.crash.cases[0].provenance.url = s.datasets.arkui.cases[0].provenance.url; },
    s => { s.datasets.crash.cases[0].contextHash = s.datasets.arkui.cases[0].inputHash; },
    s => { s.strata.push({ api: 24, scenario: 'heap', minCases: 1 }); },
    s => { s.strata = []; },
    s => { s.datasets.harmony.cases[0].system.api = 19; },
    s => { s.datasets.harmony.cases[0].expectedIssues[0].location.identity = 'unreviewed'; },
    s => { s.datasets.arkui.cases.push(s.datasets.crash.cases[0]); }
  ]) {
    const { suite, outcomes } = acceptanceFixture();
    suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
    change(suite);
    const result = evaluation.evaluateAcceptance(suite, outcomes, evalContext);
    assert.equal(result.status, 'blocked-qualification');
    assert.equal(result.metrics, null);
    assert.equal(result.gates.double80, null);
  }
  const { suite, outcomes } = acceptanceFixture();
  suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
  outcomes.harmony[0].issues[0].api = 26;
  assert.equal(evaluation.evaluateAcceptance(suite, outcomes, evalContext).metrics.harmony.harmony.discoveryRate, .5);
});
test('Harmony finding and location matching is one-to-one, bounded, and keeps negative cases', () => {
  assert.equal(typeof evaluation.evaluateAcceptance, 'function');
  const c = { id: 'h', task: 'harmony', input: 'h.log', inputHash: contentHash('h'), system: { api: 20, scenario: 'lifecycle' },
    expectedIssues: [0, 1].map(i => ({ mechanism: 'leak', location: { kind: 'source', identity: 'a.ets', start: i * 10, end: i * 10 + 8 } })) };
  const issue = { mechanism: 'leak', api: 20, location: { kind: 'source', identity: 'a.ets', start: 1, end: 2 }, evidenceIds: ['source:1'] };
  const scored = evaluation.evaluateOutcomes([c], [{ id: 'h', status: 'completed', issues: [issue, issue] }]);
  assert.equal(scored.harmony.detected, 1); assert.equal(scored.harmony.localized, 1);
  assert.equal(scored.harmony.localizationRate, 0); // A case requires all expected locations.
  const negative = { ...c, expectedIssues: [] };
  assert.equal(evaluation.evaluateOutcomes([negative], [{ id: 'h', status: 'completed', issues: [issue] }]).harmony.falsePositives, 1);
  assert.throws(() => evaluation.evaluateOutcomes([{ ...c, system: { api: 19, scenario: 'lifecycle' } }], []));
  assert.throws(() => evaluation.evaluateOutcomes([c], [{ id: 'h', status: 'completed', issues: [{ ...issue, api: '20' }] }]));
});
test('product Harmony precision uses evidenced claims and keeps API gaps separate from location errors', () => {
  const frame = { kind: 'frame', identity: 'lib:entry' };
  const c = { id: 'h20', task: 'harmony', input: 'h20.log', inputHash: contentHash('h20'),
    system: { api: 20, scenario: 'lifecycle' }, expectedIssues: [{ mechanism: 'leak', location: frame }] };
  const negative = { ...c, id: 'h20-clean', inputHash: contentHash('clean20'), expectedIssues: [] };
  const other = { ...c, id: 'h26', inputHash: contentHash('h26'), system: { api: 26, scenario: 'lifecycle' } };
  const issue = { mechanism: 'leak', api: 20, location: { ...frame, identity: 'lib:other' }, evidenceIds: ['frame:0'] };
  const outcome = { id: c.id, status: 'incomplete', issues: [issue, issue,
    { ...issue, mechanism: 'unproven', evidenceIds: [] }] };
  const { harmony, product } = evaluation.evaluateOutcomes([c, negative, other],
    [outcome, { id: negative.id, status: 'completed', issues: [issue] }]);
  assert.equal(harmony.localized, 0);
  assert.deepEqual(product.harmony, { detected: 1, scoredClaims: 2, precision: .5, claimsWithoutEvidence: 1 });
  assert.deepEqual(product.harmonyByStratum.map(s => [s.api, s.precision]), [[20, .5], [26, null]]);
  assert.deepEqual(product.coverage.map(s => [s.api, s.completed, s.incomplete, s.missing]), [[20, 1, 1, 0], [26, 0, 0, 1]]);
});
test('Crash outcome extraction verifies the original run, input and every cited fact', async () => {
  assert.equal(typeof evaluation.outcomeFromRun, 'function');
  const text = 'Error name:TypeError\nError message:value is not callable\nStacktrace:\n at run (Page.ets:1:1)';
  const c = { id: 'c', task: 'crash', input: 'c.log', inputHash: contentHash(text), expectedPattern: 'JS-NOT-CALLABLE' };
  const run = await crash({ projectRoot: '.', text });
  const outcome = evaluation.outcomeFromRun(c, run);
  assert.equal(evaluation.evaluateOutcomes([c], [outcome]).crash.top1Rate, 1);
  assert.throws(() => evaluation.outcomeFromRun({ ...c, inputHash: contentHash('other') }, run), /EVALUATION_RUN/);
  const missing = structuredClone(run); missing.evidence = [];
  assert.throws(() => evaluation.outcomeFromRun(c, missing), /EVALUATION_RUN/);
  const invented = structuredClone(run); invented.data.top1.pattern.id = 'invented';
  assert.throws(() => evaluation.outcomeFromRun(c, invented), /EVALUATION_RUN/);
});
test('Harmony manual report extraction is bound to run bytes and pointers, with separate review and version evidence', () => {
  assert.equal(typeof evaluation.outcomeFromRun, 'function');
  const { suite } = acceptanceFixture(), c = suite.datasets.harmony.cases[0];
  const run = { taskType: 'deep', status: 'completed', inputHash: contentHash('request'),
    finishedAt: '2026-10-04', evidence: [{ id: 'input', contentHash: c.inputHash, inputHash: contentHash('request'), missing: [] }],
    data: { details: { cycle: 'mutex:42' } }, findings: [] };
  const extraction = { issues: [{ mechanism: 'mutex-cycle', api: 20, location: c.expectedIssues[0].location, evidenceIds: ['input'] }],
    pointers: ['/data/details/cycle'], reviewerId: 'result-reviewer', reviewedAt: '2026-10-05',
    runHash: stableHash(run) };
  const got = evaluation.outcomeFromRun(c, run, extraction, evalContext);
  assert.equal(evaluation.evaluateOutcomes([c], [got]).harmony.localizationRate, 1);
  for (const change of [{ runHash: contentHash('wrong') }, { pointers: ['/invented'] }, { reviewerId: 'rule-author' },
    { reviewedAt: '2026-10-03' }, { pointers: ['/data/details/cycle'], issues: [{ ...extraction.issues[0], evidenceIds: ['invented'] }] }])
    assert.throws(() => evaluation.outcomeFromRun(c, run, { ...extraction, ...change }, evalContext), /EVALUATION_RUN/);
  assert.throws(() => evaluation.outcomeFromRun(c, run), /EVALUATION_RUN/);
});
test('evaluation command audits three datasets, seals no rewritten truth, and rejects unbound outcome claims', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-evaluation-fixture-'));
  try {
    const { suite } = acceptanceFixture();
    suite.authorIds = ['rule-author'];
    suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
    // All files here are algorithm fixtures; their declared identities are not independent acceptance evidence.
    for (const [file, text] of [['case.ets', 'arkui-data-with-enough-range'], ['c.log', 'c'], ['h20.log', 'h20'], ['h26.log', 'h26']])
      await fs.writeFile(path.join(root, file), text);
    const s = suite.datasets.arkui.cases[0]; s.inputHash = contentHash('arkui-data-with-enough-range');
    s.provenance.truthHash = evaluation.truthHash(s);
    suite.datasets.arkui.denominatorHash = stableHash([s]); suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
    await fs.writeFile(path.join(root, 'suite.json'), JSON.stringify(suite));
    await fs.writeFile(path.join(root, 'knowledge.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [] })));
    const run = argument => spawnSync(process.execPath, ['packages/QualLensDebugKit/validation/run.mjs', 'evaluate.mjs',
      path.join(root, 'suite.json'), argument, path.join(root, 'knowledge.gz'), root], { encoding: 'utf8', timeout: 30000 });
    const waiting = run('-');
    assert.equal(waiting.status, 0, waiting.stderr);
    assert.equal(JSON.parse(waiting.stdout).status, 'awaiting-outcomes');
    assert.equal(JSON.parse(waiting.stdout).gates.double80, null);
    await fs.writeFile(path.join(root, 'results.json'), JSON.stringify({ startedAt: '2026-10-05', finishedAt: new Date().toISOString(),
      protocolHash: suite.protocolHash, outcomes: { arkui: [{ id: 'arkui', inputHash: s.inputHash, status: 'completed' }], crash: [], harmony: [] } }));
    const unbound = run(path.join(root, 'results.json'));
    assert.notEqual(unbound.status, 0); assert.match(unbound.stderr, /EVALUATION_RUN_ARTIFACT/);
    const crashText = 'Error name:TypeError\nError message:value is not callable\nStacktrace:\n at run (Page.ets:1:1)';
    const original = await crash({ projectRoot: root, text: crashText }), originalText = JSON.stringify(original);
    const crashCase = suite.datasets.crash.cases[0]; crashCase.inputHash = contentHash(crashText);
    crashCase.provenance.truthHash = evaluation.truthHash(crashCase);
    suite.datasets.crash.denominatorHash = stableHash([crashCase]);
    suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
    await fs.writeFile(path.join(root, 'c.log'), crashText);
    await fs.writeFile(path.join(root, 'crash-run.json'), originalText);
    await fs.writeFile(path.join(root, 'suite.json'), JSON.stringify(suite));
    const envelope = { startedAt: '2026-10-05', finishedAt: original.finishedAt,
      protocolHash: suite.protocolHash, outcomes: { arkui: [], harmony: [], crash: [{
        id: crashCase.id, inputHash: crashCase.inputHash, runPath: 'crash-run.json', runHash: contentHash(originalText)
      }] } };
    await fs.writeFile(path.join(root, 'results.json'), JSON.stringify(envelope));
    const scored = run(path.join(root, 'results.json'));
    assert.equal(scored.status, 3, scored.stderr);
    assert.equal(JSON.parse(scored.stdout).metrics.crash.crash.top1Rate, 1);
    assert.equal(JSON.parse(scored.stdout).metrics.arkui.scan.falseNegatives, 1);
    assert.equal(JSON.parse(scored.stdout).gates.double90, false);
    await t.test('a run window opened before the suite is frozen cannot score', async () => {
      await fs.writeFile(path.join(root, 'results.json'), JSON.stringify({ ...envelope, startedAt: '2026-10-03' }));
      const early = run(path.join(root, 'results.json'));
      assert.equal(early.status, 1, early.stderr);
      assert.match(early.stderr, /EVALUATION_RUN_WINDOW/);
    });
    await t.test('a report that finishes beyond the declared run window cannot score', async () => {
      const finishedAt = new Date(Date.parse(original.startedAt) - 1).toISOString();
      await fs.writeFile(path.join(root, 'results.json'), JSON.stringify({ ...envelope, finishedAt }));
      const late = run(path.join(root, 'results.json'));
      assert.equal(late.status, 1, late.stderr);
      assert.match(late.stderr, /EVALUATION_RUN_TIME/);
    });
    suite.datasets.arkui.cases[0].expectedFindings[0].end = 11;
    await fs.writeFile(path.join(root, 'suite.json'), JSON.stringify(suite));
    const freeze = run('--freeze');
    assert.notEqual(freeze.status, 0);
    assert.equal(await fs.stat(path.join(root, 'suite.json.frozen.json')).then(() => true, () => false), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('evaluation reads the indexed knowledge pack and rejects provenance overlap', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-evaluation-indexed-'));
  try {
    const { suite } = acceptanceFixture(), item = suite.datasets.arkui.cases[0];
    suite.authorIds = ['rule-author'];
    const docsBase = 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/';
    item.provenance.url = docsBase + 'bpta-component-nesting-optimization';
    const caseText = 'arkui-data-with-enough-range';
    item.inputHash = contentHash(caseText);
    item.provenance.truthHash = evaluation.truthHash(item);
    suite.datasets.arkui.denominatorHash = stableHash([item]);
    suite.protocolHash = evaluation.acceptanceProtocolHash(suite);
    for (const [file, text] of [['case.ets', caseText], ['c.log', 'c'], ['h20.log', 'h20'], ['h26.log', 'h26'],
      ['suite.json', JSON.stringify(suite)]]) await fs.writeFile(path.join(root, file), text);
    const text = '# 独立评审知识对照\n一段真实索引结构所需的测试正文。';
    const knowledge = { paths: ['reference/review-fixture.md'], hash: contentHash(text), kind: 'bundled-reference', text };
    const search = packKnowledgeSearch(buildKnowledgeSearch([knowledge])), issues = packKnowledgeIssues([]);
    const knowledgeFile = path.join(root, 'knowledge.json.gz');
    for (const [url, status] of [[docsBase + 'bpta-lazyforeach-optimization', 0], [item.provenance.url, 2]]) {
      const { text, ...source } = knowledge;
      await fs.writeFile(knowledgeFile, encodeIndexedKnowledge({ schemaVersion: '1.0',
        sources: [{ ...source, url, body: gzipSync(text).toString('base64') }], search, issues }));
      const result = spawnSync(process.execPath, ['packages/QualLensDebugKit/validation/run.mjs', 'evaluate.mjs',
        path.join(root, 'suite.json'), '-', knowledgeFile, root], { encoding: 'utf8', timeout: 30000 });
      assert.equal(result.status, status, result.stderr);
      const audit = JSON.parse(result.stdout);
      assert.equal(audit.status, status === 0 ? 'awaiting-outcomes' : 'blocked-qualification');
      if (status === 2) assert.ok(audit.audit.datasets.arkui.cases[0].missing.includes('KNOWLEDGE_OR_DEVELOPMENT_OVERLAP'));
      assert.equal(audit.metrics, null);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('official URL slugs with underscores load and remain searchable with their source hash', () => {
  const text = '# 应用包体积优化\n包体积资源压缩，构建测量。';
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [{ paths: ['official/best-practices/bpta-decrease_pakage_size.md'],
    hash: contentHash(text), kind: 'official-reference', text,
    url: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-decrease_pakage_size' }] });
  assert.equal(index.search('包体积')[0].sourceHash, contentHash(text));
  const result = analyzeDiagnostics('APP_LAUNCH MAIN_THREAD_JANK SCROLL_JANK BATTERY_USAGE Permission denied fileAccess', index);
  for (const category of ['startup-performance', 'main-thread-jank', 'scroll-jank', 'power', 'permission', 'arkweb-security'])
    assert.ok(result.signals.includes(category), category);
});
test('an exact article title survives the document shortlist and ranks before generic mentions', () => {
  const sources = Array.from({ length: 40 }, (_, i) => {
    const text = `# 通用资料 ${i}\n参考高性能JSON解析相关说明。`;
    return { paths: [`reference/${i}.md`], hash: contentHash(text), kind: 'bundled-reference', text };
  });
  const text = '# 高性能JSON解析\n数据到达时解析，不在渲染期重复执行。';
  sources.push({ paths: ['official/json.md'], hash: contentHash(text), kind: 'official-reference', text });
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources });
  assert.equal(index.search('高性能JSON解析')[0].source, 'official/json.md');
});
test('knowledge matches SDK versions without mistaking protocol IDs and error numbers for APIs', () => {
  const text = '# ArkWeb executeAIPageCommand\nAPI02 定义 JSON 命令协议。要求 API26.0.0，适用 HarmonyOS 6.1.0.125。错误说明提到 API 15500001。';
  const index = new KnowledgeIndex({ schemaVersion: '1.0', sources: [{
    paths: ['reference/arkweb.md'], hash: contentHash(text), kind: 'bundled-reference', text
  }] });
  assert.deepEqual(index.search('executeAIPageCommand')[0].versions, ['API26.0.0', 'HarmonyOS 6.1.0.125']);
});
test('interleaved window events carry their own context; unrelated logs stay unassigned', () => {
  let wall = 9000, monotonic = 100;
  const events = new EventStore('windows', () => wall, 20, 8192, 60000, () => monotonic);
  events.record('navigation', 'A', '', '', 'info', 'entry', { windowId: 'a', page: 'list' });
  wall = 1000; monotonic += 10;
  events.mark('B', 'trace-b', { windowId: 'b', page: 'details' });
  events.log('info', 'entry', 'async A', 'trace-a', { windowId: 'a', page: 'list' });
  events.log('info', 'entry', 'unrelated');
  assert.deepEqual(events.timeline().map(e => [e.windowId, e.page, e.traceId, e.timestamp, e.monotonicMs]), [
    ['a', 'list', '', 9000, 100], ['b', 'details', 'trace-b', 1000, 110],
    ['a', 'list', 'trace-a', 1000, 110], ['unknown', 'unknown', '', 1000, 110]
  ]);
});
test('optional console attachment leaves the existing owner active and can be reacquired', () => {
  const original = console.info, args = [], first = [], second = [], failures = [];
  const platform = (...values) => { args.push(values); return 7; };
  let detachFirst, detachAgain;
  try {
    console.info = platform;
    detachFirst = consoleHook.attachConsole((kind, text) => first.push([kind, text]));
    const skipped = consoleHook.attachOptionalConsole((kind, text) => second.push([kind, text]),
      error => failures.push(error.message));
    assert.equal(skipped, undefined);
    assert.equal(console.info('hello', 42), 7);
    detachFirst();
    assert.equal(console.info, platform);
    detachAgain = consoleHook.attachOptionalConsole((kind, text) => second.push([kind, text]),
      error => failures.push(error.message));
    assert.equal(console.info('next'), 7);
    assert.deepEqual(args, [['hello', 42], ['next']]);
    assert.deepEqual(first, [['info', 'hello 42']]);
    assert.deepEqual(second, [['info', 'next']]);
    assert.deepEqual(failures, ['CONSOLE_ALREADY_ATTACHED']);
  } finally {
    detachAgain?.(); detachFirst?.(); console.info = original;
  }
});
test('sample durations use uptime and a quiet window does not turn resume into a frame gap', async () => {
  let wall = 9000, now = 0;
  const events = new EventStore('windows', () => wall, 20, 8192, 60000, () => now);
  const monitor = new PerformanceMonitor({ sample: async () => {
    wall -= 1000; now += 8;
    return { cpuPercent: 1, pssBytes: 2, heapBytes: 3 };
  }, capture: async () => { throw Error('unused'); } }, events, () => wall, () => now);
  try {
    monitor.setActive(true, false);
    const window = { windowId: 'a', page: 'list' };
    now = 10; monitor.frame(now, window); now = 100; monitor.frame(now, window);
    now = 120; await monitor.sampleNow();
    now = 1000; await monitor.sampleNow();
    now = 1100; monitor.frame(now, window);
    now = 1120; monitor.frame(now, { windowId: 'b', page: 'details' });
    now = 1140; await monitor.sampleNow();
    const [first, idle, resumed] = monitor.samples();
    assert.equal(first.sampleCostMs, 8);
    assert.equal(first.frameWindowMs, 128);
    assert.equal(first.maxFrameGapMs, 90);
    assert.equal(idle.fps, -1);
    assert.equal(resumed.maxFrameGapMs, 0);
    assert.deepEqual(events.timeline().filter(e => e.kind === 'frame-gap').map(e => [e.windowId, e.page]),
      [['a', 'list']]);
  } finally { monitor.dispose(); }
});
test('performance recovers after sample failure; cross-sample gaps and stale timestamps are handled', async () => {
  let now = 1000, fail = true;
  const adapter = { sample: async () => {
    if (fail) throw Error('unavailable');
    return { cpuPercent: 1, pssBytes: 2, heapBytes: 3 };
  }, capture: async () => { throw Error('not used'); } };
  const events = new EventStore('development', () => now);
  const monitor = new PerformanceMonitor(adapter, events, () => now);
  monitor.setActive(true, false);
  await monitor.sampleNow(); assert.equal(monitor.status, 'unavailable');
  fail = false;
  monitor.frame(10); monitor.frame(20);
  now = 2000; await monitor.sampleNow();
  assert.equal(monitor.status, 'collecting');
  monitor.frame(15); monitor.frame(150);
  now = 3000; await monitor.sampleNow();
  assert.equal(monitor.samples()[1].maxFrameGapMs, 130);
  assert.equal(monitor.samples()[1].fps, 1);
  monitor.setActive(false); monitor.setActive(true, false);
  monitor.frame(1000); now = 4000; await monitor.sampleNow();
  assert.equal(monitor.samples()[2].maxFrameGapMs, 0);
  assert.equal(events.timeline().filter(event => event.kind === 'frame-gap').length, 1,
    'frame-gap events are rate limited to one per 30 seconds');
  monitor.dispose();
});
test('performance bounds the retained JSON by both sample count and bytes across repeated trimming', async () => {
  let now = 1700000000000;
  const adapter = { sample: async () => ({ cpuPercent: now % 91, pssBytes: now % 131071, heapBytes: now }),
    capture: async () => { throw Error('unused'); } };
  const create = (maxSamples, maxBytes) => {
    const monitor = new PerformanceMonitor(adapter, new EventStore('history', () => now), () => now);
    monitor.configure({ intervalMs: 1000, maxSamples, maxBytes, maxWorkPercent: 5, heapThresholdBytes: 0 });
    monitor.setActive(true, false);
    return monitor;
  };
  const source = create(600, 1048576), countBound = create(10, 131072), byteBound = create(600, 4096);
  try {
    for (let index = 0; index < 320; index++) {
      now += 1000 + index;
      await source.sampleNow(); await countBound.sampleNow(); await byteBound.sampleNow();
      if (index % 16 !== 0 && index !== 319) continue;
      const all = source.samples();
      const byteExpected = [...all];
      while (Buffer.byteLength(JSON.stringify(byteExpected)) > 4096) byteExpected.shift();
      assert.deepEqual(byteBound.samples(), byteExpected);
      assert.deepEqual(countBound.samples(), all.slice(-10));
    }
    const read = byteBound.samples();
    read[0].heapBytes = -5;
    assert.notEqual(byteBound.samples()[0].heapBytes, -5);
  } finally { [source, countBound, byteBound].forEach(monitor => monitor.dispose()); }
});
test('official Lint coverage cannot pass a clean-looking zero-file run or missing fixture warning', () => {
  const { lintCoverage } = officialLint;
  const dir = path.resolve('packages/QualLensDebugKit');
  const file = 'src/main/ets/Risk.ets', rule = 'fixture-rule';
  const inputs = [[file, 'a'.repeat(64)]];
  const result = (filesChecked, issues) => ({
    summary: { filesChecked, issues: issues.length, warnings: issues.length, errors: 0, suggestions: 0 }, issues
  });
  const empty = lintCoverage(dir, inputs, result(0, []));
  assert.equal(empty.status, 'incomplete');
  assert.equal(empty.inputCount, 1);
  assert.equal(empty.reportedFiles, 0);
  const positive = { file, rule, line: 6, column: 2, positive: true };
  assert.equal(lintCoverage(dir, inputs, result(1, []), [positive]).status, 'failed');
  const warning = { file: path.join(dir, file), line: 6, column: 2, rule, severity: 'Warning' };
  const good = lintCoverage(dir, inputs, result(1, [warning]), [positive]);
  assert.equal(good.status, 'passed');
  assert.equal(lintCoverage(dir, inputs, result(1, [{ ...warning, column: 3 }]), [positive]).status, 'failed',
    'a warning on the wrong column is not the positive control');
  assert.deepEqual(good.diagnostics, [{ file, line: 6, column: 2, rule, severity: 'Warning' }]);
  assert.equal(lintCoverage(dir, [[file, 'b'.repeat(64)]], result(1, [])).inputHash === good.inputHash, false);
  assert.equal(lintCoverage(dir, inputs, result(1, [{ ...warning, file: '/private/other.ets' }])).status, 'failed');
  // 无逐文件清单时，有一条发现只证明这一份文件参与检查。
  assert.equal(lintCoverage(dir, [...inputs, ['Else.ets', 'd'.repeat(64)]], result(2, [warning])).status,
    'incomplete');
});
test('official Lint fixture controls follow distinct declarations, not old line numbers or other components', async () => {
  const root = path.resolve('packages/QualLensDebugKit');
  const file = 'entry/src/main/ets/components/LabExamples.ets';
  const rule = '@performance/avoid-overusing-custom-component-check';
  const source = await fs.readFile(path.join(root, file), 'utf8');
  const probe = (text, diagnostics) => {
    const checks = officialLint.componentControls(file, text);
    const issues = diagnostics.map(([name, columnDelta = 0]) => {
      const rows = text.split('\n');
      const row = rows.findIndex(line => line.startsWith('export struct ' + name + ' {'));
      assert.notEqual(row, -1, name);
      return { file, rule, severity: 'Warning', line: row + 1, column: rows[row].indexOf(name) + 1 + columnDelta };
    });
    return officialLint.lintCoverage(root, [[file, contentHash(text)]], {
      summary: { filesChecked: 1, issues: issues.length, warnings: issues.length, errors: 0, suggestions: 0 }, issues
    }, checks);
  };
  const positives = [['NestedLabLayout'], ['OfficialLintLeaf']];
  for (const text of [source, '// unrelated line\n\n' + source]) {
    assert.equal(probe(text, positives).status, 'passed');
    assert.ok(probe(text, positives.slice(0, 1)).gaps.includes('LINT_POSITIVE_CONTROL_MISSING'));
    assert.ok(probe(text, [...positives, ['FanoutLabSummary']]).gaps.includes('LINT_NEGATIVE_CONTROL_HIT'));
    assert.ok(probe(text, [...positives, ['StableLabRows']]).gaps.includes('LINT_NEGATIVE_CONTROL_HIT'));
  }
  assert.equal(probe(source.replace('struct OfficialLintLeaf {', 'struct RemovedLeaf {'), positives.slice(0, 1)).status,
    'failed', 'removing the fixture itself must not shrink the gate');
  assert.equal(probe(source + '\nexport struct StableLabRows {\n}\n', positives).status, 'failed',
    'an ambiguous negative anchor is not a clean control');
});
test('official Lint DemoSession registration rollback waits in reverse order and preserves the registration error', async () => {
  // 只执行产品类的存储初始化路径；系统文件与数据库由已备齐的测试资源替代。
  const ts = createRequire(path.resolve('package.json'))('typescript');
  const { runInNewContext } = await import('node:vm');
  const source = await fs.readFile('packages/QualLensDebugKit/entry/src/main/ets/DemoSession.ets', 'utf8');
  const ast = ts.createSourceFile('DemoSession.ts', source, ts.ScriptTarget.Latest, true);
  const actual = ast.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'DemoSession');
  const js = ts.transpileModule(actual.getText(ast).replace(/^export /, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const session = runInNewContext(js + '\nDemoSession.prototype', {
    preferences: { getPreferences: async () => ({ has: async () => true }) },
    fileIo: { access: async () => true }
  });
  const kit = { createPreferencesResource: () => 'prefs', createDatabaseTableResource: () => 'notes',
    createCacheDirectoryResource: () => 'cache' };
  for (const failedAt of [2, 3, 0]) {
    const registered = [], events = [], pending = [];
    const failure = Error('registration'), cleanup = Error('cleanup');
    const runtime = { storage: { register(id) {
      if (registered.length + 1 === failedAt) throw failure;
      registered.push(id);
      return async () => {
        events.push('start:' + id);
        await new Promise(resolve => pending.push(resolve));
        events.push('end:' + id);
        if (id === 'notes') throw cleanup;
      };
    } } };
    let outcome;
    const instance = Object.assign(Object.create(session), { context: { cacheDir: 'cache' },
      database: { executeSql: async () => {} }, report: error => events.push(error) });
    const finished = instance.initializeStorage(kit, runtime).then(() => { outcome = 'ok'; }, error => { outcome = error; });
    await new Promise(resolve => setImmediate(resolve));
    const order = [...registered].reverse();
    assert.deepEqual(registered, ['prefs', 'notes', 'cache'].slice(0, failedAt ? failedAt - 1 : 3));
    const expected = [];
    for (const id of failedAt ? order : []) {
      expected.push('start:' + id);
      assert.deepEqual(events, expected);
      assert.equal(outcome, undefined, 'registration failure must wait for each release');
      pending.shift()();
      await new Promise(resolve => setImmediate(resolve));
      expected.push('end:' + id);
      if (id === 'notes') expected.push(cleanup);
    }
    await finished;
    assert.deepEqual(events, expected);
    assert.equal(outcome, failedAt ? failure : 'ok');
  }
});
test('official Lint trace proves clean files only from one completed pass over the exact inputs', () => {
  const dir = path.resolve('packages/QualLensDebugKit');
  const file = 'src/main/ets/Clean.ets', other = 'src/main/ets/Other.ets';
  const inputs = [[file, 'a'.repeat(64)], [other, 'b'.repeat(64)]];
  const report = { summary: { filesChecked: 0, issues: 0, warnings: 0, errors: 0, suggestions: 0 }, issues: [] };
  const entry = (value, pid = 101) => `[2026-12-23T16:19:14.188] [INFO] [${pid}] - ${value}\n`;
  const start = entry('hpauditor scanning start');
  const finish = entry('hpauditor completed, exitCode:0');
  const row = (name, pid) => entry('Executing on: ' + path.join(dir, name), pid);
  const nativeExit = (name, code = 0) => JSON.stringify({ pid: 101, file: path.join(dir, name), code, signal: null }) + '\n';
  const result = (log, exits = nativeExit(file) + nativeExit(other)) =>
    officialLint.lintCoverage(dir, inputs, report, [], { log, exits });
  assert.equal(result(start + row(file) + row(other) + finish).status, 'passed');
  assert.deepEqual(result(start + row(file) + row(other) + finish).executionFiles, [file, other]);
  assert.equal(result(start + row(file) + finish, nativeExit(file)).status, 'incomplete');
  assert.notEqual(result(start + row(file) + row(other)).status, 'passed');
  assert.notEqual(result(start + row(file) + row(other, 102) + finish).status, 'passed');
  for (const unexpected of [row(file), row('outside.ets')]) {
    assert.equal(result(start + row(file) + row(other) + unexpected + finish).status, 'failed');
  }
  assert.equal(result(start + row(file) + row(other) + entry('hpauditor completed, exitCode:1')).status, 'failed');
  assert.equal(result(start + row(file) + row(other) + finish, nativeExit(file) + nativeExit(other, 1)).status, 'failed');
  assert.equal(result(start + row(file) + row(other) + finish, '').status, 'incomplete');
});
test('official Lint reports a failed native input separately from verified siblings in the same process', () => {
  const root = path.resolve('packages/QualLensDebugKit');
  const [good, failed] = ['Good.ets', 'Failed.ets'];
  const inputs = [good, failed].map(name => [name, 'a'.repeat(64)]);
  const log = ['hpauditor scanning start', ...inputs.map(([f]) => 'Executing on: ' + path.join(root, f)),
    'hpauditor completed, exitCode:0'].map(s => '[time] [INFO] [101] - ' + s).join('\n');
  const report = { summary: { filesChecked: 1, issues: 1, warnings: 1, errors: 0, suggestions: 0 },
    issues: [{ file: failed, rule: 'other-engine', severity: 'Warning', line: 2, column: 3 }] };
  const ok = { pid: 101, file: path.join(root, good), code: 0, signal: null };
  const bad = { ...ok, file: path.join(root, failed), code: 1, errors: [
    { code: 'TXL0127E', limitCycles: 121000000 }, { code: 'TXL0192E', line: 631 }
  ] };
  const run = (exits, lines = log) => officialLint.lintCoverage(root, inputs, report, [],
    { log: lines, exits: exits.map(x => JSON.stringify(x)).join('\n') });
  const observed = run([ok, bad]);
  assert.equal(observed.status, 'failed');
  assert.deepEqual(observed.executionFiles, [good], 'a genuine failure does not erase independent successful exits');
  assert.equal(observed.observedFiles, 1, 'a warning cannot stand in for the failed native execution');
  assert.deepEqual(observed.executionFailures, [{ file: failed, code: 1, signal: null, errors: bad.errors }]);
  assert.ok(observed.gaps.includes('LINT_NATIVE_FILE_FAILED'));
  assert.ok(!observed.gaps.includes('LINT_EXECUTION_INVALID'), 'the trace is valid evidence of failure');
  assert.deepEqual(run([ok, { ...bad, code: null, signal: 'SIGTERM', errors: [] }]).executionFailures,
    [{ file: failed, code: null, signal: 'SIGTERM', errors: [] }]);
  assert.equal(run([ok]).status, 'incomplete', 'missing native close even with a warning');
  assert.equal(run([ok, bad], log.replace('hpauditor completed, exitCode:0', '')).observedFiles, 0);
  for (const exits of [[ok, bad, bad], [ok, { ...bad, pid: 102 }], [ok, { ...bad, file: failed }],
    [ok, { ...bad, code: '1' }], [ok, { ...bad, code: null }], [ok, { ...bad, code: 0, signal: 'SIGKILL' }]]) {
    const invalid = run(exits);
    assert.equal(invalid.status, 'failed');
    assert.ok(invalid.gaps.includes('LINT_EXECUTION_INVALID'));
    assert.deepEqual(invalid.executionFiles, []);
    assert.deepEqual(invalid.executionFailures, []);
  }
});
test('official Lint observer retains native diagnostic codes and numbers but never raw source or stderr', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-observer-test-'));
  const trace = path.join(folder, 'native-exit.jsonl'), file = path.join(folder, 'Fixture.ets');
  const observer = path.resolve('scripts/lint-native-observer.cjs');
  const native = `const f = process.argv[1];
    process.stderr.write("[" + f + ", tool] : TXL0127E Parse time ");
    setImmediate(() => {
      process.stderr.write("limit (121000000 cycles) exceeded\\n[" + f + ", tool] : TXL0192E line 631 of " + f +
        " - Syntax error\\nRAW_FIXTURE_SOURCE TXL0000E\\n");
      process.exitCode = 1;
    });`;
  try {
    const wrapper = 'const c=require("node:child_process").spawn(process.execPath, ["-e", ' +
      JSON.stringify(native) + ', process.argv[1]]); c.stderr.resume();';
    const child = spawnSync(process.execPath, ['--require', observer, '-e', wrapper, file], {
      timeout: 10000, env: { ...process.env, QUALLENS_LINT_BINARY: process.execPath, QUALLENS_LINT_EXIT_TRACE: trace }
    });
    assert.equal(child.status, 0);
    const text = await fs.readFile(trace, 'utf8'), row = JSON.parse(text);
    assert.equal(row.code, 1);
    assert.deepEqual(row.errors, [{ code: 'TXL0127E', limitCycles: 121000000 }, { code: 'TXL0192E', line: 631 }]);
    assert.doesNotMatch(text, /RAW_FIXTURE_SOURCE|TXL0000E|Syntax error|Parse time/);
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});
async function rules(text) {
  const run = await scan({ projectRoot: 'packages/QualLensDebugKit', files: [
    { file: 'validation/Development.ets', text, revision: 'development', contentHash: contentHash(text) }
  ], targetApi: 26 });
  assert.deepEqual(run.errors, []);
  return run.findings.map(f => f.ruleId);
}
test('ETS loader accepts JSONC and keeps AST scanning available when optional metadata is invalid', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-parser-config-'));
  const loader = path.join(root, 'openharmony/ets/build-tools/ets-loader');
  const parserPath = path.join(loader, 'node_modules/typescript');
  const configPath = path.join(loader, 'tsconfig.json');
  const extraPath = path.join(root, 'hms/ets/build-tools/ets-loader/components/externalconfig.json');
  try {
    const tsPath = createRequire(path.resolve('package.json')).resolve('typescript');
    await fs.mkdir(parserPath, { recursive: true });
    await fs.mkdir(path.dirname(extraPath), { recursive: true });
    await fs.writeFile(path.join(parserPath, 'package.json'), '{"version":"0.0.0-fixture"}');
    await fs.writeFile(path.join(parserPath, 'index.js'), `
      const ts = require(${JSON.stringify(tsPath)});
      let configParses = 0;
      module.exports = {
        ...ts, ScriptKind: { ...ts.ScriptKind, ETS: 8 }, SyntaxKind: { ...ts.SyntaxKind, StructDeclaration: 9999 },
        configParseCount: () => configParses,
        parseConfigFileTextToJson(...args) { configParses++; return ts.parseConfigFileTextToJson(...args); },
        createSourceFile(file, text, target, parents, kind, options) {
          return Object.assign(ts.createSourceFile(file, text, target, parents, kind), { loaderOptions: options.ets });
        }
      };`);
    await fs.writeFile(configPath, `{
      // ETS component metadata
      "compilerOptions": { "ets": { "components": [{ "name": "Base" },], }, },
    }`);
    await fs.writeFile(extraPath, `{
      "compilerOptions": { "ets": { "extend": { "components": ["Extra",], }, }, },
    }`);
    const parser = discoverParser(parserPath);
    const text = 'export const example: number = 1;';
    const ast = parser.parse('validation/Development.ts', text);
    assert.deepEqual(ast.parseDiagnostics, []);
    assert.deepEqual(ast.loaderOptions.components, [{ name: 'Base' }]);
    assert.deepEqual(ast.loaderOptions.extend.components, ['Extra']);
    assert.deepEqual(parser.configWarnings, []);
    const counter = createRequire(path.resolve('package.json'))(parserPath);
    const previousCount = counter.configParseCount();
    const sameConfig = discoverParser(parserPath);
    assert.equal(sameConfig.sdkVersion, parser.sdkVersion);
    assert.equal(counter.configParseCount(), previousCount, '相同内容的两份配置不重复解析 JSONC');
    const oldConfig = await fs.readFile(configPath, 'utf8'), ts = new Date('2026-01-01T00:00:00Z');
    await fs.utimes(configPath, ts, ts);
    await fs.writeFile(configPath, oldConfig.replace('Base', 'Next')); await fs.utimes(configPath, ts, ts);
    const replaced = discoverParser(parserPath);
    assert.notEqual(replaced.sdkVersion, parser.sdkVersion);
    assert.deepEqual(replaced.parse('validation/Development.ts', text).loaderOptions.components, [{ name: 'Next' }]);
    assert.deepEqual(replaced.parse('validation/Development.ts', text).loaderOptions.extend.components, ['Extra']);
    await fs.writeFile(configPath, oldConfig);

    await fs.writeFile(extraPath, '{"compilerOptions": {');
    const withoutExtension = discoverParser(parserPath);
    assert.deepEqual(withoutExtension.parse('validation/Development.ts', text).loaderOptions.components, [{ name: 'Base' }]);
    assert.match(withoutExtension.configWarnings[0], /externalconfig\.json/);
    await fs.writeFile(configPath, '{"compilerOptions": {');
    const run = await scan({ projectRoot: 'packages/QualLensDebugKit', parserPath, files: [
      { file: 'validation/Development.ts', text, revision: 'development', contentHash: contentHash(text) }
    ] });
    assert.equal(run.status, 'incomplete');
    assert.match(run.environment.parserVersion, /^0\.0\.0-fixture\+/);
    assert.ok(run.missing.some(message => message.includes('PARSER_CONFIG') && message.includes(configPath)));
    assert.ok(!run.missing.some(message => message.includes('PARSER_MISSING')));
    assert.deepEqual(run.errors, []);
    process.env.QUALLENS_ARKTS_PARSER = parserPath;
    try {
      const docsRun = await docs({ projectRoot: 'packages/QualLensDebugKit', files: [
        { file: 'components/Demo.ets', text, revision: 'development', contentHash: contentHash(text) }
      ], roots: ['./components/'] });
      assert.ok(docsRun.missing.some(message => message.includes('PARSER_CONFIG') && message.includes(configPath)),
        'docs 应透传解析配置告警');
      const governanceRun = await analyzeGovernance({ operation: 'impact', files: [
        { file: 'entry/src/main/ets/Demo.ets', text, revision: 'development', contentHash: contentHash(text) }
      ], changedFiles: [] });
      assert.ok(governanceRun.missing.some(message => message.includes('PARSER_CONFIG') && message.includes(configPath)),
        'governance 应透传解析配置告警');
    } finally { delete process.env.QUALLENS_ARKTS_PARSER; }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('scan distinguishes missing SDK declarations from an invalid project root', {
  skip: process.argv.includes('--portable') && 'Requires the real ETS parser'
}, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-missing-sdk-'));
  try {
    const text = 'export const example: number = 1;';
    const run = await scan({ projectRoot: 'packages/QualLensDebugKit',
      sdkDeclarationsPath: path.join(directory, 'missing'), files: [
        { file: 'validation/Development.ts', text, revision: 'development', contentHash: contentHash(text) }
      ] });
    assert.equal(run.status, 'incomplete');
    assert.ok(run.missing.some(message => message.includes('DEVECO_SDK_HOME')), run.missing.join('\n'));
    assert.ok(!run.missing.some(message => message.includes('工程根无效')));
  } finally { await fs.rmdir(directory); }
});
test('render parsing and direct high-frequency work are detected; deferred work and safe values are excluded', {
  skip: process.argv.includes('--portable') && 'Requires the real ETS parser and SDK; run pnpm test with DevEco installed'
}, async () => {
  const found = await rules(`import { fileIo as fs } from '@kit.CoreFileKit';
@ComponentV2 struct Sample {
  build() {
    Column() {
      Text(JSON.parse('{"x":1}').x)
      Scroll() { Text('value') }
        .onDidScroll(() => { fs.readTextSync('a'); JSON.stringify([1]); })
      List() {}.onScrollIndex(() => {})
      Web({src:'https://example.com',controller: new WebviewController()}).fileAccess(true)
    }
  }
}`);
  for (const id of ['ARKUI-RENDER-JSON-PARSE', 'ARKUI-HIGH-FREQUENCY-SYNC-WORK',
    'ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK', 'ARKWEB-FILE-ACCESS']) assert.ok(found.includes(id), id);
  const safe = await rules(`import { fileIo as fs } from '@kit.CoreFileKit';
@ComponentV2 struct Sample { build() { Column() {
  Scroll() { Text('value') }.onDidScroll(() => { setTimeout(() => fs.readTextSync('a'), 0); })
  Web({src:'https://example.com',controller: new WebviewController()}).fileAccess(false)
} } }`);
  assert.ok(!safe.includes('ARKUI-HIGH-FREQUENCY-SYNC-WORK'));
  assert.ok(!safe.includes('ARKWEB-FILE-ACCESS'));
});
