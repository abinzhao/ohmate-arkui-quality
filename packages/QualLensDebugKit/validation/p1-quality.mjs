import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as core from '../../core/src/index.ts';
import { sdkEtsRoot } from '../../core/src/quality-deprecated.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { trendCommand } from '../../cli/src/trend.ts';
import { parseCodeScannerSarif, ProcessRunner, runCodeScanner } from '../../toolchain/src/index.ts';
const snapshot = (file, text) => ({ file, text, revision: 'p1-regression', contentHash: contentHash(text) });
const base = 'entry/src/main/ets/';
const web = text => core.analyzeGovernance({ operation: 'web-security', files: [snapshot(base + 'Page.ets', text)] });
const rules = run => run.findings.map(f => f.ruleId);
const localScan = async (text, options = {}) => {
  const run = await core.scan({ projectRoot: '.', targetApi: 26, files: [snapshot(base + 'LocalRules.ets', text)], ...options });
  assert.deepEqual(run.errors, []);
  return run;
};

test('QL-08 clip and mask prefer live SDK overloads and keep unresolved arguments separate', async () => {
  const code = `const enabled: boolean = true;
    @ComponentV2 struct Page {
      @Param optional: boolean | undefined = undefined;
      private inferred = false;
      private shape: RectAttribute = new Rect();
      private progress: Optional<ProgressMask> = undefined;
      build() { Column() {
        Text('a').clip(true).clip(false).clip(enabled).clip(this.optional).clip(undefined).clip(this.inferred)
        Text('b').mask(new ProgressMask(1, 2, Color.Red)).mask(this.progress)
        Text('c').clip(this.shape)
        Text('d').mask(new Circle())
        Text('e').clip(getExternalValue())
        Text('f').onClick(() => { external.clip(this.shape); })
      } }
    }`;
  const { findings, evidence } = await localScan(code);
  const at = fragment => code.indexOf(fragment) + 1;
  const deprecated = findings.filter(f => f.ruleId === 'ARKUI-DEPRECATED-CLIP-MASK');
  assert.deepEqual(deprecated.map(f => f.range.start), [at('.clip(this.shape)'), at('.mask(new Circle')]);
  for (const f of deprecated) {
    assert.equal(f.fixPlan, undefined);
    assert.ok(f.evidence.some(id => evidence.some(e => e.id === id && e.source.endsWith('/common.d.ts'))));
  }
  const review = findings.filter(f => f.ruleId === 'ARKUI-CLIP-MASK-TYPE-REVIEW');
  assert.deepEqual(review.map(f => [f.range.start, f.severity]), [[at('.clip(getExternalValue'), 'low']]);
  assert.match(review[0].message, /需类型解析/);
});

