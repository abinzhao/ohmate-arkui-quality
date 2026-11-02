import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import * as evaluation from '../../core/src/evaluation.ts';
import { scan } from '../../core/src/scan.ts';
import { PerformanceMonitor } from '../debugkit/src/main/ets/Performance.ets';
import { EventStore } from '../debugkit/src/main/ets/EventStore.ets';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';
import { analyzeDiagnostics } from '../../core/src/diagnostics.ts';

// Author-created development regressions. Never part of the independent acceptance denominator.
const finding = (start, end) => ({ ruleId: 'risk', file: 'case.ets', start, end });
const scanCase = (id = 'scan') => ({ id, task: 'scan', input: 'case.ets', inputHash: contentHash(id),
  expectedFindings: [finding(0, 10), finding(0, 4)] });
test('overlapping truth uses maximum one-to-one matching, independent of finding order', () => {
  const result = evaluation.evaluateOutcomes([scanCase()], [{ id: 'scan', status: 'completed',
    findings: [finding(0, 4), finding(5, 9)].map(({ start, end, ...rest }) => ({ ...rest, range: { start, end } })) }]);
  assert.equal(result.scan.detected, 2);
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
test('independent acceptance requires prior frozen truth, separate reviewer and clean provenance', () => {
  const cases = [scanCase()];
  const dataset = { schemaVersion: '1.0', id: 'development', frozenAt: null, cases };
  const audit = evaluation.auditDataset(dataset, { evaluatedAt: new Date().toISOString(),
    knowledgeHashes: [], knowledgeUrls: [], developmentHashes: [], authorIds: ['rule-author'] });
  assert.equal(audit.eligible, false);
  assert.ok(audit.blockers.length);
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
test('performance recovers after sample failure; cross-window gaps and stale timestamps are handled', async () => {
  let now = 1000, fail = true;
  const adapter = { sample: async () => {
    if (fail) throw Error('unavailable');
    return { cpuPercent: 1, pssBytes: 2, heapBytes: 3 };
  }, capture: async () => { throw Error('not used'); } };
  const monitor = new PerformanceMonitor(adapter, new EventStore('development', () => now), () => now);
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
  monitor.dispose();
});
async function rules(text) {
  const run = await scan({ projectRoot: 'packages/OHMateDebugKit', files: [
    { file: 'validation/Development.ets', text, revision: 'development', contentHash: contentHash(text) }
  ], targetApi: 26 });
  assert.deepEqual(run.errors, []);
  return run.findings.map(f => f.ruleId);
}
test('render parsing and direct high-frequency work are detected; deferred work and safe values are excluded', async () => {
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
