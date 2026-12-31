import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { stableHash, contentHash } from '../../contracts/src/identity.ts';
import { largeFixtureSources } from '../../../scripts/generate-large-fixture.mjs';
import { evaluateReleasePair, subjectIdentity, subjectArtifacts } from '../../../scripts/release-performance.mjs';
import * as releasePerformanceTools from '../../../scripts/release-performance.mjs';
import { entries, sdkEntries, readSuiteResult } from '../../../scripts/test-entries.mjs';
import { overallStatus, classifySourceVersion, classifyReleaseCheck, classifyPerformanceGate, classifyAcceptanceReport,
  classifyHostEvidence, assessCiReceipts, classifyIndependent, RELEASE_READINESS_SCHEMA,
  DEFAULT_TARGET_VERSION } from '../../../scripts/release-readiness.mjs';
import { qualityGate, scan } from '../../core/src/index.ts';
import { firstStudioRoot } from '../../core/src/studio.ts';
import * as guard from '../../hvigor-plugin/src/release-guard.ts';

test('进程内对照必须来自同环境、不同调试包，实测触发可见且生产重复观测为零', () => {
  const h = value => contentHash(value);
  const phase = (n) => ({ listener:n, preferencesOpen:n, preferencesRead:n, collection:n });
  const lane = (label, n) => ({ contentHash:h(label), policyIdentity:h('policy-'+label), rounds:[1,2].map(i => ({
    launchId:label+i, traceFile:label+i+'.trace', cold:phase(n), background:phase(0), resume:phase(n), event:phase(n) })) });
  const sample = {schemaVersion:'quallens.process-observation/1', deviceKind:'physical', api:20,
    deviceHash:h('device'), systemBuild:'test-build', observer:'synthetic-observer', procedureHash:h('steps'),
    positive:lane('debug',1), release:lane('off',0) };
  const facts = {contentHash:h('off'),policyIdentity:h('policy-off'),uncompressedBytes:1024};
  const files = [...sample.positive.rounds,...sample.release.rounds].map(r=>r.traceFile);
  assert.equal(guard.validProcessObservation(sample,facts,files),false,'文件名和摘要不能代替可复算事件');
  const rawFiles = new Map();
  for (const [group,subject] of [['positive','debug'],['release','release']]) for (const round of sample[group].rounds) {
    const events = [];
    for (const phaseName of ['cold','background','resume','event']) {
      events.push({ phase:phaseName, kind:'begin' });
      for (const [kind,n] of Object.entries(round[phaseName])) for (let i=0;i<n;i++) events.push({phase:phaseName,kind});
      events.push({ phase:phaseName, kind:'end' });
    }
    rawFiles.set(round.traceFile,{schemaVersion:'quallens.process-trace/1',api:sample.api,deviceKind:'physical',
      deviceHash:sample.deviceHash,systemBuild:sample.systemBuild,observer:sample.observer,procedureHash:sample.procedureHash,
      subject,kitEnabled:subject==='debug',contentHash:sample[group].contentHash,policyIdentity:sample[group].policyIdentity,
      launchId:round.launchId,events});
  }
  assert.equal(guard.validProcessObservation(sample,facts,rawFiles),true);
  for (const alter of [
    v=>{v.events.splice(1,0,{phase:'cold',kind:'listener'});},v=>{v.launchId='other';},v=>{v.deviceHash=h('other');},
    v=>{v.contentHash=h('other');},v=>{v.events.pop();},v=>{v.events[0].kind='end';},v=>{v.kitEnabled=true;},
    v=>{v.subject='debug';},v=>{v.events=[];},v=>{v.events[1].phase='resume';}
  ]) {
    const broken=structuredClone(rawFiles);alter(broken.get('off1.trace'));
    assert.equal(guard.validProcessObservation(sample,facts,broken),false);
  }
  for (const mutate of [
    s=>s.positive.rounds.forEach(r => { for (const p of ['cold','background','resume','event']) r[p].listener=0; }),
    s=>{s.release.rounds[1].resume.preferencesRead=1;}, s=>{delete s.release.rounds[0].event;},
    s=>{s.positive.contentHash=s.release.contentHash;},s=>{s.release.policyIdentity=h('old');},
    s=>{s.deviceKind='emulator';},s=>{s.release.rounds[1].launchId=s.release.rounds[0].launchId;},
    s=>{s.release.rounds[1].traceFile='unbound.trace';}
  ]) { const broken=structuredClone(sample); mutate(broken); assert.equal(guard.validProcessObservation(broken,facts,rawFiles),false); }
});

