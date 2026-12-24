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
import { analyzeFreeze, analyzeFreezeEvidence } from '../../core/src/deep/freeze.ts';
import { parseFreeze } from '../../core/src/freeze.ts';
import { supplementFreeze } from '../../core/src/freeze-supplement.ts';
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

test('Native supplements require the same incident and only adopt the fault thread', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ql-native-supplement-'));
  try {
    const text = ['Process name: com.example.app:worker', 'Application build ID: fixture-1',
      'Timestamp: 2026-11-19 10:00:00.123', 'Pid: 200', 'Reason: Signal: SIGABRT',
      'Fault thread info:', 'Tid:201, Name: worker'].join('\n');
    const other = '\nOther thread info:\nTid:202, Name: other\n#00 at wrong (src/Other.cpp:9:1)';
    const full = `${text}\n#00 at abortDemo (src/Fault.cpp:18:2)${other}`;
    const run = async (attachment) => {
      if (attachment === undefined) return crash({ projectRoot: root, text });
      await fs.writeFile(path.join(root, 'native.log'), attachment);
      return crash({ projectRoot: root, text, nativeLog: 'native.log' });
    };
    assert.equal((await run()).data.evidenceSupplement.status, 'missing');
    for (const attachment of [full.replace(':worker', ':other'), full.replace('fixture-1', 'fixture-2'),
      full.replace('00.123', '01.123'), full.replace('Tid:201', 'Tid:204')]) {
      const rejected = await run(attachment);
      assert.equal(rejected.data.evidenceSupplement.status, 'rejected');
      assert.equal(rejected.data.facts.frames.length, 0);
    }
    assert.equal((await run(text + other)).data.evidenceSupplement.status, 'insufficient');
    const accepted = await run(full);
    assert.equal(accepted.data.evidenceSupplement.status, 'accepted');
    assert.equal(accepted.data.location.sourceReference?.line, 18);
    assert.equal(accepted.data.location.changeSite, undefined);
    assert.equal(accepted.data.facts.frames.length, 1);
    assert.equal(accepted.data.redactedLog, text);
    assert.equal(accepted.evidence.find(item => item.id === 'fact:frame:0').contentHash, contentHash(full));
    assert.match(accepted.data.html, /补证后故障线程参考/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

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
  assert.deepEqual(data.repairPlan?.verificationStages, { staticRescan: 'not-run', deviceRetest: 'not-run' });
  assert.match(data.html, /静态规则复扫：未执行[\s\S]*设备复测：未执行/);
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

test('five ArkTS repair scenarios remain conditional and never claim a verified change site', async () => {
  for (const [id, name, message, code] of [
    ['JS-UNDEFINED-READ', 'TypeError', 'Cannot read property title of undefined'],
    ['JS-NOT-CALLABLE', 'TypeError', 'value is not callable'],
    ['JS-JSON', 'SyntaxError', 'Unexpected token in JSON'],
    ['JS-URI', 'URIError', 'DecodeURI: invalid character: %GG'],
    ['JS-BUSINESS-EXCEPTION', 'BusinessError', 'BusinessError 2501000: Operation failed.', '2501000']
  ]) {
    const text = crashLog.replaceAll('TypeError', name)
      .replace('Cannot read property title of undefined', message) + (code ? `\nError code: ${code}` : '');
    const { data } = await crash({ projectRoot: project, text });
    assert.equal(data.top1?.pattern.id, id);
    assert.equal(data.repairPlan.status, 'conditional', id);
    assert.equal(data.repairPlan.location?.file, 'entry/src/main/ets/pages/Index.ets', id);
    assert.equal(data.location.changeSite, undefined, id);
    assert.ok(data.repairPlan.options.every(option => option.when && option.action && option.verify), id);
    assert.match(data.markdown, /静态规则复扫：未执行[\s\S]*设备复测：未执行/);
  }
});

test('a real faultlog Error code is classified as BusinessError only with message evidence', async () => {
  const text = (message, code) => crashLog.replaceAll('TypeError', 'Error')
    .replace('Cannot read property title of undefined', message) + (code ? `\nError code: ${code}` : '');
  const { data } = await crash({ projectRoot: project, text: text('No such file or directory', '13900002') });
  assert.equal(data.top1?.pattern.id, 'JS-BUSINESS-EXCEPTION');
  assert.equal(data.facts.errorName, 'Error');
  assert.equal(data.facts.code, '13900002');
  assert.match(data.html, /错误码：<code>13900002<\/code>/);
  assert.match(data.markdown, /错误码：13900002/);
  const { data: conflict } = await crash({ projectRoot: project,
    text: text('BusinessError 2501000: Operation failed.', '201') });
  assert.equal(conflict.top1, undefined);
  const { data: noCode } = await crash({ projectRoot: project, text: text('No such file or directory') });
  assert.equal(noCode.top1, undefined);
  assert.doesNotMatch(noCode.html, /错误码：/);
});

test('a static rescan receipt binds the candidate file and current bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ql-static-rescan-'));
  try {
    const file = 'entry/src/main/ets/pages/Index.ets';
    const source = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n') + '\n';
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), source);
    await fs.writeFile(path.join(root, 'entry/oh-package.json5'), '{}\n');
    await fs.writeFile(path.join(root, 'entry/src/main/module.json5'), '{}\n');
    const text = ['Reason: TypeError', 'Error name: TypeError', 'Error message: value is not callable',
      'Stacktrace:', `    at build (${file}:12:4)`, 'Timestamp: 2026-11-05 10:00:00'].join('\n');
    const receipt = (patch = {}) => ({
      schemaVersion: 'quallens.fix-verification/1', file, ruleId: 'ARKUI-DUPLICATE-ATTRIBUTE', findingId: null,
      status: 'verified', beforeHash: 'a'.repeat(64), planHash: 'b'.repeat(64), afterHash: contentHash(source),
      beforeRuleCount: 1, afterRuleCount: 0, disappeared: [], appeared: [], boundary: 'fixture', ...patch
    });
    const run = async (value) => {
      await fs.writeFile(path.join(root, 'receipt.json'), JSON.stringify(value));
      return crash({ projectRoot: root, text, staticRescan: 'receipt.json' });
    };
    const { data } = await run(receipt());
    assert.equal(data.repairPlan.status, 'conditional');
    assert.equal(data.repairPlan.verificationStages.staticRescan, 'attached');
    assert.equal(data.staticRescan?.ruleId, 'ARKUI-DUPLICATE-ATTRIBUTE');
    assert.match(data.markdown, /修复前 1 → 修复后 0[\s\S]*未独立验证/);
    const stale = await run(receipt({ afterHash: 'c'.repeat(64) }));
    assert.equal(stale.data.repairPlan.verificationStages.staticRescan, 'rejected');
    assert.match(stale.data.markdown, /回执未采用（回执对应源码与当前文件不一致）/);
    const wrongFile = await run(receipt({ file: 'entry/src/main/ets/pages/Other.ets' }));
    assert.equal(wrongFile.data.repairPlan.verificationStages.staticRescan, 'rejected');
    assert.match(wrongFile.data.markdown, /回执目标文件与候选文件不一致/);
    const remaining = await run(receipt({ status: 'not-fixed', afterRuleCount: 1 }));
    assert.equal(remaining.data.repairPlan.verificationStages.staticRescan, 'attached');
    assert.match(remaining.data.markdown, /记录仍存在/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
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
    assert.equal(data.evidenceSupplement.status, expected === 'manifest-match' ? 'accepted' :
      expected === 'conflict' ? 'rejected' : 'insufficient');
    assert.equal(data.evidenceSupplement.afterSite?.file, expected === 'manifest-match' ? file : undefined);
    assert.equal(data.evidenceSupplement.beforeSite, undefined);
    assert.match(data.html, /源码映射补证/);
    assert.match(data.markdown, /source-map\.json/);
  }
  const absent = await crash({ projectRoot, text: log });
  assert.equal(absent.data.evidenceSupplement.status, 'missing');
});

