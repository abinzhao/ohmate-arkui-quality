import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { buildReportTimeline, executeTask, mergeOfficialFindings, scan, scanBatched } from '../../core/src/index.ts';

const file = 'entry/src/main/ets/Timeline.ets';
const source = `@ComponentV2\nstruct TimelineCase {\n  @Local count: number = 0\n  build() {\n    Column() {\n` +
  `      Text('a').width(100).width(100)\n      Button('b').onClick(() => { this.count = this.count })\n` +
  `    }\n  }\n}\n`;

test('QL-44 actions group only a proven same-expression cause and retain every raw finding and evidence link', async () => {
  const body = `ForEach([1], (field: number) => { Text(field.toString()) }, (field: number) => JSON.stringify(field))
    Text(JSON.stringify(1) + JSON.stringify(1))`;
  const make = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'actions' });
  const code = `@ComponentV2 struct Page { build() { Column() { ${body} } } }`;
  const files = ['A', 'B'].map(name => make('src/' + name + '.ets', code));
  const check = (run, files) => {
    const summary = run.data.actionSummary;
    assert.ok(summary, 'scan must project actions separately from the original findings');
    assert.equal(summary.rawFindingCount, run.findings.length);
    assert.equal(summary.actionCount, run.findings.length - files.length);
    assert.equal(summary.groups.length, summary.actionCount);
    const members = summary.groups.flatMap(g => g.findingIds);
    assert.deepEqual(members.toSorted(), run.findings.map(f => f.id).toSorted());
    for (const snap of files) {
      const offset = snap.text.indexOf('JSON.stringify(field)');
      const pair = run.findings.filter(f => f.file === snap.file && f.range.start === offset);
      assert.deepEqual(pair.map(f => f.ruleId).sort(), ['ARKUI-KEY-SERIALIZATION', 'ARKUI-RENDER-SERIALIZATION']);
      assert.ok(pair.every(f => f.evidence.length && f.evidence.every(id => run.evidence.some(e => e.id === id))));
      const group = summary.groups.find(g => g.primaryFindingId === pair.find(f => f.ruleId === 'ARKUI-KEY-SERIALIZATION').id);
      assert.deepEqual(group.findingIds.toSorted(), pair.map(f => f.id).sort());
      const standalone = run.findings.filter(f => f.file === snap.file && f.ruleId === 'ARKUI-RENDER-SERIALIZATION' && !pair.includes(f));
      assert.equal(standalone.length, 2);
      assert.ok(standalone.every(f => summary.groups.some(g => g.primaryFindingId === f.id && g.findingIds.length === 1)));
    }
    return summary;
  };
  const input = { projectRoot: '.', files };
  const single = await scan(input), summary = check(single, files);
  assert.deepEqual(check(await scanBatched(input, { maxFiles: 1 }), files), summary);
  const snippet = make('Body.ets', body);
  check(await scan({ projectRoot: '.', sourceMode: 'arkui-body', files: [snippet] }), [snippet]);
  const key = single.findings.find(f => f.ruleId === 'ARKUI-KEY-SERIALIZATION');
  mergeOfficialFindings(single, [{ ...key, id: 'official-unrelated', ruleId: 'OFFICIAL-OTHER' }]);
  assert.equal(single.data.actionSummary.actionCount, summary.actionCount + 1);
  assert.ok(single.data.actionSummary.groups.some(g => g.primaryFindingId === 'official-unrelated' && g.findingIds.length === 1));
});

