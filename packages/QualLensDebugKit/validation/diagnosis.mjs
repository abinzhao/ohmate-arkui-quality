import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import * as runtime from '../../agent-runtime/src/index.ts';
import { registerBuiltinTools } from '../../agent-runtime/src/tools/builtin.ts';
import { EvidenceLedger } from '../../agent-runtime/src/context/evidence.ts';
import { SourceReader } from '../../agent-runtime/src/tools/source.ts';
import { runDiagnosis, DIAGNOSIS_POLICY, DIAGNOSIS_SCHEMA_VERSION } from '../../agent-runtime/src/diagnosis.ts';
import { executeTask } from '../../core/src/tasks.ts';
import { crash } from '../../core/src/crash.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { captureCrash, crashListArguments, filterHilogWindow, hidumperFaultlogBody, parseBundlePids,
  parseFaultlogNames, parseFaultlogPid, parseHidumperFaultlogs } from '../../toolchain/src/index.ts';

// 运行器把 cwd 设为仓库根；验证工程固定为唯一 HarmonyOS 工程。
const project = path.resolve('packages/QualLensDebugKit');
const executor = (task, payload, signal) => executeTask(task, { ...payload, signal });
const crashLog = [
  'Reason: TypeError',
  'Error name: TypeError',
  'Error message: Cannot read property title of undefined',
  'Stacktrace:',
  '    at build (entry/src/main/ets/pages/Index.ets:12:4)',
  'Timestamp: 2026-11-05 10:00:00'
].join('\n');

