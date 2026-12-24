import test from 'node:test';
import { isolatedModelSettings, modelEntries } from './model-settings-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import * as core from '../../core/src/index.ts';
import * as runtime from '../../agent-runtime/src/index.ts';
import { stableHash } from '../../contracts/src/index.ts';

const projectRoot = process.cwd();
const specific = 'NATIVE-VM-THREAD';
const generic = 'NATIVE-SIGABRT';
const fixture = [
  'Reason:Signal:SIGABRT(SI_TKILL)',
  'LastFatalMessage:[default] [CheckThread] Fatal: ecma_vm cannot run in multi-thread! thread:3189 currentThread:4252',
  'Fault thread info:',
  'Tid:11, Name:worker',
  '#00 pc 0020 libark_jsruntime.so (EcmaVM::CheckThread)',
  'RawAttachment: COMPARISON_RAW_SENTINEL'
].join('\n');
const input = { projectRoot, text: fixture };
const asanReport = [
  '==101==ERROR: AddressSanitizer: heap-use-after-free on address 0x100 at pc 0x200 bp 0x300 sp 0x400',
  'READ of size 4 at 0x100 thread T0',
  '    #0 0x200 in readFixture fixture.cpp:8:3',
  '',
  'freed by thread T0 here:',
  '    #0 0x210 in releaseFixture fixture.cpp:6:3',
  '',
  'previously allocated by thread T0 here:',
  '    #0 0x220 in createFixture fixture.cpp:4:3',
  'SUMMARY: AddressSanitizer: heap-use-after-free fixture.cpp:8:3 in readFixture',
  '==101==ABORTING'
].join('\n');
const alignmentReport = [
  "fixture.cpp:8:3: runtime error: store to misaligned address 0x101 for type 'int', which requires 4 byte alignment",
  '    #0 0x200 in writeFixture fixture.cpp:8:3',
  'SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior fixture.cpp:8:3 in writeFixture'
].join('\n');
test('原始 ASan 解析复用机制，读取、申请和释放栈分开，并保留终止证据', async () => {
  const { data, evidence } = await core.crash({ projectRoot, text: asanReport });
  assert.equal(data.top1?.pattern.id, 'NATIVE-HEAP-UAF');
  assert.equal(data.facts.sanitizer.termination, 'reported-abort');
  assert.match(data.facts.frames[0].raw, /readFixture/);
  assert.match(data.facts.sanitizer.frames.release[0].raw, /releaseFixture/);
  assert.match(data.facts.sanitizer.frames.allocation[0].raw, /createFixture/);
  assert.ok(evidence.some(e => e.id === 'fact:sanitizer:release:0'));
  assert.match(data.top1.pattern.source.name, /asan-detection$/);
  assert.match(data.markdown, /释放栈/);
  assert.match(data.html, /分配栈/);
  assert.equal(data.diagnosisScope, 'direct-mechanism');
});

test('同报告的主线程可关联；单独告警、异 PID 终止和不完整尾部不补成系统故障', async () => {
  const analyze = async text => (await core.crash({ projectRoot, text })).data;
  const wrapper = 'Pid:101\nReason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:101, Name:fixture\n#00 pc 1 libfixture.so\n';
  const combined = await analyze(wrapper + asanReport);
  assert.equal(combined.triage.type, 'native-crash');
  assert.equal(combined.facts.sanitizer.termination, 'faultlog-signal');
  assert.match(combined.facts.frames[0].raw, /libfixture.so/);
  assert.deepEqual(combined.candidates.slice(0, 2).map(item => item.pattern.id), ['NATIVE-HEAP-UAF', 'NATIVE-SIGABRT']);
  for (const text of [wrapper + asanReport.replace('thread T0', 'thread T1'),
    wrapper + asanReport.replace('==101==ABORTING', '==102==ABORTING'),
    wrapper.replace('#00 pc 1 libfixture.so\n', '') + asanReport,
    asanReport + '\nunrelated output']) assert.equal((await analyze(text)).facts.sanitizer, undefined);
});

