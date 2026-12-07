import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { qualityGate } from '../../core/src/index.ts';

function run(findings, extra = {}) {
  return { schemaVersion: '1.1', runId: 'r', taskType: 'scan', producer: 'test', projectId: 'p', scope: [],
    inputHash: 'h', environment: {}, status: 'completed', startedAt: '', finishedAt: '',
    findings, evidence: [], missing: [], errors: [], ...extra };
}
const finding = (severity, ruleId) => ({ id: ruleId, ruleId, category: 'structure', severity, confidence: 1,
  file: 'entry/src/main/ets/pages/Index.ets', range: { start: 0, end: 1 }, message: `${ruleId} ${severity}`,
  suggestion: 'fix', applicableVersions: 'test', evidence: [], fixCapability: 'manual', status: 'open' });

test('默认门禁只阻断高严重度，中级告警不淹没发布', () => {
  const medium = run([finding('medium', 'ARKUI-BUILD-COMPLEXITY')]);
  assert.equal(qualityGate(medium).status, 'passed');
  assert.equal(qualityGate(medium, 'high+medium').status, 'failed');
  const high = run([finding('high', 'ARKTS-NO-ANY-UNKNOWN')]);
  assert.equal(qualityGate(high).status, 'failed');
  assert.equal(qualityGate(high).exitCode, 1);
  const low = run([finding('low', 'ARKUI-SYSTEM-MATERIAL-CONFLICT')]);
  assert.equal(qualityGate(low, 'high+medium').status, 'passed');
});

test('API26 编译期风险按高严重度阻断，已排除测试发现不进入缺证', () => {
  for (const ruleId of ['ARKUI-API26-CONTAINER', 'ARKUI-API26-DECORATOR', 'ARKUI-API-VERSION']) {
    const high = run([finding('high', ruleId)]);
    assert.equal(qualityGate(high).status, 'failed', ruleId);
    assert.equal(qualityGate(high).exitCode, 1, ruleId);
  }
  const excluded = run([], { data: { excluded: { test: 3, configured: 1, reasons: [] } } });
  assert.equal(qualityGate(excluded).status, 'passed');
});

test('incomplete 保留已命中项但门禁为不完整，不升级为性能失败', () => {
  const incomplete = run([finding('high', 'ARKTS-NO-ANY-UNKNOWN')], { status: 'incomplete', missing: ['缺证'] });
  const gate = qualityGate(incomplete);
  assert.equal(gate.status, 'incomplete');
  assert.equal(gate.exitCode, 2);
  assert.ok(gate.failures.length >= 1);
});

test('性能门禁区分失败、缺证与通过', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-gate-'));
  try {
    const failed = path.join(root, 'failed.json');
    await fs.writeFile(failed, JSON.stringify({ status: 'passed', budgetStatus: 'failed', p50Ms: 10, p95Ms: 20,
      maxRssMb: 100, violations: ['p95 超预算'] }));
    const incomplete = path.join(root, 'incomplete.json');
    await fs.writeFile(incomplete, JSON.stringify({ status: 'incomplete', budgets: { source: 'baseline' } }));
    const passed = path.join(root, 'passed.json');
    await fs.writeFile(passed, JSON.stringify({ status: 'passed', p50Ms: 10, p95Ms: 20, maxRssMb: 100,
      budgets: { source: 'default' } }));
    const script = path.resolve('scripts/performance-gate.mjs');
    const execute = (...files) => spawnSync(process.execPath, [script, ...files], { encoding: 'utf8' });
    assert.equal(execute(failed).status, 1);
    const gap = execute(incomplete);
    assert.equal(gap.status, 0, '非严格模式缺证保持 0，供 CI 记录缺口');
    assert.equal(execute('--require-complete', incomplete).status, 2);
    assert.equal(execute(passed).status, 0);
    assert.match(execute(passed).stdout, /PERFORMANCE_GATE_PASS/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