test('QL-44 Markdown handoff assigns one action per core group, keeping raw references and unknown legacy counts', async () => {
  const { exportReport } = await import('../../cli/src/export-report.ts');
  const { baselineKey } = await import('../../core/src/baseline.ts');
  const make = (id, ruleId) => ({ id, ruleId, file, message: ruleId, severity: 'medium', line: 3, column: 1,
    range: { start: 8, end: 21 }, evidence: ['PRIVATE_WITNESS'], suggestion: '核对' });
  const render = make('render', 'ARKUI-RENDER-SERIALIZATION'), key = make('key', 'ARKUI-KEY-SERIALIZATION');
  const draft = async (actionSummary, findings = [render, key]) => {
    const data = { scanScope: 'current-file', ...(actionSummary === undefined ? {} : { actionSummary }) };
    const run = { schemaVersion: '1.1', taskType: 'scan', runId: 'actions-test', scope: [file], inputHash: 'sample',
      status: 'completed', environment: { product: 'phone' }, findings, missing: [], errors: [], data };
    const result = { status: 'completed', code: 'OK', data: run, missing: [] };
    const { document } = await exportReport(result, '-', 'markdown');
    return document.split('\n## 本地整改草稿\n')[1];
  };
  const counts = { actionCount: 1, rawFindingCount: 2 };
  const current = await draft({ ...counts, groups: [{ primaryFindingId: key.id, findingIds: [render.id, key.id] }] });
  assert.match(current, /剩余行动：1.*原始发现：2/);
  assert.deepEqual(current.match(/^- \[ \].*$/gm)?.map(row => row.includes(key.ruleId)), [true]);
  for (const f of [render, key]) assert.ok(current.includes(f.ruleId) && current.includes(baselineKey(f)));
  assert.doesNotMatch(current, /PRIVATE_WITNESS/);
  const old = await draft(undefined);
  assert.match(old, /剩余行动：未知/);
  assert.ok(old.includes(render.ruleId) && old.includes(key.ruleId));
  assert.doesNotMatch(old, /^- \[ \]/m, 'unpartitioned findings are not independent actions');
  assert.match(await draft(undefined, []), /剩余行动：未知.*原始发现：未知（已列 0 条）/);
  assert.match(await draft({ actionCount: 0, rawFindingCount: 0, groups: [] }, []), /剩余行动：0.*原始发现：0/);
  assert.match(await draft({ actionCount: '0', rawFindingCount: 9 }), /剩余行动：未知.*原始发现：9/);
  const broken = await draft({ ...counts, groups: [{ primaryFindingId: 'missing', findingIds: [key.id] }] });
  assert.ok(broken.includes(render.ruleId) && broken.includes(key.ruleId));
  assert.doesNotMatch(broken, /^- \[ \]/m);
});

test('scan report projects a bounded reading path with resolvable evidence badges', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-timeline-'));
  try {
    const run = await executeTask('scan', { projectRoot: root, scanScope: 'current-file',
      files: [{ file, text: source, revision: 'timeline', contentHash: contentHash(source) }] });
    const timeline = run.report.timeline;
    assert.equal(timeline.schemaVersion, 'quallens.report-timeline/1');
    assert.deepEqual(timeline.steps.map(step => step.kind), ['scope', 'dimensions', 'findings', 'evidence', 'gaps']);
    const byKind = Object.fromEntries(timeline.steps.map(step => [step.kind, step]));
    assert.equal(byKind.scope.count, run.scope.length);
    assert.equal(byKind.findings.count, run.findings.length);
    assert.equal(byKind.evidence.count, run.evidence.length);
    assert.equal(byKind.gaps.count, run.missing.length + run.errors.length);
    assert.equal(byKind.findings.status, 'warn', 'a high-severity finding marks the step as attention');
    assert.equal(byKind.gaps.status, run.missing.length + run.errors.length ? 'missing' : 'done');
    const ids = new Set(run.evidence.map(item => item.id));
    for (const step of timeline.steps) for (const ref of step.refs) {
      assert.ok(ids.has(ref.id), `badge ${ref.id} resolves inside the report`);
      assert.ok(ref.source.length <= 120 && ['file', 'sdk', 'input', 'other'].includes(ref.kind));
    }
    assert.ok(timeline.steps.length <= 6);
    assert.ok(timeline.steps.every(step => step.refs.length <= 6));
    assert.ok(JSON.stringify(timeline).length < 4096, 'projection stays small enough for a card payload');
    assert.deepEqual(buildReportTimeline(run), timeline, 'the projection is deterministic');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('verification step appears only when a remediation receipt exists', () => {
  const base = { schemaVersion: '1.0', runId: 'run', taskType: 'scan', producer: 'core', projectId: 'p',
    scope: ['entry/src/main/ets/A.ets'], inputHash: 'hash', environment: {}, status: 'completed',
    startedAt: '', finishedAt: '', findings: [], evidence: [], missing: [], errors: [] };
  assert.equal(buildReportTimeline(base).steps.some(step => step.kind === 'verification'), false);
  const verified = buildReportTimeline({ ...base, data: { qualityDimensions: [],
    verification: { status: 'verified', disappeared: [{ ruleId: 'ARKUI-DUPLICATE-ATTRIBUTE', count: 1 }], appeared: [] } } });
  const step = verified.steps.find(item => item.kind === 'verification');
  assert.equal(step.status, 'done');
  assert.equal(step.count, 1);
  const regressed = buildReportTimeline({ ...base, data: { qualityDimensions: [],
    verification: { status: 'regressed', disappeared: [], appeared: [{ ruleId: 'X' }] } } });
  assert.equal(regressed.steps.find(item => item.kind === 'verification').status, 'warn');
});
