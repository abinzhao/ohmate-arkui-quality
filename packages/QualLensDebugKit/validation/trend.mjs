import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { archiveScan, compareArchivedScan, trendReport } from '../../core/src/index.ts';

async function project() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-trend-')));
  await fs.mkdir(path.join(root, '.quallens', 'runs'), { recursive: true });
  return root;
}
const projectId = root => contentHash(root);
function finding(ruleId, file) {
  return { id: `${ruleId}:${file}`, ruleId, category: 'structure', severity: 'high', confidence: 1, file,
    range: { start: 0, end: 4 }, message: ruleId, evidence: [], applicableVersions: 'x', suggestion: '',
    fixCapability: 'manual', status: 'open' };
}
function run(root, id, findings, environment = {}) {
  return { schemaVersion: '1.1', runId: id, taskType: 'scan', producer: 'core@test', projectId: projectId(root),
    scope: ['entry/src/main/ets/pages/Index.ets'], inputHash: 'a'.repeat(64),
    environment: { coreVersion: '0.2.2', rulesVersion: '0.9.0', targetApi: 20, ...environment },
    status: 'completed', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
    findings, evidence: [], missing: [], errors: [] };
}

test('严格比较只选择完整同身份历史，并按指纹次数计算新增和未检出', async () => {
  const root = await project();
  try {
    const env = { contextHash: 'configuration', sdkDeclarationsHash: 'sdk', product: 'default' };
    const first = { ...run(root, 'first', [finding('R1', 'A.ets'), finding('R2', 'A.ets')], env),
      data: { scanScope: 'project' } };
    const newer = { ...run(root, 'wrong-product', [], { ...env, product: 'another' }),
      data: first.data, finishedAt: '2026-01-01T00:00:02Z' };
    await archiveScan(root, first);
    await archiveScan(root, newer);
    const current = { ...run(root, 'current', [
      { ...finding('R1', 'A.ets'), id: 'moved', range: { start: 24, end: 28 } },
      { ...finding('R1', 'A.ets'), id: 'second', range: { start: 32, end: 36 } }
    ], env), data: first.data, finishedAt: '2026-01-01T00:00:03Z' };
    assert.deepEqual(await compareArchivedScan(root, current, 'previous'),
      { available: true, ids: ['second'], fresh: 1, open: 1, absent: 1, previous: 'first' });
    assert.equal((await compareArchivedScan(root, { ...current, missing: ['partial'] }, 'previous')).available, false);
    assert.equal((await compareArchivedScan(root, { ...current, scope: ['B.ets'] }, 'previous')).available, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
async function archive(root, name, value, mtimeSeconds) {
  const file = path.join(root, '.quallens', 'runs', name);
  await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
  if (mtimeSeconds) await fs.utimes(file, mtimeSeconds, mtimeSeconds);
}

test('没有归档时返回明确缺口，而不是零结论', async () => {
  const root = await project();
  try {
    await fs.rm(path.join(root, '.quallens'), { recursive: true, force: true });
    const report = await trendReport(root);
    assert.equal(report.runs, 0);
    assert.equal(report.latest, null);
    assert.ok(report.missing.some(item => /缺少 \.quallens\/runs/.test(item)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('可比报告之间的消失与复发被分别计数', async () => {
  const root = await project();
  try {
    await archive(root, 'a.json', run(root, 'a', [finding('R1', 'A.ets'), finding('R2', 'B.ets')]), 1000);
    await archive(root, 'b.json', run(root, 'b', [finding('R2', 'B.ets')]), 2000);
    await archive(root, 'c.json', run(root, 'c', [finding('R2', 'B.ets'), finding('R1', 'A.ets')]), 3000);
    const report = await trendReport(root);
    assert.equal(report.runs, 3);
    assert.equal(report.comparisons.comparable, 2);
    assert.equal(report.fixes.fixed, 1);
    assert.equal(report.fixes.recurred, 1);
    assert.equal(report.fixes.open, 2);
    assert.equal(report.latest.runId, 'c');
    assert.equal(report.rules[0].ruleId, 'R2');
    assert.equal(report.rules[0].runs, 3);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('规则版本变化时不跨代比较，并记为跳过', async () => {
  const root = await project();
  try {
    await archive(root, 'a.json', run(root, 'a', [finding('R1', 'A.ets')]), 1000);
    await archive(root, 'b.json', run(root, 'b', [finding('R1', 'A.ets')], { rulesVersion: '0.10.0' }), 2000);
    const report = await trendReport(root);
    assert.equal(report.comparisons.comparable, 0);
    assert.equal(report.comparisons.skipped, 1);
    assert.equal(report.fixes.fixed, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('损坏归档与其它工程归档被列为缺口，其余报告仍聚合', async () => {
  const root = await project();
  try {
    await archive(root, 'a.json', run(root, 'a', [finding('R1', 'A.ets')]), 1000);
    await archive(root, 'bad.json', 'not json', 2000);
    const other = run(root, 'x', [finding('R1', 'A.ets')]);
    other.projectId = contentHash('/tmp/another-project');
    await archive(root, 'other.json', other, 3000);
    const report = await trendReport(root);
    assert.equal(report.runs, 1);
    assert.ok(report.missing.some(item => /bad\.json/.test(item)));
    assert.ok(report.missing.some(item => /other\.json/.test(item)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('只保留最近 limit 份归档', async () => {
  const root = await project();
  try {
    for (let index = 0; index < 5; index++)
      await archive(root, `${index}.json`, run(root, String(index), [finding('R1', 'A.ets')]), 1000 + index);
    const report = await trendReport(root, 2);
    assert.equal(report.runs, 2);
    assert.equal(report.latest.runId, '4');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('limit 越界明确失败', async () => {
  const root = await project();
  try {
    await assert.rejects(() => trendReport(root, 0), /TREND_LIMIT/);
    await assert.rejects(() => trendReport(root, 101), /TREND_LIMIT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
