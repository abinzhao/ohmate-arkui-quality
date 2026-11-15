import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTestCases, parseTestArtifacts, prepareTest } from '../../toolchain/src/commands/test.ts';

test('test result parser accepts PASS/FAIL lines and JSON documents', () => {
  const lines = parseTestCases('PASS suite#case\nFAIL suite#other\nSKIP suite#skip\n');
  assert.equal(lines.parsed, true);
  assert.deepEqual(lines.cases.map(item => item.status), ['passed', 'failed', 'skipped']);
  const json = parseTestCases(JSON.stringify({ cases: [
    { name: 'a', status: 'passed' }, { name: 'b', status: 'failed' }, { testName: 'c', result: 'ignored' }
  ] }));
  assert.equal(json.parsed, true);
  assert.deepEqual(json.cases.map(item => item.status), ['passed', 'failed', 'skipped']);
  assert.equal(parseTestCases('not a test result').parsed, false);
  assert.equal(parseTestCases('').parsed, false);
});

test('test plan uses fixed hvigor tasks and artifact paths', async () => {
  const snapshot = { tools: { node: { realPath: process.execPath }, hvigor: { realPath: '/hvigorw.js' },
    java: { realPath: '/java' }, ohpm: { realPath: '/ohpm' } }, sdk: {}, identity: 'test' };
  const resolver = { environment: () => ({}), verify: async () => {} };
  const plan = await prepareTest(resolver, snapshot, 'packages/QualLensDebugKit',
    { product: 'default', module: 'debugkit', type: 'instrument', coverage: false });
  assert.equal(plan.steps[0].args[1], 'onDeviceTest');
  assert.ok(plan.steps[0].args.includes('module=debugkit'));
  assert.match(plan.artifacts.result, /ohosTest\/coverage_data\/test_result\.txt$/);
});

test('test report binds a single test file when the result has no file column', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-test-report-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/Example.test.ets'), "it('case', 0, () => {});\n");
    fs.mkdirSync(path.join(root, 'entry/.test/default/intermediates/test/coverage_data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/.test/default/intermediates/test/coverage_data/test_result.txt'), 'PASS suite#case\n');
    const report = await parseTestArtifacts({
      projectRoot: root, selection: { product: 'default', module: 'entry', type: 'local', coverage: false },
      artifacts: { result: 'entry/.test/default/intermediates/test/coverage_data/test_result.txt',
        coverage: 'entry/.test/default/outputs/test/reports/coverageReport.json',
        html: 'entry/.test/default/outputs/test/reports/index.html' }, gaps: []
    }, 'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.equal(report.cases.length, 1);
    assert.equal(report.cases[0].file, 'entry/src/test/Example.test.ets');
    assert.equal(report.sourceHashes['entry/src/test/Example.test.ets'].length, 64);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
