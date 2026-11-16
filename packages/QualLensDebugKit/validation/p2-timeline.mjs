import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { buildReportTimeline, executeTask } from '../../core/src/index.ts';

const file = 'entry/src/main/ets/Timeline.ets';
const source = `@ComponentV2\nstruct TimelineCase {\n  @Local count: number = 0\n  build() {\n    Column() {\n` +
  `      Text('a').width(100).width(100)\n      Button('b').onClick(() => { this.count = this.count })\n` +
  `    }\n  }\n}\n`;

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