test('Ark 精确 TypeError 签名保留原机制，近邻、跨引擎或缺栈样本不混报', async () => {
  const rows = [
    ['JS-ARK-SENDABLE-PROPERTY', 'Cannot set sendable property with mismatched type', 'Cannot assign to read only property'],
    ['JS-ARK-SENDABLE-INHERITANCE', 'The subclass of sendable class must be a sendable class', 'Cannot set sendable property with mismatched type'],
    ['JS-ARK-SENDABLE-ATTRIBUTES', "Cannot update sendable object's attributes", 'cannot update property'],
    ['JS-ARK-CONTAINER-PROPERTY', 'Cannot set property on Container', 'Cannot add property to object'],
    ['JS-ARK-PROXY-REVOKED', 'JSProxy::GetProperty: handler is Null', "Cannot perform 'get' on a proxy that has been revoked"],
    ['JS-ARK-PROXY-SET-REJECTED', "JSProxy::SetProperty: 'set' return false", 'JSProxy::SetProperty: handler is Null']
  ];
  const analyze = async (message, type = 'TypeError', stack = true) => (await core.crash({ projectRoot,
    text: ['Error name:' + type, 'Error message:' + message,
      ...(stack ? ['Stacktrace:', '    at observe (entry/src/main/ets/Probe.ets:8:3)'] : [])].join('\n') })).data;
  for (const [id, signature, near] of rows) {
    assert.equal((await analyze(signature)).top1?.pattern.id, id);
    for (const [message, type, stack] of [[near, 'TypeError', true], [signature, 'Error', true],
      [signature, 'TypeError', false], ['context: ' + signature, 'TypeError', true]]) {
      assert.ok(!(await analyze(message, type, stack)).candidates.some(item => item.pattern.id === id), id);
    }
  }
});

test('十条上游别名分别走既有机制，近邻词形与缺栈输入不升格', async () => {
  const rows = [
    ['JS-UNDEFINED-READ', 'TypeError', 'Cannot read property title of undefined', 'Cannot set properties of undefined'],
    ['JS-NOT-CALLABLE', 'TypeError', 'CallObj is NonCallable', 'read is not a function'],
    ['JS-JSON', 'SyntaxError', 'Unexpected Text in JSON: Invalid Token', 'Unexpected token in script'],
    ['JS-STACK-OVERFLOW', 'RangeError', 'Stack overflow!', 'Maximum call stack size exceeded'],
    ['JS-DETACHED', 'TypeError', 'Is Detached Buffer', 'ArrayBuffer offset is outside bounds'],
    ['JS-ARRAY-LENGTH', 'RangeError', 'Invalid array length', 'Invalid string length'],
    ['JS-CIRCULAR-JSON', 'TypeError', 'stack contains value, usually caused by circular structure', 'Do not serialize this value'],
    ['JS-URI', 'URIError', 'DecodeURI: invalid character: %GG', 'URI malformed'],
    ['JS-TDZ', 'ReferenceError', 'value is not initialized', 'Cannot access value before initialization'],
    ['JS-FRACTION', 'RangeError', 'fraction must be 0 to 100', 'radix must be 2 to 36']
  ];
  const analyze = async (type, message, withStack) => (await core.crash({ projectRoot,
    text: ['Error name:' + type, 'Error message:' + message, ...(withStack ?
      ['Stacktrace:', '    at observe (entry/src/main/ets/Probe.ets:8:3)'] : [])].join('\n') })).data;
  for (const [id, type, signature, near] of rows) {
    const match = await analyze(type, signature, true);
    assert.equal(match.candidates.filter(item => item.pattern.id === id).length, 1, id);
    if (['JS-NOT-CALLABLE', 'JS-DETACHED'].includes(id)) assert.match(match.top1.pattern.source.name, /arkcompiler_ets_runtime/);
    assert.ok(!(await analyze(type, near, true)).candidates.some(item => item.pattern.id === id), id);
    assert.ok(!(await analyze(type, signature, false)).candidates.some(item => item.pattern.id === id), id);
  }
});

