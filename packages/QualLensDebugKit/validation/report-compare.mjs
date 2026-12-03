import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { archiveReport, compareArchivedReport, listArchivedReports, qualityJunit, reportComparisonKey, sarif } from '../../core/src/index.ts';

async function project() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-report-compare-')));
  await fs.mkdir(path.join(root, '.quallens', 'runs'), { recursive: true });
  return root;
}
const finding = (ruleId, file, start = 0) => ({ id: `${ruleId}:${file}:${start}`, ruleId, category: 'structure',
  severity: 'medium', confidence: 0.8, file, range: { start, end: start + 4 }, message: `${ruleId} message`,
  evidence: [], applicableVersions: 'x', suggestion: '', fixCapability: 'manual', status: 'open' });
const env = { coreVersion: '0.5.0', rulesVersion: '0.11.0', targetApi: 26, product: 'default',
  contextHash: 'configuration', sdkDeclarationsHash: 'sdk' };
function run(root, id, taskType, findings, finishedAt, extra = {}) {
  return { schemaVersion: '1.1', runId: id, taskType, producer: 'core@test', projectId: contentHash(root),
    scope: ['entry/src/main/ets/pages/Index.ets'], inputHash: 'a'.repeat(64), environment: { ...env },
    status: 'completed', startedAt: '2026-01-01T00:00:00.000Z', finishedAt, findings, evidence: [], missing: [], errors: [], ...extra };
}

test('设计审阅、上架与发布前体检可归档并按同身份比较', async () => {
  const root = await project();
  try {
    const first = run(root, 'design-first', 'design-review', [finding('DESIGN-A', 'Page.ets'), finding('DESIGN-B', 'Page.ets')],
      '2026-01-01T00:00:01.000Z');
    const other = run(root, 'design-other', 'design-review', [], '2026-01-01T00:00:02.000Z', { scope: ['Other.ets'] });
    const current = run(root, 'design-current', 'design-review', [finding('DESIGN-A', 'Page.ets'),
      finding('DESIGN-B', 'Page.ets', 24), finding('DESIGN-C', 'Page.ets')], '2026-01-01T00:00:03.000Z');
    await archiveReport(root, first);
    await archiveReport(root, other);
    await archiveReport(root, current);

    const comparison = await compareArchivedReport(root, current);
    assert.equal(comparison.available, true, comparison.reason);
    assert.equal(comparison.previous, 'design-first');
    assert.deepEqual(comparison.ids.sort(), ['DESIGN-B:Page.ets:24', 'DESIGN-C:Page.ets:0'].sort());
    assert.equal(comparison.fresh, 2);
    assert.equal(comparison.open, 1);
    assert.equal(comparison.absent, 1);

    const preflight = run(root, 'preflight-a', 'preflight', [finding('PF-1', 'Index.ets')], '2026-01-01T00:00:04.000Z');
    await archiveReport(root, preflight);
    const listed = await listArchivedReports(root, 10);
    assert.deepEqual([...new Set(listed.items.map(item => item.taskType))].sort(), ['design-review', 'preflight']);

    const incompatible = await compareArchivedReport(root, { ...current, scope: ['Changed.ets'] });
    assert.equal(incompatible.available, false);
    assert.match(incompatible.reason, /没有相同任务/);
    assert.equal(reportComparisonKey({ ...current, missing: ['partial'] }), undefined);

    await assert.rejects(archiveReport(root, { ...current, taskType: 'runtime' }), /REPORT_ARCHIVE_INVALID/);

    const document = sarif(preflight, []);
    assert.equal(document.runs[0].results.length, 1);
    assert.match(qualityJunit(preflight), /^<\?xml/);
    assert.match(qualityJunit(preflight), /testsuite name="QualLens preflight"/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('没有同类历史时明确不可比，而不是给出零结论', async () => {
  const root = await project();
  try {
    const appgallery = run(root, 'appgallery-a', 'appgallery', [], '2026-01-01T00:00:01.000Z');
    await archiveReport(root, appgallery);
    const comparison = await compareArchivedReport(root, appgallery);
    assert.equal(comparison.available, false);
    assert.match(comparison.reason, /没有相同任务/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
