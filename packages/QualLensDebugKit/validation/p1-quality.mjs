import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { trendCommand } from '../../cli/src/trend.ts';
const snapshot = (file, text) => ({ file, text, revision: 'p1-regression', contentHash: contentHash(text) });
const base = 'entry/src/main/ets/';
const web = text => core.analyzeGovernance({ operation: 'web-security', files: [snapshot(base + 'Page.ets', text)] });
const rules = run => run.findings.map(f => f.ruleId);
test('eager list review distinguishes proven small, proven larger, and unknown data sizes', async () => {
  const text = `const small: number[] = [1, 2, 3]
    const escaped: number[] = [1, 2, 3]
    @ComponentV2 struct Page {
      private items: number[] = []
      grow() { escaped.push(4) }
      build() {
        Column() {
          List() { ForEach(small, (item: number) => { ListItem() { Text(item.toString()) } }) }
          List() { ForEach([1, 2, 3, 4, 5, 6, 7, 8, 9], (item: number) => { ListItem() { Text(item.toString()) } }) }
          List() { ForEach(escaped, (item: number) => { ListItem() { Text(item.toString()) } }) }
          List() { ForEach(this.items, (item: number) => { ListItem() { Text(item.toString()) } }) }
        }
      }
    }`;
  const result = await core.scan({ projectRoot: '.', files: [snapshot(base + 'List.ets', text)] });
  const findings = result.findings.filter(finding => finding.ruleId === 'ARKUI-EAGER-DYNAMIC-LIST');
  assert.deepEqual(findings.map(finding => finding.severity), ['medium', 'low', 'low']);
  assert.match(findings[0].message, /9 项/);
  assert.ok(findings.slice(1).every(finding => /规模未知/.test(finding.message)));
});

test('a branch just above the nesting threshold is a structural hint', async () => {
  const text = `@ComponentV2 struct Page {
    build() {
      Column() {
        Row() { Column() { Row() { Column() { Row() {} } } } }
        Row() { Column() { Row() { Column() { Row() { Column() {} } } } } }
      }
    }
  }`;
  const result = await core.scan({ projectRoot: '.', files: [snapshot(base + 'Nesting.ets', text)] });
  const findings = result.findings.filter(finding => finding.ruleId === 'ARKUI-NESTING-DEPTH');
  assert.deepEqual(findings.map(finding => finding.severity), ['low', 'medium']);
  assert.match(findings[1].message, /7 层/);
  assert.ok(findings.every(finding => /不代表已发生卡顿/.test(finding.suggestion)));
});

test('unrelated same-name APIs and shadowed Web components are not Web findings', async () => {
  const r = await web(`class Helper { loadUrl(url: string) {} setWebDebuggingAccess(v: boolean) {} }
    const helper = new Helper(); helper.loadUrl('http://example.com'); helper.setWebDebuggingAccess(true);`);
  assert.deepEqual(rules(r), []);
});
test('SDK controller identity and actual Web chains are checked', async () => {
  const r = await web(`import { webview } from '@kit.ArkWeb';
    @ComponentV2 struct Page { controller: webview.WebviewController = new webview.WebviewController();
      build() { Web({ src: 'https://example.com', controller: this.controller }).mixedMode(MixedMode.All).fileAccess(true) }
      enable() { webview.WebviewController.setWebDebuggingAccess(true); this.controller.loadUrl('http://example.com'); } }`);
  assert.ok(rules(r).includes('WEB-CLEARTEXT-URL')); assert.ok(rules(r).includes('WEB-MIXED-MODE'));
  assert.ok(rules(r).includes('WEB-DEBUGGING'));
  assert.equal(r.sections.find(s => s.title === 'Web 配置').rows[0][4], '开启');
});
test('a comment or another controller deletion cannot hide an unpaired registration', async () => {
  const r = await web(`import { webview } from '@kit.ArkWeb';
    class Page { first = new webview.WebviewController(); second = new webview.WebviewController();
      setup() { this.first.registerJavaScriptProxy({}, 'bridge', []); /* this.first.deleteJavaScriptRegister('bridge'); */ }
      close() { this.second.deleteJavaScriptRegister('bridge'); } }`);
  assert.ok(rules(r).includes('WEB-JS-BRIDGE-DELETE-MISSING'));
});
test('same-controller AST deletion pairs registration; unknown switches are not shown as disabled', async () => {
  const r = await web(`import { webview } from '@kit.ArkWeb';
    @ComponentV2 struct Page { controller = new webview.WebviewController();
      setup() { this.controller.registerJavaScriptProxy({}, 'bridge', []); }
      close() { this.controller.deleteJavaScriptRegister('bridge'); }
      build() { Web({ src: 'https://example.com', controller: this.controller }).fileAccess(this.enabled) } }`);
  assert.ok(!rules(r).includes('WEB-JS-BRIDGE-DELETE-MISSING'));
  const row = r.sections.find(s => s.title === 'Web 配置').rows[0];
  assert.equal(row[2], '未知'); assert.equal(row[4], '未知');
});
function run(id, overrides = {}) { return { schemaVersion: '1.0', runId: id, projectId: contentHash('project'),
  taskType: 'scan', producer: 'core@test', inputHash: contentHash(id), scope: [base + 'Page.ets'],
  environment: { coreVersion: '1', rulesVersion: '1', targetApi: 26, product: 'default' },
  startedAt: '2026-11-15T00:00:00Z', finishedAt: '2026-11-15T00:00:01Z', status: 'completed',
  findings: [], evidence: [], errors: [], missing: [], ...overrides }; }