test('检测器机制按访问类型、边界方向和栈角色去重；不同报告不拼接', async () => {
  const analyze = async text => (await core.crash({ projectRoot, text })).data;
  const access = '    #0 0x200 in observe fixture.cpp:8:3';
  const header = type => '==101==ERROR: AddressSanitizer: ' + type;
  const summary = type => 'SUMMARY: AddressSanitizer: ' + type + ' fixture.cpp:8:3';
  const build = (kind, region = '') => [header(kind) + ' on address 0x100 at pc 0x200 bp 0x300 sp 0x400',
    'WRITE of size 4 at 0x100 thread T0', access, '', region, summary(kind)].join('\n');
  for (const [kind, id] of [
    ['stack-buffer-overflow', 'NATIVE-ASAN-STACK-BOUNDARY'],
    ['global-buffer-overflow', 'NATIVE-ASAN-GLOBAL-BOUNDARY'],
    ['stack-use-after-return', 'NATIVE-ASAN-AFTER-RETURN'],
    ['stack-use-after-scope', 'NATIVE-ASAN-AFTER-SCOPE']
  ]) {
    const run = await analyze(build(kind));
    assert.equal(run.top1?.pattern.id, id);
    assert.equal(run.facts.sanitizer.termination, 'not-established');
    assert.equal((await analyze(build(kind).replace('0x100 thread T0', '0x102 thread T0'))).top1, undefined);
  }
  for (const [direction, id] of [['to the left of', 'NATIVE-HEAP-UNDERFLOW'], ['to the right of', 'NATIVE-HEAP-OVERFLOW']]) {
    assert.equal((await analyze(build('heap-buffer-overflow', '0x100 is located 4 bytes ' + direction + ' 16-byte region'))).top1?.pattern.id, id);
  }
  assert.equal((await analyze(build('heap-buffer-overflow'))).top1, undefined);
  for (const [kind, label, id] of [['attempting double-free', 'double-free', 'NATIVE-DOUBLE-FREE'],
    ['attempting free on address which was not malloc()-ed', 'bad-free', 'NATIVE-INVALID-FREE']]) {
    const text = [header(kind) + ' on 0x100 in thread T0:', access, '',
      'freed by thread T0 here:', '    #0 0x210 previous fixture.cpp:3:4', summary(label)].join('\n');
    const run = await analyze(text);
    assert.equal(run.top1?.pattern.id, id);
    if (label === 'double-free') assert.match(run.facts.sanitizer.frames.previousRelease[0].raw, /previous/);
    assert.equal((await analyze(text + '\n' + asanReport)).top1, undefined);
  }
  const mismatch = [header('alloc-dealloc-mismatch (operator new [] vs free) on 0x100'), access, '',
    'allocated by thread T0 here:', '    #0 0x220 create fixture.cpp:3:4', summary('alloc-dealloc-mismatch')].join('\n');
  assert.equal((await analyze(mismatch)).top1?.pattern.id, 'NATIVE-ASAN-ALLOC-MISMATCH');
  for (const [message, id] of [["signed integer overflow: value cannot be represented in type 'int'", 'NATIVE-UBSAN-SIGNED-OVERFLOW'],
    ['shift exponent -1 is negative', 'NATIVE-UBSAN-SHIFT']]) {
    const log = ['fixture.cpp:8:3: runtime error: ' + message, access,
      'SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior fixture.cpp:8:3'].join('\n');
    assert.equal((await analyze(log)).top1?.pattern.id, id);
    assert.equal((await analyze(log.replace(access, ''))).top1, undefined);
  }
});

