import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { applyBaseline, baselineKey, buildBaseline, readBaseline, writeBaseline, BASELINE_RELATIVE_PATH } from '../../core/src/index.ts';
import { scanActionSummary } from '../../core/src/quality-actions.ts';
import { qualityGate } from '../../core/src/quality-gate.ts';
import { parseArguments } from '../../cli/src/arguments.ts';

test('语义基线保留平移，放行不同语句，旧多实例提示重核', () => {
  const old = {...finding('a'), semanticAnchor:'a'.repeat(32)};
  const moved = {...old, id:'m', range:{start:550,end:558}};
  const next = {...moved, semanticAnchor:'b'.repeat(32)};
  const base = buildBaseline(run([old]));
  assert.equal(applyBaseline(run([moved]),base).summary.suppressed,1);
  assert.equal(applyBaseline(run([next]),base).summary.fresh,1);
  const legacy = {...buildBaseline(run([finding('a')])), schemaVersion:'quallens.baseline/1'};
  assert.equal(applyBaseline(run([old,next]), legacy).summary.needsReview,2);
  assert.equal(applyBaseline(run([old,next]), legacy).summary.suppressed,0);
});
const PROJECT = '/tmp/quallens-baseline-project';
const projectId = contentHash(PROJECT);

test('旧基线迁移不续期，到期的唯一豁免重新阻断 CI', () => {
  const old = finding('old');
  const previous = { ...buildBaseline(run([old]), { now: '2026-01-02', expiresAt: '2026-02-01', reason: '限期复验' }),
    schemaVersion: 'quallens.baseline/1' };
  const current = run([{ ...old, semanticAnchor: 'c'.repeat(32) }]);
  const migrated = buildBaseline(current, { previous, now: '2026-01-20' });
  assert.equal(qualityGate(applyBaseline(current, migrated, undefined, '2026-01-31').run).exitCode, 0);
  assert.equal(qualityGate(applyBaseline(current, migrated, undefined, '2026-02-01').run).exitCode, 1);
  const entry = migrated.entries[0];
  assert.deepEqual([entry.acceptedAt, entry.reason, entry.expiresAt], ['2026-01-02', '限期复验', '2026-02-01']);
  const ambiguous = run([...current.findings, { ...old, id: 'other', semanticAnchor: 'd'.repeat(32) }]);
  const rebuilt = buildBaseline(ambiguous, { previous });
  assert.equal(applyBaseline(ambiguous, rebuilt).summary.suppressed, 0);
});

function finding(id, { ruleId = 'ARKUI-NESTING-DEPTH', file = 'entry/src/main/ets/pages/Index.ets',
  message = '组件结构嵌套达到 6 层，超过配置 5 层', start = 100 } = {}) {
  return { id, ruleId, category: 'structure', severity: 'high', confidence: 1, file,
    range: { start, end: start + 8 }, message, evidence: [], applicableVersions: 'ArkUI ETS AST',
    suggestion: '检查布局职责', fixCapability: 'manual', status: 'open' };
}

function run(findings, overrides = {}) {
  return { schemaVersion: '1.1', runId: 'run-1', taskType: 'scan', producer: 'core@test', projectId,
    scope: ['entry/src/main/ets/pages/Index.ets'], inputHash: 'a'.repeat(64),
    environment: { rulesVersion: '0.9.0' }, status: 'completed',
    startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
    findings, evidence: [], missing: [], errors: [],
    data: { qualityDimensions: [{ id: 'nesting', checkedFiles: ['entry/src/main/ets/pages/Index.ets'],
      findingIds: findings.map(item => item.id) }] },
    ...overrides };
}

test('指纹忽略行号，但区分规则、文件与消息', () => {
  const base = finding('a', { start: 100 }), moved = finding('b', { start: 420 });
  assert.equal(baselineKey(base), baselineKey(moved));
  assert.notEqual(baselineKey(base), baselineKey(finding('c', { ruleId: 'ARKUI-BUILD-COMPLEXITY' })));
  assert.notEqual(baselineKey(base), baselineKey(finding('c', { file: 'entry/src/main/ets/pages/Other.ets' })));
  assert.notEqual(baselineKey(base), baselineKey(finding('c', { message: '另一条消息' })));
});

test('基线只抑制已接受的出现次数，新增实例仍然保留', () => {
  const accepted = [finding('a', { start: 100 }), finding('b', { start: 200 })];
  const baseline = buildBaseline(run(accepted), { now: '2026-01-02T00:00:00.000Z' });
  assert.equal(baseline.entries.length, 1);
  assert.equal(baseline.entries[0].count, 2);

  const grown = run([...accepted, finding('c', { start: 300 })]);
  const { run: applied, summary } = applyBaseline(grown, baseline, BASELINE_RELATIVE_PATH);
  assert.equal(summary.suppressed, 2);
  assert.equal(summary.fresh, 1);
  assert.equal(applied.findings.length, 1);
  assert.equal(applied.findings[0].id, 'c');
  assert.deepEqual(applied.data.qualityDimensions[0].findingIds, ['c']);
  assert.equal(grown.findings.length, 3, '输入报告不能被就地修改');
  assert.equal(summary.suppressedFindings.length, 2, '被抑制的位置要可审计');
  assert.equal(summary.suppressedFindings[0].ruleId, 'ARKUI-NESTING-DEPTH');
  assert.equal(summary.suppressedTruncated, undefined);
});