test('quality gate and JUnit distinguish failures, incomplete and cancellation', () => {
  assert.equal(typeof core.qualityGate, 'function'); assert.equal(typeof core.qualityJunit, 'function');
  const incomplete = run('gap', { status: 'incomplete', missing: ['SDK unavailable'] });
  assert.equal(core.qualityGate(incomplete).exitCode, 2);
  assert.match(core.qualityJunit(incomplete), /skipped="1"/); assert.doesNotMatch(core.qualityJunit(incomplete), /<failure/);
  const failed = run('failed', { status: 'failed', errors: ['parse error'] });
  assert.equal(core.qualityGate(failed).exitCode, 1); assert.match(core.qualityJunit(failed), /<failure/);
  assert.equal(core.qualityGate(run('ok')).exitCode, 0);
  assert.equal(core.qualityGate(run('cancel', { status: 'cancelled' })).exitCode, 130);
});
test('rule severity is layered and the gate policy is explicit', () => {
  assert.equal(core.qualityRuleSeverity('ARKTS-NO-ANY-UNKNOWN'), 'high');
  assert.equal(core.qualityRuleSeverity('ARKUI-STATE-SELF-ASSIGN'), 'high');
  assert.equal(core.qualityRuleSeverity('ARKUI-NESTING-DEPTH'), 'medium');
  assert.equal(core.qualityRuleSeverity('ARKTS-DEPRECATED-API'), 'low');
  const finding = severity => ({ id: 'm', ruleId: 'ARKUI-NESTING-DEPTH', category: 'structure', severity, confidence: 1,
    file: base + 'Page.ets', range: { start: 0, end: 1 }, line: 1, column: 1, message: 'm', suggestion: '', status: 'open' });
  const gated = run('gate', { findings: [finding('medium')] });
  assert.equal(core.qualityGate(gated).status, 'passed');
  assert.equal(core.qualityGate(gated).policy, 'high');
  assert.equal(core.qualityGate(gated, 'high+medium').status, 'failed');
  assert.equal(core.qualityGate(gated, 'high+medium').policy, 'high+medium');
  assert.match(core.qualityJunit(gated, 'high+medium'), /<failure/);
});
test('a blocking finding does not hide incomplete scan coverage', () => {
  const partial = run('partial', { status: 'incomplete', missing: ['SDK unavailable'],
    findings: [{ severity: 'high', message: 'Blocking finding' }] });
  const gate = core.qualityGate(partial);
  assert.equal(gate.exitCode, 2);
  assert.deepEqual(gate.failures, ['Blocking finding']);
  assert.deepEqual(gate.missing, ['SDK unavailable']);
  assert.match(core.qualityJunit(partial), /<skipped message="incomplete">SDK unavailable/);
  assert.equal(core.qualityGate(run('complete', { findings: partial.findings })).exitCode, 1);
});
test('crash candidates report evidence completeness instead of a bare probability', () => {
  const candidates = core.matchPatterns({ family: 'js', errorName: 'TypeError',
    message: 'Cannot read property title of undefined', frames: [{ raw: 'at x (Page.ets:1:2)' }], timeline: [] });
  assert.ok(candidates.length);
  assert.deepEqual(candidates[0].evidenceCompleteness, { matched: 3, required: 3 });
  assert.equal(candidates[0].confidence, 0.85);
});
const symbolFixture = () => {
  const mapping = JSON.stringify({ 'entry|entry|1.0.0|src/main/ets/Page.ts': {
    version: 3, sources: ['entry/src/main/ets/Page.ets'], names: ['render'], mappings: 'AAAAA,KACE' } });
  const log = 'Reason: TypeError\nError name: TypeError\nError message: Cannot read property title of undefined\n' +
    'Version:1.0.0\nVersionCode:1\nModule name:io.example.app\nReleaseType:release\n' +
    'Stacktrace:\n at a (entry|entry|1.0.0|src/main/ets/Page.ts:1:6)';
  const build = { bundleName: 'io.example.app', versionName: '1.0.0', versionCode: 1,
    module: 'entry', product: 'default', mode: 'release', buildId: 'development-build-1' };
  return { mapping, log, build };
};
test('explicit SourceMap symbolication attaches verified positions and keeps raw frames', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-symbols-'));
  try {
    const { mapping, log, build } = symbolFixture();
    const identity = { schema: 'quallens.symbols/1', fault: build, symbols: build,
      logHash: contentHash(log), mapHash: contentHash(mapping) };
    await fs.writeFile(path.join(root, 'sourceMaps.json'), mapping);
    await fs.writeFile(path.join(root, 'build-info.json'), JSON.stringify(identity));
    const run = await core.crash({ projectRoot: root, text: log,
      symbols: { map: 'sourceMaps.json', identity: 'build-info.json' } });
    assert.equal(run.data.symbols.status, 'completed', run.data.symbols.missing.join(';'));
    assert.equal(run.data.symbols.identityBasis, 'caller-manifest');
    assert.equal(run.data.symbols.frames[0].original.file, 'entry/src/main/ets/Page.ets');
    assert.equal(run.data.symbols.frames[0].verified, true);
    assert.ok(run.data.facts.frames[0].raw.includes('Page.ts'));
    assert.ok(run.evidence.some(item => item.id === 'symbol:sourceMaps.json'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('symbolication identity mismatch stays an explicit gap instead of a guessed position', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-symbols-'));
  try {
    const { mapping, log, build } = symbolFixture();
    const identity = { schema: 'quallens.symbols/1', fault: build, symbols: { ...build, versionCode: 2 },
      logHash: contentHash(log), mapHash: contentHash(mapping) };
    await fs.writeFile(path.join(root, 'sourceMaps.json'), mapping);
    await fs.writeFile(path.join(root, 'build-info.json'), JSON.stringify(identity));
    const run = await core.crash({ projectRoot: root, text: log,
      symbols: { map: 'sourceMaps.json', identity: 'build-info.json' } });
    assert.equal(run.status, 'incomplete');
    assert.equal(run.data.symbols.status, 'incomplete');
    assert.equal(run.data.symbols.frames.length, 0);
    assert.ok(run.missing.some(message => /SYMBOL_IDENTITY/.test(message)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('scope or rule changes and incomplete scans never count as fixes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-trend-p1-'));
  const folder = path.join(root, '.quallens/runs'); await fs.mkdir(folder, { recursive: true });
  const finding = { id: 'one', ruleId: 'RULE', severity: 'medium', file: base + 'Page.ets', range: { start: 1, end: 2 } };
  const reports = [run('a', { findings: [finding] }), run('b', { scope: [base + 'Other.ets'] }),
    run('c', { status: 'incomplete' }), run('d', { environment: { coreVersion: '1', rulesVersion: '2', targetApi: 26, product: 'default' } })];
  try {
    for (let i=0;i<reports.length;i++) { const f=path.join(folder, `${i}.json`); await fs.writeFile(f, JSON.stringify({ ...reports[i], projectId: contentHash(root) })); await fs.utimes(f, i+1, i+1); }
    const result = await trendCommand(root, 10);
    assert.equal(result.data.fixes.fixed, 0); assert.equal(result.data.fixes.fixRate, null);
    assert.equal(result.data.comparisons.comparable, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

import { validationEvidence } from '../../../scripts/validation-evidence.mjs';
test('default validation evidence never writes formal records and publishing needs explicit opt-in', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-evidence-p1-')));
  try {
    const dir = await validationEvidence(root, 'regression', []);
    assert.ok(dir.startsWith(path.join(root, 'build/validation-evidence')));
    await assert.rejects(() => fs.access(path.join(root, 'packages/QualLensDebugKit/validation/evidence/host-acceptance.json')));
    await assert.rejects(() => validationEvidence(root, 'regression', ['--evidence-output', 'packages/QualLensDebugKit/validation/evidence']), /REQUIRES_PUBLISH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('migration does not call separate V1/V2 components mixed or count shadowed state APIs', async () => {
  const r = await core.analyzeGovernance({ operation: 'migration', files: [snapshot(base + 'MixedFile.ets', `
    @Component struct Legacy { @State n: number = 0; build() { Text(String(this.n)) } }
    @ComponentV2 struct Modern { @Local n: number = 0; build() { Text(String(this.n)) } }
    class AppStorage { static get() { return 1; } } AppStorage.get();
  `)] });
  assert.ok(!rules(r).includes('MIGRATION-MIXED-V1-V2'));
  assert.ok(!rules(r).includes('MIGRATION-V1-APP-STATE'));
});
test('architecture does not treat a local AppStorage declaration as platform state', async () => {
  const r = await core.analyzeGovernance({ operation: 'architecture', files: [snapshot(base + 'pages/Page.ets', `
    class AppStorage { get() { return 1; } } export const a = new AppStorage();
  `)] });
  assert.ok(!rules(r).includes('ARCH-APP-STORAGE'));
});
test('binding a custom controller to Web does not prove SDK API identity or MixedMode values', async () => {
  const r = await web(`class Helper { loadUrl(url: string) {} }
    const Custom = { All: 0 };
    @ComponentV2 struct Page { controller = new Helper();
      build() { Web({ src: 'https://example.com', controller: this.controller }).mixedMode(Custom.All) }
      go() { this.controller.loadUrl('http://example.com'); } }`);
  assert.ok(!rules(r).includes('WEB-CLEARTEXT-URL'));
  assert.ok(!rules(r).includes('WEB-MIXED-MODE'));
});
test('test source binding uses real Hypium calls, suite context and full file identity', async () => {
  assert.equal(typeof core.testSourceBindings, 'function');
  const files = [snapshot('entry/src/ohosTest/ets/test/A.test.ets', `import { describe, it } from '@ohos/hypium';
    export default function a() { describe('A', () => { it('one', 0, () => {}); }); }`),
    snapshot('entry/src/ohosTest/ets/test/B.test.ets', `import { describe, it } from '@ohos/hypium';
    export default function b() { describe('B', () => { it('one', 0, () => {}); }); }`)];
  const result = await core.testSourceBindings(files);
  assert.deepEqual(result.cases.map(c=>[c.suite,c.name,c.file]), [['A','one',files[0].file],['B','one',files[1].file]]);
});
import { validationHostLease } from '../../../scripts/validation-evidence.mjs';
test('isolated host validations cannot race the shared project configuration', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-host-lease-'));
  try {
    const release = await validationHostLease(root);
    await assert.rejects(() => validationHostLease(root), /HOST_VALIDATION_BUSY/);
    await release(); const next = await validationHostLease(root); await next();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('scan phase durations are real nonnegative measurements and account for the full scan', async () => {
  const file = snapshot(base + 'Simple.ets', '@ComponentV2 struct Simple { build() { Text("hello") } }');
  const run = await core.scan({ projectRoot: process.cwd(), files: [file], targetApi: 26, scanScope: 'current-file' });
  const timings = run.data.timings;
  assert.ok(timings && timings.totalMs > 0);
  for (const key of ['inputAndParserMs','parseMs','sdkMs','deprecationsMs','projectAndIdentityMs','analysisMs','otherMs']) assert.ok(Number.isFinite(timings[key]) && timings[key] >= 0);
  const sum = Object.entries(timings).filter(([key]) => key !== 'totalMs').reduce((n,[,value])=>n+value,0);
  assert.ok(Math.abs(sum - timings.totalMs) < 1);
});