test('UBSan 同位置摘要只证明检测诊断，普通错误文本和错身份不认定机制', async () => {
  const analyze = async text => (await core.crash({ projectRoot, text })).data;
  const ubsan = await analyze(alignmentReport);
  assert.equal(ubsan.triage.type, 'native-diagnostic');
  assert.equal(ubsan.facts.sanitizer.termination, 'not-established');
  assert.equal(ubsan.top1?.pattern.id, 'NATIVE-UBSAN-ALIGNMENT');
  const malformed = await analyze(alignmentReport.replace('undefined-behavior fixture.cpp:8:3', 'undefined-behavior other.cpp:1:1'));
  assert.equal(malformed.facts.sanitizer, undefined);
  const wrapper = (pid, tid) => `Pid:${pid}\nReason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:${tid}, Name:fixture\n#00 pc 1 libfixture.so\n`;
  for (const text of [wrapper(102, 102) + asanReport, wrapper(101, 102) + asanReport,
    asanReport.replace(/    #0 0x200[^\n]*\n/, ''), 'note: ' + alignmentReport]) {
    const other = await analyze(text);
    assert.ok(!other.candidates.some(c => ['NATIVE-HEAP-UAF', 'NATIVE-UBSAN-ALIGNMENT'].includes(c.pattern.id)));
  }
});

const local = complete => ({ identity: { provider: 'local', endpoint: 'http://127.0.0.1:4321/v1', model: 'fixture' }, complete });
function response(messages, id) {
  const candidate = JSON.parse(messages[1].content).candidates.find(item => item.pattern.id === id);
  assert.ok(candidate, id);
  return JSON.stringify({ patternId: id, evidenceIds: candidate.evidenceIds, confidence: 0.8,
    explanation: '模型文本不可进入报告', suggestions: ['不采纳的建议'] });
}

test('同一样本只生成一次规则候选，模型改判不改变定位且不输出原文', async () => {
  assert.equal(typeof core.compareCrash, 'function', 'CRASH_COMPARE_CONTRACT_RED');
  let queries = 0, requests = 0, body;
  const knowledge = { identity: 'fixture-knowledge', search: () => [], issues: () => { queries++; return []; } };
  const observed = await core.compareCrash({ ...input, userContext: { memory: 'PRIVATE_MEMORY_SENTINEL', rules: '' },
    modelTransport: local(async messages => { requests++; body = messages[1].content; return response(messages, generic); }) }, knowledge);
  assert.equal(queries, 1);
  assert.equal(requests, 1);
  assert.equal(observed.rule.answer.patternId, specific);
  assert.equal(observed.model.answer.patternId, generic);
  assert.equal(observed.rule.inputHash, observed.model.inputHash);
  assert.deepEqual(observed.rule.location, observed.model.location);
  assert.ok(observed.model.answer.evidenceIds.length);
  assert.equal(JSON.parse(body).facts.signal, 'SIGABRT');
  assert.doesNotMatch(body, /COMPARISON_RAW_SENTINEL|PRIVATE_MEMORY_SENTINEL|thread:3189|EcmaVM::CheckThread/);
  assert.doesNotMatch(JSON.stringify(observed), /COMPARISON_RAW_SENTINEL|模型文本不可进入报告|不采纳的建议/);
});

test('模型超时、不可用、无效响应和取消各自保留规则结果', async () => {
  assert.equal(typeof core.compareCrash, 'function', 'CRASH_COMPARE_CONTRACT_RED');
  const abort = new AbortController();
  for (const [status, complete, options, signal] of [
    ['timeout', async (_messages, signal) => { await delay(5000, undefined, { signal }); }, { modelTimeoutMs: 15 }],
    ['unavailable', async () => { throw Error('MODEL_TRANSPORT: UNTRUSTED_DETAIL'); }],
    ['invalid', async () => '{"patternId":"不在候选中"}'],
    ['cancelled', async () => { abort.abort(); return ''; }, undefined, abort.signal]
  ]) {
    const result = await core.compareCrash({ ...input, signal, modelTransport: local(complete) }, undefined, options);
    assert.equal(result.rule.answer.patternId, specific);
    assert.equal(result.model.status, status);
    assert.equal(result.model.answer, null);
    assert.doesNotMatch(JSON.stringify(result), /UNTRUSTED_DETAIL/);
  }
});

test('缺少候选或模型并非本机服务时不调用传输', async () => {
  assert.equal(typeof core.compareCrash, 'function', 'CRASH_COMPARE_CONTRACT_RED');
  const deny = async () => assert.fail('不应调用模型');
  const unknown = await core.compareCrash({ ...input, text: '只有症状', modelTransport: local(deny) });
  assert.equal(unknown.model.status, 'skipped');
  assert.equal(unknown.model.reason, 'insufficient-evidence');
  const remote = local(deny);
  remote.identity.endpoint = 'https://example.invalid/v1';
  await assert.rejects(core.compareCrash({ ...input, modelTransport: remote }), /CRASH_COMPARE_LOCAL_MODEL/);
});

test('Native 模块加载聚合证据允许复核，但不传原始模块错误', async () => {
  const text = ['Reason:TypeError', 'Error name:TypeError', 'Error message:Cannot read property title of undefined',
    'Stacktrace:', ' at render (entry/src/main/ets/Index.ets:10:5)', 'NativeModuleErrorInfo:',
    'module: PRIVATE_SO_NAME.so', 'errorMessage: PRIVATE_MODULE_DETAIL'].join('\n');
  const result = await core.compareCrash({ projectRoot, text, modelTransport: local(async messages => {
    assert.doesNotMatch(messages[1].content, /PRIVATE_SO_NAME|PRIVATE_MODULE_DETAIL/);
    return response(messages, 'JS-NATIVE-MODULE-LOAD');
  }) });
  assert.equal(result.model.status, 'completed');
  assert.equal(result.model.answer.patternId, 'JS-NATIVE-MODULE-LOAD');
  assert.ok(result.evidence.some(item => item.id === 'fact:nativeModuleErrors'));
});

test('明确保持纯规则的补证不能启动模型', async () => {
  let requests = 0;
  const result = await core.compareCrash({ ...input, staticRescan: 'missing-rescan.json',
    modelTransport: local(async () => { requests++; return '{}'; }) });
  assert.equal(result.model.reason, 'policy');
  assert.equal(result.rule.answer.patternId, specific);
  assert.equal(requests, 0);
});

test('成绩区分改对、改错、错改及规则兜底，失败样本留在固定分母', async () => {
  assert.equal(typeof runtime.summarizeCrashComparison, 'function', 'CRASH_COMPARE_CONTRACT_RED');
  const make = (caseId, truth, choose, elapsedMs) => ({
    caseId, inputStatus: 'ready', truth: truth ? { expectedPattern: truth } : null,
    candidateIds: ['a', 'b'], rule: { answer: { patternId: 'a', evidenceIds: ['fact:a'] }, elapsedMs },
    model: { status: choose ? 'completed' : 'timeout', answer: choose ? { patternId: choose, evidenceIds: ['fact:b'] } : null,
      elapsedMs: 5, totalMs: elapsedMs + 5 }
  });
  const result = runtime.summarizeCrashComparison([
    make('better', 'b', 'b', 10), make('worse', 'a', 'b', 20), make('wrong', 'c', 'b', 30),
    make('unchanged', 'a', 'a', 40), make('timeout', 'a', null, 50), make('unlabeled', null, 'b', 60)
  ]);
  assert.deepEqual(result.accuracy, { samples: 5, ruleHits: 3, modelHits: 2, ruleRate: 0.6, modelRate: 0.4 });
  assert.deepEqual(result.changes, { improved: 1, regressed: 1, changedWrong: 1, unchanged: 1, unscored: 2, notCovered: 1 });
  assert.equal(result.modelStatuses.timeout, 1);
  assert.equal(result.netGain, -1);
  assert.deepEqual(result.timing.rule, { samples: 6, p50Ms: 30, p95Ms: 60 });
  assert.deepEqual(result.timing.enhanced, { samples: 6, p50Ms: 35, p95Ms: 65 });
});

test('规则弃答与模型超时分开计分，缺证回复不算改判', () => {
  const hit = { patternId: 'a', evidenceIds: ['fact:a'] };
  const rows = [
    { rule: { answer: null }, model: { status: 'completed', answer: hit } },
    { rule: { answer: hit }, model: { status: 'timeout', answer: null } },
    { rule: { answer: hit }, model: { status: 'completed', answer: { patternId: 'b', evidenceIds: [] } } },
    { rule: { answer: hit }, model: { status: 'skipped', reason: 'approval-denied', answer: null } }
  ].map(row => ({ ...row, inputStatus: 'ready', candidateIds: ['a', 'b'], truth: { expectedPattern: 'a' } }));
  const summary = runtime.summarizeCrashComparison(rows);
  assert.equal(summary.netGain, -2);
  assert.equal(summary.changes.improved, 1);
  assert.equal(summary.changes.regressed, 0);
  assert.equal(summary.modelStatuses.timeout, 1);
  assert.equal(summary.modelStatuses.skipped, 1);
});

const modelEntry = {
  id: 'chosen', name: '选择的测试模型',
  provider: { type: 'openai', endpoint: 'https://fixture.invalid/v1', model: 'fixture' }
};

async function reviewFixture(t, reply) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-compare-contract-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { store, home } = await isolatedModelSettings(t, modelEntry.provider, 'fixture-only', 'chosen');
  const config = await store.read();
  await store.update(root, config.revision, [modelEntry, {
    ...modelEntry, id: 'other', provider: { ...modelEntry.provider, endpoint: 'https://other.invalid/v1' }
  }], 'other');
  await fs.writeFile(path.join(root, 'fault.log'), fixture);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    requests.push({ url: String(url), redirect: request.redirect, body: JSON.parse(request.body) });
    const messages = requests.at(-1).body.messages;
    if (reply) return reply(messages);
    const { patternId, evidenceIds } = JSON.parse(response(messages, generic));
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ patternId, evidenceIds }) } }] });
  });
  return { root, store, home, options: { projectRoot: root, input: 'fault.log' }, requests };
}