test('crash HTML makes evidence gaps and the first stack location readable without losing the original report', async () => {
  const run = await crash({ projectRoot: project, text: crashLog.replace('of undefined', 'of undefined <script>fixture</script>') });
  const { html, markdown } = run.data;
  assert.match(html, /<meta name="viewport"/);
  assert.match(html, /<h1>QualLens 故障报告<\/h1>/);
  assert.match(html, /<h2>证据缺口<\/h2>[\s\S]*sessionId 缺失/);
  assert.match(html, /<code>entry\/src\/main\/ets\/pages\/Index\.ets:12:4<\/code>/);
  assert.match(html, /<h2>故障线程栈<\/h2>[\s\S]*at build/);
  assert.match(html, /<details>[\s\S]*# 复现报告/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(markdown, /^# QualLens Crash/);
});

test('fault report keeps the dependency frame as fact and points to the project caller as a lead', async () => {
  const text = crashLog.replace('Cannot read property title of undefined', 'value is not callable')
    .replace('Stacktrace:\n', 'Stacktrace:\n    at invoke (oh_modules/vendor/Wrapper.ts:10:2)\n');
  const { data } = await crash({ projectRoot: project, text });
  assert.equal(data.location?.observedFrame.file, 'oh_modules/vendor/Wrapper.ts');
  assert.equal(data.location?.triggerSite.file, 'entry/src/main/ets/pages/Index.ets');
  assert.equal(data.location?.triggerSite.frameIndex, 1);
  assert.equal(data.location?.changeSite, undefined);
  assert.equal(data.assurance, 'classified');
  assert.equal(data.reproduction.triggerPath, '缺失');
  assert.match(data.html, /业务调用线索[\s\S]*Index\.ets:12:4/);
  assert.equal(data.repairPlan?.status, 'conditional');
  assert.equal(data.repairPlan?.verification, 'not-run');
  assert.equal(data.repairPlan.options.length, 2);
  assert.match(data.repairPlan.options[0].when, /可选/);
  assert.match(data.repairPlan.options[1].action, /注册|释放/);
  assert.match(data.html, /修复方案（需核对条件）[\s\S]*回调/);
});

test('Native HTML shows a source reference from the fault thread without promoting it to a repair site', async () => {
  const { data, evidence } = await crash({ projectRoot: project, text: [
    'Reason:Signal:SIGABRT(SI_TKILL)@0x1234', 'Fault thread info:', '#00 pc 0001 libc.so(abort+20)',
    '#01 at anonymous entry (entry/src/main/ets/DemoSession.ets:344:42)', 'Other thread info:',
    '#00 at other (entry/src/main/ets/pages/Index.ets:12:4)'
  ].join('\n') });
  assert.equal(data.location.observedFrame.frameIndex, 0);
  assert.equal(data.location.sourceReference?.file, 'entry/src/main/ets/DemoSession.ets');
  assert.ok(evidence.some(e => e.id === data.location.sourceReference.evidenceId));
  assert.equal(data.location.triggerSite, undefined);
  assert.equal(data.location.changeSite, undefined);
  assert.equal(data.repairPlan.status, 'needs-evidence');
  const conclusion = data.html.split('<h2>分析结论</h2>')[1].split('</section>')[0];
  assert.match(conclusion, /故障线程源码参考[\s\S]*DemoSession\.ets:344:42/);
  assert.doesNotMatch(conclusion, /Index\.ets:12/);
});

test('an unresolved app frame keeps a later project frame as context, with no edit location', async () => {
  const text = crashLog.replace('    at build', '    at read (entry|entry|0.2.1|src/main/ets/utils/FaultCases.ts:63:39)\n    at build');
  const { data } = await crash({ projectRoot: project, text });
  assert.equal(data.location.observedFrame.line, 63);
  assert.equal(data.location.triggerSite, undefined);
  assert.equal(data.location.callerContext?.file, 'entry/src/main/ets/pages/Index.ets');
  assert.equal(data.repairPlan.status, 'conditional');
  assert.equal(data.repairPlan.location, undefined);
  assert.match(data.html.split('<h2>分析结论</h2>')[1].split('</section>')[0], /调用上下文[\s\S]*Index\.ets:12:4/);
});

test('a build mismatch blocks the repair card and preserves the raw frame', async () => {
  const { data } = await crash({ projectRoot: project, text: `${crashLog}\nApplication build ID: old-build`,
    buildIdentity: { schema: 'quallens.build-identity/1', buildId: 'new-build', module: 'entry', sourceHash: 'a'.repeat(64) } });
  assert.equal(data.location?.buildMatch, 'conflict');
  assert.equal(data.location?.observedFrame.frameIndex, 0);
  assert.equal(data.location?.triggerSite, undefined);
  assert.equal(data.repairPlan?.status, 'needs-evidence');
  assert.deepEqual(data.repairPlan.options, []);
});

test('a SourceMap needs a matching fault-side build ID before becoming a call-site lead', async t => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-call-site-'));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const file = 'entry/src/main/ets/pages/Index.ets';
  await fs.mkdir(path.join(projectRoot, path.dirname(file)), { recursive: true });
  for (const [name, text] of [[file, 'class Page {}'], ['entry/oh-package.json5', '{}'], ['entry/src/main/module.json5', '{}']])
    await fs.writeFile(path.join(projectRoot, name), text);
  const map = JSON.stringify({ version: 3, file: 'entry.js', sources: [file], names: [], mappings: 'AAAA' });
  const log = crashLog.replace('entry/src/main/ets/pages/Index.ets:12:4', 'entry.js:1:1');
  const build = { bundleName: 'com.example.fixture', versionName: '1.0', versionCode: 1,
    module: 'entry', product: 'default', mode: 'debug', buildId: 'known-build' };
  await fs.writeFile(path.join(projectRoot, 'source-map.json'), map);
  for (const [suffix, expected] of [['', 'unverified'], ['\nApplication build ID: known-build', 'manifest-match'],
    ['\nApplication build ID: different-build', 'conflict']]) {
    const text = `${log}${suffix}`;
    await fs.writeFile(path.join(projectRoot, 'identity.json'), JSON.stringify({ schema: 'quallens.symbols/1', fault: build, symbols: build,
      logHash: contentHash(text), mapHash: contentHash(map) }));
    const { data } = await crash({ projectRoot, text, symbols: { map: 'source-map.json', identity: 'identity.json' } });
    assert.equal(data.location.buildMatch, expected);
    assert.equal(data.location.triggerSite?.file, expected === 'manifest-match' ? file : undefined);
    assert.equal(data.location.changeSite, undefined);
  }
});

test('logs with no project source or only a generic abort do not recommend a code change', async () => {
  const missing = await crash({ projectRoot: project,
    text: crashLog.replace('pages/Index.ets', 'pages/Nonexistent.ets') });
  assert.equal(missing.data.location?.triggerSite, undefined);
  assert.equal(missing.data.repairPlan?.status, 'needs-evidence');
  const { data } = await crash({ projectRoot: project, text: 'Reason:Signal:SIGABRT(SI_TKILL)@0x1234\nFault thread info:\n#00 pc 0001 libc.so(abort+20)' });
  assert.equal(data.assurance, 'classified');
  assert.equal(data.repairPlan?.status, 'needs-evidence');
  assert.deepEqual(data.repairPlan.options, []);
});

