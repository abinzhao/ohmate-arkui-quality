import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import * as core from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { ToolchainService } from '../../agent-runtime/src/tools/toolchain.ts';

const api = name => {
  const fn = Reflect.get(core, name);
  assert.equal(typeof fn, 'function', `${name} must be implemented by Core`);
  return fn;
};
const mapping = JSON.stringify({ 'entry|entry|1.0.0|src/main/ets/Page.ts': {
  version: 3, sources: ['entry/src/main/ets/Page.ets'], names: ['render'], mappings: 'AAAAA,KACE'
} });
const log = 'Version:1.0.0\nVersionCode:1\nModule name:io.example.app\nReleaseType:release\nStacktrace:\n at a (entry|entry|1.0.0|src/main/ets/Page.ts:1:6)';
const build = { bundleName: 'io.example.app', versionName: '1.0.0', versionCode: 1,
  module: 'entry', product: 'default', mode: 'release', buildId: 'development-build-1' };
const identity = () => ({ schema: 'quallens.symbols/1', fault: build, symbols: build,
  logHash: contentHash(log), mapHash: contentHash(mapping) });
test('SourceMap restores an Ark normalized path and one-based columns', () => {
  const result = api('analyzeSourceMap')(log, mapping, { identity: identity() });
  assert.equal(result.status, 'completed', result.missing.join(';'));
  assert.equal(result.frames[0].original.file, 'entry/src/main/ets/Page.ets');
  assert.equal(result.frames[0].original.line, 2);
  assert.equal(result.frames[0].original.column, 3);
  assert.equal(result.identityBasis, 'caller-manifest');
});
test('SourceMap never treats faultlogger Fingerprint as an application build identity', () => {
  const result = api('analyzeSourceMap')('Fingerprint:abc\n' + log, mapping);
  assert.equal(result.status, 'incomplete');
  assert.equal(result.frames[0].verified, false);
  assert.ok(result.missing.some(s => /构建/.test(s)));
});
test('SourceMap rejects mismatched version and stale artifacts before symbolication', () => {
  for (const changed of [
    { ...identity(), symbols: { ...build, buildId: 'other' } },
    { ...identity(), mapHash: '0'.repeat(64) },
    { ...identity(), fault: { ...build, versionCode: 2 }, symbols: { ...build, versionCode: 2 } }
  ]) assert.throws(() => api('analyzeSourceMap')(log, mapping, { identity: changed }), /SYMBOL_IDENTITY/);
});
test('SourceMap unmapped segments cannot inherit a preceding mapping', () => {
  const map = JSON.stringify({ version: 3, file: 'a.js', sources: ['a.ts'], names: [], mappings: 'AAAA,K' });
  const result = api('analyzeSourceMap')(' at fn (a.js:1:8)', map);
  assert.equal(result.frames[0].original, undefined);
  assert.equal(result.status, 'incomplete');
});
test('SourceMap validates VLQ and rejects ambiguous generated paths', () => {
  assert.throws(() => api('analyzeSourceMap')(log, mapping.replace('AAAAA,KACE', '?')), /SOURCEMAP/);
  const map = JSON.stringify({ a: { version: 3, file: 'a.js', sources: ['one.ts'], names: [], mappings: 'AAAA' },
    b: { version: 3, file: 'a.js', sources: ['two.ts'], names: [], mappings: 'AAAA' } });
  const result = api('analyzeSourceMap')(' at fn (a.js:1:1)', map);
  assert.equal(result.frames[0].original, undefined);
});
test('SourceMap restores scoped names only inside the recorded method range', () => {
  const nameCache = JSON.stringify({ 'entry/src/main/ets/Page.ets': { MemberMethodCache: { 'render:1:3': 'a', 'other:8:9': 'a' } } });
  const result = api('analyzeSourceMap')(log, mapping, { nameCache,
    identity: { ...identity(), nameCacheHash: contentHash(nameCache) } });
  assert.equal(result.frames[0].original.name, 'render');
});
const freeze = (extra = '') => `Reason:THREAD_BLOCK_6S
Pid:100
Timestamp:2026-11-03 12:00:06
EVENTNAME = THREAD_BLOCK_3S
Catche stack trace start time:2026-11-03 12:00:03
Tid:100, Name:main
#00 pc 12 libipc.so(WaitForCompletion)
#01 pc 24 libapp.so(load)
EVENTNAME = THREAD_BLOCK_6S
Catche stack trace start time:2026-11-03 12:00:06
Tid:100, Name:main
#00 pc 12 libipc.so(WaitForCompletion)
#01 pc 24 libapp.so(load)
BinderCatcher -- start time:2026-11-03 12:00:06
100:100 to 200:201 code a wait:6.0 s
${extra}
MemAvailable:900000 kB`;
test('Freeze finds the target synchronous wait chain and ignores unrelated/async cycles', () => {
  const result = api('analyzeFreeze')(freeze('200:201 to 100:100 code b wait:5.0 s\nasync 100:100 to 300:301 code c wait:1.0 s\n400:400 to 400:400 code d wait:8.0 s'));
  assert.equal(result.diagnosis.code, 'FREEZE-WAIT-CYCLE');
  assert.equal(result.waitChain.length, 2);
  assert.equal(result.cycles.length, 1);
  assert.equal(result.stackComparison, 'stable');
  assert.ok(result.cycles[0].includes('100:100'));
});
test('Freeze distinguishes unavailable peer threads from a proved cycle', () => {
  const result = api('analyzeFreeze')(freeze('').replace('200:201', '200:0'));
  assert.equal(result.diagnosis.code, 'FREEZE-IPC-PEER-UNASSIGNED');
  assert.equal(result.cycles.length, 0);
});
test('Freeze does not infer IO blocking from an event loop wait or one untimed sample', () => {
  const fn = api('analyzeFreeze');
  assert.notEqual(fn(freeze().replaceAll('WaitForCompletion', 'epoll_wait')).diagnosis.code, 'FREEZE-IO-WAIT');
  const result = fn('Reason:THREAD_BLOCK_6S\nPid:100\nTid:100, Name:main\n#00 pc 12 libc.so(read)');
  assert.equal(result.status, 'incomplete');
  assert.equal(result.diagnosis.certainty, 'candidate');
});
test('Freeze requires a business TID and rejects crash logs', () => {
  const result = api('analyzeFreeze')(freeze().replace('Reason:THREAD_BLOCK_6S', 'Reason:BUSINESS_THREAD_BLOCK_6S'));
  assert.equal(result.target, undefined);
  assert.equal(result.waitChain.length, 0);
  assert.throws(() => api('analyzeFreeze')('Reason:TypeError\nError message:THREAD_BLOCK_6S'), /FREEZE_INPUT/);
});
test('Freeze separates submitter stacks and terminates snapshots at their boundary', () => {
  const result = api('analyzeFreeze')(`Reason:THREAD_BLOCK_6S
Pid:100
Fault time:2026-11-03 12:00:06
SnapshotTime:2026-11-03 12:00:03
#ThreadInfos Tid:100
#00 pc 12 libapp.so(work)
========SubmitterStacktrace========
#00 pc 34 libapp.so(submit)
SnapshotEnd
#01 pc 56 libapp.so(unrelated)
SnapshotTime:2026-11-03 12:00:06
#ThreadInfos Tid:100
#00 pc 12 libapp.so(work)`);
  assert.equal(result.samples[0].frames.length, 1);
  assert.equal(result.samples[0].submitterFrames.length, 1);
  assert.equal(result.stackComparison, 'stable');
  assert.ok(result.sampleHotspots.every(h => !/submit|unrelated/.test(h.frame)));
});
test('Freeze compares full caller chains and counts a recursive function once per sample', () => {
  const frames = Array.from({ length: 8 }, (_, n) => `#0${n} pc 12 libapp.so(recurse)`).join('\n');
  const input = freeze().replaceAll('#00 pc 12 libipc.so(WaitForCompletion)\n#01 pc 24 libapp.so(load)', frames);
  const result = api('analyzeFreeze')(input.replace(/(#07 pc 12 libapp.so\(recurse\))(?=\nBinder)/, '#07 pc 12 libapp.so(otherCaller)'));
  assert.equal(result.stackComparison, 'changed');
  assert.equal(result.sampleHotspots.find(h => h.frame.includes('(recurse)')).samples, 2);
});
test('Freeze checks intermediate snapshots and rejects conflicting stacks at the same instant', () => {
  const snapshot = (time, frame) => `SnapshotTime:2026-11-03 12:00:${time}
Tid:100, Name:main
#00 pc 12 libapp.so(${frame})
SnapshotEnd`;
  const a = snapshot('03', 'work'), b = snapshot('04', 'otherWork'), c = snapshot('06', 'work');
  const run = (...stacks) => api('analyzeFreeze')(['Reason:THREAD_BLOCK_6S', 'Pid:100',
    'Fault time:2026-11-03 12:00:06', ...stacks].join('\n'));
  assert.equal(run(a, b, c).stackComparison, 'changed');
  assert.equal(run(a, a, c).stackComparison, 'stable');
  const conflict = run(a, snapshot('03', 'otherWork'), c);
  assert.equal(conflict.stackComparison, 'unavailable');
  assert.match(conflict.missing.join('\n'), /同一采样时刻.*冲突/);
});
test('Freeze compares only target stacks within 30 seconds of a known incident time', () => {
  const incident = 'Fault time:2026-11-03 12:00:06';
  const stack = (time, frame) => `SnapshotTime:2026-11-03 ${time}\nTid:100, Name:main\n#00 pc 12 libapp.so(${frame})\nSnapshotEnd`;
  const run = (...parts) => api('analyzeFreeze')(['Reason:THREAD_BLOCK_6S', 'Pid:100', ...parts].join('\n'));
  const current = stack('12:00:06', 'work');
  const stale = stack('11:59:35.999', 'otherWork');
  const atBoundary = stack('11:59:36', 'work');
  const outOfWindow = run(incident, stale, current);
  assert.equal(outOfWindow.stackComparison, 'unavailable');
  assert.equal(outOfWindow.elapsedMs, 0);
  assert.match(outOfWindow.missing.join('\n'), /超出.*30 秒/);
  const withinWindow = run(incident, stale, atBoundary, current);
  assert.equal(withinWindow.stackComparison, 'stable');
  assert.equal(withinWindow.elapsedMs, 30_000);
  const unknown = run(atBoundary, current);
  assert.equal(unknown.stackComparison, 'unavailable');
  assert.equal(unknown.samples.length, 2, 'keep raw stacks available as references');
  assert.match(unknown.missing.join('\n'), /故障时间.*无法比较/);
});
test('Freeze reports system pressure first and leaves stale or untimed measurements unassessed', () => {
  const note = api('analyzeFreeze')(freeze().replace('Reason:', "NOTE:Due to system's low memory and thermal throttling\nReason:"));
  assert.equal(note.diagnosis.code, 'FREEZE-SYSTEM-PRESSURE');
  assert.equal(note.diagnosis.certainty, 'reported');
  const result = api('analyzeFreeze')(freeze() + `
MemoryCatcher -- start time:2026-11-03 11:00:00
MemAvailable:1000 kB
MemoryCatcher -- end time:2026-11-03 11:00:01
CpuUsageCatcher -- start time:2026-11-03 12:00:05
Total: 90.00%; User Space: 50.00%
CpuUsageCatcher -- end time:2026-11-03 12:00:06
ThermalLevel:2`);
  assert.equal(result.resources.find(r => r.kind === 'memory' && r.value === 1000).state, 'stale');
  assert.equal(result.resources.find(r => r.kind === 'cpu').state, 'abnormal');
  assert.equal(result.resources.find(r => r.kind === 'thermal').state, 'untimed');
  assert.equal(result.systemAssessment, 'not-excluded');
});
test('Freeze only links explicitly reported lock owners within the same dump', () => {
  const input = `Reason:THREAD_BLOCK_6S
Pid:100
SnapshotTime:2026-11-03 12:00:06
Tid:100, Name:main
#00 pc 12 libc.so(pthread_mutex_lock)
- waiting to lock <0x10> held by thread 101
Tid:101, Name:worker
#00 pc 24 libapp.so(work)
- waiting to lock <0x20> held by thread 100`;
  const result = api('analyzeFreeze')(input);
  assert.equal(result.cycles.length, 1);
  assert.equal(result.waitChain[0].resource, '0x10');
  assert.equal(result.waitChain[0].kind, 'lock');
  const unlinked = api('analyzeFreeze')(input.replaceAll(/^- waiting.*$/gm, ''));
  assert.equal(unlinked.cycles.length, 0);
  assert.equal(unlinked.lockOwners.length, 0);
  const separate = api('analyzeFreeze')(input.replace('Tid:101,', 'SnapshotTime:2026-11-03 12:00:07\nTid:101,'));
  assert.equal(separate.cycles.length, 0);
});
test('Freeze extracts FFRT workers without assigning unrelated queues to the fault thread', () => {
  const result = api('analyzeFreeze')(freeze().replaceAll('WaitForCompletion', 'ffrt_wait') + `
FfrtCatcher -- start time:2026-11-03 12:00:06
tskname[decode], qname=[image_queue]
worker tid 101 queue task is running, task id 42
worker tid 102 is running, task id 43
FfrtCatcher -- end time:2026-11-03 12:00:06
EventHandler dump begin curTime:2026-11-03 12:00:06.000 tid:101
Current Running: start at 2026-11-03 12:00:01.000
Total event size : 4`);
  assert.equal(result.ffrtTasks.length, 2);
  assert.equal(result.ffrtTasks[0].tid, 101);
  assert.equal(result.ffrtTasks[0].queue, 'image_queue');
  assert.equal(result.ffrtTasks[0].associated, false);
  assert.equal(result.queues[0].durationMs, 5000);
  assert.equal(result.queues[0].associated, false);
});
test('Freeze does not join repeated Binder dumps or reuse a superseded empty dump', () => {
  const repeated = freeze('BinderCatcher -- start time:2026-11-03 12:00:06\n200:201 to 100:100 code b wait:5.0 s');
  assert.equal(api('analyzeFreeze')(repeated).cycles.length, 0);
  assert.equal(api('analyzeFreeze')(freeze('BinderCatcher -- start time:2026-11-03 12:00:07')).waitChain.length, 0);
});
const fd = (count, time) => `time:2026/11/03 12:00:${time}
pid:100
process:io.example.app
leaked fd nums:${count}
Leaked fd Top 10:
${count - 2} socket
2 /dev/null
LOGGER_MEMCHECK_FD_STACK_INFO
pid:100
num 8272 bt [/system/lib64/libfdleak_tracker.so+0x10] [/data/libapp.so+0x20]`;
test('FD compares same-process snapshots but allocation counts remain hotspots', () => {
  const result = api('analyzeFd')(fd(120, '06'), fd(100, '00'));
  assert.equal(result.growth.totalDelta, 20);
  assert.equal(result.growth.perSecond, 20 / 6);
  assert.equal(result.hotspots[0].allocations, 8272);
  assert.equal(result.hotspots[0].frames[0], '/data/libapp.so+0x20');
  assert.equal(result.diagnosis.type, 'socket');
  assert.equal(result.diagnosis.leakProven, false);
});
test('FD surfaces the skill threshold without claiming a proven leak', () => {
  const result = api('analyzeFd')(fd(21000, '06'));
  assert.equal(result.threshold, '应用进程内句柄总数超过 20000');
  assert.match(result.diagnosis.level2, /20000/);
  assert.equal(result.diagnosis.leakProven, false);
});
test('FD refuses comparisons across process identity or reversed timestamps', () => {
  assert.throws(() => api('analyzeFd')(fd(120, '06'), fd(100, '00').replace('pid:100', 'pid:200')), /FD_IDENTITY/);
  assert.throws(() => api('analyzeFd')(fd(120, '00'), fd(100, '06')), /FD_TIME/);
});
test('FD missing distribution is incomplete and cannot be a no-leak result', () => {
  const result = api('analyzeFd')('pid:100\nleaked fd nums:8272');
  assert.equal(result.status, 'incomplete');
  assert.equal(result.diagnosis.type, 'unknown');
});
test('FD parses tabular resources and distinguishes holders from applicants', () => {
  const result = api('analyzeFd')(fd(1600, '06') + `
Process dma_heap info:
Process name  Process ID  fd  size  magic  buf->pid  buf->task_comm
io.example.app  100  10  4096  0xab  200  render
io.example.app  100  11  4096  0xab  200  render
other  300  12  8192  0xbc  100  io.example.app
other  300  13  8192  0xcd  400  render
Process socket info:
ProcessName ProcessID Fd inode PeerTid
io.example.app 100 14 42001 201
other 300 15 42002 100`);
  assert.equal(result.resources.length, 6);
  assert.equal(result.resources[0].relation, 'holder');
  assert.equal(result.resources[2].relation, 'applicant');
  assert.equal(result.resources[5].relation, 'unrelated', 'peer TID is not a holder or applicant PID');
  const dma = result.resourceGroups.find(r => r.type === 'dmabuf' && r.key === '0xab');
  assert.equal(dma.holderFdCount, 2);
  assert.equal(dma.uniqueBytes, 4096, 'duplicate FD references do not duplicate buffer size');
  assert.ok(result.hotspots[0].locations.some(l => l.module === '/data/libapp.so' && l.offset === '0x20'));
});
test('FD treats absent Top entries as unknown and demands high-count resource details', () => {
  const result = api('analyzeFd')(fd(1600, '06'), fd(100, '00').replace('98 socket', '98 ashmem'));
  assert.equal(result.growth.byType.find(t => t.type === 'socket').delta, null);
  assert.equal(result.status, 'incomplete');
  assert.ok(result.missing.some(m => /socket.*专项/.test(m)));
});
test('FD never associates rows with malformed headers or missing tracker process identity', () => {
  const result = api('analyzeFd')(fd(120, '06').replace('LOGGER_MEMCHECK_FD_STACK_INFO\npid:100', 'LOGGER_MEMCHECK_FD_STACK_INFO') + `
Process pipe info:
unexpected header
100 1 100 4096`);
  assert.equal(result.hotspots.length, 0);
  assert.equal(result.resources.length, 0);
  assert.ok(result.missing.some(m => /表头|字段/.test(m)));
});
const heap = (bytes = 100, weak = false) => JSON.stringify({ snapshot: { meta: {
  node_fields: ['type', 'name', 'id', 'self_size', 'edge_count'],
  node_types: [['synthetic', 'object'], 'string', 'number', 'number', 'number'],
  edge_fields: ['type', 'name_or_index', 'to_node'],
  edge_types: [['property', 'weak'], 'string_or_number', 'node']
}, node_count: 3, edge_count: 3 },
nodes: [0, 0, 1, 0, 1, 1, 1, 2, 10, 1, 1, 2, 3, bytes, 1],
edges: [weak ? 1 : 0, 3, 5, 0, 4, 10, 0, 5, 5],
strings: ['(GC roots)', 'Owner', 'Payload', 'owner', 'data', 'back'] });
test('Heap walks shortest strong paths from roots, handles cycles, and compares class bytes', () => {
  const result = api('analyzeHeap')(heap(200), { baseline: heap(100), nodeIds: [3] });
  assert.deepEqual(result.paths[0].nodes.map(n => n.id), [1, 2, 3]);
  assert.deepEqual(result.paths[0].edges, ['owner', 'data']);
  assert.equal(result.classes.find(c => c.name === 'Payload').deltaBytes, 100);
  assert.equal(result.metrics.reachableNodes, 3);
});
test('Heap never promotes weak-only reachability to a retaining chain', () => {
  const result = api('analyzeHeap')(heap(100, true), { nodeIds: [3] });
  assert.equal(result.paths[0].status, 'unreachable');
  assert.deepEqual(result.paths[0].nodes, []);
});
test('Heap accepts the unnamed V8 synthetic root only with a direct GC roots edge', () => {
  const data = JSON.parse(heap());
  data.strings.push('');
  data.nodes[1] = 6;
  data.nodes[5] = 0;
  data.nodes[6] = 0;
  data.snapshot.meta.edge_types[0].push('element');
  data.edges[0] = 2;
  data.edges[1] = 1;
  const run = () => api('analyzeHeap')(JSON.stringify(data), { nodeIds: [3] });
  assert.deepEqual(run().paths[0].nodes.map(node => node.id), [1, 2, 3]);
  data.edges[0] = 1; // A weak link cannot establish a V8 GC root.
  assert.throws(run, /HEAP_ROOT/);
});
test('Heap rejects malformed edge indices and inconsistent counts', () => {
  for (const change of [
    data => { data.edges[2] = 3; },
    data => { data.snapshot.node_count = 4; },
    data => { data.nodes[4] = 5; }
  ]) {
    const data = JSON.parse(heap()); change(data);
    assert.throws(() => api('analyzeHeap')(JSON.stringify(data)), /HEAP_/);
  }
});
test('Heap preserves Ark native bytes separately and classifies strong root ownership', () => {
  const data = JSON.parse(heap());
  data.snapshot.meta.node_fields.push('trace_node_id', 'detachedness', 'native_size');
  data.snapshot.meta.node_types.push('number', 'number', 'number');
  data.nodes = [0, 0, 1, 0, 1, 0, 0, 0, 1, 1, 2, 10, 1, 0, 0, 4096, 1, 2, 3, 100, 1, 0, 0, 0];
  data.edges = [0, 3, 8, 0, 4, 16, 0, 5, 8];
  data.strings[1] = 'GlobalHandle';
  const result = api('analyzeHeap')(JSON.stringify(data), { nodeIds: [3] });
  assert.equal(result.metrics.nativeBytes, 4096);
  assert.equal(result.metrics.selfBytes, 110);
  assert.equal(result.classes.find(c => c.name === 'GlobalHandle').nativeBytes, 4096);
  assert.equal(result.paths[0].rootKind, 'global-handle');
  data.nodes[15] = -1;
  assert.throws(() => api('analyzeHeap')(JSON.stringify(data)), /HEAP_NATIVE_SIZE/);
});
test('Heap refuses unknown edge semantics instead of treating them as strong references', () => {
  const data = JSON.parse(heap());
  data.snapshot.meta.edge_types[0][0] = 'unknown-retention';
  assert.throws(() => api('analyzeHeap')(JSON.stringify(data)), /HEAP_EDGE_TYPE/);
});
const rootHandles = (duplicateId = 0) => JSON.stringify({ snapshot: { meta: {
  node_fields: ['type', 'name', 'id', 'self_size', 'edge_count'],
  node_types: [['synthetic', 'object'], 'string', 'number', 'number', 'number'],
  edge_fields: ['type', 'name_or_index', 'to_node'],
  edge_types: [['property'], 'string_or_number', 'node']
}, node_count: 4, edge_count: 3 },
nodes: [0, 0, 1, 0, 2, 0, 1, 0, 1, 0, 0, 2, duplicateId, 1, 1, 1, 3, 2, 10, 0],
edges: [0, 3, 5, 0, 4, 10, 0, 5, 15],
strings: ['SyntheticRoot', 'LocalHandleRoot', 'GlobalHandleRoot', 'owner', 'global', 'data'] });
test('Heap accepts HarmonyOS duplicate root-handle ID 0 and rejects other duplicate IDs', () => {
  const result = api('analyzeHeap')(rootHandles(), { nodeIds: [2] });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.paths[0].nodes.map(n => n.id), [1, 0, 2]);
  assert.throws(() => api('analyzeHeap')(rootHandles(2)), /HEAP_NODE/);
});
const mark = (at, type, name = '', tid = 100, pid = 100) =>
  ` <...>-${tid} (-------) [001] .... ${at}: tracing_mark_write: ${type}|${pid}${name ? '|' + name : ''}|I39`;
const trace = [
  mark('10.000000', 'B', 'H:ReceiveVsync name:WM_100'),
  mark('10.000001', 'B', 'H:VSyncReceiver:period:16666667 timeStamp:10000000000'),
  mark('10.000002', 'E'),
  mark('10.001000', 'B', 'H:FlushLayoutTask'),
  mark('10.022000', 'E'),
  mark('10.024000', 'E'),
  mark('10.030000', 'B', 'unclosed', 200, 200)
].join('\n');
test('Trace scopes frames by process and attributes long-frame child time without double counting', () => {
  const result = api('analyzeTrace')(trace, { pid: 100 });
  assert.equal(result.frames.length, 1);
  assert.equal(result.metrics.overBudgetFrames, 1);
  assert.ok(Math.abs(result.frames[0].durationMs - 24) < 0.001);
  assert.ok(Math.abs(result.frames[0].phases.layout - 21) < 0.001);
  assert.equal(result.status, 'completed', result.missing.join(';'));
});
test('Trace reports mixed refresh periods without presenting the first period as global', () => {
  const mixed = [trace, mark('11.000000', 'B', 'H:ReceiveVsync name:WM_100'),
    mark('11.000001', 'B', 'H:VSyncReceiver:period:8333333'),
    mark('11.000002', 'E'), mark('11.012000', 'E')].join('\n');
  const result = api('analyzeTrace')(mixed, { pid: 100 });
  assert.equal(result.metrics.periodMs, null);
  assert.deepEqual(result.metrics.budgetDistribution, [
    { budgetMs: 8.333333, frames: 1, overBudgetFrames: 1 },
    { budgetMs: 16.666667, frames: 1, overBudgetFrames: 1 }
  ]);
  assert.equal(result.metrics.framesWithoutBudget, 0);
  assert.equal(result.metrics.overBudgetFrames, 2);
  const partial = api('analyzeTrace')(mixed.replace('H:VSyncReceiver:period:8333333', 'no period'), { pid: 100 });
  assert.equal(partial.status, 'incomplete');
  assert.equal(partial.metrics.periodMs, null);
  assert.equal(partial.metrics.framesWithoutBudget, 1);
  assert.equal(partial.metrics.overBudgetFrames, null);
  assert.equal(partial.metrics.budgetDistribution[0].overBudgetFrames, 1);
});
test('Trace truncated frames stay incomplete and absent frames are never counted as zero jank', () => {
  const result = api('analyzeTrace')(trace.split('\n').slice(0, -2).join('\n'), { pid: 100 });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.metrics.frameCount, 0);
  assert.equal(result.metrics.overBudgetFrames, null);
  assert.equal(result.metrics.overBudgetRate, null);
  assert.match(result.summary, /无法评价帧预算/);
});
test('Trace does not attribute another process jank counters to the selected app', () => {
  const result = api('analyzeTrace')(trace + '\n' + mark('10.040000', 'C', 'H:JANK_FRAME_1-5F|8', 200, 200), { pid: 100 });
  assert.equal(result.counters.length, 0);
});
test('Trace reads print markers and optional ftrace flags without losing frame identity', () => {
  const result = api('analyzeTrace')(trace.replaceAll('tracing_mark_write:', 'print:').replaceAll(' .... ', ' '), { pid: 100 });
  assert.equal(result.metrics.frameCount, 1);
  assert.ok(Math.abs(result.metrics.maxMs - 24) < 0.001);
});
test('Trace refuses non-monotonic child timing and separates async wall time from self time', () => {
  const bad = api('analyzeTrace')(trace.replace(mark('10.024000', 'E'), mark('10.020000', 'E')), { pid: 100 });
  assert.equal(bad.status, 'incomplete');
  assert.equal(bad.metrics.frameCount, 0);
  const async = api('analyzeTrace')(trace + '\n' + [
    mark('10.100000', 'S', 'load|1'), mark('11.100000', 'F', 'load|1')
  ].join('\n'), { pid: 100 });
  assert.ok(!async.hotspots.some(h => h.name === 'load'));
  assert.equal(async.asyncOperations[0].durationMs, 1000);
});
test('deep file tools reject links, traversal and sensitive inputs and use the common task route', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deep-test-'));
  try {
    await fs.writeFile(path.join(dir, 'fd.log'), fd(120, '06'));
    await fs.symlink(path.join(dir, 'fd.log'), path.join(dir, 'linked.log'));
    const run = await core.executeTask('deep', { projectRoot: dir, operation: 'fd', input: 'fd.log' });
    assert.equal(run.taskType, 'deep');
    assert.equal(run.evidence[0].contentHash, contentHash(fd(120, '06')));
    assert.ok(run.data.markdown.includes('socket'));
    for (const input of ['../outside.log', 'linked.log', '.env', 'credentials.json'])
      await assert.rejects(core.executeTask('deep', { projectRoot: dir, operation: 'fd', input }), /ANALYSIS_INPUT/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(core.executeTask('deep', { projectRoot: dir, operation: 'fd', input: 'fd.log', signal: controller.signal }));
    const service = new ToolchainService(dir);
    try {
      const tool = await service.prepare('deep.fd', new AbortController().signal);
      assert.equal(tool.descriptor.effect, 'read');
      assert.equal((await tool.handler({ input: 'fd.log' }, new AbortController().signal)).data.taskType, 'deep');
    } finally { await service.close(); }
    assert.equal(parseArguments(['deep', 'fd', '--input', 'fd.log']).name, 'deep fd');
    assert.throws(() => parseArguments(['deep', 'fd', '--command', 'sh']), /CLI_ARGUMENT/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('deep comparisons require file hashes and matching capture conditions before claiming comparability', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deep-comparison-'));
  try {
    const conditions = { deviceProfile: 'phone-api26', osVersion: '7.0', scenario: 'scroll-list',
      captureConfig: 'hitrace-ui-v1', durationMs: 6000, refreshRateHz: 60, buildId: 'build-a' };
    await fs.writeFile(path.join(dir, 'now.trace'), trace);
    await fs.writeFile(path.join(dir, 'before.trace'), trace);
    const args = { projectRoot: dir, operation: 'trace', input: 'now.trace', baseline: 'before.trace', pid: 100 };
    const unverified = await core.executeTask('deep', args);
    assert.equal(unverified.status, 'incomplete');
    assert.equal(unverified.data.comparison.status, 'unverified');
    const manifest = { schema: 'quallens.capture-comparison/1', mode: 'same-build',
      current: { ...conditions, inputHash: contentHash(trace) }, baseline: { ...conditions, inputHash: contentHash(trace) } };
    await fs.writeFile(path.join(dir, 'identity.json'), JSON.stringify(manifest));
    const matched = await core.executeTask('deep', { ...args, identity: 'identity.json' });
    assert.equal(matched.data.comparison.status, 'matched');
    assert.ok(matched.data.markdown.includes('采集条件'));
    const anotherRate = trace.replace('period:16666667', 'period:8333333');
    await fs.writeFile(path.join(dir, 'now.trace'), anotherRate);
    manifest.current.inputHash = contentHash(anotherRate);
    await fs.writeFile(path.join(dir, 'identity.json'), JSON.stringify(manifest));
    const contradicted = await core.executeTask('deep', { ...args, identity: 'identity.json' });
    assert.equal(contradicted.status, 'incomplete');
    assert.equal(contradicted.data.comparison.status, 'mismatch', 'observed Trace must override a contradictory capture declaration');
    await fs.writeFile(path.join(dir, 'now.trace'), trace);
    manifest.current.inputHash = contentHash(trace);
    manifest.baseline.scenario = 'cold-start';
    await fs.writeFile(path.join(dir, 'identity.json'), JSON.stringify(manifest));
    const mismatch = await core.executeTask('deep', { ...args, identity: 'identity.json' });
    assert.equal(mismatch.status, 'incomplete');
    assert.equal(mismatch.data.comparison.status, 'mismatch');
    manifest.current.inputHash = '0'.repeat(64);
    await fs.writeFile(path.join(dir, 'identity.json'), JSON.stringify(manifest));
    await assert.rejects(core.executeTask('deep', { ...args, identity: 'identity.json' }), /CAPTURE_IDENTITY/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test('real compiler maps restore the actual ETS throw site', { skip: !process.argv.includes('--live-map') }, async () => {
  const base = 'packages/QualLensDebugKit/entry/build/default';
  const generated = await fs.readFile(`${base}/cache/default/default@CompileArkTS/esmodule/debug/entry/src/main/ets/DemoSession.ts`, 'utf8');
  const original = await fs.readFile('packages/QualLensDebugKit/entry/src/main/ets/DemoSession.ets', 'utf8');
  const marker = "throw new Error('QUALLENS_DEMO_EXPECTED_JS_CRASH')";
  assert.ok(generated.includes(marker) && original.includes(marker), 'the current build must contain the real throw site');
  const line = generated.slice(0, generated.indexOf(marker)).split('\n').length;
  const column = generated.split('\n')[line - 1].indexOf('throw') + 1;
  assert.ok(line > 0 && column > 0);
  const mapping = await fs.readFile(`${base}/outputs/default/mapping/sourceMaps.map`, 'utf8');
  const keys = Object.keys(JSON.parse(mapping)).filter(key => key.endsWith('|src/main/ets/DemoSession.ts'));
  assert.equal(keys.length, 1, 'the compiler map must identify one emitted DemoSession');
  const result = api('analyzeSourceMap')(` at anonymous (${keys[0]}:${line}:${column})`, mapping);
  assert.ok(result.frames[0]?.original, result.missing.join('; '));
  assert.equal(result.frames[0].original.line, original.slice(0, original.indexOf(marker)).split('\n').length);
  assert.equal(result.frames[0].verified, false, 'compiler map check is not fault-build identity verification');
});
test('captured emulator trace parses actual frame markers', { skip: !process.argv.includes('--trace') }, async () => {
  const file = process.argv[process.argv.indexOf('--trace') + 1];
  const result = api('analyzeTrace')(await fs.readFile(file, 'utf8'), { pid: 10735 });
  assert.ok(result.frames.length > 100);
  assert.equal(result.metrics.frameCount, 295);
  assert.ok(result.metrics.periodMs > 0);
  console.log(JSON.stringify({ liveTrace: result.metrics, missing: result.missing }));
});
test('packaged CLI runs deep analysis through actual workers', { skip: !process.argv.includes('--bundle'), timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deep-host-'));
  const cli = path.resolve('build/node/quallens.mjs');
  try {
    await fs.writeFile(path.join(root, 'fd.log'), fd(120, '06'));
    const direct = spawnSync(process.execPath, [cli, 'deep', 'fd', '--project', root, '--input', 'fd.log'],
      { encoding: 'utf8', timeout: 15000 });
    assert.equal(direct.status, 2, direct.stderr + direct.stdout);
    const result = JSON.parse(direct.stdout);
    assert.equal(result.data.data.taskType, 'deep');
    assert.equal(result.data.data.status, 'incomplete');
    assert.ok(result.data.data.missing.some(item => item.includes('模块偏移')));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