test('规则可独立完成，不读取损坏的模型配置；规则报告可保存并回读', async t => {
  const { root, home, requests } = await reviewFixture(t);
  await fs.writeFile(path.join(home, '.quallens/models/config.json'), '{坏配置');
  await fs.writeFile(path.join(root, 'cases.json'), JSON.stringify({
    schemaVersion: 'quallens.crash-compare-manifest/1',
    cases: [{ caseId: 'first', input: 'fault.log', truth: { expectedPattern: specific } }]
  }));
  const report = await runtime.runCrashComparison({ projectRoot: root, manifest: 'cases.json' });
  assert.equal(report.schemaVersion, 'quallens.crash-comparison/2');
  assert.equal(report.status, 'completed');
  assert.equal(report.model, null);
  assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(report.review.status, 'not-requested');
  assert.deepEqual(report.summary.accuracy, { samples: 1, ruleHits: 1, modelHits: 0, ruleRate: 1, modelRate: null });
  assert.equal(requests.length, 0);
  assert.match(runtime.renderCrashComparisonMarkdown(report), /人工标注机制命中：规则 1\/1，模型未评测/);
  await runtime.saveCrashComparisonReport(root, report);
  assert.equal((await runtime.readCrashComparisonSummary(root, report.reportId)).schemaVersion, report.schemaVersion);
  const old = structuredClone(report);
  old.reportId = randomUUID();
  delete old.summary.netGain;
  delete old.cases[0].evidenceDelta;
  await runtime.saveCrashComparisonReport(root, old);
  assert.deepEqual((await runtime.readCrashComparisonSummary(root, old.reportId)).summary, old.summary);
});