test('explicit no-model policy never reads credentials or creates a transport', () => {
  assert.equal(typeof runtime.resolveCrashModel, 'function');
  const previous = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'fixture-key-not-a-real-credential';
  try {
    assert.equal(runtime.resolveCrashModel('none'), undefined);
    assert.equal(runtime.resolveCrashModel('none', { type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' }), undefined);
    assert.throws(() => runtime.resolveCrashModel(undefined, { type: 'deepseek', endpoint: 'http://api.deepseek.com', model: 'm' }),
      /MODEL_ENDPOINT/);
  } finally {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  }
});

test('crash.analyze honours modelPolicy=none and rejects widening values', async t => {
  let requested = false;
  t.mock.method(globalThis, 'fetch', async () => { requested = true; throw Error('unexpected model call'); });
  const previous = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'fixture-key-not-a-real-credential';
  try {
    const registry = new runtime.ToolRegistry();
    const ledger = new EvidenceLedger('input-hash', [crashLog]);
    registerBuiltinTools(registry, { projectRoot: project, prompt: 'diagnose', history: [], snapshots: [], userContext: {} },
      { issues: () => [], search: () => [], identity: 'stub' }, new SourceReader(project, []), ledger, { modelPolicy: 'none' });
    assert.equal(registry.catalog().find(tool => tool.id === 'crash.analyze').inputSchema.properties.text.maxLength, 32000,
      'ordinary Agent diagnostics must retain their context budget');
    const { result } = await registry.execute('call-1', 'crash.analyze', { text: crashLog }, new AbortController().signal);
    assert.equal(result.status, 'completed');
    assert.equal(result.data.modelPolicy, 'none');
    assert.equal(result.data.facts.family, 'js');
    assert.equal(requested, false, 'no-model mode must not reach a model endpoint');
    const rejected = await registry.execute('call-2', 'crash.analyze', { text: crashLog, modelPolicy: 'auto' },
      new AbortController().signal);
    assert.equal(rejected.result.status, 'failed');
    assert.equal(rejected.result.error.code, 'TOOL_ARGUMENTS');
  } finally {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  }
});

test('unified diagnosis aggregates deterministic analyzers without a model', async () => {
  const report = await runDiagnosis(executor, { projectRoot: project, changedFiles: ['entry/src/main/ets/pages/Index.ets'] });
  assert.equal(report.schemaVersion, DIAGNOSIS_SCHEMA_VERSION);
  assert.equal(report.modelPolicy, 'none');
  assert.equal(report.policy, DIAGNOSIS_POLICY);
  assert.notEqual(report.status, 'failed');
  const ids = report.coverage.map(item => item.id);
  for (const id of ['context', 'scan', 'lifecycle', 'dependencies', 'impact', 'crash', 'deep']) assert.ok(ids.includes(id), id);
  assert.equal(report.coverage.find(item => item.id === 'context').status, 'completed');
  const scan = report.coverage.find(item => item.id === 'scan');
  assert.ok(scan.runId);
  assert.ok(Array.isArray(scan.summary.dimensions));
  assert.equal(report.coverage.find(item => item.id === 'crash').status, 'skipped');
  assert.equal(report.coverage.find(item => item.id === 'deep').status, 'skipped');
  assert.ok(Array.isArray(report.findings));
  assert.ok(report.inputHash.length === 64);
});

test('diagnosis reports explicit crash input with ai status not-configured', async () => {
  const report = await runDiagnosis(executor, { projectRoot: project, crashText: crashLog });
  const crash = report.coverage.find(item => item.id === 'crash');
  assert.equal(crash.status, 'completed');
  assert.equal(crash.summary.family, 'js');
  assert.equal(crash.summary.ai.status, 'not-configured');
  assert.ok(crash.summary.top1.id);
  assert.equal(crash.summary.assurance, 'classified');
  assert.equal(crash.summary.repairPlan?.status, 'conditional');
});

test('diagnosis truncates oversized output and marks the report incomplete', async () => {
  const finding = index => ({ id: `f-${index}`, ruleId: 'ARKUI-TEST', category: 'structure', severity: 'medium', confidence: 1,
    file: 'entry/src/main/ets/pages/Index.ets', range: { start: index, end: index + 1 }, message: `m${index}`,
    evidence: [], applicableVersions: 'test', suggestion: 's', fixCapability: 'manual', status: 'open' });
  const fake = async task => ({ schemaVersion: '1.0', runId: `run-${task}`, taskType: task, producer: 'test',
    projectId: 'p', scope: [], inputHash: 'h'.repeat(64), environment: {}, status: 'completed',
    startedAt: '2026-11-05T00:00:00.000Z', finishedAt: '2026-11-05T00:00:00.000Z',
    findings: [finding(1), finding(2)], evidence: [], missing: [], errors: [], data: {} });
  const report = await runDiagnosis(fake, { projectRoot: project, limits: { maxFindings: 1 } });
  assert.equal(report.findings.length <= 1, true);
  assert.ok(report.truncation.findings > 0);
  assert.equal(report.status, 'incomplete');
  assert.ok(report.missing.some(message => message.includes('截断')));
});

test('diagnosis rejects pre-cancelled input instead of reporting a clean result', async () => {
  await assert.rejects(runDiagnosis(executor, { projectRoot: project, signal: AbortSignal.abort() }),
    /abort|CANCELLED/i);
});

test('CLI exposes diagnose and the explicit no-model flag', () => {
  const diagnose = parseArguments(['diagnose', '--project', '.', '--changed', 'a.ets, b.ets']);
  assert.equal(diagnose.name, 'diagnose');
  assert.equal(diagnose.options.changed, 'a.ets, b.ets');
  const analyze = parseArguments(['analyze', '--input', 'faultlog.txt', '--no-model']);
  assert.equal(analyze.name, 'analyze');
  assert.equal(analyze.options['no-model'], true);
  const artifact = parseArguments(['diagnose', '--artifact', 'heap', '--artifact-input', 'diagnostics/heap.json']);
  assert.equal(artifact.options.artifact, 'heap');
  assert.equal(artifact.options['artifact-input'], 'diagnostics/heap.json');
  const collect = parseArguments(['crash', 'collect', '--device', 'emulator-5554', '--bundle', 'com.example.app']);
  assert.equal(collect.name, 'crash collect');
  assert.equal(collect.options.device, 'emulator-5554');
  const windowed = parseArguments(['crash', 'collect', '--device', 'emulator-5554', '--bundle', 'com.example.app',
    '--from', '10m', '--to', '30s']);
  assert.equal(windowed.options.from, '10m');
  assert.equal(windowed.options.to, '30s');
});


test('crash capture uses fixed hdc arguments and records faultlog identity', async () => {
  assert.throws(() => crashListArguments('bad device'), /CRASH_DEVICE/);
  const names = parseFaultlogNames('line 1 jscrash-com.example.app-1.log\nline 2 cppcrash-other.log', 'com.example.app', 4);
  assert.deepEqual(names, ['jscrash-com.example.app-1.log']);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-crash-capture-'));
  try {
    const calls = [];
    const now = Math.floor(Date.now() / 1000);
    const runner = { async run(command) {
      calls.push(command.args);
      const args = command.args;
      if (args.includes('ls')) return { status: 'completed', exitCode: 0, stdout: '-rw-r--r-- 1 root root 10 2026-11-12 10:00 jscrash-com.example.app-1.log\n', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('file')) {
        const local = args[args.length - 1];
        await fs.writeFile(local, 'PACKAGE_NAME: com.example.app\nProcess name: com.example.app\nPid: 4321\nReason: TypeError\nError name: TypeError\nError message: Cannot read property x of undefined\nStacktrace:\n    at build (entry/src/main/ets/pages/Index.ets:1:1)\n');
        return { status: 'completed', exitCode: 0, stdout: 'FileTransfer finish, Size:10', stderr: '', truncated: false, durationMs: 1 };
      }
      if (args.includes('pidof')) return { status: 'completed', exitCode: 0, stdout: '4321\n', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('date')) return { status: 'completed', exitCode: 0, stdout: `${now}\n`, stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('hilog')) return { status: 'completed', exitCode: 0,
        stdout: `${now - 30}.000 4321 4321 I C03F05/com.example.app/NAPI: app line\n` +
          `${now - 700}.000 4321 4321 I C03F05/com.example.app/NAPI: old line\n` +
          `${now - 20}.000 9999 9999 I C03F05/other.app/NAPI: other line\n`,
        stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('param')) return { status: 'completed', exitCode: 0, stdout: 'fixture', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('bm')) return { status: 'completed', exitCode: 0, stdout: 'bundle fixture', stderr: '', truncated: false, durationMs: 1 };
      throw Error('unexpected command ' + args.join(' '));
    } };
    const manifest = await captureCrash(runner, '/fake/hdc', { device: 'emulator-5554', bundleName: 'com.example.app',
      outputDir: root, maxFaultLogs: 1, includeHilog: true, signal: new AbortController().signal });
    assert.equal(manifest.faultlogs.length, 1);
    assert.match(manifest.faultlogs[0].sha256, /^[a-f0-9]{64}$/);
    assert.ok(manifest.hilog);
    assert.equal(manifest.hilog.lines, 1);
    assert.equal(manifest.hilog.bundleLines, 1);
    assert.equal(manifest.hilog.windowSeconds, 600);
    assert.deepEqual(manifest.hilog.pids, [4321]);
    assert.equal(manifest.deviceFields['const.product.model'], 'fixture');
    assert.ok(await fs.stat(path.join(root, 'capture.json')));
    assert.ok(calls.some(args => args.includes('file') && args.includes('/data/log/faultlog/faultlogger/jscrash-com.example.app-1.log')));
    assert.ok(calls.some(args => args.includes('hilog') && args.includes('-P') && args.includes('4321') && args.includes('epoch')));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('faultlog candidates select the latest exact app or subprocess before applying the limit', () => {
  const older = 'jscrash-com.example.app-100-20261112100000123.log';
  const latest = 'cppcrash-com.example.app:worker-200-20261112120000456.log';
  const unrelated = 'jscrash-com.example.application-300-20261112130000789.log';
  assert.deepEqual(parseFaultlogNames([older, unrelated, latest].join('\n'), 'com.example.app', 1), [latest]);
  assert.deepEqual(parseFaultlogNames(unrelated, 'com.example.app', 4), []);
  assert.deepEqual(parseHidumperFaultlogs([
    '2026-11-12 10:00:00 True JsError 000000000001 com.example.app',
    '2026-11-12 13:00:00 True JsError 000000000003 com.example.application',
    '2026-11-12 12:00:00 True NativeCrash 000000000002 com.example.app:worker',
  ].join('\n'), 'com.example.app', 1).map(entry => entry.recordId), ['000000000002']);
});

test('device capture rejects copied and dumped logs whose headers identify a different app', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-crash-owner-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const name = 'jscrash-com.example.app-100-20261112100000123.log';
  const wrong = 'Process name: com.example.application\nPid: 42\nReason: Error in com.example.app\n';
  const calls = [];
  const runner = { async run({ args }) {
    calls.push(args);
    let stdout = '';
    if (args.includes('ls')) stdout = name;
    if (args.includes('recv')) await fs.writeFile(args.at(-1), wrong);
    if (args.includes('--list')) stdout = '2026-11-12 10:00:00 True JsError 000000000001 com.example.app';
    if (args.includes('--print')) stdout = `/data/log/faultlog/faultlogger/${name}\nGenerated by HiviewDFX\n${wrong}`;
    if (args.includes('bm')) stdout = 'bundle fixture';
    return { status: 'completed', exitCode: 0, stdout, stderr: '', truncated: false, durationMs: 1 };
  } };
  const result = await captureCrash(runner, '/fake/hdc', { device: 'TESTDEVICE', bundleName: 'com.example.app',
    outputDir: root, includeHilog: false, signal: new AbortController().signal });
  assert.deepEqual(result.faultlogs, []);
  assert.ok(calls.some(args => args.includes('--print')));
  assert.ok(result.missing.some(message => /未确认属于/.test(message)));
  assert.deepEqual((await fs.readdir(root)).sort(), ['bundle.txt', 'capture.json']);
  assert.equal(parseFaultlogPid(wrong, 'com.example.app'), undefined);
});

test('hilog filtering keeps only the app PID and requested look-back window', () => {
  const now = 1_800_000_000_000;
  const filtered = filterHilogWindow([
    '1799999700.000 4321 4321 I C03F05/io.demo/NAPI: inside',
    '1799999000.000 4321 4321 I C03F05/io.demo/NAPI: outside',
    '1799999700.000 9999 9999 I C03F05/io.demo/NAPI: other pid',
    'not a timestamped line',
  ].join('\n'), { bundleName: 'io.demo', pids: [4321], fromSeconds: 600, toSeconds: 0, nowMs: now });
  assert.equal(filtered.lines, 1);
  assert.equal(filtered.bundleLines, 1);
  assert.equal(filtered.windowSeconds, 600);
  assert.match(filtered.text, /inside/);
  assert.ok(!filtered.text.includes('outside'));
  assert.ok(!filtered.text.includes('other pid'));
  assert.deepEqual(parseBundlePids('4321 4322\n'), [4321, 4322]);
  assert.deepEqual(parseBundlePids('error: not found'), []);
  assert.equal(parseFaultlogPid('Process name: io.demo\nPid: 4321\n', 'io.demo'), 4321);
  assert.equal(parseFaultlogPid('Process name: other.app\nPid: 4321\n', 'io.demo'), undefined);
});

test('crash capture falls back to HiviewFaultLogger when the shell cannot list faultlogs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-hidumper-crash-'));
  const now = Math.floor(Date.now() / 1000);
  const record = '01631799087142103843';
  const name = 'jscrash-io.quallens.quality.validation-20020249-20261113220309873.log';
  const printed = `-------------------------------[faultlog]-------------------------------\n\n` +
    `/data/log/faultlog/faultlogger/${name}\n\nGenerated by HiviewDFX@OpenHarmony\n` +
    'Process name: io.quallens.quality.validation\nPid: 4321\nReason: Error\nStacktrace:\n' +
    '    at build (entry/src/main/ets/pages/Index.ets:1:1)\n';
  try {
    const runner = { async run(command) {
      const args = command.args;
      if (args.includes('ls')) return { status: 'completed', exitCode: 0, stdout: 'ls: Permission denied\n', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('hidumper') && args.includes('--list')) return { status: 'completed', exitCode: 0,
        stdout: `2026-11-13 22:03:09        True              JsError              ${record}        io.quallens.quality.validation\n`,
        stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('hidumper') && args.includes('--print')) return { status: 'completed', exitCode: 0,
        stdout: printed, stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('pidof')) return { status: 'completed', exitCode: 0, stdout: '4321\n', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('date')) return { status: 'completed', exitCode: 0, stdout: `${now}\n`, stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('hilog')) return { status: 'completed', exitCode: 0,
        stdout: `${now - 5}.000 4321 4321 I C03F05/io.quallens.quality.validation/NAPI: app line\n`,
        stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('param')) return { status: 'completed', exitCode: 0, stdout: 'fixture', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('bm')) return { status: 'completed', exitCode: 0, stdout: 'bundle fixture', stderr: '', truncated: false, durationMs: 1 };
      throw Error('unexpected command ' + args.join(' '));
    } };
    const manifest = await captureCrash(runner, '/fake/hdc', { device: 'TESTDEVICE123',
      bundleName: 'io.quallens.quality.validation', outputDir: root, maxFaultLogs: 4, includeHilog: true,
      signal: new AbortController().signal });
    assert.equal(manifest.faultlogs.length, 1);
    assert.equal(manifest.faultlogs[0].name, name);
    assert.match(manifest.faultlogs[0].header, /^Generated by HiviewDFX/);
    assert.equal(parseHidumperFaultlogs(`2026-11-13 22:03:09 True JsError ${record} io.quallens.quality.validation`, 'io.quallens.quality.validation', 4)[0].recordId, record);
    assert.match(hidumperFaultlogBody(printed), /^Generated by HiviewDFX/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


test('native analysis excludes auxiliary threads and does not substitute their frames', async () => {
  const faultFrame = '#00 pc 000001 libc.so';
  const auxiliary = 'Tid:12, Name:main\n#00 at other (entry/src/main/ets/Index.ets:9:2)';
  const header = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:11, Name:worker';
  const result = await crash({ projectRoot: '.', text: `${header}\n${faultFrame}\nOther thread info:\n${auxiliary}` });
  assert.deepEqual(result.data.facts.frames.map(frame => frame.raw), [faultFrame]);
  assert.equal(result.data.top1?.pattern.id, 'NATIVE-SIGABRT');
  const missing = await crash({ projectRoot: '.', text: `${header}\nOther thread info:\n${auxiliary}` });
  assert.equal(missing.status, 'incomplete');
  assert.deepEqual(missing.data.facts.frames, []);
  assert.equal(missing.data.top1, undefined);
  const secondTid = await crash({ projectRoot: '.', text: `${header}\n${faultFrame}\n${auxiliary}` });
  assert.deepEqual(secondTid.data.facts.frames.map(frame => frame.raw), [faultFrame]);
});

test('Native SourceMap only restores the fault thread hybrid frames', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-native-map-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'map.json'), JSON.stringify({
    fault: { version: 3, file: 'fault.js', sources: ['fault.ets'], names: [], mappings: 'AAAA' },
    other: { version: 3, file: 'other.js', sources: ['other.ets'], names: [], mappings: 'AAAA' }
  }));
  const text = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:11, Name:worker\n' +
    '#00 at crash (fault.js:1:1)\nOther thread info:\nTid:12, Name:main\n#00 at other (other.js:1:1)';
  const result = await crash({ projectRoot: root, text, symbols: { map: 'map.json' } });
  assert.deepEqual(result.data.symbols?.frames.map(frame => frame.original?.file), ['fault.ets']);
});

test('GWP-ASan evidence keeps the access stack and excludes allocator history', async () => {
  const access = '#0 0x1234 in access';
  const text = ['Reason:GWP-ASAN', '*** GWP-ASan detected a memory error ***', 'Use After Free at 0x42',
    access, '0x42 was deallocated by thread 12:', '#0 0x2345 in release',
    '0x42 was allocated by thread 13:', '#0 0x3456 in allocate', '* End GWP-ASan report *'].join('\n');
  const result = await crash({ projectRoot: '.', text });
  assert.deepEqual(result.data.facts.frames.map(frame => frame.raw), [access]);
  assert.ok(result.data.top1);
});

test('FDSan diagnosis requires a system detector marker and matching fault-thread stack', async () => {
  const text = 'Reason:Signal:DEBUG SIGNAL(FDSAN)\n' +
    'LastFatalMessage:attempted to close file descriptor 3, expected to be unowned, actually owned by FILE*\n' +
    'Fault thread info:\nTid:11, Name:worker\n#00 pc 0001 libc.so';
  const marked = await crash({ projectRoot: '.', text });
  assert.equal(marked.data.top1?.pattern.id, 'NATIVE-FDSAN-RAW-CLOSE-OWNED');
  const unmarked = await crash({ projectRoot: '.', text: text.replace('DEBUG SIGNAL(FDSAN)', 'SIGABRT(SI_TKILL)') });
  assert.equal(unmarked.data.top1?.pattern.id, 'NATIVE-SIGABRT');
  const noFaultThread = await crash({ projectRoot: '.', text: text.replace('Fault thread info:', 'Other thread info:') });
  assert.equal(noFaultThread.data.top1, undefined);
});

test('Freeze supplement compares only timed samples from the same incident and keeps root cause unconfirmed', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-freeze-supplement-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const header = ['Reason: THREAD_BLOCK_6S', 'Process name: com.example.fixture:worker', 'Build: fixture-1',
    'Pid: 100', 'Tid: 100', 'Fault time: 2026-11-12T10:00:00Z'].join('\n');
  const snapshot = (time, tid = 100, frame = 'block') =>
    `SnapshotTime: ${time}\nTid:${tid}, Name: main\n#00 at ${frame} (Index.ets:1:1)`;
  const text = `${header}\n${snapshot('2026-11-12T09:59:58Z')}`;
  const base = await crash({ projectRoot: root, text });
  assert.equal(base.data.freezeSupplement?.status, 'missing');
  const runWith = async attachment => {
    await fs.writeFile(path.join(root, 'sample.txt'), attachment);
    return crash({ projectRoot: root, text, freezeSample: 'sample.txt' });
  };
  const valid = `${header}\n${snapshot('2026-11-12T10:00:01Z')}`;
  for (const wrong of [
    valid.replace(':worker', ':peer'), valid.replace('Build: fixture-1', 'Build: fixture-2'),
    valid.replace('Pid: 100', 'Pid: 101'), valid.replace('10:00:00Z', '10:00:02Z'),
    `${header}\n${snapshot('2026-11-12T10:03:00Z')}`, `${header}\n${snapshot('2026-11-12T10:00:01Z', 101)}`,
    `${header}\n${snapshot('2026-11-12T09:59:58Z', 100, 'different')}`,
    text,
    `${valid}\nBuild: fixture-2`
  ]) {
    const result = await runWith(wrong);
    assert.equal(result.data.freezeSupplement?.status, 'rejected');
    assert.equal(result.data.freezeSupplement?.after.sampleCount, 1);
    assert.equal(result.status, 'incomplete');
  }
  const accepted = await runWith(valid);
  assert.equal(accepted.data.freezeSupplement?.status, 'accepted');
  assert.deepEqual(accepted.data.freezeSupplement.before, { sampleCount: 1, comparison: 'unavailable' });
  assert.deepEqual(accepted.data.freezeSupplement.after, { sampleCount: 2, comparison: 'stable' });
  assert.equal(accepted.data.top1?.pattern.id, base.data.top1?.pattern.id);
  assert.equal(accepted.status, 'incomplete');
  assert.ok(accepted.missing.some(gap => gap.includes('仍需核对等待依赖和触发条件')));
  assert.ok(!accepted.missing.some(gap => gap.includes('需要同时间采样栈')));
  assert.ok(accepted.evidence.some(item => item.id === 'freeze:sample' && /^[a-f0-9]{64}$/.test(item.contentHash)));
  assert.notEqual(base.inputHash, accepted.inputHash);
  assert.match(accepted.data.html, /同期采样补证/);
  const changedStack = await runWith(valid.replace('at block', 'at anotherCall'));
  assert.equal(changedStack.data.freezeSupplement.after.comparison, 'changed');
  const aliases = await runWith(valid.replace('SnapshotTime:', 'Timestamp:'));
  assert.equal(aliases.data.freezeSupplement.status, 'accepted');
  await fs.writeFile(path.join(root, 'sample.txt'), valid.replace('fixture-1', 'unknown'));
  const unknownBuild = await crash({ projectRoot: root, text: text.replace('fixture-1', 'unknown'), freezeSample: 'sample.txt' });
  assert.equal(unknownBuild.data.freezeSupplement.reason, 'identity-missing');
  await fs.writeFile(path.join(root, 'sample.txt'), valid);
  const local = await crash({ projectRoot: root, text, freezeSample: 'sample.txt', modelTransport: {
    identity: { endpoint: 'fixture', model: 'fixture' }, async complete() { assert.fail('samples must stay local'); }
  } });
  assert.equal(local.data.ai.status, 'not-configured');
});

test('freeze facts produce a deterministic candidate and optional model diagnosis', async () => {
  const text = ['Reason: THREAD_BLOCK_6S', 'Pid: 100', 'Tid: 100', 'Fault time: 2026-11-12 10:00:00',
    'Tid:100, Name: main', '#00 pc 0001 libace_compatible.z.so'].join('\n');
  const rule = await crash({ projectRoot: '.', text });
  assert.equal(rule.data.facts.family, 'freeze');
  assert.equal(rule.data.top1?.pattern.id, 'FREEZE-THREAD-BLOCK');
  assert.ok(rule.data.freezeLink, 'freeze linkage is attached to the crash report');
  assert.ok(Array.isArray(rule.data.freezeLink.waitChain));
  assert.ok(rule.data.freezeLink.missing.every(message => typeof message === 'string'));
  const modeled = await crash({ projectRoot: '.', text, modelTransport: { identity: { endpoint: 'fixture', model: 'fixture' },
    async complete(messages) {
      const candidate = JSON.parse(messages[1].content).candidates[0];
      return JSON.stringify({ patternId: candidate.pattern.id, confidence: 0.7, evidenceIds: candidate.evidenceIds,
        explanation: '当前只能确认 Freeze 事件与目标线程栈。', suggestions: ['采集 3s/6s 栈与采样栈'],
        diagnosis: { responsibility: 'undetermined', missingEvidence: ['3s/6s 栈对比'], verification: ['同场景复跑并采集采样栈'] } });
    } } });
  assert.equal(modeled.data.ai.status, 'completed');
  assert.equal(modeled.data.diagnosis?.responsibility, 'undetermined');
  assert.ok(modeled.data.diagnosis?.missingEvidence.length);
});
