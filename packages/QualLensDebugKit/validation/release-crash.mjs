import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

test('native triage identifies the missing stack between known fields', () => {
  const result = core.triageCrash('CppCrash\nReason:Signal:SIGSEGV\nFault time: 2026-01-01 12:00:00');
  assert.deepEqual(result.completeness.missing, ['故障线程栈']);
});

test('hstack refuses invalid line and column positions', () => {
  const result = core.parseHstackOutput(JSON.stringify({ frames: ['L12', 0, -1, 1e20, null].map(column => ({
    raw: 'at foo()', original: { file: 'entry/src/main/ets/p.ets', line: 10, column }
  })) }));
  assert.equal(result.status, 'incomplete');
  assert.ok(result.frames.every(frame => !frame.original));
});

const jsLog = `Reason: TypeError
Error name: TypeError
Error message: Cannot read property title of undefined
NativeModuleErrorInfo:
module: libmissing.so
errorCode: 1
message: dlopen failed: library not found
Timestamp: 2026-12-03 10:00:00
Pid: 1234
Tid: 1234
Stacktrace:
    at entry (entry/src/main/ets/pages/Index.ets:12:4)`;

const lifecycleLog = `Reason: LIFECYCLE_TIMEOUT
EventName: LIFECYCLE_TIMEOUT
LifecycleState: onForeground
AbilityName: EntryAbility
Pid: 1234
Tid: 1234
Fault time: 2026-12-03 10:00:00
"main" sysTid=1234
#00 pc 0000000000012345 /system/lib64/libace_compatible.z.so(abc+0x20)
#01 pc 0000000000067890 /system/lib64/libappkit.z.so(def+0x10)`;

const hstackOutput = `#00 pc 0000000000012345 /data/storage/libmodules/libentry.so(obfuscatedA+0x20)
    entry/src/main/ets/pages/Index.ets:12:4
#01 pc 0000000000067890 /data/storage/libmodules/libentry.so(obfuscatedB+0x10)
#02 pc 0000000000099999 /system/lib64/libace_compatible.z.so(run+0x8)
    entry/src/main/ets/pages/Index.ets:30:8`;

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-release-crash-'));
  await fs.writeFile(path.join(root, 'release.mapping'), '{"version":3,"sources":[],"names":[],"mappings":""}');
  await fs.writeFile(path.join(root, 'release.names'), '{}');
  return root;
}

test('故障库扩容到至少 62 个独立机制并包含新故障条目', () => {
  const library = core.faultRuleLibrary();
  assert.ok(library.counts.mechanisms >= 62, `mechanisms=${library.counts.mechanisms}`);
  for (const id of ['JS-NATIVE-MODULE-LOAD', 'FREEZE-LIFECYCLE-TIMEOUT'])
    assert.ok(library.rules.some(rule => rule.id === id && rule.classification === 'mechanism'), id);
  assert.equal(library.counts.total, library.rules.length);
  assert.equal(library.counts.mechanisms + library.counts.signals + library.counts.faultClassifications +
    library.counts.staticRisks + library.counts.procedures, library.counts.total);
});

test('解析 hstack 输出：成对与同行位置可还原，缺位置保留原始栈', () => {
  const parsed = core.parseHstackOutput(hstackOutput);
  assert.equal(parsed.frames.length, 3);
  assert.equal(parsed.frames.filter(frame => frame.original).length, 2);
  assert.equal(parsed.frames.filter(frame => !frame.original).length, 1);
  assert.equal(parsed.status, 'incomplete');
  assert.equal(parsed.frames[0].original.file, 'entry/src/main/ets/pages/Index.ets');
  assert.equal(parsed.frames[0].original.line, 12);
  assert.equal(parsed.frames[2].original.line, 30);
  assert.match(parsed.missing.join(' '), /没有可核对的源码位置/);
  const json = core.parseHstackOutput(JSON.stringify({ frames: [
    { raw: '#00 pc 1 lib.so', original: { file: 'entry/src/main/ets/pages/Index.ets', line: 8, column: 2 } }
  ] }));
  assert.equal(json.status, 'completed');
  assert.equal(json.frames[0].original.column, 2);
});