test('获准后只向选中服务发送绑定哈希的闭集证据，规则结果仅计算一次', async t => {
  const { options, requests, root } = await reviewFixture(t);
  await fs.writeFile(path.join(root, 'cases.json'), JSON.stringify({
    schemaVersion: 'quallens.crash-compare-manifest/1',
    cases: [{ caseId: 'first', input: 'fault.log', truth: { expectedPattern: specific } }]
  }));
  let queries = 0, seenPlan;
  const knowledge = { identity: 'fixture-knowledge', search: () => [], issues: () => { queries++; return []; } };
  const report = await runtime.runCrashComparison({ projectRoot: options.projectRoot, manifest: 'cases.json', knowledge, review: {
    modelId: 'chosen', authorize: async plan => {
      assert.equal(requests.length, 0);
      assert.equal(queries, 1);
      assert.equal(plan.model.origin, 'https://fixture.invalid');
      assert.equal(plan.samples, 1);
      assert.equal(Object.isFrozen(plan.payloads[0]), true);
      seenPlan = plan;
      return plan.planHash;
    }
  } });
  assert.equal(queries, 1);
  assert.equal(requests.length, 1);
  const [{ url, body, redirect }] = requests;
  assert.equal(url, 'https://fixture.invalid/v1/chat/completions');
  assert.equal(redirect, 'error');
  assert.equal(stableHash(body.messages), seenPlan.payloads[0].payloadHash);
  const payload = JSON.parse(body.messages[1].content);
  assert.equal(payload.schemaVersion, 'quallens.crash-review-evidence/1');
  assert.deepEqual(seenPlan.payloads[0].evidenceIds, payload.evidence.map(item => item.id));
  assert.ok(payload.evidence.some(item => item.id === 'fact:frame:0' && item.kind === 'stack-frame'));
  assert.ok(payload.evidence.some(item => item.id === 'fact:fatalMessage' && item.kind === 'fatal-message-match'));
  assert.doesNotMatch(JSON.stringify(body), /COMPARISON_RAW_SENTINEL|thread:3189|EcmaVM::CheckThread|libark_jsruntime|fault\.log/);
  assert.equal(report.review.status, 'approved');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(report.cases[0].model.answer.patternId, generic);
  assert.equal(report.cases[0].evidenceDelta.status, 'changed');
  assert.ok(report.cases[0].evidenceDelta.ruleOnly.length > 0);
  assert.match(runtime.renderCrashComparisonMarkdown(report), /净增命中：-1[\s\S]*请求所用的脱敏证据编号/);
  assert.deepEqual(report.cases[0].rule.location, report.cases[0].model.location);
  assert.doesNotMatch(JSON.stringify(report), /模型文本不可进入报告|不采纳的建议|fixture-only/);
});