test('Native without a fault thread requests the original faultlog without adopting another thread', async () => {
  const text = 'Reason:Signal:SIGABRT(SI_TKILL)\nOther thread info:\nTid:12, Name:main\n#00 at other (other.ets:1:1)';
  const { data } = await crash({ projectRoot: project, text });
  assert.equal(data.evidenceSupplement.kind, 'native-fault-thread');
  assert.equal(data.evidenceSupplement.status, 'missing');
  assert.equal(data.evidenceSupplement.afterSite, undefined);
  assert.match(data.html, /完整系统 faultlog.*故障线程/);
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

test('采集回执区分当前子进程、历史日志、无权和取消', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-receipt-'));
  const now = Date.parse('2026-12-24T03:00:00Z') / 1000;
  const names = ['jscrash-com.example.app:worker-2-20261224105958000.log',
    'jscrash-com.example.app-1-20261223105958000.log'];
  const build = 'abcdef0123456789';
  const controller = new AbortController();
  try {
    const run = (mode) => captureCrash({ async run({ args }) {
      const result = (stdout = '', stderr = '', status = 'completed') =>
        ({ status, stdout, stderr, exitCode: status === 'completed' ? 0 : 1, truncated: false, durationMs: 1 });
      if (mode === 'cancel') { controller.abort(); return result('', '', 'cancelled'); }
      if (args.includes('ls') || args.includes('--list')) {
        if (mode === 'permission') return result('', 'Permission denied', 'failed');
        if (mode === 'disconnected') return result('', 'No connected target', 'failed');
        return result(mode === 'empty' ? '' : mode === 'historical' ? names[1] : names.join('\n'));
      }
      if (args.includes('date')) return result(String(now));
      if (args.includes('file')) {
        const first = args.at(-2).endsWith(names[0]);
        await fs.writeFile(args.at(-1), `Process name: com.example.app${first ? ':worker' : ''}\n` +
          `Timestamp: 2026-12-${first ? '24' : '23'} 10:59:58.000${mode === 'no-zone' ? '' : '+0800'}\nBuild ID: ${build}\nReason: Error\n`);
        return result();
      }
      return result('fixture');
    } }, '/fake/hdc', { device: 'TESTDEVICE', bundleName: 'com.example.app',
      outputDir: path.join(root, mode), includeHilog: false, signal: controller.signal });
    const captured = await run('current');
    const receipt = captured.receipt;
    assert.equal(receipt.status, 'window-match');
    assert.equal(receipt.window.toEpochMs, now * 1000);
    assert.equal(receipt.device, 'TESTDEVICE');
    assert.deepEqual(receipt.records.map(x => [x.process, x.timing, x.buildId, x.sha256]), [
      ['com.example.app:worker', 'in-window', build, captured.faultlogs[0].sha256],
      ['com.example.app', 'outside-window', build, captured.faultlogs[1].sha256]
    ]);
    assert.equal((await run('empty')).receipt.status, 'no-match');
    const historical = await run('historical');
    assert.equal(historical.receipt.status, 'historical');
    assert.notEqual(historical.receipt.runId, receipt.runId);
    assert.equal(historical.receipt.records[0].sha256, receipt.records[1].sha256);
    assert.equal((await run('no-zone')).receipt.status, 'unverified');
    assert.equal((await run('permission')).receipt.status, 'permission-denied');
    assert.equal((await run('disconnected')).receipt.status, 'device-unavailable');
    await assert.rejects(run('cancel'), /abort/i);
    await assert.rejects(fs.stat(path.join(root, 'cancel', 'capture.json')), { code: 'ENOENT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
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

test('both Freeze entries reject conflicting identities in ordinary logs', async () => {
  const text = ['Reason: THREAD_BLOCK_6S', 'Process name: com.example.fixture:worker',
    'Bundle name: com.example.fixture', 'Build: fixture-1', 'Pid: 100', 'Tid: 100',
    'Fault time: 2026-11-12 10:00:00',
    'SnapshotTime: 2026-11-12 09:59:58', 'Tid:100, Name: main', '#00 at work (Index.ets:1:1)', 'SnapshotEnd',
    'SnapshotTime: 2026-11-12 10:00:01', 'Tid:100, Name: main', '#00 at work (Index.ets:1:1)', 'SnapshotEnd',
    'BinderCatcher -- start time:2026-11-12 10:00:01', '100:100 to 200:200 code a wait:1.0 s'].join('\n');
  assert.equal(analyzeFreeze(`${text}\nProcess name: com.example.fixture:worker`).stackComparison, 'stable');
  for (const conflict of ['Process name: com.example.fixture:peer', 'Bundle name: com.example.other',
    'Build: fixture-2', 'Pid: 101', 'Tid: 101', 'Fault time: 2026-11-12 10:00:01']) {
    const mixed = `${text}\n${conflict}`;
    const deep = analyzeFreeze(mixed);
    assert.equal(deep.stackComparison, 'unavailable', conflict);
    assert.equal(deep.samples.length, 0, conflict);
    assert.equal(deep.waitChain.length, 0, conflict);
    const diagnosis = await crash({ projectRoot: '.', text: mixed });
    assert.equal(diagnosis.data.freezeSupplement.reason, 'original-identity-conflict', conflict);
    assert.deepEqual(diagnosis.data.freezeSupplement.after, { sampleCount: 0, comparison: 'unavailable' });
  }
});

test('Freeze distinguishes a conflict inside the original from a conflicting attachment', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-freeze-conflicting-stack-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const header = 'Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture\nBuild: fixture-1\n' +
    'Pid: 100\nTid: 100\nFault time: 2026-11-12T10:00:00Z';
  const stack = (second, frame) => `SnapshotTime: 2026-11-12T10:00:0${second}Z\n` +
    `Tid:100, Name: main\n#00 at ${frame} (Index.ets:1:1)\nSnapshotEnd`;
  const clean = [header, stack(0, 'first'), stack(1, 'second')].join('\n');
  const conflicted = [clean, stack(0, 'conflict')].join('\n');
  assert.equal(analyzeFreeze(conflicted).stackComparison, 'unavailable');
  const original = await crash({ projectRoot: root, text: conflicted });
  assert.equal(original.data.freezeSupplement.reason, 'original-sample-conflict');
  assert.equal(original.data.freezeSupplement.after.comparison, 'unavailable');
  assert.match(original.data.html, /原日志.*相同采样时刻.*重新导入/s);
  assert.match(original.data.markdown, /原日志.*相同采样时刻.*重新导入/s);
  const ignored = await crash({ projectRoot: root, text: conflicted, freezeSample: 'missing.txt' });
  assert.equal(ignored.data.freezeSupplement.reason, 'original-sample-conflict');
  assert.equal(ignored.data.freezeSupplement.input, undefined);
  await fs.writeFile(path.join(root, 'sample.txt'), [header, stack(0, 'conflict')].join('\n'));
  const attachment = await crash({ projectRoot: root, text: clean, freezeSample: 'sample.txt' });
  assert.equal(attachment.data.freezeSupplement.reason, 'sample-conflict');
  assert.deepEqual(attachment.data.freezeSupplement.after, { sampleCount: 2, comparison: 'changed' });
});

test('Freeze cannot claim a comparison if target snapshots or frames exceed parse limits', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-freeze-limits-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const header = 'Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture\nBuild: fixture-1\n' +
    'Pid: 100\nTid: 100\nFault time: 2026-11-12T10:00:00Z';
  const stack = (i, frames) => `SnapshotTime: 2026-11-12T10:00:00.${String(i).padStart(3, '0')}Z\n` +
    `Tid:100, Name: main\n${frames}\nSnapshotEnd`;
  const single = (frame = 'block') => `#00 at ${frame} (Index.ets:1:1)`;
  const exactly128 = Array.from({ length: 128 }, (_, i) => `#${i} at block (Index.ets:1:1)`).join('\n');
  const good = [header, stack(0, exactly128), stack(1, exactly128)].join('\n');
  assert.equal(analyzeFreeze(good).stackComparison, 'stable');
  const truncatedFrames = [header, stack(0, `${exactly128}\n#128 at earlier (Index.ets:2:1)`),
    stack(1, `${exactly128}\n#128 at later (Index.ets:3:1)`)].join('\n');
  const limited = Array.from({ length: 512 }, (_, i) => stack(i, single()));
  assert.equal(analyzeFreeze([header, ...limited].join('\n')).stackComparison, 'stable');
  const truncatedSamples = [header, ...limited, stack(512, single('changed'))].join('\n');
  for (const text of [truncatedFrames, truncatedSamples]) {
    const deep = analyzeFreeze(text);
    assert.equal(deep.stackComparison, 'unavailable');
    assert.equal(deep.elapsedMs, 0);
    assert.ok(deep.samples.length > 0, 'display bounded references without claiming equality');
    const original = await crash({ projectRoot: root, text });
    assert.equal(original.data.freezeSupplement.reason, 'original-sample-limit');
    assert.equal(original.data.freezeSupplement.after.comparison, 'unavailable');
    assert.match(original.data.html, /原日志采样解析达到上限.*重新导入/s);
    await fs.writeFile(path.join(root, 'sample.txt'), text);
    const attachment = await crash({ projectRoot: root, text: [header, stack(0, single())].join('\n'),
      freezeSample: 'sample.txt' });
    assert.equal(attachment.data.freezeSupplement.reason, 'sample-limit');
    assert.deepEqual(attachment.data.freezeSupplement.after, { sampleCount: 1, comparison: 'unavailable' });
    assert.match(attachment.data.html, /附件采样解析达到上限.*另选/s);
  }
});

test('Freeze supplement compares samples beyond the deep report display limit', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-freeze-long-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const header = 'Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture\nBuild: fixture-1\n' +
    'Pid: 100\nTid: 100\nFault time: 2026-11-12T10:00:00Z';
  const samples = Array.from({ length: 33 }, (_, i) =>
    `SnapshotTime: 2026-11-12T10:00:00.${String(i).padStart(3, '0')}Z\n` +
    `Tid:100, Name: main\n#00 at ${i === 32 ? 'changed' : 'block'} (Index.ets:1:1)\nSnapshotEnd`);
  const text = [header, ...samples].join('\n');
  const deep = analyzeFreeze(text);
  assert.equal(deep.stackComparison, 'changed');
  assert.equal(deep.samples.length, 32, 'keep the deep report size bounded');
  const original = await crash({ projectRoot: root, text });
  assert.deepEqual(original.data.freezeSupplement.after, { sampleCount: 33, comparison: 'changed' });
  const finalOriginal = original.data.freezeSupplement.originalSamples.at(-1);
  assert.match(finalOriginal.topFrame, /changed/);
  assert.ok(original.data.html.includes(`L${finalOriginal.line}`));
  await fs.writeFile(path.join(root, 'sample.txt'), [header, ...samples].join('\n'));
  const duplicate = await crash({ projectRoot: root, text, freezeSample: 'sample.txt' });
  assert.equal(duplicate.data.freezeSupplement.reason, 'no-new-sample');
  assert.deepEqual(duplicate.data.freezeSupplement.after, { sampleCount: 33, comparison: 'changed' });
  const base = [header, samples[0]].join('\n');
  const supplemented = await crash({ projectRoot: root, text: base, freezeSample: 'sample.txt' });
  assert.equal(supplemented.data.freezeSupplement.status, 'accepted');
  assert.deepEqual(supplemented.data.freezeSupplement.after, { sampleCount: 33, comparison: 'changed' });
  assert.match(supplemented.data.freezeSupplement.samples.at(-1).topFrame, /changed/);
  assert.equal(supplemented.status, 'incomplete');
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
  assert.equal(base.data.freezeSupplement.buildId, 'fixture-1');
  assert.equal(base.data.freezeSupplement.buildOrigin, 'original-log');
  assert.equal(base.data.reproduction.build, 'fixture-1');
  assert.match(base.data.html, /原日志记录的构建标识：<code>fixture-1<\/code>/);
  const mixedBuilds = await crash({ projectRoot: root, text: `${text}\nBuild: fixture-2`,
    environment: { build: 'caller-supplied' } });
  assert.equal(mixedBuilds.data.freezeSupplement.reason, 'original-identity-conflict');
  assert.equal(mixedBuilds.data.freezeSupplement.buildId, undefined);
  assert.equal(mixedBuilds.data.reproduction.build, '构建身份未核对');
  const withoutBuild = text.replace('\nBuild: fixture-1', '');
  const packaged = await supplementFreeze({ projectRoot: root }, withoutBuild, parseFreeze(withoutBuild),
    analyzeFreezeEvidence(withoutBuild), { bundle: 'com.example.fixture', build: 'package-build' });
  assert.equal(packaged.buildId, 'package-build');
  assert.equal(packaged.buildOrigin, 'issue-package');
  const disagreeingPackage = await supplementFreeze({ projectRoot: root }, text, parseFreeze(text),
    analyzeFreezeEvidence(text), { bundle: 'com.example.fixture', build: 'package-build' });
  assert.equal(disagreeingPackage.reason, 'original-identity-conflict');
  assert.equal(disagreeingPackage.buildId, undefined);
  const untimed = 'Tid:100, Name: main\n#00 at earlier (Index.ets:1:1)';
  const incidentTimestamp = header.replace('Fault time:', 'Timestamp:');
  for (const prefix of [
    incidentTimestamp,
    `${incidentTimestamp}\nFault time: 2026-11-12T10:00:00Z`,
    `${header}\nTimestamp: 2026-11-12 10:00:00+00:00`
  ]) {
    const one = await crash({ projectRoot: root,
      text: `${prefix}\n${untimed}\n${snapshot('2026-11-12T10:00:01Z')}` });
    assert.deepEqual(one.data.freezeSupplement.after, { sampleCount: 1, comparison: 'unavailable' },
      'the incident timestamp cannot supply a second stack sample');
  }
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
  for (const [badBase, badSample] of [
    [`${text}\nTid: 101`, valid],
    [`${text}\nBundle name: com.example.fixture\nBundle name: com.example.other`, valid],
    [text, `${valid}\nBundle name: com.example.fixture\nBundle name: com.example.other`]
  ]) {
    await fs.writeFile(path.join(root, 'sample.txt'), badSample);
    const ambiguous = await crash({ projectRoot: root, text: badBase, freezeSample: 'sample.txt' });
    assert.equal(ambiguous.data.freezeSupplement.status, 'rejected');
    assert.equal(ambiguous.data.freezeSupplement.after.comparison, 'unavailable');
  }
  const ambiguousOriginal = await crash({ projectRoot: root,
    text: `${text}\n${snapshot('2026-11-12T10:00:01Z')}\nTid: 101` });
  assert.equal(ambiguousOriginal.data.freezeSupplement.reason, 'original-identity-conflict');
  assert.deepEqual(ambiguousOriginal.data.freezeSupplement.before, { sampleCount: 0, comparison: 'unavailable' });
  assert.match(ambiguousOriginal.data.html, /原日志包含冲突的事故身份/);
  assert.deepEqual(accepted.data.freezeSupplement.before, { sampleCount: 1, comparison: 'unavailable' });
  assert.deepEqual(accepted.data.freezeSupplement.after, { sampleCount: 2, comparison: 'stable' });
  assert.equal(accepted.data.freezeSupplement.originalSamples[0].at, '2026-11-12T09:59:58.000Z');
  assert.equal(accepted.data.freezeSupplement.samples[0].at, '2026-11-12T10:00:01.000Z');
  assert.match(accepted.data.html, /附件采样/);
  assert.equal(accepted.data.top1?.pattern.id, base.data.top1?.pattern.id);
  assert.equal(accepted.status, 'incomplete');
  assert.ok(accepted.missing.some(gap => gap.includes('仍需核对等待依赖和触发条件')));
  assert.ok(!accepted.missing.some(gap => gap.includes('需要同时间采样栈')));
  assert.ok(accepted.evidence.some(item => item.id === 'freeze:sample' && /^[a-f0-9]{64}$/.test(item.contentHash)));
  assert.notEqual(base.inputHash, accepted.inputHash);
  assert.match(accepted.data.html, /同期采样补证/);
  assert.match(accepted.data.html, /采用的采样附件：<code>sample\.txt<\/code>/);
  assert.match(accepted.data.html, /仅更新采样对比；未改变故障模式或根因结论/);
  assert.match(accepted.data.markdown, /采用的采样附件：sample\.txt/);
  const rejected = await runWith(valid.replace(':worker', ':peer'));
  assert.doesNotMatch(rejected.data.html, /采用的采样附件：/);
  await fs.writeFile(path.join(root, 'sample.txt'), valid);
  const stillInsufficient = await crash({ projectRoot: root, text: header, freezeSample: 'sample.txt' });
  assert.equal(stillInsufficient.data.freezeSupplement.status, 'accepted');
  assert.deepEqual(stillInsufficient.data.freezeSupplement.after, { sampleCount: 1, comparison: 'unavailable' });
  assert.equal(stillInsufficient.status, 'incomplete');
  const changedStack = await runWith(valid.replace('at block', 'at anotherCall'));
  assert.equal(changedStack.data.freezeSupplement.after.comparison, 'changed');
  const aliases = await runWith(valid.replace('SnapshotTime:', 'Timestamp:'));
  assert.equal(aliases.data.freezeSupplement.status, 'accepted');
  const hiview = log => log.replace('Build: fixture-1\n', '').replace('Process name:', 'PROCESS_NAME:').replace('Tid: 100\n', '');
  const originalWithoutBuild = hiview(text);
  const sampleWithoutBuild = hiview(valid);
  const proof = { schema: 'quallens.freeze-build-proof/1', buildId: 'sha256:' + 'a'.repeat(64),
    faultSha256: contentHash(originalWithoutBuild), sampleSha256: contentHash(sampleWithoutBuild) };
  await fs.writeFile(path.join(root, 'sample.txt'), sampleWithoutBuild);
  await fs.writeFile(path.join(root, 'freeze-proof.json'), JSON.stringify(proof));
  const paired = await crash({ projectRoot: root, text: originalWithoutBuild,
    freezeSample: 'sample.txt', freezeProof: 'freeze-proof.json' });
  assert.equal(paired.data.freezeSupplement.status, 'accepted');
  assert.equal(paired.data.freezeSupplement.after.sampleCount, 2);
  assert.equal(paired.data.freezeSupplement.buildId, proof.buildId);
  assert.equal(paired.data.freezeSupplement.buildOrigin, 'capture-proof');
  assert.match(paired.data.html, /freeze-proof\.json/);
  const observedBuild = 'ql-build-3327c203-a5b7-4725-9d76-aac18f2e2fec';
  await fs.writeFile(path.join(root, 'freeze-proof.json'), JSON.stringify({ ...proof, buildId: observedBuild }));
  const deployed = await crash({ projectRoot: root, text: originalWithoutBuild,
    freezeSample: 'sample.txt', freezeProof: 'freeze-proof.json' });
  assert.equal(deployed.data.freezeSupplement.after.comparison, 'stable');
  assert.equal(deployed.data.freezeSupplement.buildId, observedBuild);
  const conflictingLog = 'Build: ql-build-5327c203-a5b7-4725-9d76-aac18f2e2fec\n' + originalWithoutBuild;
  await fs.writeFile(path.join(root, 'freeze-proof.json'), JSON.stringify({ ...proof, buildId: observedBuild,
    faultSha256: contentHash(conflictingLog) }));
  const conflicting = await crash({ projectRoot: root, text: conflictingLog,
    freezeSample: 'sample.txt', freezeProof: 'freeze-proof.json' });
  assert.equal(conflicting.data.freezeSupplement.status, 'rejected');
  assert.equal(conflicting.data.freezeSupplement.after.comparison, 'unavailable');
  assert.equal(conflicting.data.freezeSupplement.buildOrigin, 'original-log');
  assert.match(conflicting.data.html, /原日志记录的构建标识：<code>ql-build-5327/);
  assert.doesNotMatch(conflicting.data.html, /；凭据：<code>freeze-proof\.json/);
  await fs.writeFile(path.join(root, 'sample.txt'), originalWithoutBuild);
  await fs.writeFile(path.join(root, 'freeze-proof.json'), JSON.stringify({ ...proof, sampleSha256: proof.faultSha256 }));
  const proofOnly = await crash({ projectRoot: root, text: originalWithoutBuild, freezeProof: 'freeze-proof.json' });
  assert.equal(proofOnly.data.freezeSupplement.status, 'missing');
  assert.deepEqual(proofOnly.data.freezeSupplement.after, { sampleCount: 1, comparison: 'unavailable' });
  assert.equal(proofOnly.data.freezeSupplement.input, undefined);
  assert.equal(proofOnly.data.freezeSupplement.buildProof.path, 'freeze-proof.json');
  assert.equal(proofOnly.data.reproduction.build, proof.buildId);
  assert.match(proofOnly.data.html, /采集方构建标识/);
  assert.doesNotMatch(proofOnly.data.html, /采用的采样附件/);
  assert.notEqual(proofOnly.inputHash, (await crash({ projectRoot: root, text: originalWithoutBuild })).inputHash);
  const badProofOnly = await crash({ projectRoot: root, text: `${originalWithoutBuild}\n`, freezeProof: 'freeze-proof.json' });
  assert.equal(badProofOnly.data.freezeSupplement.reason, 'proof-mismatch');
  assert.equal(badProofOnly.data.freezeSupplement.buildId, undefined);
  assert.match(badProofOnly.data.html, /未采用构建凭据/);
  const duplicate = await crash({ projectRoot: root, text: originalWithoutBuild,
    freezeSample: 'sample.txt', freezeProof: 'freeze-proof.json' });
  assert.equal(duplicate.data.freezeSupplement.reason, 'no-new-sample');
  assert.equal(duplicate.data.freezeSupplement.buildId, proof.buildId);
  assert.equal(duplicate.data.reproduction.build, proof.buildId);
  assert.match(duplicate.data.html, /采集方构建标识/);
  assert.doesNotMatch(duplicate.data.html, /采用的采样附件/);
  await fs.writeFile(path.join(root, 'sample.txt'), sampleWithoutBuild);
  await fs.writeFile(path.join(root, 'freeze-proof.json'), JSON.stringify(proof));
  await fs.appendFile(path.join(root, 'sample.txt'), '\n');
  const changedAttachment = await crash({ projectRoot: root, text: originalWithoutBuild,
    freezeSample: 'sample.txt', freezeProof: 'freeze-proof.json' });
  assert.equal(changedAttachment.data.freezeSupplement.reason, 'proof-mismatch');
  assert.equal(changedAttachment.data.freezeSupplement.after.comparison, 'unavailable');
  const systemHeader = header.replace('2026-11-12T10:00:00Z', '2026/11/12-10:00:00');
  const systemSnapshot = `${systemHeader}\nCatche stack trace start time: 2026-11-12 10:00:00.898\n` +
    'Tid:100, Name: main\n#00 at block (Index.ets:1:1)';
  const systemRun = await crash({ projectRoot: root, text: systemSnapshot });
  assert.deepEqual(systemRun.data.freezeSupplement.before, { sampleCount: 1, comparison: 'unavailable' });
  const invalidSystemRun = await crash({ projectRoot: root, text: systemSnapshot.replace('2026/11/12', '2026/11/32') });
  assert.equal(invalidSystemRun.data.freezeSupplement.before.sampleCount, 0);
  await fs.writeFile(path.join(root, 'sample.txt'), valid.replace('fixture-1', 'unknown'));
  const unknownBuild = await crash({ projectRoot: root, text: text.replace('fixture-1', 'unknown'), freezeSample: 'sample.txt' });
  assert.equal(unknownBuild.data.freezeSupplement.reason, 'identity-missing');
  await fs.writeFile(path.join(root, 'sample.txt'), valid);
  const local = await crash({ projectRoot: root, text, freezeSample: 'sample.txt', modelTransport: {
    identity: { endpoint: 'fixture', model: 'fixture' }, async complete() { assert.fail('samples must stay local'); }
  } });
  assert.equal(local.data.ai.status, 'not-configured');
});

test('故障样例分层显式透传，八字段复现报告完整且 Freeze 补证缺证保持不完整', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-fault-b1-'));
  const text = 'Pid: 123\nTid: 123\nReason: THREAD_BLOCK_6S\nFault time: 2026-01-01 00:00:00\n' +
    'MemAvailable: 1024 MB\nEventHandler queue: blocked\nTid: 123, Name: main\n#00 at com.example.demo (Index.ets:10)\n';
  try {
    const run = await crash({ projectRoot: root, text, sampleClass: 'synthetic' });
    const reproduction = run.data.reproduction;
    assert.equal(reproduction.sampleClass, 'synthetic');
    for (const field of ['environment', 'build', 'session', 'triggerPath', 'expected', 'actual', 'evidence', 'next'])
      assert.equal(typeof reproduction[field], 'string', `${field} 必须存在`);
    assert.match(run.data.markdown, /- 环境：/);
    assert.match(run.data.markdown, /- 下一步：/);
    assert.match(run.data.markdown, /- 样例类别：synthetic/);
    assert.equal(reproduction.captureSource, 'inline');
    await assert.rejects(crash({ projectRoot: root, text, sampleClass: 'invented' }), /CRASH_SAMPLE_CLASS/);
    const missing = await crash({ projectRoot: root, text });
    assert.equal(missing.data.freezeSupplement?.status, 'missing');
    assert.ok(missing.data.freezeSupplement, 'Freeze 补证入口返回缺证而非跳过');
    assert.equal(missing.data.reproduction.sampleClass, undefined, '未声明样例类别时不猜测');
    const model = await crash({ projectRoot: root, text, modelTransport: {
      identity: { endpoint: 'fixture', model: 'fixture' },
      complete: async () => JSON.stringify({ patternId: 'THREAD_BLOCK_6S', confidence: 0.9,
        evidenceIds: ['invented-evidence'], explanation: '伪造引用', suggestions: ['修复'] })
    } });
    assert.equal(model.data.ai.status, 'invalid');
    assert.equal(model.data.top1Source, 'rule');
    assert.equal(model.status, 'incomplete', '引用不足或模型失败不得升级为完成');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Freeze compares only the paired AAFWK watchdog captures of one main-thread incident', async () => {
  const snapshot = (event, second, eventTid, frame) => [
    'DOMAIN = AAFWK', `EVENTNAME = THREAD_BLOCK_${event}S`,
    `TIMESTAMP = 2026/11/12-10:00:${second}:480`, 'PID = 100', `TID = ${eventTid}`,
    'PACKAGE_NAME = com.example.fixture', 'PROCESS_NAME = com.example.fixture',
    `Fault time:2026/11/12-10:00:${second}`,
    `Catche stack trace start time: 2026-11-12 10:00:${second}.430`,
    'Tid:100, Name:main', `#00 pc 001 /system/lib64/libfixture.so(${frame}+0)`,
    `Catche stack trace end time: 2026-11-12 10:00:${second}.450`
  ].join('\n');
  const early = snapshot(3, '00', 100, 'first'), late = snapshot(6, '03', -1, 'second');
  const header = [
    'Generated by HiviewDFX@OpenHarmony', 'Pid:100', 'Reason:THREAD_BLOCK_6S',
    'DOMAIN:AAFWK', 'STRINGID:THREAD_BLOCK_6S', 'TIMESTAMP:2026/11/12-10:00:03:480',
    'PID:100', 'PACKAGE_NAME:com.example.fixture', 'PROCESS_NAME:com.example.fixture'
  ].join('\n');
  const text = [header, early, late].join('\n');
  const report = await crash({ projectRoot: process.cwd(), text });
  assert.equal(report.data.freezeSupplement.status, 'already-available');
  assert.deepEqual(report.data.freezeSupplement.after, { sampleCount: 2, comparison: 'changed' });
  const sourceLines = text.split('\n').flatMap((line, index) => line === 'Tid:100, Name:main' ? [index + 1] : []);
  assert.deepEqual(report.data.freezeSupplement.originalSamples.map(sample => [sample.at, sample.line]),
    [['2026-11-12T10:00:00.430Z', sourceLines[0]], ['2026-11-12T10:00:03.430Z', sourceLines[1]]]);
  assert.deepEqual(report.data.freezeSupplement.originalSamples.map(sample => sample.sourceAt),
    ['2026-11-12 10:00:00.430', '2026-11-12 10:00:03.430']);
  assert.equal(report.data.freezeSupplement.samples, undefined);
  assert.match(report.data.html, new RegExp(`原件采样[\\s\\S]*L${sourceLines[0]}[\\s\\S]*L${sourceLines[1]}`));
  assert.match(report.data.markdown, /原件采样/);
  assert.match(report.data.markdown, /2026-11-12 10:00:00\.430 · L/);
  assert.equal(report.status, 'incomplete');
  assert.equal(analyzeFreeze(text).elapsedMs, 3000);
  const emptyCatcher = late.replace(/^Tid:100, Name:main\n#00 .+\n/m, '');
  const sparse = [header, early, emptyCatcher].join('\n');
  assert.equal(analyzeFreeze(sparse).stackComparison, 'unavailable');
  assert.equal(analyzeFreeze(sparse).samples.length, 1);
  const sparseReport = await crash({ projectRoot: process.cwd(), text: sparse });
  assert.equal(sparseReport.data.freezeSupplement.status, 'missing');
  assert.deepEqual(sparseReport.data.freezeSupplement.before, { sampleCount: 1, comparison: 'unavailable' });
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-watchdog-sparse-'));
  try {
    await fs.writeFile(path.join(scratch, 'capture.log'), text);
    await fs.writeFile(path.join(scratch, 'build.json'), JSON.stringify({
      schema: 'quallens.freeze-build-proof/1', buildId: 'sha256:' + 'b'.repeat(64),
      faultSha256: contentHash(sparse), sampleSha256: contentHash(text)
    }));
    const supplemented = await crash({ projectRoot: scratch, text: sparse,
      freezeSample: 'capture.log', freezeProof: 'build.json' });
    assert.equal(supplemented.data.freezeSupplement.status, 'accepted');
    assert.deepEqual(supplemented.data.freezeSupplement.after, { sampleCount: 2, comparison: 'changed' });
    assert.equal(supplemented.status, 'incomplete');
  } finally { await fs.rm(scratch, { recursive: true, force: true }); }
  for (const invalid of [
    late.replace('PROCESS_NAME = com.example.fixture', 'PROCESS_NAME = com.example.other'),
    late.replace('PID = 100', 'PID = 101'),
    late.replace('TID = -1', 'TID = 101'),
    late.replace('EVENTNAME = THREAD_BLOCK_6S', 'EVENTNAME = INPUT_BLOCK'),
    late.replace('03:480', '03:481'),
    late.replace('10:00:03.430', '10:00:05.430'),
    late.replace('Tid:100,', 'Tid:101,'),
    `${late}\n${late}`
  ]) {
    const bad = [header, early, invalid].join('\n');
    const result = await crash({ projectRoot: process.cwd(), text: bad });
    assert.equal(result.data.freezeSupplement.reason, 'original-identity-conflict');
    assert.equal(result.data.freezeSupplement.originalSamples, undefined);
    assert.equal(analyzeFreeze(bad).stackComparison, 'unavailable');
  }
  for (const bad of [
    text.replace(/(PROCESS_NAME\s*[:=]\s*)com\.example\.fixture/g, '$1com.example.other'),
    `${text}\nProcess name: com.example.other`,
    `${text}\nTid: 101`
  ]) {
    const result = await crash({ projectRoot: process.cwd(), text: bad });
    assert.equal(result.data.freezeSupplement.reason, 'original-identity-conflict');
    assert.equal(analyzeFreeze(bad).stackComparison, 'unavailable');
  }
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