test('过期条目不再抑制，并单独计数', () => {
  const baseline = buildBaseline(run([finding('a')]), { now: '2026-01-02T00:00:00.000Z', expiresAt: '2026-02-01T00:00:00.000Z' });
  const active = applyBaseline(run([finding('a')]), baseline, BASELINE_RELATIVE_PATH, '2026-01-15T00:00:00.000Z');
  assert.equal(active.summary.suppressed, 1);
  const expired = applyBaseline(run([finding('a')]), baseline, BASELINE_RELATIVE_PATH, '2026-03-01T00:00:00.000Z');
  assert.equal(expired.summary.suppressed, 0);
  assert.equal(expired.summary.expired, 1);
  assert.equal(expired.summary.fresh, 1);
  assert.equal(expired.run.findings.length, 1);
});

test('QL-44 基线投影仅归并剩余位置，抑制前的原始发现分母不变', () => {
  const render = finding('render', { ruleId: 'ARKUI-RENDER-SERIALIZATION' });
  const key = finding('key', { ruleId: 'ARKUI-KEY-SERIALIZATION' });
  const independent = finding('other', { ruleId: 'ARKUI-RENDER-SERIALIZATION', start: 220 });
  const source = run([render, key, independent]);
  source.data.actionSummary = scanActionSummary(source.findings);
  for (const [accepted, groups] of [
    [[key], [['render'], ['other']]],
    [[render, key], [['other']]],
    [source.findings, []]
  ]) {
    const applied = applyBaseline(source, buildBaseline(run(accepted)));
    const summary = applied.run.data.actionSummary;
    assert.deepEqual(summary.groups.map(g => g.findingIds), groups);
    assert.deepEqual(summary.groups.map(g => g.primaryFindingId), groups.flat());
    assert.equal(summary.actionCount, groups.length);
    assert.equal(summary.rawFindingCount, applied.run.findings.length);
    assert.equal(applied.summary.preBaselineRawFindingCount, 3);
    assert.equal(applied.summary.suppressed + applied.summary.fresh, 3);
  }
  assert.deepEqual(source.data.actionSummary, scanActionSummary([render, key, independent]));
  const sample = run([key], { data: { actionSummary: { rawFindingCount: 3, actionCount: 2 } } });
  const partial = applyBaseline(sample, buildBaseline(run([key])));
  assert.equal(partial.summary.preBaselineRawFindingCount, 3);
  assert.equal(partial.run.data.actionSummary, undefined, '不能把仅展示的一条当全部命中重算');
  const legacy = applyBaseline(run([key]), buildBaseline(run([key])));
  assert.equal(legacy.run.data.actionSummary, undefined);
  assert.equal(legacy.summary.preBaselineRawFindingCount, undefined);
});

test('已消失的条目计为失效，可用重新生成修剪', () => {
  const baseline = buildBaseline(run([finding('a'), finding('b', { ruleId: 'ARKUI-BUILD-COMPLEXITY' })]));
  const { summary } = applyBaseline(run([finding('a')]), baseline, BASELINE_RELATIVE_PATH);
  assert.equal(summary.stale, 1);
  const rebuilt = buildBaseline(run([finding('a')]), { previous: baseline });
  assert.equal(rebuilt.entries.length, 1);
  assert.equal(rebuilt.entries[0].ruleId, 'ARKUI-NESTING-DEPTH');
});