test('未授权、拒绝、错计划和审批期间输入或模型变更均不发送，规则结果仍在', async t => {
  const { root, store, options, requests } = await reviewFixture(t);
  const review = authorize => runtime.runCrashComparison({ ...options, review: { modelId: 'chosen', authorize } });
  const planned = await review();
  const rejected = await review(async () => null);
  const wrongPlan = await review(async () => '0'.repeat(64));
  const changedInput = await review(async plan => {
    await fs.writeFile(path.join(root, 'fault.log'), fixture.replace('COMPARISON_RAW_SENTINEL', 'CHANGED_UNSENT_INPUT'));
    return plan.planHash;
  });
  const changedConfig = await review(async plan => {
    const current = await store.read();
    await store.update(options.projectRoot, current.revision, modelEntries(current).map(item => item.id === 'chosen'
      ? { ...item, provider: { ...item.provider, endpoint: 'https://changed.invalid/v1' } } : item), current.defaultModelId);
    return plan.planHash;
  });
  assert.deepEqual([planned, rejected, wrongPlan, changedInput, changedConfig].map(report => report.review.status),
    ['approval-required', 'rejected', 'stale', 'stale', 'stale']);
  assert.notEqual(changedInput.review.plan.planHash, changedConfig.review.plan.planHash);
  assert.equal(planned.review.plan.planHash, rejected.review.plan.planHash);
  for (const report of [planned, rejected, wrongPlan, changedInput, changedConfig]) {
    assert.equal(report.status, 'incomplete');
    assert.equal(report.cases[0].rule.answer.patternId, specific);
    assert.equal(report.cases[0].model.attempts, 0);
    assert.equal(report.cases[0].evidenceDelta.status, 'no-model-answer');
  }
  assert.equal(requests.length, 0);
});

test('模型未配置、服务失败或主动弃权不冒充命中', async t => {
  let failed = true;
  const { options, requests } = await reviewFixture(t, () => failed ? new Response(null, { status: 503 })
    : Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"patternId":null}' } }] }));
  const authorize = async plan => plan.planHash;
  const missing = await runtime.runCrashComparison({ ...options, review: { modelId: 'absent', authorize } });
  const unavailable = await runtime.runCrashComparison({ ...options, review: { modelId: 'chosen', authorize } });
  failed = false;
  const abstained = await runtime.runCrashComparison({ ...options, review: { modelId: 'chosen', authorize } });
  assert.equal(missing.review.status, 'not-configured');
  assert.equal(unavailable.cases[0].model.status, 'unavailable');
  assert.equal(abstained.cases[0].model.reason, 'abstained');
  assert.equal(abstained.cases[0].model.answer, null);
  for (const report of [missing, unavailable, abstained]) assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(requests.length, 2);
});

test('审批期间替换凭据使旧审批失效', async t => {
  const { options, store, requests } = await reviewFixture(t);
  const report = await runtime.runCrashComparison({ ...options, review: {
    modelId: 'chosen', authorize: async plan => {
      const current = await store.read();
      await store.update(options.projectRoot, current.revision, modelEntries(current), current.defaultModelId,
        { modelId: 'chosen', action: 'replace', apiKey: 'frame' });
      return plan.planHash;
    }
  } });
  assert.equal(requests.length, 0);
  assert.equal(report.review.status, 'stale');
  assert.equal(report.cases[0].model.reason, 'approval-stale');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
});

test('没有 Key 时保留规则结果，不向 DSH 请求审批或发送样本', async t => {
  const { options, store, requests } = await reviewFixture(t);
  const current = await store.read();
  await store.update(options.projectRoot, current.revision, modelEntries(current), current.defaultModelId,
    { modelId: 'chosen', action: 'clear' });
  const report = await runtime.runCrashComparison({ ...options, host: 'dsh', review: {
    modelId: 'chosen', authorize: async () => assert.fail('missing key must not request host approval')
  } });
  assert.equal(report.review.status, 'credential-unavailable');
  assert.equal(report.cases[0].model.reason, 'credential-unavailable');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(requests.length, 0);
});

test('在途取消保留真实尝试记录，但迟到响应不能覆盖规则基线', async t => {
  const abort = new AbortController();
  const { options, requests } = await reviewFixture(t, messages => {
    abort.abort();
    const { patternId, evidenceIds } = JSON.parse(response(messages, generic));
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ patternId, evidenceIds }) } }] });
  });
  const report = await runtime.runCrashComparison({ ...options, signal: abort.signal, review: {
    modelId: 'chosen', authorize: async plan => plan.planHash
  } });
  assert.equal(requests.length, 1);
  assert.equal(report.status, 'cancelled');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(report.cases[0].model.status, 'cancelled');
  assert.equal(report.cases[0].model.answer, null);
  assert.equal(report.cases[0].model.attempts, 1);
});

