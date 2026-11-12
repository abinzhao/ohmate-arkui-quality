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
import { parseArguments } from '../../cli/src/arguments.ts';
import { captureCrash, crashListArguments, parseFaultlogNames } from '../../toolchain/src/index.ts';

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
});


test('crash capture uses fixed hdc arguments and records faultlog identity', async () => {
  assert.throws(() => crashListArguments('bad device'), /CRASH_DEVICE/);
  const names = parseFaultlogNames('line 1 jscrash-com.example.app-1.log\nline 2 cppcrash-other.log', 'com.example.app', 4);
  assert.deepEqual(names, ['jscrash-com.example.app-1.log']);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-crash-capture-'));
  try {
    const calls = [];
    const runner = { async run(command) {
      calls.push(command.args);
      const args = command.args;
      if (args.includes('ls')) return { status: 'completed', exitCode: 0, stdout: '-rw-r--r-- 1 root root 10 2026-11-12 10:00 jscrash-com.example.app-1.log\n', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('file')) {
        const local = args[args.length - 1];
        await fs.writeFile(local, 'PACKAGE_NAME: com.example.app\nReason: TypeError\nError name: TypeError\nError message: Cannot read property x of undefined\nStacktrace:\n    at build (entry/src/main/ets/pages/Index.ets:1:1)\n');
        return { status: 'completed', exitCode: 0, stdout: 'FileTransfer finish, Size:10', stderr: '', truncated: false, durationMs: 1 };
      }
      if (args.includes('hilog')) return { status: 'completed', exitCode: 0, stdout: 'hilog line', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('param')) return { status: 'completed', exitCode: 0, stdout: 'fixture', stderr: '', truncated: false, durationMs: 1 };
      if (args.includes('bm')) return { status: 'completed', exitCode: 0, stdout: 'bundle fixture', stderr: '', truncated: false, durationMs: 1 };
      throw Error('unexpected command ' + args.join(' '));
    } };
    const manifest = await captureCrash(runner, '/fake/hdc', { device: 'emulator-5554', bundleName: 'com.example.app',
      outputDir: root, maxFaultLogs: 1, includeHilog: true, signal: new AbortController().signal });
    assert.equal(manifest.faultlogs.length, 1);
    assert.match(manifest.faultlogs[0].sha256, /^[a-f0-9]{64}$/);
    assert.ok(manifest.hilog);
    assert.equal(manifest.deviceFields['const.product.model'], 'fixture');
    assert.ok(await fs.stat(path.join(root, 'capture.json')));
    assert.ok(calls.some(args => args.includes('file') && args.includes('/data/log/faultlog/faultlogger/jscrash-com.example.app-1.log')));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


test('freeze facts produce a deterministic candidate and optional model diagnosis', async () => {
  const text = ['Reason: THREAD_BLOCK_6S', 'Pid: 100', 'Tid: 100', 'Fault time: 2026-11-12 10:00:00',
    'Tid:100, Name: main', '#00 pc 0001 libace_compatible.z.so'].join('\n');
  const rule = await crash({ projectRoot: '.', text });
  assert.equal(rule.data.facts.family, 'freeze');
  assert.equal(rule.data.top1?.pattern.id, 'FREEZE-THREAD-BLOCK');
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