test('JS Crash 解析 NativeModuleErrorInfo 并命中加载失败机制', async () => {
  const root = await project();
  try {
    const run = await core.crash({ projectRoot: root, text: jsLog, modelTransport: undefined });
    assert.equal(run.status, 'completed');
    assert.ok(run.data.facts.nativeModuleErrors?.length === 1);
    assert.equal(run.data.facts.nativeModuleErrors[0].module, 'libmissing.so');
    assert.equal(run.data.facts.nativeModuleErrors[0].code, '1');
    assert.ok(run.data.candidates.some(candidate => candidate.pattern.id === 'JS-NATIVE-MODULE-LOAD'));
    assert.match(run.data.markdown, /# Native 模块加载失败（NativeModuleErrorInfo）/);
    assert.match(run.data.markdown, /不是崩溃调用栈/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('LIFECYCLE_TIMEOUT 独立分诊并命中 API26 生命周期机制', async () => {
  const root = await project();
  try {
    const run = await core.crash({ projectRoot: root, text: lifecycleLog });
    assert.equal(run.data.triage.type, 'app-freeze');
    assert.equal(run.data.triage.subtype, 'LIFECYCLE_TIMEOUT');
    assert.equal(run.data.facts.freeze?.lifecycle?.stage, 'onForeground');
    assert.equal(run.data.facts.freeze?.lifecycle?.ability, 'EntryAbility');
    const pattern = run.data.candidates.find(candidate => candidate.pattern.id === 'FREEZE-LIFECYCLE-TIMEOUT');
    assert.ok(pattern, run.data.candidates.map(item => item.pattern.id).join(','));
    assert.ok(!run.data.candidates.some(candidate => candidate.pattern.id === 'FREEZE-THREAD-BLOCK'),
      '生命周期超时不得被主线程阻塞规则重复匹配');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('hstack 在日志、mapping 与构建声明哈希一致时认证为 caller-manifest', async () => {
  const root = await project();
  try {
    const mapText = await fs.readFile(path.join(root, 'release.mapping'), 'utf8');
    const names = await fs.readFile(path.join(root, 'release.names'), 'utf8');
    const build = { bundleName: 'com.example.app', versionName: '1.0.0', versionCode: 1000000,
      module: 'entry', product: 'default', mode: 'release', buildId: 'build-abc' };
    const identity = { schema: 'quallens.symbols/1', fault: build, symbols: build,
      logHash: contentHash(jsLog), mapHash: contentHash(mapText), nameCacheHash: contentHash(names) };
    await fs.writeFile(path.join(root, 'identity.json'), JSON.stringify(identity));
    const run = await core.crash({ projectRoot: root, text: jsLog, symbols: {
      mode: 'hstack', map: 'release.mapping', nameCache: 'release.names', hstackOutput, identity: 'identity.json'
    } });
    assert.equal(run.data.symbols.identityBasis, 'caller-manifest');
    assert.equal(run.data.symbols.manifestBuildId, 'build-abc');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('hstack 模式区分还原位置/原始栈/无法还原，缺 mapping 保持不完整', async () => {
  const root = await project();
  try {
    const run = await core.crash({ projectRoot: root, text: jsLog, symbols: {
      mode: 'hstack', map: 'release.mapping', nameCache: 'release.names', hstackOutput
    } });
    assert.equal(run.data.restoration.mode, 'hstack');
    assert.equal(run.data.restoration.restoredFrames, 2);
    assert.equal(run.data.restoration.unavailableFrames, 1);
    assert.equal(run.data.restoration.status, 'partial');
    assert.equal(run.status, 'incomplete');
    assert.match(run.data.markdown, /# 发布态还原/);
    assert.match(run.data.markdown, /还原位置：2 帧 · 原始栈：\d+ 帧 · 无法还原：1 帧/);
    assert.ok(run.data.symbols?.frames.some(frame => frame.original?.file === 'entry/src/main/ets/pages/Index.ets'));
    await assert.rejects(() => core.crash({ projectRoot: root, text: jsLog, symbols: {
      mode: 'hstack', map: 'release.mapping'
    } }), /CRASH_SYMBOLS/);
    const noPositions = await core.crash({ projectRoot: root, text: jsLog, symbols: {
      mode: 'hstack', map: 'release.mapping', hstackOutput: '#00 pc 1 lib.so(abc+0x1)'
    } });
    assert.equal(noPositions.data.restoration.status, 'unrestored');
    assert.equal(noPositions.status, 'incomplete');
    assert.match(noPositions.data.restoration.summary, /还原 0\//);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