test('批量在整批重新校验之前不发首例，真值即使成功复核也只留本地', async t => {
  const { root, requests } = await reviewFixture(t);
  const other = path.join(root, 'another.log');
  await fs.writeFile(other, fixture + '\nOTHER_SAMPLE');
  await fs.writeFile(path.join(root, 'cases.json'), JSON.stringify({
    schemaVersion: 'quallens.crash-compare-manifest/1', cases: [
      { caseId: 'first', input: 'fault.log', truth: { expectedPattern: specific, verification: 'TRUTH_ONLY_SENTINEL' } },
      { caseId: 'second', input: 'another.log' }
    ]
  }));
  const run = authorize => runtime.runCrashComparison({ projectRoot: root, manifest: 'cases.json',
    review: { modelId: 'chosen', authorize } });
  const blocked = await run(async plan => {
    assert.equal(plan.samples, 2);
    await fs.appendFile(other, '\nCHANGED_AFTER_PLAN');
    return plan.planHash;
  });
  assert.equal(blocked.review.status, 'stale');
  assert.equal(requests.length, 0);
  const usable = await run(async plan => plan.planHash);
  assert.equal(usable.status, 'completed');
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /TRUTH_ONLY_SENTINEL|CHANGED_AFTER_PLAN|another\.log/);
  assert.equal(usable.cases[0].truth.verification, 'TRUTH_ONLY_SENTINEL');
});

test('DeepSeek 和 Anthropic 的协议转换也只发送获准正文', async t => {
  const { store, options, requests } = await reviewFixture(t, messages => {
    const body = requests.at(-1).body;
    const user = body.system === undefined ? messages[1].content : messages[0].content[0].text;
    const { candidates } = JSON.parse(user);
    const { evidenceIds } = candidates.find(item => item.pattern.id === generic);
    const text = JSON.stringify({ patternId: generic, evidenceIds });
    return body.system === undefined
      ? Response.json({ choices: [{ finish_reason: 'stop', message: { content: text } }] })
      : Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
  });
  const current = await store.read();
  const alternate = [
    { ...modelEntry, id: 'ds', provider: { ...modelEntry.provider, type: 'deepseek', endpoint: 'https://api.deepseek.com' } },
    { ...modelEntry, id: 'anth', provider: { ...modelEntry.provider, type: 'anthropic', endpoint: 'https://anth.invalid/v1' } }
  ];
  const models = [...modelEntries(current), ...alternate];
  let revision = current.revision;
  for (const entry of alternate) {
    await store.update(options.projectRoot, revision++, models, current.defaultModelId,
      { modelId: entry.id, action: 'replace', apiKey: 'fixture-only' });
  }
  for (const [modelId, url] of [
    ['ds', 'https://api.deepseek.com/chat/completions'], ['anth', 'https://anth.invalid/v1/messages']
  ]) {
    const result = await runtime.runCrashComparison({ ...options, review: { modelId, authorize: async plan => plan.planHash } });
    assert.equal(result.status, 'completed');
    const { body, url: destination } = requests.at(-1);
    assert.equal(destination, url);
    const messages = body.system === undefined ? body.messages
      : [{ role: 'system', content: body.system }, { role: 'user', content: body.messages[0].content[0].text }];
    assert.equal(stableHash(messages), result.review.plan.payloads[0].payloadHash);
    assert.equal(result.cases[0].model.answer.patternId, generic);
  }
  assert.equal(requests.length, 2);
});

test('新模型响应引用未批准证据或试图改写结论位置时保留规则并拒收', async t => {
  const { options, requests } = await reviewFixture(t, messages => {
    const { evidenceIds } = JSON.parse(response(messages, generic));
    return Response.json({ choices: [{ finish_reason: 'stop', message: {
      content: JSON.stringify(requests.length === 1
        ? { patternId: generic, evidenceIds: [...evidenceIds, 'source:99'] }
        : { patternId: generic, evidenceIds, location: 'UNTRUSTED_LOCATION' })
    } }] });
  });
  for (let i = 0; i < 2; i++) {
    const result = await runtime.runCrashComparison({ ...options, review: { modelId: 'chosen', authorize: async plan => plan.planHash } });
    assert.equal(result.status, 'incomplete');
    assert.equal(result.cases[0].rule.answer.patternId, specific);
    assert.equal(result.cases[0].model.status, 'invalid');
    assert.equal(result.cases[0].model.answer, null);
    assert.doesNotMatch(JSON.stringify(result), /source:99|UNTRUSTED_LOCATION/);
  }
  assert.equal(requests.length, 2);
});