test('生产凭据按内容及策略独立寻址，并兼容旧版单策略归档',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ql-policy-'));
  try {
    const content=contentHash('identical hap'), a=contentHash('off'), b=contentHash('auto');
    const facts=policyIdentity=>({contentHash:content,policyIdentity,uncompressedBytes:0});
    const read=async k=>(await guard.readPolicyEvidence(dir,facts(k)))?.value.label;
    const file=(name,k,label)=>fs.writeFile(path.join(dir,name+'.json'),JSON.stringify({contentHash:content,policyIdentity:k,label}));
    await file(content,a,'old off'); assert.equal(await read(a),'old off'); assert.equal(await read(b),undefined);
    await file(guard.policyEvidenceName(facts(a)).slice(0,-5),a,'new off');
    await file(guard.policyEvidenceName(facts(b)).slice(0,-5),b,'new auto');
    assert.deepEqual([await read(a),await read(b)],['new off','new auto']);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('M2 显式宿主包拒绝相对路径和冲突选包，不进入宿主启动', () => {
  const invoke = args => spawnSync(process.execPath,
    ['packages/QualLensDebugKit/validation/host-tools.mjs', '--live-host', ...args],
    {encoding: 'utf8', timeout: 10_000});
  const relative = invoke(['--startup-perf=release', '--plugin-zip=relative.zip']);
  assert.notEqual(relative.status, 0);
  assert.match(relative.stderr, /HOST_PLUGIN_ABSOLUTE/);
  const conflict = invoke(['--startup-perf=release', '--plugin-zip=/missing.zip']);
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /HOST_PLUGIN_SELECTION_CONFLICT/);
});

test('M2 压力采集冻结源码必须是完整 Git 根且不能与外部 bundle 混用', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {benchmarkScanPressure} from ${JSON.stringify(path.resolve('scripts/benchmark-scan-pressure.mjs'))};
    await assert.rejects(benchmarkScanPressure(['--source=/missing']), /BENCHMARK_SOURCE_ROOT/);
    await assert.rejects(benchmarkScanPressure(['--source=' + process.cwd(), '--bundle', '/missing.mjs']),
      /BENCHMARK_SOURCE_BUNDLE_CONFLICT/);
  `], {encoding: 'utf8', timeout: 10_000});
  assert.equal(run.status, 0, run.stderr);
});

test('M2 Node prepare 保存真实测量 bundle 和源码摘要，不产生计分样本', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-node-prepare-'));
  try {
    const output = path.join(dir, 'prepared.json');
    const run = spawnSync(process.execPath, ['scripts/benchmark-release-node.mjs', '--prepare',
      process.cwd(), '/unused-sdk', output], {encoding: 'utf8', timeout: 30_000});
    assert.equal(run.status, 0, run.stderr);
    const prepared = JSON.parse(await fs.readFile(output, 'utf8'));
    assert.equal(prepared.schemaVersion, 'quallens.release-node-preparation/1');
    assert.equal(Object.hasOwn(prepared, 'reports'), false);
    assert.equal(prepared.bundleSha256, createHash('sha256').update(await fs.readFile(output + '.bundle.mjs')).digest('hex'));
    assert.match(prepared.sourceProductSha256, /^[a-f0-9]{64}$/);
  } finally { await fs.rm(dir, {recursive: true, force: true}); }
});

test('M2 Agent 分段诊断不能绑定为正式发行样本', () => {
  const run = spawnSync(process.execPath, ['scripts/benchmark-release-node.mjs', '--agent-diagnostics',
    process.cwd(), '/unused-sdk', '/unused-output', '/unused-manifest', 'candidate'], {encoding: 'utf8'});
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /NODE_DIAGNOSTICS_NOT_COMPARABLE/);
});

test('REL-04 完整作业缺 SDK、API 不匹配或缺 ETS 解析器时在安装依赖前失败', async () => {
  const source = path.resolve('scripts/ci-verify.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ci-required-sdk-'));
  try {
    const scripts = path.join(dir, 'scripts'), sdk = path.join(dir, 'sdk');
    const ets = path.join(sdk, 'default/openharmony/ets');
    await fs.mkdir(scripts);
    await fs.mkdir(ets, {recursive: true});
    await fs.copyFile(source, path.join(scripts, 'ci-verify.mjs'));
    await fs.copyFile('scripts/test-entries.mjs', path.join(scripts, 'test-entries.mjs'));
    await fs.writeFile(path.join(scripts, 'acceptance-status.mjs'),
      "import {createHash} from 'node:crypto'; export const productIdentity = null, sha256 = value => createHash('sha256').update(value).digest('hex');");
    for (const [location, api, code] of [[undefined, undefined, 'CI_SDK_REQUIRED'], [sdk, '25', 'CI_SDK_API26_REQUIRED'],
      [sdk, '26', 'CI_SDK_PARSER_REQUIRED']]) {
      if (api) await fs.writeFile(path.join(ets, 'oh-uni-package.json'), JSON.stringify({apiVersion: api}));
      const env = {...process.env, PATH: dir};
      delete env.DEVECO_SDK_HOME;
      if (location) env.DEVECO_SDK_HOME = location;
      const run = spawnSync(process.execPath, [path.join(scripts, 'ci-verify.mjs'), '--require-sdk'],
        {env, cwd: dir, encoding: 'utf8'});
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, new RegExp(code));
      assert.doesNotMatch(run.stdout + run.stderr, /CI_FAILED:install|using portable/);
    }
  } finally { await fs.rm(dir, {recursive: true, force: true}); }
});

test('REL-04 总数正确但入口被替换、重复或错跳不能签发，同步登记条件性测试', () => {
  const report = entries.map(name => sdkEntries.has(name) ? `SKIP  ${name}  0ms  requires actual ETS parser / SDK`
    : `PASS  ${name}  1ms`).join('\n');
  const conditional = '>>> model-stream.mjs\nok 20 - live model # SKIP no local authorization\n\n';
  const result = readSuiteResult(conditional + report, 'portable');
  assert.equal(result.passed, entries.length - sdkEntries.size);
  assert.deepEqual(result.skippedSuiteNames, entries.filter(name => sdkEntries.has(name)));
  assert.deepEqual(result.skippedSubtests, [{suite: 'model-stream.mjs', name: 'live model', reason: 'no local authorization'}]);
  assert.throws(() => readSuiteResult(report.replace('PASS  bridge.mjs', 'PASS  replaced.mjs'), 'portable'), /CI_SUITE_RESULT/);
  assert.throws(() => readSuiteResult(report.replace('PASS  bridge.mjs', 'PASS  panel.mjs'), 'portable'), /CI_SUITE_RESULT/);
  assert.throws(() => readSuiteResult(report.replace('PASS  bridge.mjs', 'SKIP  bridge.mjs')
    .replace(/SKIP  appgallery.mjs  .*$/m, 'PASS  appgallery.mjs  1ms'), 'portable'), /CI_SUITE_RESULT/);
  assert.throws(() => readSuiteResult(report, 'sdk'), /CI_SUITE_RESULT/);
});

test('REL-01 拒绝旧 passed 报告和不完整的候选清单', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-release-perf-'));
  try {
    const file = path.join(dir, 'release.json');
    for (const report of [{status: 'passed'}, {schemaVersion: 'quallens.release-performance/1', reports: {}}]) {
      await fs.writeFile(file, JSON.stringify(report));
      const result = spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--release', file], { encoding: 'utf8' });
      assert.equal(result.status, 2);
      assert.match(result.stderr, /REL01_/, result.stderr);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('两小时宿主门禁不信任旧通过标记，且从同一进程的原始样本重算', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-host-soak-gate-'));
  const file = path.join(dir, 'soak.json');
  const h = c => c.repeat(64);
  const identity = h('8');
  const sample = (elapsedMs, rssBytes = 600_000_000, heapUsedBytes = 200_000_000) =>
    ({ elapsedMs, hostToken: identity, rssBytes, treeRssBytes: rssBytes + 1, threads: 55,
      pluginThreads: ['QualLens-background'], descendants: [{ pid: 55, token: h('6') }],
      pluginDescendants: [{ pid: 55, token: h('6') }], heapUsedBytes });
  const checkpoint = (at, rss, heap) => ({
    idleFromMs: at - 60_000, gcAtMs: at, samples: [0, 5_000, 10_000].map(i => sample(at + i, rss, heap))
  });
  const good = { schemaVersion: 'quallens.host-soak/2', status: 'passed', requestedMs: 7_200_000,
    workload: 'workbench', host: { token: identity, build: '261.1', pid: 42 },
    conditions: { pluginSha256: h('1'), fixtureSha256: h('2'), sdkSha256: h('3'), machineSha256: h('4'), validationSha256: h('5') },
    checkpoints: { baseline: checkpoint(60_000, 600_000_000, 200_000_000),
      hour1: checkpoint(3_660_000, 690_000_000, 225_000_000), hour2: checkpoint(7_260_000, 650_000_000, 220_000_000) },
    samples: Array.from({length: 241}, (_, i) => sample(70_000 + i * 30_000)),
    rounds: Array.from({length: 60}, (_, i) => ({ round: i + 1, startedMs: 80_000 + i * 120_000,
      finishedMs: 85_000 + i * 120_000, status: 'passed' })),
    disposal: { hostToken: identity, projectClosed: true, pluginThreads: [], survivingDescendants: [], elapsedMs: 7_290_000 },
    cleanup: { hostToken: identity, hostExited: true, remaining: 0, sameInputs: true, status: 'passed' } };
  const run = async (data, ...options) => {
    await fs.writeFile(file, JSON.stringify(data));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', ...options, file], { encoding: 'utf8' });
  };
  try {
    assert.equal((await run({ schemaVersion: 'quallens.host-soak/1', status: 'passed', acceptance: true }, '--require-complete')).status, 2);
    assert.equal((await run(good, '--host-soak')).status, 0);
    const modify = fn => { const value = structuredClone(good); fn(value); return value; };
    assert.equal((await run(modify(r => { delete r.cleanup; }), '--host-soak')).status, 2);
    assert.equal((await run(modify(r => { r.cleanup.sameInputs = false; }), '--host-soak')).status, 2);
    assert.equal((await run(modify(r => { r.checkpoints.baseline.samples.forEach(s => { s.pluginDescendants = []; }); }), '--host-soak')).status, 2);
    assert.equal((await run(modify(r => { r.checkpoints.hour2.samples[0].hostToken = h('9'); }), '--host-soak')).status, 2);
    assert.equal((await run(modify(r => { r.samples.splice(20, 12); }), '--host-soak')).status, 2);
    assert.equal((await run(modify(r => { r.checkpoints.hour1.samples.forEach(s => { s.rssBytes = 720_000_001; s.treeRssBytes = 720_000_001; }); }), '--host-soak')).status, 1);
    assert.equal((await run(modify(r => { r.checkpoints.hour2.samples.forEach(s => { s.heapUsedBytes = 230_000_000; }); }), '--host-soak')).status, 1);
    assert.equal((await run(modify(r => { r.disposal.pluginThreads.push('QualLens-stdio'); }), '--host-soak')).status, 1);
    assert.equal((await run(modify(r => { r.disposal.survivingDescendants.push({ pid: 99, token: h('a') }); }), '--host-soak')).status, 1);

    const ref = async (name, data) => {
      const raw = JSON.stringify(data);
      await fs.writeFile(path.join(dir, name), raw);
      return {path: name, sha256: createHash('sha256').update(raw).digest('hex')};
    };
    const sides = ['baseline', 'candidate'];
    const release = {schemaVersion: 'quallens.release-performance/1', hostBuild: good.host.build,
      machineSha256: h('4'), sdkSha256: h('3'), reports: {}};
    const subjects = {};
    const conditions = {...good.conditions, hostBuild: release.hostBuild};
    for (const [i, side] of sides.entries()) {
      const artifacts = {};
      for (const id of subjectArtifacts) artifacts[id] = await ref(side + id, [side, id]);
      release[side] = {version: i ? '0.8.0' : '0.7.1', sourceSha256: h(i ? 'b' : 'a'), artifacts};
      subjects[side] = subjectIdentity(release[side]);
    }
    const record = async (metric, files) => {
      release.reports[metric] = await ref(metric + '-receipt.json', {
        schemaVersion: 'quallens.release-performance-receipt/1', metric,
        machineSha256: release.machineSha256, sdkSha256: release.sdkSha256,
        baselineSubjectSha256: subjects.baseline, candidateSubjectSha256: subjects.candidate, ...files});
    };
    const coverage = scopeCount => ({status: 'completed', scopeCount, missingCount: 0, errorCount: 0, findingLimitReached: false});
    const data = {
      singleCold: {...coverage(1), ms: 5, cacheEnabled: false}, singleWarm: {...coverage(1), ms: 4, hits: 1, misses: 0},
      incremental: {...coverage(5000), ms: 8, hits: 4999, misses: 1}, fullCoverage: {...coverage(5000), cacheEnabled: false},
      snapshot: {...coverage(1), ms: 15, bytes: 2 ** 21},
      sourceLimits: {discoveryAtBytes: 2 ** 20, discoveryOverBytes: 2 ** 20 + 1, discoveryGap: true,
        agentAtBytes: 2 ** 19, agentOverBytes: 2 ** 19 + 1, agentError: 'SOURCE_SIZE'},
      agent: {localMs: 20, dispatchMs: 10, toolCalls: 1, resultMatched: true, offline: true},
      hvigor: {taskMs: 8, ms: 2, inputCollectionMs: 5, parserCalls: 0, reportReused: true}
    };
    const rawNode = async (side, slow = false) => ref(side + (slow ? '-slow' : '') + '-node.json', {
      schemaVersion: 'quallens.release-node-collection/1', sourceProductSha256: release[side].sourceSha256,
      bundleSha256: release[side].artifacts.nodeBenchmark.sha256, subjectSha256: subjects[side],
      reports: Object.fromEntries(Object.entries(data).map(([metric, row]) => [metric, {
        schemaVersion: 'quallens.release-performance-run/1', metric, subjectSha256: subjects[side],
        resultSha256: h('d'), conditions, warmup: 1,
        samples: Array.from({length: 30}, (_, i) => ({round: i + 1, ...row,
          ...(side === 'baseline' && metric === 'hvigor' ? {taskMs: 30, ms: null, inputCollectionMs: null, parserCalls: 2} : {}),
          ...(slow && metric === 'singleCold' ? {ms: 301} : {})}))}]))});
    const baselineNode = await rawNode('baseline');
    for (const metric of Object.keys(data)) await record(metric, {baseline: baselineNode, candidate: await rawNode('candidate')});
    const pair = {};
    for (const side of sides) pair[side] = await ref(side + '-host-report.json', {
      schemaVersion: 'quallens.host-report-performance/1', projectFixtureSha256: h('2'),
      conditions: {...conditions, pluginSha256: release[side].artifacts.plugin.sha256}, warmup: 1,
      samples: Array.from({length: 30}, (_, i) => ({round: i + 1, reportBytes: 5 * 2 ** 20, edtPulses: 20,
        cancelled: true, lateResults: 0, realHost: true, realBridge: true, firstProjectionMs: 50, maxEdtPulseGapMs: 20, cancelMs: 2}))});
    await record('hostReport', pair);
    for (const side of sides) pair[side] = await ref(side + '-soak.json',
      modify(r => { r.conditions.pluginSha256 = release[side].artifacts.plugin.sha256; }));
    await record('host-soak', pair);
    const native = {
      startup: ['quallens.startup-performance/1', side => ({conditions, pluginSha256: release[side].artifacts.plugin.sha256,
        samples: Array.from({length: 30}, () => ({attachedPages: 1, firstScreenNs: 5_000_000, bridgeColdNs: 10_000_000, bridgeWarmNs: 5_000_000}))})],
      knowledge: ['quallens.knowledge-performance/1', side => ({packSha256: release[side].artifacts.knowledge.sha256,
        samples: Array.from({length: 5}, (_, i) => ({process: i + 1, coldLoadMs: 50, mixedMs: [1, 1, 1, 1, 1, 1], rssDeltaBytes: 5, resultHash: h('d')}))})],
      'scan-pressure': ['quallens.scan-pressure-performance/1', side => ({bundleSha256: release[side].artifacts.core.sha256,
        releaseConditions: conditions, sourceProductSha256: release[side].sourceSha256, exclusiveFixture: true,
        mode: 'production', warmup: 1, fileCount: 5000, conditions: {...conditions, inputSha256: h('e')},
        reportSha256: h('d'), idleRssBytes: 10, coverage: {status: 'incomplete', findingLimitReached: true, scopeCount: 5000},
        samples: Array.from({length: 30}, () => ({elapsedMs: 500, peakRssBytes: 100_000_000}))})]
    };
    for (const [metric, [schemaVersion, getSide]] of Object.entries(native)) {
      const report = await ref(metric + '-native.json', {schemaVersion, releaseConditions: conditions, machineSha256: h('4'),
        workloadSha256: h('e'), loaderSha256: h('d'), baseline: getSide('baseline'), candidate: getSide('candidate')});
      await record(metric, {report});
    }
    await fs.writeFile(file, JSON.stringify(release));
    assert.equal(typeof releasePerformanceTools.assembleReleaseReceipt, 'function', '缺少本地收据装配入口');
    const assembleReleaseReceipt = releasePerformanceTools.assembleReleaseReceipt;
    const assembled = path.join(dir, 'assembled-single.json');
    assert.equal(assembleReleaseReceipt(file, 'singleCold',
      [path.join(dir, baselineNode.path), path.join(dir, release.reports.singleCold.path)].slice(0, 1), assembled), 2);
    assert.equal(await fs.stat(assembled).then(() => true, () => false), false);
    const candidateNode = await rawNode('candidate');
    assert.equal(assembleReleaseReceipt(file, 'singleCold',
      [path.join(dir, baselineNode.path), path.join(dir, candidateNode.path)], assembled), 0);
    assert.equal(JSON.parse(await fs.readFile(assembled, 'utf8')).candidateSubjectSha256, subjects.candidate);
    const full = await run(release, '--release');
    assert.equal(full.status, 0, full.stderr);
    const slowNode = await rawNode('candidate', true);
    const forward = { ...release, order: 'forward', physicalOrder: ['baseline', 'candidate'] };
    const reverse = { ...release, reports: { ...release.reports }, order: 'reverse', physicalOrder: ['candidate', 'baseline'] };
    const normal = reverse.reports.singleCold;
    const slowReceipt = JSON.parse(await fs.readFile(path.join(dir, normal.path), 'utf8'));
    reverse.reports.singleCold = await ref('reverse-single-cold.json', { ...slowReceipt, candidate: slowNode });
    const paired = async second => run({ ...forward, companionOrder: await ref('reverse-order.json', second) }, '--release');
    const split = await paired(reverse);
    assert.equal(split.status, 1, '正序达标、反序超预算时，主清单必须返回性能失败');
    assert.match(split.stdout, /REL01_ORDER_RESULT: forward 0/);
    assert.match(split.stdout, /REL01_ORDER_RESULT: reverse 1/);
    reverse.reports.singleCold = normal;
    assert.equal((await paired(reverse)).status, 0);
    assert.equal((await paired({ ...reverse, physicalOrder: forward.physicalOrder })).status, 2);
    assert.equal((await paired({ ...reverse, machineSha256: h('e') })).status, 2);
    assert.equal((await paired({ ...reverse, baseline: reverse.candidate })).status, 2);
    assert.equal((await paired({ ...reverse, reports: {} })).status, 2);
    const strict = (...args) => spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--release', file,
      '--require-both-orders', ...args], { encoding: 'utf8' });
    await fs.writeFile(file, JSON.stringify(forward));
    assert.equal(strict().status, 2, '候选准备必须收到两种物理采集顺序');
    const companionOrder = await ref('reverse-order.json', reverse);
    await fs.writeFile(file, JSON.stringify({ ...forward, companionOrder }));
    assert.equal(strict().status, 0);
    await fs.writeFile(file, JSON.stringify({ ...forward, companionOrder: companionOrder.path }));
    assert.equal(strict().status, 2, '仅记录旧路径不能证明本候选反序原件身份');
    await record('singleCold', {baseline: baselineNode, candidate: slowNode});
    // 同一收集文件被其它收据引用；保留原件以免把预算失败变成摘要失配。
    for (const metric of Object.keys(data).filter(key => key !== 'singleCold'))
      await record(metric, {baseline: baselineNode, candidate: slowNode});
    assert.equal((await run(release, '--release')).status, 1);
    delete release.reports.fullCoverage;
    assert.equal((await run(release, '--release')).status, 2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('REL-01 分别核对宿主投影、EDT 和取消峰值的预算及真实结果', () => {
  const h = char => char.repeat(64);
  const conditions = {machineSha256: h('1'), sdkSha256: h('2'), fixtureSha256: h('3'), validationSha256: h('4')};
  const run = (char, maxEdtPulseGapMs, overrides = {}) => ({
    schemaVersion: 'quallens.release-performance-run/1', metric: 'hostReport', warmup: 1,
    resultSha256: h('a'), subjectSha256: h(char), conditions: {...conditions},
    samples: Array.from({length: 30}, (_, i) => ({round: i + 1, reportBytes: 5 * 2 ** 20, edtPulses: 3,
      cancelled: true, lateResults: 0, realHost: true, realBridge: true, firstProjectionMs: 50, cancelMs: 1,
      maxEdtPulseGapMs: i === 29 ? maxEdtPulseGapMs : 20, ...overrides}))
  });
  const baseline = run('b', 30);
  const compare = (gap, overrides) => evaluateReleasePair('hostReport', baseline, run('c', gap, overrides));
  assert.equal(compare(100).code, 0, 'EDT 不再受基线 30 ms × 110% 限制');
  assert.equal(compare(100.001).code, 1, '超过 100 ms 即失败');
  const higherBaseline = evaluateReleasePair('hostReport', run('b', 120), run('c', 100.001));
  assert.equal(higherBaseline.code, 1, '较慢基线不能放宽固定上限');
  assert.equal(compare(99, {cancelMs: 4}).code, 0, '1 ms 的基线允许 3 ms 的排队波动');
  for (const [key, value] of [['firstProjectionMs', 56], ['cancelMs', 4.001]]) {
    const result = compare(99, {[key]: value});
    assert.equal(result.code, 1);
    assert.deepEqual(result.results.filter(row => !row.pass).map(row => row.key), [key]);
  }
  assert.equal(evaluateReleasePair('hostReport', run('b', 30, {cancelMs: 295}),
    run('c', 30, {cancelMs: 300.001})).code, 1);
  assert.equal(compare(90, {lateResults: 1}).correct, false);
});

test('REL-01 仅将离线 Agent 本地耗时峰值按固定 30 ms 判定', () => {
  const h = char => char.repeat(64);
  const conditions = {machineSha256: h('1'), sdkSha256: h('2'), fixtureSha256: h('3'), validationSha256: h('4')};
  const run = (char, peak, overrides = {}) => ({
    schemaVersion: 'quallens.release-performance-run/1', metric: 'agent', warmup: 1,
    resultSha256: h('a'), subjectSha256: h(char), conditions: {...conditions},
    samples: Array.from({length: 30}, (_, i) => ({round: i + 1, localMs: i === 29 ? peak : 10,
      dispatchMs: 2, toolCalls: 1, resultMatched: true, offline: true, ...overrides}))
  });
  const baseline = run('b', 12);
  const compare = (peak, overrides) => evaluateReleasePair('agent', baseline, run('c', peak, overrides));
  assert.equal(compare(30).code, 0, '本地峰值不再受基线 12 ms × 110% 限制');
  const above = evaluateReleasePair('agent', run('b', 40), run('c', 30.001));
  assert.equal(above.code, 1);
  assert.deepEqual(above.results.filter(row => !row.pass).map(row => row.key), ['localMs']);
  const slowDispatch = compare(30, {dispatchMs: 2.201});
  assert.equal(slowDispatch.code, 1);
  assert.deepEqual(slowDispatch.results.filter(row => !row.pass).map(row => row.key), ['dispatchMs']);
  assert.equal(compare(30, {resultMatched: false}).correct, false);
});

test('REL-01 使用同一 Hvigor 任务边界，但只有候选必须完全跳过解析', () => {
  const h = char => char.repeat(64);
  const run = (char, row) => ({
    schemaVersion: 'quallens.release-performance-run/1', metric: 'hvigor', warmup: 1,
    resultSha256: h('a'), subjectSha256: h(char),
    conditions: {machineSha256: h('1'), sdkSha256: h('2'), fixtureSha256: h('3'), validationSha256: h('4')},
    samples: Array.from({length: 30}, (_, i) => ({round: i + 1, ...row}))
  });
  const baseline = run('b', {taskMs: 30, ms: null, inputCollectionMs: null, parserCalls: 2, reportReused: true});
  const candidate = run('c', {taskMs: 10, ms: 2, inputCollectionMs: 7, parserCalls: 0, reportReused: true});
  assert.equal(evaluateReleasePair('hvigor', baseline, candidate)?.code, 0);
  const fastBaseline = structuredClone(baseline);
  for (const row of fastBaseline.samples) row.taskMs = 8;
  assert.equal(evaluateReleasePair('hvigor', fastBaseline, candidate)?.code, 0, '热复用容差包含 2 ms 边界');
  candidate.samples[0].taskMs = 10.001;
  assert.equal(evaluateReleasePair('hvigor', fastBaseline, candidate)?.code, 1);
  candidate.samples[0].taskMs = 10;
  candidate.samples[0].parserCalls = 1;
  assert.equal(evaluateReleasePair('hvigor', baseline, candidate)?.code, 1);
  candidate.samples[0].taskMs = null;
  assert.equal(evaluateReleasePair('hvigor', baseline, candidate), null);
});

test('REL-01 区分缺测、身份失配、覆盖截断和预算超限', () => {
  const h = char => char.repeat(64);
  const conditions = {machineSha256: h('1'), sdkSha256: h('2'), fixtureSha256: h('3'), validationSha256: h('4')};
  const pair = (char, ms = 10) => ({schemaVersion: 'quallens.release-performance-run/1', metric: 'incremental',
    warmup: 1, resultSha256: h('5'), subjectSha256: h(char), conditions: {...conditions},
    samples: Array.from({length: 30}, (_, i) => ({round: i + 1, ms, status: 'completed', scopeCount: 5000,
      missingCount: 0, errorCount: 0, findingLimitReached: false, hits: 4999, misses: 1}))});
  const before = pair('6'), after = pair('7');
  assert.equal(evaluateReleasePair('incremental', before, after).code, 0);
  assert.equal(evaluateReleasePair('incremental', before, pair('7', 11.1)).code, 1);
  after.samples[0].findingLimitReached = true;
  assert.equal(evaluateReleasePair('incremental', before, after).code, 1);
  delete after.samples[0].hits;
  assert.equal(evaluateReleasePair('incremental', before, after), null);
  const different = pair('7');
  different.conditions.sdkSha256 = h('8');
  assert.equal(evaluateReleasePair('incremental', before, different), null);
});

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

test('宿主启动预算同时核对样本、身份、绝对预算和同条件基线', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-startup-gate-'));
  const report = path.join(root, 'startup.json');
  const run = (packageId, factor = 1) => ({
    pluginSha256: packageId.repeat(64),
    conditions: { hostBuild: '261.1', fixtureSha256: 'a'.repeat(64), sdkSha256: 'b'.repeat(64),
      machineSha256: 'c'.repeat(64), validationSha256: 'd'.repeat(64) },
    samples: Array.from({ length: 30 }, () => ({ firstScreenNs: 320_000_000 * factor, attachedPages: 24,
      bridgeColdNs: 450_000_000 * factor, bridgeWarmNs: 270_000_000 * factor }))
  });
  const evaluate = async (baseline, candidate) => {
    await fs.writeFile(report, JSON.stringify({ schemaVersion: 'quallens.startup-performance/1', baseline, candidate }));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--startup', report], { encoding: 'utf8' });
  };
  try {
    assert.equal((await evaluate(run('1'), run('2'))).status, 0);
    const baseline = run('1');
    const candidate = run('2');
    for (const item of baseline.samples) Object.assign(item, {firstScreenNs: 50e6, bridgeColdNs: 250e6, bridgeWarmNs: 160e6});
    for (const [i, item] of candidate.samples.entries()) {
      Object.assign(item, {firstScreenNs: 66e6, bridgeColdNs: 400e6, bridgeWarmNs: i >= 28 ? 235e6 : 160e6});
    }
    assert.equal((await evaluate(baseline, candidate)).status, 0, '各指标的毫秒容差均包含上边界');
    for (const field of ['firstScreenNs', 'bridgeColdNs', 'bridgeWarmNs']) {
      const beyond = structuredClone(candidate);
      for (const item of beyond.samples) item[field] += 1;
      assert.equal((await evaluate(baseline, beyond)).status, 1, field + ' 超出一纳秒');
    }
    for (const item of candidate.samples) item.bridgeWarmNs = 177e6;
    assert.match((await evaluate(baseline, candidate)).stderr, /FAILED: bridge-warm-p50/);
    const regressed = await evaluate(run('1'), run('2', 1.25));
    assert.equal(regressed.status, 1, '低于绝对预算也不能超过相对预算及其容差');
    assert.match(regressed.stderr, /baseline/);
    assert.equal((await evaluate(run('1', 2), run('2', 2))).status, 1, '相对预算通过不能掩盖绝对超标');
    const missing = run('2'); missing.samples.pop();
    assert.equal((await evaluate(run('1'), missing)).status, 2, '29 个样本不能报通过');
    const otherSdk = run('2'); otherSdk.conditions.sdkSha256 = 'e'.repeat(64);
    assert.equal((await evaluate(run('1'), otherSdk)).status, 2, '不同 SDK 不能进行相对验收');
    assert.equal((await evaluate(run('1'), run('1'))).status, 2, '重复使用同一个包不能构成 A/B');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('压力扫描单列预期覆盖截断，拒绝诊断、异机和结果漂移样本', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-scan-gate-'));
  const file = path.join(root, 'pressure.json');
  const hash = digit => digit.repeat(64);
  const run = (bundleSha256, peakRssBytes = 260_000_000) => ({
    bundleSha256, mode: 'production', warmup: 1, fileCount: 5000,
    conditions: { fixtureSha256: hash('a'), sdkSha256: hash('b'), machineSha256: hash('c'),
      validationSha256: hash('d'), inputSha256: hash('e') },
    coverage: { status: 'incomplete', findingLimitReached: true, scopeCount: 5000 },
    reportSha256: hash('8'), idleRssBytes: 245_000_000,
    samples: Array.from({ length: 30 }, () => ({ elapsedMs: 850, peakRssBytes }))
  });
  const evaluate = async (change, baselineRss = 676_000_000) => {
    const baseline = run(hash('1'), baselineRss), candidate = run(hash('2'));
    change?.(candidate);
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 'quallens.scan-pressure-performance/1', baseline, candidate }));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--scan-pressure', file], { encoding: 'utf8' });
  };
  try {
    const passed = await evaluate();
    assert.equal(passed.status, 0);
    assert.match(passed.stdout, /coverage.*incomplete/);
    assert.equal((await evaluate(run => run.samples.pop())).status, 2);
    assert.equal((await evaluate(run => { run.mode = 'diagnostic'; })).status, 2);
    assert.equal((await evaluate(run => { run.conditions.sdkSha256 = hash('7'); })).status, 2);
    assert.equal((await evaluate(run => { run.reportSha256 = hash('7'); })).status, 1);
    assert.equal((await evaluate(run => { run.coverage.findingLimitReached = false; })).status, 1);
    const atRelativeLimit = await evaluate(run => { run.samples[29].peakRssBytes = 352_000_000; }, 320_000_000);
    assert.equal(atRelativeLimit.status, 0, '超过参考线但恰好达到同条件基线 110% 时应通过');
    assert.match(atRelativeLimit.stdout, /scan-peak-rss: 352\.00 MB; reference=350.*limit=352\.00 MB/);
    assert.equal((await evaluate(run => { run.samples[29].peakRssBytes = 352_000_001; }, 320_000_000)).status, 1,
      '比相对上限多一字节也应失败，不能以显示精度取整');
    assert.equal((await evaluate(run => { run.samples[29].peakRssBytes = 340_000_000; }, 300_000_000)).status, 1,
      '低于 350 MB 参考线仍不能超过基线 110%');
    assert.equal((await evaluate(run => { for (const s of run.samples) s.elapsedMs = 950; })).status, 1,
      '低于绝对预算仍需满足同条件基线 110%');
    // 0.8.0：规则版本与平台补丁进入内部 SDK 哈希后，以请求身份、SDK 文件指纹与结果语义保持同条件对照。
    const semantic = (digit, patch = () => {}) => run => {
      run.requestSha256 = hash('f'); run.sdkFilesSha256 = hash('e'); run.resultSha256 = hash('d');
      run.conditions.sdkSha256 = hash(digit); run.conditions.inputSha256 = hash(digit); run.reportSha256 = hash(digit);
      patch(run);
    };
    const evaluateSemantic = async (patchBaseline, patchCandidate) => {
      const baseline = run(hash('1'), 676_000_000), candidate = run(hash('2'));
      semantic('3')(baseline); semantic('4')(candidate);
      patchBaseline?.(baseline); patchCandidate?.(candidate);
      await fs.writeFile(file, JSON.stringify({ schemaVersion: 'quallens.scan-pressure-performance/1', baseline, candidate }));
      return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--scan-pressure', file], { encoding: 'utf8' });
    };
    assert.equal((await evaluateSemantic()).status, 0, '内部 SDK 哈希不同但声明文件指纹和结果语义一致时仍可比较');
    assert.equal((await evaluateSemantic(undefined, r => { r.resultSha256 = hash('7'); })).status, 1, '实际结果漂移仍拒绝');
    assert.equal((await evaluateSemantic(undefined, r => { r.sdkFilesSha256 = hash('7'); })).status, 2, 'SDK 声明文件变化仍缺证');
    assert.equal((await evaluateSemantic(undefined, r => { delete r.requestSha256; })).status, 2, '新旧身份字段不能混用');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('压力报告只接受源码证实的整句分号迁移，候选和基线的其他字段仍须逐字相同', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-plan-gate-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const files = [...largeFixtureSources(5000)].map(({name, text}) => ({file: 'entry/src/main/ets/perf/' + name, text}));
  const expr = 'this.count = this.count', fix = ({file, text}) => {
    const start = text.indexOf(expr + ';'), end = start + expr.length;
    return {ruleId: 'ARKUI-STATE-SELF-ASSIGN', file, range: {start, end}, fixCapability: 'safe-local',
      fixPlan: {file, contentHash: contentHash(text), revision: 'performance-fixture',
        edits: [{start, end, expectedText: expr, newText: ''}]}};
  };
  const original = {scope: files.map(f => f.file), status: 'incomplete', errors: [],
    missing: ['风险数量达到 2000 上限，结果未全量输出'], dimensions: [], excluded: [], findings: [
      ...files.filter(f => f.text.includes(expr + ';')).slice(0, 2).map(fix),
      ...Array.from({length: 1998}, (_, id) => ({id, ruleId: 'OTHER'}))]};
  const corrected = structuredClone(original);
  for (const f of corrected.findings.slice(0, 2)) {const e = f.fixPlan.edits[0]; e.end++; e.expectedText += ';';}
  const digest = stableHash('control');
  const sample = {mode: 'production', warmup: 1, fileCount: 5000, conditions: {
    fixtureSha256: stableHash(files.map(f => [f.file, contentHash(f.text)])), sdkSha256: digest,
    validationSha256: digest, machineSha256: digest, inputSha256: digest},
    requestSha256: digest, sdkFilesSha256: digest, reportSha256: digest, idleRssBytes: 10,
    coverage: {status: 'incomplete', scopeCount: 5000, findingLimitReached: true},
    samples: Array.from({length: 30}, () => ({elapsedMs: 500, peakRssBytes: 250_000_000}))};
  const check = async (change, setup) => {
    const actual = structuredClone(corrected); change?.(actual);
    const row = {schemaVersion: 'quallens.scan-pressure-performance/1',
      baseline: {...structuredClone(sample), bundleSha256: stableHash('A'), resultSha256: stableHash(original)},
      candidate: {...structuredClone(sample), bundleSha256: stableHash('B'), resultSha256: stableHash(actual)},
      statementPlanProof: {schema: 'quallens.pressure-statement-plan/1',
        gzip: gzipSync(JSON.stringify(actual)).toString('base64')}};
    setup?.(row);
    const p = path.join(dir, 'sample.json'); await fs.writeFile(p, JSON.stringify(row));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--scan-pressure', p], {encoding: 'utf8'});
  };
  const ok = await check(); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /整句分号.*2 条/);
  const anchoredLegacy = structuredClone(original);
  for (const row of anchoredLegacy.findings) row.semanticAnchor = digest.slice(0, 32);
  const stillOnlySemicolons = await check(
    result => { for (const row of result.findings) row.semanticAnchor = digest.slice(0, 32); },
    pair => { pair.baseline.resultSha256 = stableHash(anchoredLegacy); });
  assert.equal(stillOnlySemicolons.status, 0, '两侧已有且相同的锚点不影响原来的分号迁移');
  assert.match(stillOnlySemicolons.stdout, /整句分号.*2 条/);
  for (const change of [
    r => { r.findings[0].fixPlan.edits[0].end++; },
    r => { r.findings[0].fixPlan.edits[0].expectedText += '\n'; },
    r => { r.findings[0].fixPlan.edits[0].newText = ';'; },
    r => { r.findings[0].fixPlan.edits.push(r.findings[0].fixPlan.edits[0]); },
    r => { r.findings[1] = original.findings[1]; },
    r => { r.findings[0].fixPlan.contentHash = digest; },
    r => { r.findings[2].ruleId = 'CHANGED'; },
    r => { r.findings.pop(); }, r => { r.dimensions.push('changed'); },
    r => { r.missing.push('missing file'); }
  ]) assert.equal((await check(change)).status, 1);
  assert.equal((await check(undefined, r => { r.candidate.resultSha256 = digest; })).status, 1);
  assert.equal((await check(undefined, r => { r.baseline.resultSha256 = digest; })).status, 1);
  assert.equal((await check(undefined, r => {
    [r.baseline, r.candidate] = [r.candidate, r.baseline];
    r.statementPlanProof.gzip = gzipSync(JSON.stringify(original)).toString('base64');
  })).status, 1, '从整句补丁退回表达式不能按正向迁移通过');
  assert.equal((await check(undefined, r => {
    r.baseline.conditions = r.candidate.conditions = {...sample.conditions, fixtureSha256: digest};
  })).status, 1, '只有固定的压力夹具可采用此对照');
  assert.equal((await check(undefined, r => { delete r.statementPlanProof; })).status, 1);
  assert.equal((await check(undefined, r => { r.statementPlanProof.gzip = 'bad'; })).status, 1);
  assert.equal((await check(undefined, r => { r.candidate.sdkFilesSha256 = stableHash('other SDK'); })).status, 2);
  assert.equal((await check(undefined, r => { r.candidate.samples[0].peakRssBytes = 275_000_001; })).status, 1,
    '语义迁移通过仍不能掩盖候选的 RSS 相对回退');
});

test('固定压力夹具仅接受逐条从 SDK 语法树复算的新增锚点，其他结果与预算维持原判', async t => {
  const sdk = process.env.DEVECO_SDK_HOME ?? path.join(firstStudioRoot(), 'sdk');
  const metadata = path.join(sdk, 'default/openharmony/ets/oh-uni-package.json');
  if (!await fs.access(metadata).then(() => true, () => false)) return t.skip('需要真实 ETS SDK');
  const files = [...largeFixtureSources(5000)].map(({name, text}) => ({
    file: 'entry/src/main/ets/perf/' + name, text, revision: 'performance-fixture', contentHash: contentHash(text)
  }));
  const run = await scan({projectRoot: path.resolve('packages/QualLensDebugKit'), files,
    scanScope: 'project', selectedModules: ['largefixture'], targetApi: 26});
  const actual = {status: run.status, scope: run.scope, missing: run.missing, errors: run.errors,
    findings: run.findings, dimensions: run.data.qualityDimensions, excluded: run.data.excluded};
  assert.equal(actual.findings.length, 2000);
  const legacy = structuredClone(actual);
  for (const f of legacy.findings) { assert.match(f.semanticAnchor, /^[a-f0-9]{32}$/); delete f.semanticAnchor; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-anchor-gate-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const hash = stableHash('sample');
  const fixtureSha256 = stableHash(files.map(f => [f.file, f.contentHash]));
  const common = {mode: 'production', warmup: 1, fileCount: 5000, idleRssBytes: 1, reportSha256: hash,
    parserVersion: run.environment.parserVersion, requestSha256: stableHash({fixtureSha256, scanScope: 'project', selectedModules: ['largefixture'], targetApi: 26}),
    sdkFilesSha256: hash, conditions: {fixtureSha256, sdkSha256: hash, machineSha256: hash, validationSha256: hash, inputSha256: hash},
    releaseConditions: {sdkSha256: createHash('sha256').update(await fs.readFile(metadata)).digest('hex')},
    coverage: {status: 'incomplete', findingLimitReached: true, scopeCount: 5000},
    samples: Array.from({length: 30}, () => ({elapsedMs: 300, peakRssBytes: 200000000}))};
  const evaluate = async (change, setup) => {
    const modified = structuredClone(actual); change?.(modified);
    const pair = {schemaVersion: 'quallens.scan-pressure-performance/1',
      baseline: {...structuredClone(common), bundleSha256: stableHash('baseline'), resultSha256: stableHash(legacy)},
      candidate: {...structuredClone(common), bundleSha256: stableHash('candidate'), resultSha256: stableHash(modified)},
      statementPlanProof: {schema: 'quallens.pressure-statement-plan/1', gzip: gzipSync(JSON.stringify(modified)).toString('base64')}};
    setup?.(pair);
    const filename = path.join(dir, 'sample.json'); await fs.writeFile(filename, JSON.stringify(pair));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--scan-pressure', filename], {encoding: 'utf8', env: {...process.env, DEVECO_SDK_HOME:sdk}});
  };
  const good = await evaluate(); assert.equal(good.status, 0, good.stderr); assert.match(good.stdout, /锚点.*2000/);
  for (const change of [
    report => { report.findings.at(-1).semanticAnchor = 'f'.repeat(32); },
    report => { delete report.findings[0].semanticAnchor; },
    report => { report.findings[0].severity = 'unexpected'; },
    report => { report.findings[0].range.end++; },
    report => { report.dimensions.reverse(); }
  ]) assert.equal((await evaluate(change)).status, 1);
  assert.equal((await evaluate(undefined, pair => { pair.candidate.samples[0].peakRssBytes = 220000001; })).status, 1);
  assert.equal((await evaluate(undefined, pair => { pair.candidate.parserVersion += '-other'; })).status, 1);
});

test('知识门禁从五个独立进程原始样本重算，不把缺身份或缺查询当通过', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-knowledge-gate-'));
  const file = path.join(root, 'knowledge.json');
  const hash = digit => digit.repeat(64);
  const pack = packSha256 => ({ packSha256, samples: Array.from({ length: 5 }, (_, i) => ({
    process: i + 1, coldLoadMs: 180, mixedMs: Array(6).fill(20), rssDeltaBytes: 48 * 2 ** 20,
    resultHash: hash('5') })) });
  const report = { schemaVersion: 'quallens.knowledge-performance/1', machineSha256: hash('1'), workloadSha256: hash('2'),
    candidate: pack(hash('3')), baseline: pack(hash('4')), loaderSha256: hash('7') };
  const evaluate = async value => {
    await fs.writeFile(file, JSON.stringify(value));
    return spawnSync(process.execPath, ['scripts/performance-gate.mjs', '--knowledge', file], { encoding: 'utf8' });
  };
  try {
    assert.equal((await evaluate(report)).status, 0);
    const missing = structuredClone(report); missing.candidate.samples[0].mixedMs.pop();
    assert.equal((await evaluate(missing)).status, 2);
    const duplicate = structuredClone(report); duplicate.candidate.samples[1].process = 1;
    assert.equal((await evaluate(duplicate)).status, 2);
    assert.equal((await evaluate({ ...report, loaderSha256: undefined })).status, 2);
    const regress = structuredClone(report); regress.candidate.samples[0].rssDeltaBytes = 61 * 2 ** 20;
    assert.equal((await evaluate(regress)).status, 1);
    const relative = structuredClone(report); relative.candidate.samples[4].coldLoadMs = 210;
    assert.equal((await evaluate(relative)).status, 1);
    const changed = structuredClone(report); changed.baseline.samples[3].resultHash = hash('6');
    assert.equal((await evaluate(changed)).status, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('M6 C-REL 准备检查区分 ready、pending 与 failed，不把缺证当通过', () => {
  assert.deepEqual(overallStatus([{ status: 'ready' }, { status: 'ready' }]), { status: 'ready', exitCode: 0 });
  assert.deepEqual(overallStatus([{ status: 'ready' }, { status: 'pending' }]), { status: 'pending', exitCode: 2 });
  assert.deepEqual(overallStatus([{ status: 'pending' }, { status: 'failed' }]), { status: 'failed', exitCode: 1 });
  assert.throws(() => overallStatus([]), /READINESS_CHECKS_INVALID/);
  assert.equal(classifySourceVersion({ version: '0.8.0', target: '0.8.0', lockstepOk: true }).status, 'ready');
  assert.equal(classifySourceVersion({ version: '0.7.1', target: '0.8.0', lockstepOk: true }).reason, 'VERSION_NOT_FROZEN');
  assert.equal(classifySourceVersion({ version: '0.8.0', target: '0.8.0', lockstepOk: false }).status, 'failed');
  assert.equal(classifySourceVersion({ version: 'bad', target: '0.8.0', lockstepOk: true }).status, 'failed');
  assert.equal(classifyPerformanceGate({ manifestExists: false }).status, 'pending');
  assert.equal(classifyPerformanceGate({ manifestExists: true, exitCode: 2, openItems: ['长测缺测'] }).reason,
    'REL01_RECEIPTS_INCOMPLETE');
  assert.equal(classifyPerformanceGate({ manifestExists: true, exitCode: 1 }).status, 'failed');
  const split = classifyPerformanceGate({ manifestExists: true, exitCode: 1, openItems: ['reverse:hostReport'],
    stdout: 'REL01_ORDER_RESULT: forward 0\nREL01_ORDER_RESULT: reverse 1\n' });
  assert.deepEqual(split.details.orders, { forward: 0, reverse: 1 });
  assert.deepEqual(split.details.openItems, ['reverse:hostReport']);
  const rescored = classifyPerformanceGate({ manifestExists: true, exitCode: 0, openItems: ['reverse:hostReport'],
    stdout: 'REL01_ORDER_RESULT: forward 0\nREL01_ORDER_RESULT: reverse 0\n' });
  assert.equal(rescored.status, 'ready');
  assert.deepEqual(rescored.details.orders, { forward: 0, reverse: 0 });
  assert.deepEqual(rescored.details.openItems, [], '复算通过后，采集清单的历史注记不属于当前待办');
  const releaseBase = { status: 'passed', errors: [], version: '0.8.0', artifacts: [{}, {}, {}, {}] };
  assert.equal(classifyReleaseCheck({ result: releaseBase, targetVersion: '0.8.0', currentVersion: '0.8.0',
    notesReady: true, acceptanceReady: true }).status, 'ready');
  assert.equal(classifyReleaseCheck({ result: { ...releaseBase, status: 'failed',
    errors: ['RECEIPT_SOURCE', 'P4_SOURCE_STALE', 'MATRIX_ARTIFACT_MISSING:cli-runtime'] },
  targetVersion: '0.8.0', currentVersion: '0.8.0', notesReady: true, acceptanceReady: true }).status, 'pending');
  assert.equal(classifyReleaseCheck({ result: { ...releaseBase, status: 'failed',
    errors: ['RECEIPT_SOURCE', 'DIST_CHECKSUM_MISMATCH:plugin'] },
  targetVersion: '0.8.0', currentVersion: '0.8.0', notesReady: true, acceptanceReady: true }).status, 'failed');
  assert.equal(classifyReleaseCheck({ result: { ...releaseBase, status: 'failed',
    errors: ['DIST_MISSING:quallens-deveco-plugin-0.8.0.zip', 'DIST_CHECKSUMS_MISSING', 'DIST_SUMS_MISSING', 'RECEIPT_FILES'] },
  targetVersion: '0.8.0', currentVersion: '0.8.0', notesReady: true, acceptanceReady: true }).status, 'pending');
  assert.equal(classifyReleaseCheck({ result: releaseBase, targetVersion: '0.8.0', currentVersion: '0.8.0',
    notesReady: false, acceptanceReady: true }).reason, 'RELEASE_DOCS_MISSING');
  assert.equal(classifyReleaseCheck({ result: null }).status, 'failed');
});

test('M6 验收矩阵检查区分源码刷新缺口、能力缺口与真实不一致', () => {
  const levels = value => Object.fromEntries(['logic', 'host', 'device', 'independent'].map(level => [level, value]));
  const capabilities = [{ id: 'scan', levels: levels('verified') }, { id: 'dsh', levels: levels('verified') }];
  const ready = { schemaVersion: 'quallens.acceptance-status/1', matrixValid: true, errors: [],
    exits: { capabilityMatrix: 'passed', overall: 'passed' }, capabilities,
    topic4: { requirements: [{ id: 'independentAccuracy', status: 'verified' }] } };
  const readyClass = classifyAcceptanceReport(ready);
  assert.equal(readyClass.acceptance.status, 'ready');
  assert.equal(readyClass.hostDevice.status, 'ready');
  const stale = classifyAcceptanceReport({ ...ready, matrixValid: false,
    errors: ['PRODUCT_SOURCE_CHANGED', 'SAVED_MATRIX_STALE_OR_MISSING'] });
  assert.equal(stale.acceptance.reason, 'MATRIX_REFRESH_REQUIRED');
  assert.equal(stale.hostDevice.reason, 'HOST_DEVICE_MATRIX_STALE');
  const hard = classifyAcceptanceReport({ ...ready, matrixValid: false, errors: ['EVIDENCE_HASH:old'] });
  assert.equal(hard.acceptance.status, 'failed');
  assert.equal(hard.hostDevice.status, 'failed');
  const missing = classifyAcceptanceReport({ ...ready, matrixValid: true, exits: { capabilityMatrix: 'passed', overall: 'incomplete' },
    capabilities: [{ id: 'scan', levels: { ...levels('verified'), host: 'unverified' } }, { id: 'dsh', levels: levels('unverified') }] });
  assert.equal(missing.acceptance.reason, 'ACCEPTANCE_GATE_INCOMPLETE');
  assert.equal(missing.hostDevice.reason, 'HOST_DEVICE_MATRIX_INCOMPLETE');
  assert.deepEqual(missing.hostDevice.details.missingHost, ['scan', 'dsh']);
  assert.deepEqual(missing.hostDevice.details.missingDevice, ['dsh']);
  assert.equal(classifyAcceptanceReport(null).acceptance.reason, 'ACCEPTANCE_REPORT_INVALID');
  assert.equal(classifyAcceptanceReport({ ...ready, capabilities: [] }).acceptance.reason, 'CAPABILITY_MATRIX_EMPTY');
});

test('M6 宿主/模型证据与两条 CI 回执按当前源码和分层结果校验', () => {
  assert.equal(classifyHostEvidence({ exitCode: 0, stdout: 'host: verified\nlive: verified\n' }).status, 'ready');
  const pending = classifyHostEvidence({ exitCode: 2, stdout: 'host: unverified (stale)\nlive: verified\n' });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.details.host, 'unverified (stale)');
  assert.equal(classifyHostEvidence({ exitCode: 1, stderr: 'BOOM' }).status, 'failed');
  const source = { sha256: 'a'.repeat(64), files: 12 }, head = 'b'.repeat(40);
  const make = (lane, patch = {}) => ({ file: `.ci/evidence/${lane}-1/result.json`, value: {
    schemaVersion: 'quallens.ci-evidence/1', lane, status: 'passed', commit: head, productSource: source,
    regression: { failed: 0, passed: 17 }, full: { entries: entries.length, passed: entries.length - (lane === 'portable' ? sdkEntries.size : 0),
      failed: 0, skippedSuites: lane === 'portable' ? sdkEntries.size : 0 },
    sdk: lane === 'portable' ? { status: 'not-requested' } : { status: 'verified-environment', verification: 'passed' },
    ...patch } });
  const both = assessCiReceipts({ receipts: [make('portable'), make('sdk')], currentSource: source, head });
  assert.equal(both.status, 'ready');
  assert.equal(assessCiReceipts({ receipts: [make('portable')], currentSource: source, head }).reason, 'CI_LANES_MISSING');
  assert.equal(assessCiReceipts({ receipts: [], currentSource: source, head }).status, 'pending');
  assert.equal(assessCiReceipts({ receipts: [make('portable'), make('sdk', { productSource: { ...source, sha256: 'c'.repeat(64) } })],
    currentSource: source, head }).status, 'failed');
  assert.equal(assessCiReceipts({ receipts: [make('portable'), make('sdk', { commit: 'd'.repeat(40) })],
    currentSource: source, head }).status, 'failed');
  assert.equal(assessCiReceipts({ receipts: [make('portable', { full: { entries: entries.length, passed: 1, failed: 3, skippedSuites: 0 } }), make('sdk')],
    currentSource: source, head }).status, 'failed');
  assert.equal(assessCiReceipts({ receipts: [make('portable'), make('sdk', { sdk: { status: 'not-requested' } })],
    currentSource: source, head }).status, 'failed');
  assert.equal(assessCiReceipts({ receipts: [make('portable'), { file: 'bad.json', error: 'invalid json' }],
    currentSource: source, head }).status, 'failed');
  assert.equal(assessCiReceipts({ receipts: [make('portable'), make('sdk')], currentSource: source, head: 'bad' }).reason,
    'CI_HEAD_UNKNOWN');
});

test('M6 独立复核记录缺失保持待补，失败记录不能被当作通过', () => {
  assert.equal(classifyIndependent({}).reason, 'REVIEW_RECORD_NOT_PROVIDED');
  assert.equal(classifyIndependent({ recordPath: '/tmp/missing.json', recordExists: false }).reason, 'REVIEW_RECORD_MISSING');
  const report = status => ({ schemaVersion: 'quallens.acceptance-status/1', independent: status });
  assert.equal(classifyIndependent({ recordPath: '/tmp/r.json', recordExists: true, report: report({ status: 'passed', gates: { double80: true } }) }).status, 'ready');
  const failed = classifyIndependent({ recordPath: '/tmp/r.json', recordExists: true,
    report: report({ status: 'failed', issues: ['HUMAN_NON_AUTHOR_REQUIRED'] }) });
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.details.issues, ['HUMAN_NON_AUTHOR_REQUIRED']);
  assert.equal(classifyIndependent({ recordPath: '/tmp/r.json', recordExists: true,
    report: report({ status: 'unverified', issues: ['REAL_PROJECT_REVIEW_AND_FAULT_LOGS_REQUIRED'] }) }).status, 'pending');
  assert.equal(classifyIndependent({ recordPath: '/tmp/r.json', recordExists: true, report: null, error: 'bad' }).status, 'failed');
});

test('M6 C-REL 准备检查在仓库上只读运行并报告八项检查', () => {
  const run = spawnSync(process.execPath, ['scripts/release-readiness.mjs', '--json'],
    { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  const report = JSON.parse(run.stdout);
  assert.equal(run.status, report.exitCode, run.stderr);
  assert.equal(report.schemaVersion, RELEASE_READINESS_SCHEMA);
  assert.equal(report.targetVersion, DEFAULT_TARGET_VERSION);
  assert.ok(['ready', 'pending', 'failed'].includes(report.status));
  assert.match(report.source.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.checks.map(item => item.id), ['source-version', 'release-consistency', 'performance-receipts',
    'acceptance-matrix', 'host-device-matrix', 'host-evidence', 'ci-receipts', 'independent-review']);
  assert.ok(report.checks.every(item => ['ready', 'pending', 'failed'].includes(item.status) && typeof item.reason === 'string'));
  assert.match(report.checks.find(item => item.id === 'performance-receipts').title, /12 类/);
  assert.match(report.boundary, /只读/);
  const invalid = spawnSync(process.execPath, ['scripts/release-readiness.mjs', '--version'],
    { encoding: 'utf8', timeout: 10000 });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /用法/);
});
