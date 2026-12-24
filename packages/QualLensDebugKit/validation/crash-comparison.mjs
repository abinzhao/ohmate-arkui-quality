import test from 'node:test';
import { isolatedModelVault } from './model-vault-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
  assert.deepEqual(result.timing.rule, { samples: 6, p50Ms: 30, p95Ms: 60 });
  assert.deepEqual(result.timing.enhanced, { samples: 6, p50Ms: 35, p95Ms: 65 });
});

const modelEntry = {
  id: 'chosen', name: '选择的测试模型',
  provider: { type: 'openai', endpoint: 'https://fixture.invalid/v1', model: 'fixture',
    credential: { source: 'vault' } }
};

async function reviewFixture(t, reply) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-compare-contract-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new runtime.ConfigStore(root);
  const config = await store.readSnapshot();
  await store.update(config.revision, { ...config, models: [modelEntry, {
    ...modelEntry, id: 'other', provider: { ...modelEntry.provider, endpoint: 'https://other.invalid/v1' }
  }], activeModelId: 'other' });
  await fs.writeFile(path.join(root, 'fault.log'), fixture);
  const requests = [];
  await isolatedModelVault(t, modelEntry.provider, 'fixture-only');
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    requests.push({ url: String(url), redirect: request.redirect, body: JSON.parse(request.body) });
    const messages = requests.at(-1).body.messages;
    if (reply) return reply(messages);
    const { patternId, evidenceIds } = JSON.parse(response(messages, generic));
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ patternId, evidenceIds }) } }] });
  });
  return { root, store, options: { projectRoot: root, input: 'fault.log' }, requests };
}

test('规则可独立完成，不读取损坏的模型配置；规则报告可保存并回读', async t => {
  const { root, requests } = await reviewFixture(t);
  await fs.writeFile(path.join(root, '.quallens/agent/config.json'), '{坏配置');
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
});

test('获准后只向选中服务发送绑定哈希的闭集证据，规则结果仅计算一次', async t => {
  const { options, requests } = await reviewFixture(t);
  let queries = 0, seenPlan;
  const knowledge = { identity: 'fixture-knowledge', search: () => [], issues: () => { queries++; return []; } };
  const report = await runtime.runCrashComparison({ ...options, knowledge, review: {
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
  assert.ok(payload.evidence.some(item => item.id === 'fact:frame:0' && item.kind === 'stack-frame'));
  assert.ok(payload.evidence.some(item => item.id === 'fact:fatalMessage' && item.kind === 'fatal-message-match'));
  assert.doesNotMatch(JSON.stringify(body), /COMPARISON_RAW_SENTINEL|thread:3189|EcmaVM::CheckThread|libark_jsruntime|fault\.log/);
  assert.equal(report.review.status, 'approved');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
  assert.equal(report.cases[0].model.answer.patternId, generic);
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
    const current = await store.readSnapshot();
    await store.update(current.revision, { ...current, models: current.models.map(item => item.id === 'chosen'
      ? { ...item, provider: { ...item.provider, endpoint: 'https://changed.invalid/v1' } } : item) });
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

test('批准后凭据脱敏会改变待发摘要时拒绝发送', async t => {
  const { options, requests } = await reviewFixture(t);
  const report = await runtime.runCrashComparison({ ...options, review: {
    modelId: 'chosen', authorize: async plan => {
      await runtime.modelVault.update(runtime.providerVaultId(modelEntry.provider), Buffer.from('frame'));
      return plan.planHash;
    }
  } });
  assert.equal(requests.length, 0);
  assert.equal(report.review.status, 'stale');
  assert.equal(report.cases[0].model.reason, 'approval-stale');
  assert.equal(report.cases[0].rule.answer.patternId, specific);
});

test('凭据锁定时保留规则结果，不向 DSH 请求审批或发送样本', async t => {
  const { options, requests } = await reviewFixture(t);
  runtime.modelVault.lock();
  const report = await runtime.runCrashComparison({ ...options, host: 'dsh', review: {
    modelId: 'chosen', authorize: async () => assert.fail('locked vault must not request host approval')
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
  const current = await store.readSnapshot();
  const alternate = [
    { ...modelEntry, id: 'ds', provider: { ...modelEntry.provider, type: 'deepseek', endpoint: 'https://api.deepseek.com' } },
    { ...modelEntry, id: 'anth', provider: { ...modelEntry.provider, type: 'anthropic', endpoint: 'https://anth.invalid/v1' } }
  ];
  await store.update(current.revision, { ...current, models: [...current.models, ...alternate] });
  for (const entry of alternate) await runtime.modelVault.update(runtime.providerVaultId(entry.provider), Buffer.from('fixture-only'));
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
