import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTestCases, parseTestArtifacts, prepareTest } from '../../toolchain/src/commands/test.ts';

test('JSON statuses containing a success substring do not pass', () => {
  const result = parseTestCases(JSON.stringify(['BROKEN', 'Not OK', 'bypass', 'OK'].map(status => ({ name: status, status }))));
  assert.deepEqual(result.cases.map(item => item.status), ['failed', 'failed', 'failed', 'passed']);
});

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

test('official device test records preserve suite, case and aggregate counts', () => {
  const result = parseTestCases('class=QualLensEntryTest\ntest=arithmeticBaseline\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
  assert.equal(result.parsed, true);
  assert.deepEqual(result.cases, [{ suite: 'QualLensEntryTest', name: 'arithmeticBaseline', status: 'passed' }]);
  assert.equal(parseTestCases('class=Suite\ntest=missingResult\n').parsed, false);
  assert.equal(parseTestCases('class=Suite\ntest=onlyCase\nresult=Success\nTests run: 2, Failure: 0, Error: 0, Pass: 2, Ignore: 0\n').parsed, false);
});

test('failed test commands reject old results and retain the process failure', async () => {
  const { executeTest } = await import('../../toolchain/src/commands/test.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-test-stale-'));
  try {
    fs.writeFileSync(path.join(root, 'result.txt'), 'PASS old#case');
    fs.utimesSync(path.join(root, 'result.txt'), new Date(0), new Date(0));
    const result = await executeTest({ verify: async () => {}, runner: { run: async () => ({
      status: 'failed', exitCode: 1, stdout: '', stderr: 'ErrorCode: 00507001\nDescription: missing signed HAP', truncated: false, durationMs: 1
    }) } }, { projectRoot: root, selection: { module: 'entry', type: 'instrument', coverage: false }, inputs: [],
      toolchain: {}, identity: 'test', steps: [{ label: 'test' }],
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'index.html' }, gaps: []
    }, new AbortController().signal);
    assert.equal(result.status, 'failed');
    assert.equal(result.report.execution.status, 'failed');
    assert.deepEqual(result.report.cases, []);
    assert.match(result.report.gaps[0], /00507001/);
    assert.ok(result.report.gaps.some(gap => /旧报告/.test(gap)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('test text output presents counts and report without internal process JSON', async () => {
  const { renderText } = await import('../../cli/src/render.ts');
  const text = renderText('test run', { status: 'completed', code: 'OK', missing: [], data: {
    reportPath: '.quallens/reports/tests/example.json', report: { execution: { module: 'entry', type: 'instrument' },
      cases: [{ name: 'example', status: 'passed' }] }, steps: [{ stdout: 'internal-log' }]
  } }, '0.2.2');
  assert.match(text, /通过 1/);
  assert.match(text, /报告：/);
  assert.ok(!text.includes('internal-log'));
});

test('a failed device case fails the task even when hvigor exits zero', async () => {
  const { executeTest } = await import('../../toolchain/src/commands/test.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-case-failure-'));
  try {
    const result = await executeTest({ verify: async () => {}, runner: { run: async () => {
      fs.writeFileSync(path.join(root, 'result.txt'), 'class=Suite\ntest=broken\nresult=Failure\nTests run: 1, Failure: 1, Error: 0, Pass: 0, Ignore: 0\n');
      return { status: 'completed', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1 };
    } } }, { projectRoot: root, selection: { module: 'entry', type: 'instrument', coverage: false }, inputs: [],
      toolchain: {}, identity: 'test', steps: [{ label: 'test' }],
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'index.html' }, gaps: []
    }, new AbortController().signal);
    assert.equal(result.status, 'failed');
    assert.equal(result.report.execution.status, 'failed');
    assert.equal(result.report.cases[0].status, 'failed');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('official test scope permits bounded suite lists and rejects empty or injected segments', async () => {
  const { validTestScope } = await import('../../toolchain/src/commands/test.ts');
  assert.equal(typeof validTestScope, 'function');
  assert.equal(validTestScope('DeviceBusinessTest,RuntimePlatformTest#nativePreferencesAndAuthorizedMutation'), true);
  for (const scope of ['A,,B', ',A', 'A,', 'A#B#C', 'A;touch x', 'A B', 'A\nB', 'A'.repeat(201)]) assert.equal(validTestScope(scope), false);
});
test('failed test text retains its diagnostic code and reason', async () => {
  const { renderText } = await import('../../cli/src/render.ts');
  const text = renderText('test run', { status: 'failed', code: 'TEST_ARGUMENT', missing: [], data: {
    error: { code: 'TEST_ARGUMENT', message: 'Invalid suite selection' }, data: null
  } }, '0.2.2');
  assert.match(text, /TEST_ARGUMENT/); assert.match(text, /Invalid suite selection/);
});
test('official failures preserve the case-specific assertion message', () => {
  const result = parseTestCases('class=A\ntest=bad\nError in bad, expect 1 equals 2\nresult=Failure\nTests run: 1, Failure: 1, Error: 0, Pass: 0, Ignore: 0\n');
  assert.match(result.cases[0].message ?? '', /expect 1 equals 2/);
});
test('coverage JSON tolerates BOM, comment lines and trailing commas from official reports', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-coverage-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test/ets/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/ets/test/A.test.ets'), 'a');
    fs.writeFileSync(path.join(root, 'result.txt'), 'class=A\ntest=one\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
    fs.writeFileSync(path.join(root, 'coverage.json'), '\uFEFF// generated by hvigor\n{ "entry.ets": { "statementMap": { "0": {} }, "s": { "0": 1 }, } }\n');
    const report = await parseTestArtifacts({ projectRoot: root, selection: { module: 'entry', type: 'local', coverage: true },
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'none' }, gaps: [] },
      'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.ok(report.coverage, 'coverage should be kept');
    assert.ok(!report.gaps.some(gap => /无法解析|不是 Istanbul/.test(gap)), report.gaps.join(';'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('coverage wrapped one level deeper is still recognised as Istanbul', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-coverage-nested-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test/ets/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/ets/test/A.test.ets'), 'a');
    fs.writeFileSync(path.join(root, 'result.txt'), 'class=A\ntest=one\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
    fs.writeFileSync(path.join(root, 'coverage.json'), JSON.stringify({ report: { 'entry.ets': { statementMap: { 0: {} }, s: { 0: 1 } } } }));
    const report = await parseTestArtifacts({ projectRoot: root, selection: { module: 'entry', type: 'local', coverage: true },
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'none' }, gaps: [] },
      'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.ok(report.coverage, 'nested coverage should be kept');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('coverage with trailing bytes after a valid object is recovered and reported', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-coverage-tail-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test/ets/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/ets/test/A.test.ets'), 'a');
    fs.writeFileSync(path.join(root, 'result.txt'), 'class=A\ntest=one\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
    fs.writeFileSync(path.join(root, 'coverage.json'),
      `${JSON.stringify({ 'entry.ets': { statementMap: { 0: {} }, s: { 0: 1 } } })}\n\u0000\u0000{"init":true}`);
    const report = await parseTestArtifacts({ projectRoot: root, selection: { module: 'entry', type: 'local', coverage: true },
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'none' }, gaps: [] },
      'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.ok(report.coverage, 'coverage should be recovered from the first complete object');
    assert.match(report.coverageRecovery ?? '', /尾部/);
    assert.ok(!report.gaps.some(gap => /无法解析|不是 Istanbul/.test(gap)), report.gaps.join(';'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('coverage recovery prefers an Istanbul object among concatenated values', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-coverage-multi-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test/ets/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/ets/test/A.test.ets'), 'a');
    fs.writeFileSync(path.join(root, 'result.txt'), 'class=A\ntest=one\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
    fs.writeFileSync(path.join(root, 'coverage.json'),
      `${JSON.stringify({ init: true })}${JSON.stringify({ 'entry.ets': { statementMap: { 0: {} }, s: { 0: 2 } } })}`);
    const report = await parseTestArtifacts({ projectRoot: root, selection: { module: 'entry', type: 'local', coverage: true },
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'none' }, gaps: [] },
      'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.ok(report.coverage, 'the Istanbul object must be selected');
    assert.equal(report.coverage['entry.ets'].s['0'], 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('unrecoverable coverage keeps an explicit gap instead of fabricating a report', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-coverage-bad-'));
  try {
    fs.mkdirSync(path.join(root, 'entry/src/test/ets/test'), { recursive: true });
    fs.writeFileSync(path.join(root, 'entry/src/test/ets/test/A.test.ets'), 'a');
    fs.writeFileSync(path.join(root, 'result.txt'), 'class=A\ntest=one\nresult=Success\nTests run: 1, Failure: 0, Error: 0, Pass: 1, Ignore: 0\n');
    fs.writeFileSync(path.join(root, 'coverage.json'), 'not json at all');
    const report = await parseTestArtifacts({ projectRoot: root, selection: { module: 'entry', type: 'local', coverage: true },
      artifacts: { result: 'result.txt', coverage: 'coverage.json', html: 'none' }, gaps: [] },
      'completed', 0, new Date().toISOString(), new Date().toISOString());
    assert.equal(report.coverage, undefined);
    assert.ok(report.gaps.some(gap => /覆盖率 JSON 无法解析/.test(gap)), report.gaps.join(';'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('multiple test files bind by suite and case rather than guessing a module path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-test-bind-'));
  try {
    fs.mkdirSync(path.join(root,'entry/src/ohosTest/ets/test'),{recursive:true});
    const a='entry/src/ohosTest/ets/test/A.test.ets',b='entry/src/ohosTest/ets/test/B.test.ets';
    fs.writeFileSync(path.join(root,a),'a');fs.writeFileSync(path.join(root,b),'b');
    fs.writeFileSync(path.join(root,'result.txt'),'class=A\ntest=one\nresult=Success\nclass=B\ntest=one\nresult=Success\nTests run: 2, Failure: 0, Error: 0, Pass: 2, Ignore: 0\n');
    const report=await parseTestArtifacts({projectRoot:root,selection:{module:'entry',type:'instrument',coverage:false},
      artifacts:{result:'result.txt',coverage:'none',html:'none'},gaps:[],caseSources:[{suite:'A',name:'one',file:a},{suite:'B',name:'one',file:b}]},'completed',0,new Date().toISOString(),new Date().toISOString());
    assert.deepEqual(report.cases.map(c=>c.file),[a,b]);assert.ok(!report.gaps.some(g=>/无法唯一绑定/.test(g)));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