test('重新生成保留已有理由、到期时间与接受时间', () => {
  const first = buildBaseline(run([finding('a')]), { now: '2026-01-02T00:00:00.000Z', reason: '历史存量',
    expiresAt: '2026-06-01T00:00:00.000Z' });
  const second = buildBaseline(run([finding('a'), finding('b', { ruleId: 'ARKUI-BUILD-COMPLEXITY' })]),
    { now: '2026-01-05T00:00:00.000Z', previous: first });
  const kept = second.entries.find(entry => entry.ruleId === 'ARKUI-NESTING-DEPTH');
  assert.equal(kept.reason, '历史存量');
  assert.equal(kept.expiresAt, '2026-06-01T00:00:00.000Z');
  assert.equal(kept.acceptedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(second.createdAt, first.createdAt);
  assert.equal(second.entries.find(entry => entry.ruleId === 'ARKUI-BUILD-COMPLEXITY').reason, undefined);
});

test('未完成或空结果不能写成基线', () => {
  assert.throws(() => buildBaseline(run([finding('a')], { status: 'failed' })), /BASELINE_INCOMPLETE/);
  assert.throws(() => buildBaseline(run([finding('a')], { status: 'cancelled' })), /BASELINE_INCOMPLETE/);
  assert.throws(() => buildBaseline(run([], { status: 'incomplete' })), /BASELINE_EMPTY/);
});

test('基线与工程身份绑定，错配时明确失败', () => {
  const baseline = buildBaseline(run([finding('a')]));
  const other = run([finding('a')], { projectId: contentHash('/tmp/other-project') });
  assert.throws(() => applyBaseline(other, baseline, BASELINE_RELATIVE_PATH), /BASELINE_PROJECT/);
});

test('没有基线时不改变报告，并如实返回发现数', () => {
  const original = run([finding('a')]);
  const { run: applied, summary } = applyBaseline(original, undefined);
  assert.equal(applied, original);
  assert.equal(summary.present, false);
  assert.equal(summary.suppressed, 0);
  assert.equal(summary.fresh, 1);
});

test('抑制后重建报告投影，避免消费者读到旧发现列表', () => {
  const original = run([finding('a'), finding('b', { ruleId: 'ARKUI-BUILD-COMPLEXITY' })]);
  original.report = { schemaVersion: 'quallens.task-report/1.0', taskId: 'run-1', kind: 'scan', status: 'completed',
    execution: { startedAt: original.startedAt, finishedAt: original.finishedAt, cancelled: false, truncated: false },
    coverage: [], coverageSummary: { checked: 1, total: 1, missing: 0 }, findings: original.findings,
    evidence: [], verification: { status: 'not-run', method: '', note: '' }, gaps: [], artifacts: [],
    summary: 'scan · completed', timeline: [] };
  const baseline = buildBaseline(original);
  const { run: applied } = applyBaseline(original, baseline, BASELINE_RELATIVE_PATH);
  assert.equal(applied.report.findings.length, 0);
  assert.notEqual(applied.report, original.report, '报告必须是新投影，不能复用旧对象');
});

async function project() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-baseline-')));
  return root;
}

test('基线文件往返读写，使用工程内相对路径', async () => {
  const root = await project();
  try {
    const baseline = buildBaseline(run([finding('a')]));
    const relative = await writeBaseline(root, baseline);
    assert.equal(relative, BASELINE_RELATIVE_PATH);
    const loaded = await readBaseline(root, undefined, { required: true });
    assert.equal(loaded.relative, BASELINE_RELATIVE_PATH);
    assert.equal(loaded.file.projectId, projectId);
    assert.equal(loaded.file.entries.length, 1);
    assert.deepEqual(await fs.readdir(path.join(root, '.quallens')), ['baseline.json']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('拒绝越界路径、符号链接与非基线内容', async () => {
  const root = await project();
  try {
    await assert.rejects(() => readBaseline(root, '../outside.json'), /BASELINE_PATH/);
    await fs.mkdir(path.join(root, '.quallens'), { recursive: true });
    await fs.writeFile(path.join(root, '.quallens', 'real.json'), '{}');
    await fs.symlink(path.join(root, '.quallens', 'real.json'), path.join(root, '.quallens', 'baseline.json'));
    await assert.rejects(() => readBaseline(root, undefined, { required: true }), /BASELINE_PATH/);
    await fs.rm(path.join(root, '.quallens', 'baseline.json'));
    await fs.writeFile(path.join(root, '.quallens', 'baseline.json'), JSON.stringify({ schemaVersion: 'quallens.baseline/9' }));
    await assert.rejects(() => readBaseline(root, undefined, { required: true }), /BASELINE_SCHEMA/);
    await fs.writeFile(path.join(root, '.quallens', 'baseline.json'), 'not json');
    await assert.rejects(() => readBaseline(root, undefined, { required: true }), /BASELINE_FORMAT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('缺少基线且显式要求时给出可执行错误码', async () => {
  const root = await project();
  try {
    await assert.rejects(() => readBaseline(root, undefined, { required: true }), /BASELINE_MISSING/);
    const optional = await readBaseline(root);
    assert.equal(optional.file, undefined);
    assert.equal(optional.missing.length, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('CLI 参数把 --baseline 当开关，不吞掉后续参数', () => {
  const scan = parseArguments(['scan', '--baseline', '--cache']);
  assert.equal(scan.name, 'scan');
  assert.equal(scan.options.baseline, true);
  assert.equal(scan.options.cache, true);
  const file = parseArguments(['scan', '--baseline-file', '.quallens/team.json']);
  assert.equal(file.options['baseline-file'], '.quallens/team.json');
  const ci = parseArguments(['ci', '--baseline', '--output', '.quallens/ci']);
  assert.equal(ci.name, 'ci');
  assert.equal(ci.options.baseline, true);
  const write = parseArguments(['baseline', 'write', '--expires', '2026-06-01T00:00:00.000Z', '--reason', '存量']);
  assert.equal(write.name, 'baseline write');
  assert.equal(write.options.expires, '2026-06-01T00:00:00.000Z');
  assert.equal(write.options.reason, '存量');
  assert.throws(() => parseArguments(['scan', '--baseline=1']), /不接受值/);
});