test('QL-08 the selected SDK, not an attribute-name table, decides deprecation', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-overload-sdk-'));
  try {
    const sdkDeclarationsPath = path.join(root, 'component');
    await fs.mkdir(sdkDeclarationsPath);
    await fs.writeFile(path.join(root, 'oh-uni-package.json'), '{"apiVersion":"26","version":"fixture"}');
    await fs.writeFile(path.join(sdkDeclarationsPath, 'text.d.ts'), 'declare class TextAttribute extends CommonMethod<TextAttribute> {}');
    const file = path.join(sdkDeclarationsPath, 'common.d.ts');
    const inspect = async tag => {
      await fs.writeFile(file, `declare class CommonMethod<T> {\n/** ${tag} */\nclip(value: boolean): T;\n}`);
      const run = await localScan("@ComponentV2 struct Page { build() { Text('a').clip(true) } }", { sdkDeclarationsPath });
      return run.findings.filter(f => f.ruleId === 'ARKUI-DEPRECATED-CLIP-MASK').length;
    };
    assert.equal(await inspect('@since 12'), 0);
    assert.equal(await inspect('@deprecated since 12'), 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('QL-10 syncLoad classifies local, remote and unresolved sources without measuring cost', async () => {
  const code = `@ComponentV2 struct Page {
    @Param url: string = '';
    build() { Column() {
      Image($r('app.media.icon')).syncLoad(true)
      Image($rawfile('cover.png')).syncLoad(true)
      Image('https://example.test/cover.png').syncLoad(true)
      Image(this.url).syncLoad(true)
      Image($r('app.string.cover_url')).syncLoad(true)
      Image('https://example.test/async.png').syncLoad(false)
    } }
  }`;
  const found = (await localScan(code)).findings.filter(f => f.ruleId === 'ARKUI-SYNC-LOAD-IMAGE');
  assert.equal(found.length, 5);
  for (const f of found.slice(0, 2)) {
    assert.match(f.message, /本地/);
    assert.doesNotMatch(f.message + f.suggestion, /网络图片/);
    assert.equal(f.severity, 'low');
  }
  assert.match(found[2].message, /远程|网络图片/);
  for (const f of found.slice(3)) {
    assert.match(f.message, /来源.*(动态|未知|未确定)|动态来源/);
    assert.equal(f.severity, 'low');
  }
  assert.ok(found.every(f => /Trace/.test(f.suggestion) && f.fixPlan === undefined));
});

const watchers = async text => (await localScan(text)).findings.filter(f => f.ruleId === 'ARKUI-HIAPP-WATCHER-LEAK');
test('QL-09 both diagnostic service watchers have matching but conditional cleanup', async () => {
  const source = await fs.readFile('packages/QualLensDebugKit/debugkit/src/main/ets/PlatformDiagnostics.ets', 'utf8');
  const found = await watchers(source);
  assert.deepEqual(found.map(f => f.range.start), [...source.matchAll(/hiAppEvent\.(addWatcher)\(/g)].map(m => m.index + 'hiAppEvent.'.length));
  assert.equal(found.length, 2);
  for (const f of found) {
    assert.match(f.message, /分支|路径/);
    assert.doesNotMatch(f.message, /未见 removeWatcher/);
    assert.equal(f.severity, 'low');
    assert.ok(f.confidence <= 0.65);
  }
});

test('QL-09 service stop must remove the registered object through a real binding', async () => {
  const source = `import { hiAppEvent as events } from '@kit.PerformanceAnalysisKit';
    class Paired {
      start() { const watcher = { name: 'paired' }; events.addWatcher(watcher); this.w = watcher; }
      stop() { this.clean(); }
      private clean() { const check = this.w; const active = check; events.removeWatcher(active); }
    }
    class Missing { start() { events.addWatcher(this.w); } stop() {} }
    class Cleared {
      start() { events.addWatcher(this.w); }
      stop() { events.removeWatcher(this.w); this.w = undefined; }
    }
    class Other { start() { events.addWatcher(this.w); } stop() { events.removeWatcher(this.other); } }
    class Fake { start() { events.addWatcher(this.w); } stop(events: CustomEvents) { events.removeWatcher(this.w); } }
    class Shadow {
      start() { events.addWatcher(this.w); }
      stop() { const active = this.w; if (this.enabled) { const active = this.other; events.removeWatcher(active); } }
    }
    class Retry {
      start() { events.addWatcher(this.w); }
      stop() { const active = this.w; if (active) { try { events.removeWatcher(active); this.w = undefined; }
        catch (error) { return false; } } return true; }
    }
    class Interrupted {
      start() { const active = { name: 'interrupt' }; events.addWatcher(active); if (this.cancelled) { return; } this.w = active; }
      stop() { events.removeWatcher(this.w); }
    }
    class Rebound {
      start() { const active = this.w; this.w = this.other; events.addWatcher(active); }
      stop() { events.removeWatcher(this.w); }
    }
    class WrongHandle {
      start() { this.holder = events.addWatcher({ name: 'different' }); }
      stop() { events.removeWatcher(this.holder); }
    }`;
  const found = await watchers(source);
  const owner = f => [...source.slice(0, f.range.start).matchAll(/class (\w+)/g)].at(-1)[1];
  assert.deepEqual(found.filter(f => /未见/.test(f.message)).map(owner), ['Missing', 'Other', 'Fake', 'Shadow', 'WrongHandle']);
  assert.deepEqual(found.filter(f => /分支|路径/.test(f.message)).map(owner), ['Retry', 'Interrupted', 'Rebound']);
  assert.ok(found.every(f => owner(f) !== 'Paired'));
});

test('QL-09 getter 的两次读取不能证明退订了同一个 watcher', async () => {
  const source = `import { hiAppEvent as events } from '@kit.PerformanceAnalysisKit';
    class Chooser {
      protected second: boolean = false;
      private a: events.Watcher = { name: 'alpha' };
      private b: events.Watcher = { name: 'beta' };
      get watcher(): events.Watcher { return this.second ? this.b : this.a; }
    }
    class Changing extends Chooser {
      start(): void { events.addWatcher(this.watcher); }
      stop(): void { this.second = true; const selected = this.watcher; events.removeWatcher(selected); }
    }
    class Own {
      private second: boolean = false;
      get watcher(): events.Watcher { return { name: this.second ? 'beta' : 'alpha' }; }
      start(): void { const selected = this.watcher; events.addWatcher(selected); }
      stop(): void { this.second = true; events.removeWatcher(this.watcher); }
    }
    class Saved extends Chooser {
      private saved: events.Watcher = { name: 'initial' };
      start(): void { const selected = this.watcher; this.saved = selected; events.addWatcher(selected); }
      stop(): void { events.removeWatcher(this.saved); }
    }`;
  const found = await watchers(source);
  assert.deepEqual(found.map(f => f.range.start), [...source.matchAll(/events\.(addWatcher)/g)]
    .slice(0, 2).map(m => m.index + 'events.'.length));
  assert.ok(found.every(f => f.severity === 'low' && f.confidence <= 0.65 && !/未见/.test(f.message)));
});

test('QL-11 explicit async return types are advice; SDK-confirmed incompatible overrides still fail the high gate', async () => {
  const real = await fs.readFile('packages/QualLensDebugKit/entry/src/main/ets/entrybackupability/EntryBackupAbility.ets', 'utf8');
  const sdk = sdkEtsRoot(), ts = createRequire(import.meta.url)(path.join(sdk, 'build-tools/ets-loader/node_modules/typescript'));
  const options = { strict: true, noEmit: true, skipLibCheck: true, types: [], target: ts.ScriptTarget.ES2020,
    moduleResolution: ts.ModuleResolutionKind.NodeJs, baseUrl: sdk, paths: { '@kit.*': ['kits/@kit.*.d.ts'], '@ohos.*': ['api/@ohos.*.d.ts'] } };
  const file = base + 'Backup.ts', virtual = path.resolve(file);
  for (const [code, expected] of [[real, 0], [real.replace('bundleVersion: BundleVersion', 'bundleVersion: string'), 1]]) {
    const host = ts.createCompilerHost(options), load = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...args) => name === virtual ? ts.createSourceFile(name, code, args[0], true) : load(name, ...args);
    const program = ts.createProgram([virtual], options, host);
    const diagnostics = program.getSemanticDiagnostics(program.getSourceFile(virtual));
    assert.deepEqual(diagnostics.map(d => d.code), expected ? [2416] : []);
    const run = await localScan(code, { files: [snapshot(file, code)] });
    const advice = run.findings.filter(f => f.ruleId === 'ARKTS-ASYNC-RETURN-TYPE');
    assert.deepEqual(advice.map(f => f.severity), ['low', 'low']);
    assert.ok(advice.every(f => /BackupExtensionAbility\.on(Backup|Restore)/.test(f.suggestion) && /void/.test(f.suggestion)));
    const official = diagnostics.map(d => ({
      id: 'sdk-diagnostic:' + d.start, ruleId: 'TS' + d.code, category: 'structure',
      severity: d.category === ts.DiagnosticCategory.Error ? 'high' : 'medium', confidence: 1,
      file, range: { start: d.start, end: d.start + d.length }, message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
      evidence: run.evidence.filter(e => e.source === file).map(e => e.id), applicableVersions: 'SDK compiler ' + ts.version,
      suggestion: '核对 SDK 覆写签名', fixCapability: 'manual', status: 'open'
    }));
    const merged = core.mergeOfficialFindings(run, official, { status: 'completed', sources: ['sdk-compiler'] }).run;
    assert.equal(core.qualityGate(merged, 'high').exitCode, expected);
    assert.deepEqual(merged.findings.filter(f => f.severity === 'high').map(f => f.ruleId), expected ? ['TS2416'] : []);
  }
  const unrelated = (await localScan('class BackupExtensionAbility {} class Local extends BackupExtensionAbility { async onBackup() {} }')).findings;
  assert.ok(unrelated.some(f => f.ruleId === 'ARKTS-ASYNC-RETURN-TYPE' && !f.suggestion.includes('SDK 声明为 void')));
});

test('QL-44 list scale, Param payload and state fanout are opportunities pending measurement', async () => {
  const run = await localScan(`@ComponentV2 struct Page {
    @Param rows: number[] = []; @Local count: number = 0;
    build() { List() {
      ForEach(this.rows, (row: number) => { ListItem() { Text(row.toString()) } }, (row: number) => row.toString())
      ListItem() { Text(this.count.toString()) }
      ListItem() { Button(this.count.toString()) }
    } }
  }`, { qualityOptions: { maxStateConsumers: 1 } });
  for (const id of ['ARKUI-EAGER-DYNAMIC-LIST', 'ARKUI-PARAM-LARGE-PAYLOAD', 'ARKUI-STATE-FANOUT']) {
    const finding = run.findings.find(f => f.ruleId === id);
    assert.ok(finding, id);
    assert.match(finding.suggestion, /Trace/, id);
    assert.match(finding.message + finding.suggestion, /规模|数量|频率/, id);
    assert.equal(finding.fixPlan, undefined);
  }
});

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
test('fault triage routes JS, Native, Freeze and sample stacks by structure', () => {
  const js = core.triageCrash('Reason: TypeError\nError name: TypeError\nError message: Cannot read property title of undefined\n' +
    'Stacktrace:\n at a (entry/src/main/ets/Page.ets:1:2)');
  assert.equal(js.type, 'js-crash'); assert.equal(js.route, 'js'); assert.ok(js.confidence >= 0.8);
  assert.equal(js.completeness.matched, 3);
  const native = core.triageCrash('Reason: Signal:SIGSEGV(SEGV_MAPERR)@0x0\nFault thread info:\nTid: 123, Name: main\n#00 pc 0001 libfoo.so');
  assert.equal(native.type, 'native-crash'); assert.equal(native.route, 'native');
  assert.equal(native.memoryCorruptionSuspect, false);
  const gwp = core.triageCrash('Reason: GWP-ASAN\n*** GWP-ASan detected a memory error ***\nUse After Free at 0x1\nFault thread info:\n#00 pc 0001');
  assert.equal(gwp.type, 'native-crash'); assert.equal(gwp.memoryCorruptionSuspect, true);
  const freeze = core.triageCrash('Reason: THREAD_BLOCK_6S\nPid: 100\nTid: 100\nFault time: 2026-01-01 00:00:00\n' +
    'Tid: 100, Name: main\n#00 pc 1');
  assert.equal(freeze.type, 'app-freeze'); assert.equal(freeze.route, 'freeze');
  const sample = core.triageCrash('Tid: 100, Name: main\n#00 pc 1\n#01 pc 2');
  assert.equal(sample.type, 'sample-stack'); assert.equal(sample.route, 'none');
  assert.ok(sample.completeness.missing.length > 0);
});
test('fault triage refuses out-of-scope and symptom-only inputs', () => {
  assert.equal(core.triageCrash('BUILD FAILED\nerror TS2322: type error').type, 'out-of-scope');
  assert.equal(core.triageCrash('app 闪退了，怎么办').type, 'symptom');
  assert.equal(core.triageCrash('FATAL EXCEPTION: main\njava.lang.NullPointerException').type, 'out-of-scope');
});
test('architecture review separates declaration-only lazy-import candidates from top-level side effects', async () => {
  const result = await core.analyzeGovernance({ operation: 'architecture', files: [
    snapshot('pages/Index.ets', `import { User } from '../feature/src/main/ets/model/User'
import { booted } from '../feature/src/main/ets/common/Boot'
@Entry @ComponentV2 struct Index { build() { Text(new User().name + (booted ? '1' : '0')) } }`),
    snapshot('feature/src/main/ets/model/User.ets', `export class User { name: string = '' }`),
    snapshot('feature/src/main/ets/common/Boot.ets', `AppStorage.setOrCreate('booted', true)\nexport const booted = true`)
  ] });
  const ids = result.findings.map(finding => finding.ruleId);
  assert.ok(ids.includes('ARCH-LAZY-IMPORT-CANDIDATE'), ids.join(','));
  assert.ok(ids.includes('ARCH-STATIC-IMPORT-SIDE-EFFECT'), ids.join(','));
  assert.ok(result.sections.some(section => section.title === 'lazy import 候选'));
  assert.ok(result.sections.some(section => section.title === '模块依赖'));
  assert.ok(result.details.architecture.modules.nodes >= 2);
  assert.match(result.notes.join(' '), /redundant file/);
});
test('NAPI governance flags load-time side effects and unpaired references as leads', async () => {
  const cpp = `static Db* g_db = new Db();
__attribute__((constructor)) void Boot() {}
napi_module_register(&demoModule);
static napi_value Init(napi_env env, napi_value exports) {
  open("/data/demo", 0);
  return exports;
}
void Hold(napi_env env, napi_value value) {
  napi_ref ref;
  napi_create_reference(env, value, 1, &ref);
}
`;
  const result = await core.analyzeGovernance({ operation: 'napi',
    files: [snapshot('entry/src/main/cpp/napi_init.cpp', cpp)] });
  const ids = result.findings.map(finding => finding.ruleId);
  assert.ok(ids.includes('NAPI-CONSTRUCTOR-SIDE-EFFECT'), ids.join(','));
  assert.ok(ids.includes('NAPI-MODULE-REGISTER'), ids.join(','));
  assert.ok(ids.includes('NAPI-REGISTER-BUSINESS-WORK'), ids.join(','));
  assert.ok(ids.includes('NAPI-GLOBAL-INIT'), ids.join(','));
  assert.ok(ids.includes('NAPI-REFERENCE-UNPAIRED'), ids.join(','));
  assert.match(result.notes.join(' '), /文本级扫描/);
});
test('freeze analysis extracts EventHandler history and pending tasks with their durations', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-freeze-tasks-'));
  try {
    const log = `Reason: THREAD_BLOCK_6S
Pid: 100
Tid: 100
Fault time: 2026-01-01 00:00:00
EventHandler dump begin curTime: 2026-01-01 00:00:01 tid:100
Current Running: start at 2026-01-01 00:00:00
History event queue information:
No. 0 : event name = onTouch, event time = 2026-01-01 00:00:00, duration = 1500 ms, priority = LOW
No. 1 : event name = onDraw, duration = 300 ms, priority = HIGH
Pending event queue information:
No. 2 : event name = onKey, duration = 0 ms
Total event size: 3
Tid: 100, Name: main
#00 pc 0001 libfoo.so
`;
    await fs.writeFile(path.join(root, 'freeze.log'), log);
    const run = await core.deep({ projectRoot: root, operation: 'freeze', input: 'freeze.log' });
    const tasks = run.data.details.tasks;
    assert.equal(tasks.length, 3);
    assert.deepEqual(tasks.map(item => item.name), ['onTouch', 'onDraw', 'onKey']);
    assert.deepEqual(tasks.map(item => item.durationMs), [1500, 300, 0]);
    assert.deepEqual(tasks.map(item => item.state), ['history', 'history', 'pending']);
    assert.ok(tasks.every(item => item.associated));
    assert.match(run.data.markdown, /EventHandler 任务/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('native memory analysis aggregates PSS categories and compares same-name mappings', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-native-mem-'));
  try {
    const smaps = `10000000-10001000 rw-p 00000000 00:00 0 [anon:arkts heap]
Size:                1024 kB
Rss:                  512 kB
Pss:                  500 kB
20000000-20002000 rw-p 00000000 00:00 0 /dev/dma_heap/system
Size:                2048 kB
Rss:                2048 kB
Pss:                2048 kB
30000000-30004000 r-xp 00000000 fd:00 123 /system/lib64/libfoo.so
Size:                4096 kB
Rss:                4096 kB
Pss:                1024 kB
`;
    const baseline = smaps.replace('Pss:                  500 kB', 'Pss:                  300 kB')
      .replace('Pss:                2048 kB', 'Pss:                1024 kB');
    await fs.writeFile(path.join(root, 'new.smaps'), smaps);
    await fs.writeFile(path.join(root, 'old.smaps'), baseline);
    const run = await core.deep({ projectRoot: root, operation: 'native-mem', input: 'new.smaps', baseline: 'old.smaps' });
    assert.equal(run.status, 'completed');
    assert.equal(run.data.details.format, 'smaps');
    assert.equal(run.data.details.totalPssBytes, 3572 * 1024);
    assert.deepEqual(run.data.details.categories.map(item => item.category), ['DMA', 'SO', 'ArkTS Heap']);
    assert.equal(run.data.details.comparison.growth[0].name, '/dev/dma_heap/system');
    assert.equal(run.data.details.comparison.growth[0].deltaBytes, 1024 * 1024);
    const compare = await core.deep({ projectRoot: root, operation: 'memory-compare', input: 'new.smaps', baseline: 'old.smaps' });
    assert.equal(compare.data.details.comparison.deltaBytes, 1224 * 1024);
    assert.match(compare.data.markdown, /总量对比/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
  const sample = core.analyzeNativeMem('Pss: 12345 KB');
  assert.equal(sample.format, 'sample');
  assert.equal(sample.totalPssBytes, 12345 * 1024);
  assert.equal(sample.status, 'incomplete');
  assert.ok(sample.missing.some(item => /未按 SO/.test(item)));
});
test('CodeScanner standalone CLI branch is discovered from PATH and parsed', {
  skip: process.platform === 'win32'
}, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-standalone-scan-'));
  const previous = process.env.PATH;
  try {
    const bin = path.join(root, 'bin');
    await fs.mkdir(bin, { recursive: true });
    const script = path.join(bin, 'codescanner');
    await fs.writeFile(script, `#!/bin/sh
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-o" ]; then out="$2"; shift 2; else shift; fi
done
mkdir -p "$out"
cat > "$out/merged.sarif" <<'JSON'
{"version":"2.1.0","runs":[{"results":[{"ruleId":"WindowListenerNotOff","level":"error","message":{"text":"listener"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"entry/src/main/ets/Page.ets"},"region":{"startLine":4,"startColumn":2}}}]}]}]}
JSON
`);
    await fs.chmod(script, 0o755);
    process.env.PATH = `${bin}:${previous ?? ''}`;
    const result = await runCodeScanner(new ProcessRunner(), { schemaVersion: 1, identity: 'standalone-test', tools: {},
      home: null, kind: 'none', sdk: process.env.DEVECO_HOME ? path.join(process.env.DEVECO_HOME, 'sdk') : '/sdk',
      metadata: [], missing: [] }, root, AbortSignal.timeout(30000), 'arkts');
    assert.equal(result.discovery.source, 'standalone');
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].file, 'entry/src/main/ets/Page.ets');
    assert.equal(result.diagnostics[0].rule, 'DEVECO-CODESCANNER-WindowListenerNotOff');
  } finally {
    process.env.PATH = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});
test('CodeScanner C++ branch returns locatable SARIF when compile_commands exists', {
  skip: !process.env.DEVECO_HOME
}, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cpp-scan-'));
  try {
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'src/main.cpp'), '#include <cstdlib>\nvoid Leak() { void* p = malloc(128); (void)p; }\n');
    await fs.writeFile(path.join(root, 'compile_commands.json'), JSON.stringify([
      { directory: root, command: 'clang++ -c src/main.cpp', file: 'src/main.cpp' }
    ]));
    const home = process.env.DEVECO_HOME;
    const snapshot = { schemaVersion: 1, identity: 'codescanner-cpp-test', tools: {
      node: { path: process.execPath, realPath: process.execPath, hash: 'node', version: 'v22', source: 'runtime', files: [], versionSource: 'command' }
    }, home, kind: 'studio', sdk: path.join(home, 'sdk'), metadata: [], missing: [] };
    const result = await runCodeScanner(new ProcessRunner(), snapshot, root, AbortSignal.timeout(120000), 'cpp');
    assert.equal(result.discovery.source, 'deveco-plugin');
    assert.ok(result.diagnostics.length >= 1, JSON.stringify({ missing: result.missing, sarif: result.sarif,
      discovery: result.discovery, status: result.result.status, stderr: result.result.stderr.slice(0, 300) }));
    assert.ok(result.diagnostics.some(item => item.rule.startsWith('DEVECO-CODESCANNER-')));
    assert.ok(result.sarif.length >= 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('native memory recognizes official hidumper, simplified smaps and NMD formats', () => {
  const hidumper = `Shared      Shared      Private     Private
Size        Rss         Pss         Clean       Dirty       Clean       Dirty       Swap        SwapPss     Counts      Category                         Name
1572536     4           4           0           0           4           0           12          0           27          AnonPage other                   [anon]
200324      0           0           0           0           0           0           11136       443         5           .so                              /system/lib64/libarkweb_engine.so
`;
  const h = core.analyzeNativeMem(hidumper);
  assert.equal(h.format, 'hidumper-smaps');
  assert.equal(h.metric, 'Pss');
  assert.equal(h.entries.length, 2);
  assert.ok(h.categories.some(item => item.category === 'SO'));
  const simplified = `LOGGER_MEMCHECK_SAMPLIFY_SMAPS_INFO
    Size         Rss        Swap                Category      Counts    Name
     512          44           8       arkts-static heap           2    [anon:ArkTs Static Object Space]
 1780224        1044         292             ark ts heap          34    [anon:ArkTS Heap]
`;
  const s = core.analyzeNativeMem(simplified);
  assert.equal(s.format, 'simplified-smaps');
  assert.equal(s.metric, 'Rss');
  assert.equal(s.totalPssBytes, 1088 * 1024);
  assert.ok(s.categories.some(item => item.category === 'ArkTS Heap'));
  const nmd = `LOGGER_MEMCHECK_SAMPLE_NMD_INFO
              size       allocated         nmalloc         ndalloc
                48       133161808         1322095         1256224
                64       351869376          908151          878942
`;
  const n = core.analyzeNativeMem(nmd);
  assert.equal(n.format, 'nmd');
  assert.equal(n.metric, 'Allocated');
  assert.equal(n.totalPssBytes, 133161808 + 351869376);
  assert.equal(n.entries.length, 2);
  const mixed = core.analyzeNativeMem(hidumper, simplified);
  assert.equal(mixed.status, 'incomplete');
  assert.ok(mixed.missing.some(item => /格式\/指标不一致/.test(item)));
});
test('performance rules flag object props, startup sync work, BuilderNode disposal and cachedCount review', async () => {
  const text = `class Model { value: string = '' }
  @Entry @ComponentV2 struct Page {
    @Prop model: Model = new Model()
    @Param items: string[] = []
    node: BuilderNode = new BuilderNode(getContext(this))
    aboutToAppear() {
      const data = JSON.parse('{}')
    }
    build() {
      List() { ListItem() { Text('x') } }.cachedCount(20)
    }
  }`;
  const result = await core.scan({ projectRoot: '.', files: [snapshot(base + 'Perf.ets', text)] });
  const ids = result.findings.filter(finding => finding.file.endsWith('Perf.ets')).map(finding => finding.ruleId);
  assert.ok(ids.includes('ARKUI-PROP-OBJECT-COPY'), ids.join(','));
  assert.ok(ids.includes('ARKUI-PARAM-LARGE-PAYLOAD'), ids.join(','));
  assert.ok(ids.includes('ARKUI-STARTUP-SYNC-WORK'), ids.join(','));
  assert.ok(ids.includes('ARKUI-BUILDERNODE-NOT-DISPOSED'), ids.join(','));
  assert.ok(ids.includes('ARKUI-CACHED-COUNT-HIGH'), ids.join(','));
});
test('leak lifecycle rules flag missing off/clear/delete without claiming a confirmed leak', async () => {
  const text = `@ComponentV2 struct Page {
    private eventHub = getContext(this).eventHub
    name: string = ''
    timer: number = -1
    aboutToAppear() {
      this.eventHub.on('userChange', (data: string) => { this.name = data })
      this.timer = setTimeout(() => { this.name = 'x' }, 100)
      AppStorage.setOrCreate('profile', { name: 'x' })
    }
    build() { Text(this.name) }
  }`;
  const result = await core.scan({ projectRoot: '.', files: [snapshot(base + 'Leak.ets', text)] });
  const ids = result.findings.filter(finding => finding.file.endsWith('Leak.ets')).map(finding => finding.ruleId);
  assert.ok(ids.includes('ARKUI-LISTENER-NOT-OFF'));
  assert.ok(ids.includes('ARKUI-TIMEOUT-NOT-CLEARED'));
  assert.ok(ids.includes('ARKUI-APPSTORAGE-NO-DELETE'));
  const lead = result.findings.find(finding => finding.ruleId === 'ARKUI-LISTENER-NOT-OFF');
  assert.match(lead.suggestion, /注销/);
  assert.doesNotMatch(lead.suggestion, /已确认泄漏/);
});
test('matching off/clearTimeout/delete suppresses leak lifecycle leads', async () => {
  const text = `@ComponentV2 struct Page {
    private eventHub = getContext(this).eventHub
    name: string = ''
    timer: number = -1
    onChange(data: string) { this.name = data }
    aboutToAppear() {
      this.eventHub.on('userChange', this.onChange)
      this.timer = setTimeout(() => { this.name = 'x' }, 100)
      AppStorage.setOrCreate('profile', { name: 'x' })
    }
    aboutToDisappear() {
      this.eventHub.off('userChange', this.onChange)
      clearTimeout(this.timer)
      AppStorage.delete('profile')
    }
    build() { Text(this.name) }
  }`;
  const result = await core.scan({ projectRoot: '.', files: [snapshot(base + 'LeakFixed.ets', text)] });
  const ids = result.findings.filter(finding => finding.file.endsWith('LeakFixed.ets')).map(finding => finding.ruleId);
  assert.ok(!ids.includes('ARKUI-LISTENER-NOT-OFF'));
  assert.ok(!ids.includes('ARKUI-TIMEOUT-NOT-CLEARED'));
  assert.ok(!ids.includes('ARKUI-APPSTORAGE-NO-DELETE'));
});
test('CodeScanner SARIF maps resource leak results and rejects files outside the project', () => {
  const sarif = JSON.stringify({ runs: [{ results: [
    { ruleId: 'WindowListenerNotOff', level: 'error', message: { text: 'window listener not off' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'entry/src/main/ets/Page.ets' },
        region: { startLine: 3, startColumn: 5 } } }] },
    { ruleId: 'NapiWrap API Not Paired', level: 'warning', message: { text: 'napi wrap' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'file:///tmp/outside.cpp' }, region: { startLine: 1 } } }] }
  ] }] });
  const diagnostics = parseCodeScannerSarif(sarif, '/tmp/project');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].rule, 'DEVECO-CODESCANNER-WindowListenerNotOff');
  assert.equal(diagnostics[0].severity, 'high');
  assert.equal(diagnostics[0].file, 'entry/src/main/ets/Page.ets');
  assert.equal(diagnostics[0].line, 3);
  assert.equal(diagnostics[0].column, 5);
});
test('crash analysis exposes triage in data and both report forms', async () => {
  const run = await core.crash({ projectRoot: process.cwd(), text: 'Reason: TypeError\nError name: TypeError\n' +
    'Error message: Cannot read property title of undefined\nStacktrace:\n at a (entry/src/main/ets/Page.ets:1:2)' });
  assert.equal(run.data.triage.type, 'js-crash');
  assert.match(run.data.markdown, /# 故障分诊/);
  assert.match(run.data.html, /故障分诊/);
});
