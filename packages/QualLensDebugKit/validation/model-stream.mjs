import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { constants, createHash, createCipheriv, createPublicKey, publicEncrypt, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { ApprovalPolicy, createAgentModel, executeToolDag, runAgent, modelSnapshot, ResourceLocks, probeModel,
  ToolRegistry } from '../../agent-runtime/src/index.ts';
import { streamingModel, wireMessage } from '../../agent-runtime/src/providers/streaming.ts';
import { providerCapabilities } from '../../agent-runtime/src/providers/capabilities.ts';
import { toolNames } from '../../agent-runtime/src/providers/tool-names.ts';
import { providerCredential } from '../../agent-runtime/src/providers/credentials.ts';
import { providerVaultId } from '../../agent-runtime/src/providers/credentials.ts';
import { ModelSecretChannel, ModelVault, modelVault } from '../../agent-runtime/src/providers/vault.ts';
import { ConversationContext } from '../../agent-runtime/src/context/conversation.ts';
import { isolatedModelVault } from './model-vault-fixture.mjs';

const project = path.resolve('packages/QualLensDebugKit');
const packageVersion = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version;
const capabilities = { structuredOutput: true, toolCalling: true, streaming: true, inputModalities: ['text'],
  reasoningLevels: [], contextTokens: null, verification: { method: 'test', verifiedAt: null } };
const knowledge = { identity: 'test-knowledge', search: () => [], catalog: () => ({ items: [] }),
  read: () => ({}), issues: () => [], coverage: () => ({}) };
const analysis = async task => ({ schemaVersion: '1.0', runId: `run-${task}`, taskType: task, producer: 'test',
  projectId: 'project', scope: [], inputHash: 'a'.repeat(64), environment: {}, status: 'completed',
  startedAt: '2026-11-05T00:00:00.000Z', finishedAt: '2026-11-05T00:00:00.000Z',
  findings: [], evidence: [], missing: [], errors: [], data: { status: 'ready', products: [], modules: [] } });
const options = () => ({ knowledge, tools: { analysis } });

async function sse(handler) {
  const server = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/event-stream' }); handler(request, response); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => { server.closeAllConnections(); server.close(); server.unref(); return Promise.resolve(); } };
}
async function raw(handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => { server.closeAllConnections(); server.close(); server.unref(); return Promise.resolve(); } };
}
function scripted(turns, seen = []) {
  return { capabilities, async *stream(messages) {
    seen.push(structuredClone(messages));
    const turn = turns.shift();
    if (!turn) throw Error('NO_TURN');
    yield { type: 'start' };
    if (turn.text) yield { type: 'text-delta', text: turn.text };
    for (const call of turn.calls ?? []) {
      yield { type: 'tool-call-start', id: call.id, name: call.name };
      yield { type: 'tool-call-delta', id: call.id, arguments: call.arguments };
      yield { type: 'tool-call-end', id: call.id, name: call.name, arguments: call.arguments };
    }
    yield { type: 'finish', reason: turn.reason ?? (turn.calls?.length ? 'tool-calls' : 'stop') };
  } };
}
const lastToolId = messages => {
  const message = messages.filter(item => item.role === 'tool').at(-1);
  return message ? /tool-[A-Za-z0-9-]+/.exec(message.content)?.[0] : undefined;
};

test('OpenAI-compatible SSE streams text, reasoning and complete tool arguments', async () => {
  let received;
  const server = await sse((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      received = JSON.parse(body);
      const chunks = [
        { choices: [{ delta: { reasoning_content: '先确认工程' } }] },
        { choices: [{ delta: { content: '我来检查。' } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-a', function: { name: 'project.context', arguments: '{"a":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 12, completion_tokens: 4 } }
      ];
      for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      response.end('data: [DONE]\n\n');
    });
  });
  try {
    const model = streamingModel({ type: 'local', endpoint: server.url, model: 'fixture',
      reasoning: 'low', capabilities: { reasoning: true } }, { toolCalling: true });
    const events = [];
    for await (const event of model.stream([{ role: 'user', content: '检查' }],
      [{ name: 'project.context', description: '工程上下文', parameters: { type: 'object', properties: {} } }],
      new AbortController().signal)) events.push(event);
    assert.deepEqual(events.filter(event => event.type === 'reasoning-delta').map(event => event.text), ['先确认工程']);
    assert.deepEqual(events.filter(event => event.type === 'text-delta').map(event => event.text), ['我来检查。']);
    const end = events.find(event => event.type === 'tool-call-end');
    assert.equal(end.id, 'call-a');
    assert.equal(end.name, 'project.context');
    assert.equal(end.arguments, '{"a":1}');
    assert.equal(events.at(-1).type, 'finish');
    assert.equal(events.at(-1).reason, 'tool-calls');
    assert.deepEqual(events.find(event => event.type === 'usage'), { type: 'usage', inputTokens: 12, outputTokens: 4 });
    assert.equal(events.find(event => event.type === 'reasoning-state').state, '先确认工程');
    assert.equal(received.stream, true);
    assert.equal(received.reasoning_effort, 'low');
    assert.equal(received.tools[0].function.name, 'project.context');
  } finally { await server.close(); }
});

test('provider capability table and reasoning replay stay explicit', () => {
  assert.equal(providerCapabilities({ type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'm' }).toolCalling, true);
  assert.equal(providerCapabilities({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm' }).toolCalling, false);
  assert.equal(providerCapabilities({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm',
    capabilities: { tools: true } }).toolCalling, true);
  const assistant = { role: 'assistant', content: 'x', reasoning: '内部推理', toolCalls: [{ id: 'c', name: 't', arguments: '{}' }] };
  assert.equal(wireMessage(assistant, 'deepseek').reasoning_content, '内部推理');
  assert.equal(wireMessage(assistant, 'local').reasoning_content, undefined);
  assert.equal(wireMessage(assistant, 'deepseek').tool_calls[0].id, 'c');
});

test('remote model calls do not consult legacy environment credentials', async () => {
  const signal = new AbortController().signal;
  const name = 'QUALLENS_LEGACY_TEST_KEY';
  const before = process.env[name];
  process.env[name] = 'synthetic-legacy-key';
  try {
    await assert.rejects(providerCredential({ type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash',
      credential: { source: 'env', name } }, signal), /MODEL_CREDENTIAL/);
  } finally {
    if (before === undefined) delete process.env[name]; else process.env[name] = before;
  }
});

test('DeepSeek Flash exposes its documented window without assuming limits for unknown models', () => {
  const endpoint = 'https://api.deepseek.com';
  const flash = providerCapabilities({ type: 'deepseek', endpoint, model: 'deepseek-flash' });
  assert.equal(flash.contextTokens, 1_000_000);
  assert.deepEqual(flash.reasoningLevels, ['high', 'max']);
  assert.equal(providerCapabilities({ type: 'deepseek', endpoint, model: 'unknown-fixture' }).contextTokens, null);
  assert.equal(providerCapabilities({ type: 'openai', endpoint: 'https://gateway.example/v1',
    model: 'deepseek-flash' }).contextTokens, null);
});

test('vault binds credentials to protocol and endpoint, reopens encrypted, rotates and clears', async t => {
  const provider = { type: 'openai', endpoint: 'https://api.openai.com/v1', model: 'fixture' };
  const credential = 'fixture-key-that-must-not-be-stored-in-plaintext';
  const { home, passphrase } = await isolatedModelVault(t, provider, credential);
  const id = providerVaultId(provider), signal = new AbortController().signal;
  const stored = path.join(home, '.quallens/model-vault/keys.json');
  assert.equal(fs.statSync(stored).mode & 0o077, 0);
  const encrypted = fs.readFileSync(stored, 'utf8');
  assert.ok(!encrypted.includes(credential));
  assert.ok(!encrypted.includes(passphrase));
  assert.equal(await providerCredential({ ...provider, model: 'another' }, signal), credential);
  await assert.rejects(providerCredential({ ...provider, endpoint: 'https://proxy.example/v1' }, signal), /MODEL_CREDENTIAL/);
  await assert.rejects(providerCredential({ ...provider, endpoint: 'https://api.openai.com/v2' }, signal), /MODEL_CREDENTIAL/);
  const session = modelVault.session();
  const other = new ModelVault(() => home);
  other.attach(session);
  modelVault.lock();
  await assert.rejects(other.credential(id), /MODEL_VAULT_LOCKED/);
  await assert.rejects(modelVault.unlock(Buffer.from('incorrect-example-passphrase')), /MODEL_VAULT_UNLOCK/);
  await modelVault.unlock(Buffer.from(passphrase));
  assert.equal(await providerCredential(provider, signal), credential);
  await modelVault.update(id, Buffer.from('replacement-fixture-only'));
  assert.equal(await providerCredential(provider, signal), 'replacement-fixture-only');
  await modelVault.update(id);
  await assert.rejects(providerCredential(provider, signal), /MODEL_CREDENTIAL/);
});

test('sealed credentials bind action and destination and cannot be replayed', () => {
  const channel = new ModelSecretChannel(), id = '1'.repeat(64), different = '2'.repeat(64);
  const secret = 'synthetic-api-value';
  const pack = ({ publicKey, aad, token }) => {
    const key = randomBytes(32), nonce = randomBytes(12);
    const aes = createCipheriv('aes-256-gcm', key, nonce).setAAD(Buffer.from(aad));
    const data = Buffer.concat([aes.update(secret), aes.final()]).toString('base64');
    const wrapped = publicEncrypt({ key: createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' }),
      padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key).toString('base64');
    return { token, key: wrapped, nonce: nonce.toString('base64'), data, tag: aes.getAuthTag().toString('base64') };
  };
  const envelope = pack(channel.issue('probe', id));
  assert.ok(!JSON.stringify(envelope).includes(secret));
  assert.throws(() => channel.open('save', id, envelope), /MODEL_VAULT_SCOPE/);
  assert.throws(() => channel.open('probe', id, envelope), /MODEL_VAULT_SCOPE/);
  assert.throws(() => channel.open('save', different, pack(channel.issue('save', id))), /MODEL_VAULT_SCOPE/);
  const accepted = pack(channel.issue('save', id));
  assert.equal(channel.open('save', id, accepted).toString(), secret);
  assert.throws(() => channel.open('save', id, accepted), /MODEL_VAULT_SCOPE/);
});

test('compaction saves a bounded derived summary and retains stable turn traceability', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-context-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const context = new ConversationContext(root, randomUUID());
  const incoming = await context.read();
  const first = { id: randomUUID(), question: '约束：只读，不修改工程', answer: '决定：沿用现有规则',
    evidence: ['evidence-abc'] };
  const second = { id: randomUUID(), question: '下一轮目标', answer: '保留即将执行的任务', evidence: [] };
  context.add(incoming, first); context.add(incoming, second);
  assert.equal(context.project(incoming, { contextTokens: 1_000_000 }).compacted, 0);
  await context.save(incoming);
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(context.compact({ contextTokens: 1_000_000 }, cancelled.signal));
  assert.equal((await context.read()).revision, 1);
  const usage = await context.compact({ contextTokens: 1_000_000 }, new AbortController().signal);
  assert.equal(usage.compacted, 1);
  const history = context.history(await context.read());
  assert.match(history[0].content, /派生摘要/);
  assert.ok(history[0].content.includes(first.id) && history[0].content.includes('evidence-abc'));
  assert.deepEqual(history.slice(1).map(item => item.content), ['下一轮目标', '保留即将执行的任务']);
  const pressured = await context.read();
  for (let index = 0; index < 8; index++) context.add(pressured, { ...second, id: randomUUID(), question: '预算'.repeat(2500) });
  assert.ok(context.project(pressured, { contextTokens: 24_000 }).compacted > 0);
  assert.ok(JSON.stringify(context.history(pressured)).length <= 28000);
});

const crashLog = [
  'Reason: TypeError',
  'Error name: TypeError',
  'Error message: Cannot read property title of undefined',
  'Stacktrace:',
  '    at build (entry/src/main/ets/pages/Index.ets:12:4)',
  'Timestamp: 2026-11-05 10:00:00'
].join('\n');

test('native loop executes tools, returns them by tool_call_id and accepts a cited answer', async () => {
  const seen = [];
  const driver = {
    capabilities,
    async *stream(messages) {
      seen.push(structuredClone(messages));
      if (seen.length === 1) {
        yield { type: 'start' };
        yield { type: 'text-delta', text: '先解析这份崩溃日志。' };
        yield { type: 'tool-call-start', id: 'call-a', name: 'crash.analyze' };
        yield { type: 'tool-call-delta', id: 'call-a', arguments: JSON.stringify({ text: crashLog, modelPolicy: 'none' }) };
        yield { type: 'tool-call-end', id: 'call-a', name: 'crash.analyze',
          arguments: JSON.stringify({ text: crashLog, modelPolicy: 'none' }) };
        yield { type: 'finish', reason: 'tool-calls' };
        return;
      }
      const id = lastToolId(messages);
      assert.ok(id, 'tool result must carry the registry id');
      yield { type: 'start' };
      yield { type: 'text-delta', text: `结论：空值读取。引用 ${id}` };
      yield { type: 'finish', reason: 'stop' };
    }
  };
  const run = await runAgent({ projectRoot: project, prompt: `分析以下日志：\n${crashLog}` }, { model: driver, ...options() });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  assert.equal(run.data.modelMode, 'native-tools');
  assert.equal(run.data.steps.length, 1);
  assert.equal(run.data.steps[0].tool, 'crash.analyze');
  assert.equal(seen[1].filter(item => item.role === 'tool').at(-1).toolCallId, 'call-a');
});

test('truncated response never executes its tool calls', async () => {
  const driver = scripted([{ text: '未完成', reason: 'length',
    calls: [{ id: 'call-a', name: 'project.context', arguments: '{}' }] }]);
  const run = await runAgent({ projectRoot: project, prompt: '检查工程' }, { model: driver, ...options() });
  assert.equal(run.status, 'incomplete');
  assert.equal(run.data.steps.length, 0, 'length-truncated calls must not run');
  assert.ok(run.missing.some(message => message.includes('长度上限')));
});

test('answer without a real evidence citation stays incomplete', async () => {
  const driver = {
    capabilities,
    async *stream(messages) {
      if (!messages.some(item => item.role === 'tool')) {
        yield { type: 'start' };
        yield { type: 'tool-call-start', id: 'call-a', name: 'project.context' };
        yield { type: 'tool-call-delta', id: 'call-a', arguments: '{}' };
        yield { type: 'tool-call-end', id: 'call-a', name: 'project.context', arguments: '{}' };
        yield { type: 'finish', reason: 'tool-calls' };
        return;
      }
      yield { type: 'start' };
      yield { type: 'text-delta', text: '工程没有问题。' };
      yield { type: 'finish', reason: 'stop' };
    }
  };
  const run = await runAgent({ projectRoot: project, prompt: '检查工程' }, { model: driver, ...options() });
  assert.equal(run.status, 'incomplete');
  assert.ok(run.missing.some(message => message.includes('引用')));
});

test('Agent 流式正文与推理保留余量、完整字符及脱敏结果', async () => {
  const prefix = '文'.repeat(239);
  const tail = '结'.repeat(470) + '尾';
  const updates = { text: [], reasoning: [] };
  const driver = { capabilities, async *stream() {
    yield { type: 'start' };
    yield { type: 'text-delta', text: prefix + '\ud83d' };
    yield { type: 'reasoning-delta', text: '推'.repeat(235) + ' password=fixture-placeholder ' + tail };
    yield { type: 'text-delta', text: '\ude42' + tail };
    for (const text of ['甲', '乙', '丙']) yield { type: 'text-delta', text };
    yield { type: 'finish', reason: 'stop' };
  } };
  const run = await runAgent({ projectRoot: project, prompt: '流式预览' }, { model: driver, ...options(),
    onDelta: (kind, text, step) => { assert.equal(step, 1); updates[kind].push(text); } });
  assert.equal(updates.text.join(''), prefix + '🙂' + tail + '甲乙丙');
  assert.equal(updates.reasoning.join(''), '推'.repeat(235) + ' password=[redacted] ' + tail);
  assert.ok([...updates.text, ...updates.reasoning].every(chunk => chunk.length <= 240 && chunk.isWellFormed()));
  assert.equal(run.status, 'completed');
  assert.equal(run.data.answer, updates.text.join(''));
});

test('Agent 慢流在结束前刷新并丢弃取消后的增量', async () => {
  const controller = new AbortController();
  const pending = Promise.withResolvers();
  const updates = [];
  const driver = { capabilities, async *stream(_messages, _tools, signal) {
    yield { type: 'text-delta', text: '先显示' };
    signal.addEventListener('abort', pending.resolve, { once: true });
    const deadline = setTimeout(pending.resolve, 1550);
    try { await pending.promise; } finally { clearTimeout(deadline); }
    yield { type: 'text-delta', text: '迟到' };
    yield { type: 'finish', reason: 'stop' };
  } };
  const run = await runAgent({ projectRoot: project, prompt: '慢流' }, { model: driver, ...options(), signal: controller.signal,
    onDelta: (_kind, text) => { updates.push(text); controller.abort(); },
    modelTimeoutMs: 1500,
  });
  assert.deepEqual(updates, ['先显示']);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.data.answer, '');
});

test('cancelling a stream ends the turn as cancelled without publishing an answer', async () => {
  const controller = new AbortController();
  const driver = {
    capabilities,
    async *stream(_messages, _tools, signal) {
      yield { type: 'start' };
      yield { type: 'text-delta', text: '部分' };
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED')), { once: true }));
    }
  };
  const running = runAgent({ projectRoot: project, prompt: '检查工程' }, { model: driver, ...options(), signal: controller.signal });
  setTimeout(() => controller.abort(Error('CANCELLED')), 10);
  const run = await running;
  assert.equal(run.status, 'cancelled');
  assert.equal(run.data.answer, '');
});

test('native compaction uses the same stream without tools', async () => {
  const history = [
    { role: 'user', content: 'h1'.repeat(3500) },
    { role: 'assistant', content: 'h2'.repeat(3500) },
    { role: 'user', content: 'h3'.repeat(3500) },
    { role: 'assistant', content: 'h4'.repeat(3500) }
  ];
  const driver = {
    capabilities,
    async *stream(messages, tools) {
      if (tools.length === 0) {
        yield { type: 'start' };
        yield { type: 'text-delta', text: '历史摘要' };
        yield { type: 'finish', reason: 'stop' };
        return;
      }
      const id = lastToolId(messages);
      if (!id) {
        yield { type: 'start' };
        yield { type: 'tool-call-start', id: 'call-big', name: 'test.big' };
        yield { type: 'tool-call-delta', id: 'call-big', arguments: '{}' };
        yield { type: 'tool-call-end', id: 'call-big', name: 'test.big', arguments: '{}' };
        yield { type: 'finish', reason: 'tool-calls' };
        return;
      }
      yield { type: 'start' };
      yield { type: 'text-delta', text: `结论。引用 ${id}` };
      yield { type: 'finish', reason: 'stop' };
    }
  };
  const run = await runAgent({
    projectRoot: project,
    prompt: 'p'.repeat(16000),
    history,
    userContext: { memory: 'm'.repeat(16000), rules: 'r'.repeat(16000) }
  }, { model: driver, knowledge,
    modelSnapshot: modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm',
      capabilities: { contextTokens: 65536 } }, 0),
    tools: { analysis, configure: async registry => {
      // 小上下文模型会先触发确定性摘录，再触发原生模型摘要；工具目录不再进入 system prompt。
      for (let index = 0; index < 16; index++) registry.register({ id: `test.catalog${index}`, version: '1',
        description: 'd'.repeat(1900), inputSchema: { type: 'object', additionalProperties: false, properties: {} },
        outputSchema: {}, effect: 'read', requiredCapabilities: [], timeoutMs: 5000, outputLimit: 1024, resourceLocks: [] },
      () => ({ data: {} }));
      registry.register({ id: 'test.big', version: '1', description:  '大观察',
        inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
        effect: 'read', requiredCapabilities: [], timeoutMs: 5000, outputLimit: 1024 * 1024, resourceLocks: [] },
      () => ({ data: { text: 'x'.repeat(1000) } }));
    } } });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  assert.equal(run.data.contextUsage.summaries, 1);
  assert.equal(run.data.steps[0].tool, 'test.big');
});

test('capability overrides select the transport and reject unsupported combinations', () => {
  const local = createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm' });
  assert.equal(local.capabilities.toolCalling, false);
  assert.equal(typeof local.complete, 'function');
  const native = createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm',
    reasoning: 'low', capabilities: { tools: true, reasoning: true, contextTokens: 32000 } });
  assert.equal(native.capabilities.toolCalling, true);
  assert.equal(native.capabilities.contextTokens, 32000);
  assert.equal(typeof native.stream, 'function');
  assert.deepEqual(modelSnapshot({ type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash',
    reasoning: 'medium' }, 0).capabilities.reasoningLevels, ['high', 'max']);
  assert.throws(() => modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    reasoning: 'high' }, 0), /MODEL_REASONING/);
  assert.throws(() => createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    capabilities: { contextTokens: 0 } }), /MODEL_CAPABILITIES/);
  assert.throws(() => createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    capabilities: { tools: 'yes' } }), /MODEL_CAPABILITIES/);
});

test('first-event and idle timeouts fail fast without publishing an answer', async () => {
  const silent = await sse(() => {});
  try {
    const model = streamingModel({ type: 'local', endpoint: silent.url, model: 'm' }, { toolCalling: true },
      { timeouts: { firstEventMs: 40, idleMs: 40 } });
    await assert.rejects(async () => {
      for await (const _event of model.stream([{ role: 'user', content: 'x' }], [], new AbortController().signal)) { /* drain */ }
    }, /MODEL_TIMEOUT/);
  } finally { await silent.close(); }
  const stalled = await sse((_request, response) => {
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '半' } }] })}\n\n`);
  });
  try {
    const model = streamingModel({ type: 'local', endpoint: stalled.url, model: 'm' }, { toolCalling: true },
      { timeouts: { firstEventMs: 200, idleMs: 40 } });
    await assert.rejects(async () => {
      for await (const _event of model.stream([{ role: 'user', content: 'x' }], [], new AbortController().signal)) { /* drain */ }
    }, /MODEL_TIMEOUT/);
  } finally { await stalled.close(); }
});

test('loop-level model timeout ends incomplete with no answer', async () => {
  const driver = {
    capabilities,
    async *stream(_messages, _tools, signal) {
      yield { type: 'start' };
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED')), { once: true }));
    }
  };
  const run = await runAgent({ projectRoot: project, prompt: '超时' },
    { model: driver, ...options(), modelTimeoutMs: 40 });
  assert.equal(run.status, 'incomplete');
  assert.equal(run.data.answer, '');
});

function batchDriver(calls) {
  return { capabilities, async *stream(messages) {
    if (!messages.some(message => message.role === 'tool')) {
      yield { type: 'start' };
      for (const call of calls) {
        yield { type: 'tool-call-start', id: call.id, name: call.name };
        yield { type: 'tool-call-delta', id: call.id, arguments: call.arguments };
        yield { type: 'tool-call-end', id: call.id, name: call.name, arguments: call.arguments };
      }
      yield { type: 'finish', reason: 'tool-calls' };
      return;
    }
    const ids = messages.filter(message => message.role === 'tool')
      .map(message => /tool-[A-Za-z0-9-]+/.exec(message.content)?.[0]).filter(Boolean);
    yield { type: 'start' };
    yield { type: 'text-delta', text: `结论。引用 ${ids.join(' ')}` };
    yield { type: 'finish', reason: 'stop' };
  } };
}
function register(registry, id, effect, handler) {
  registry.register({ id, version: '1', description: id, inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: {}, effect, requiredCapabilities: [], timeoutMs: 5000, outputLimit: 1024 * 1024, resourceLocks: [] }, handler);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('conflict-free read tools run in parallel and keep call order', async () => {
  let started = 0, release;
  const both = new Promise(resolve => { release = resolve; });
  const handler = async () => {
    started++;
    if (started === 2) release();
    // 串行时第二个永远不开始，这里会先超时失败，从而证明没有并行。
    await Promise.race([both, sleep(150).then(() => { throw Error('SERIAL'); })]);
    return { data: { ok: true } };
  };
  const calls = [{ id: 'c1', name: 'test.par1', arguments: '{}' }, { id: 'c2', name: 'test.par2', arguments: '{}' }];
  const run = await runAgent({ projectRoot: project, prompt: '并行' }, {
    model: batchDriver(calls), knowledge,
    tools: { analysis, configure: async registry => { register(registry, 'test.par1', 'read', handler);
      register(registry, 'test.par2', 'read', handler); } }
  });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  assert.deepEqual(run.data.steps.map(step => [step.tool, step.status]),
    [['test.par1', 'completed'], ['test.par2', 'completed']]);
  assert.equal(run.data.timing.modelCalls, 0, 'test driver does not report usage');
  assert.deepEqual(run.data.timing.parallel, { batches: 1, calls: 2, maxConcurrent: 2 });
});

test('mixed read and write tools stay serial', async () => {
  const order = [];
  const run = await runAgent({ projectRoot: project, prompt: '串行' }, {
    model: batchDriver([{ id: 'c1', name: 'test.read', arguments: '{}' }, { id: 'c2', name: 'test.write', arguments: '{}' }]),
    knowledge,
    tools: { analysis, configure: async registry => {
      register(registry, 'test.read', 'read', async () => { order.push('read:start'); await sleep(40); order.push('read:end'); return { data: {} }; });
      register(registry, 'test.write', 'build', async () => { order.push('write:start'); order.push('write:end'); return { data: {} }; });
    } }
  });
  assert.equal(run.status, 'incomplete', 'side-effect tool is denied without approval');
  assert.deepEqual(order, ['read:start', 'read:end'], 'read completes before the write attempt');
  assert.deepEqual(run.data.steps.map(step => [step.tool, step.status]),
    [['test.read', 'completed'], ['test.write', 'rejected']]);
});

test('only read tools without resource locks are parallelised', async () => {
  const order = [];
  const run = await runAgent({ projectRoot: project, prompt: '锁冲突' }, {
    model: batchDriver([{ id: 'c1', name: 'test.locked1', arguments: '{}' }, { id: 'c2', name: 'test.locked2', arguments: '{}' }]),
    knowledge,
    tools: { analysis, locks: new ResourceLocks(project), configure: async registry => {
      for (const id of ['test.locked1', 'test.locked2']) registry.register({ id, version: '1', description: id,
        inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
        effect: 'read', requiredCapabilities: [], timeoutMs: 5000, outputLimit: 1024, resourceLocks: ['project:files'] },
      async () => { order.push(`${id}:start`); await sleep(30); order.push(`${id}:end`); return { data: {} }; });
    } }
  });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  assert.deepEqual(order, ['test.locked1:start', 'test.locked1:end', 'test.locked2:start', 'test.locked2:end']);
});

for (const first of ['completed', 'failed', 'throw', 'incomplete', 'cancelled', 'invalid']) {
  test(`P1-16 serial ${first}: only usable input reaches host approval and the bound writer`, async () => {
    const calls = [], seen = [], policy = new ApprovalPolicy(), root = fs.realpathSync(project);
    const run = await runAgent({ projectRoot: root, prompt: '检查本地质量摘要' }, {
      knowledge, model: scripted([{ calls: [
        { id: 'check', name: 'test.check', arguments: first === 'invalid' ? '[]' : '{}' },
        { id: 'report', name: 'test.report', arguments: '{}' },
      ] }, { text: '检查结束' }], seen),
      tools: { analysis, policy, locks: { projectRoot: root, acquire: async () => ({ release() {} }) },
        onApproval: request => { calls.push('approval'); policy.respond(request.id, 'approve'); },
        configure: async registry => {
          register(registry, 'test.check', 'read', () => {
            calls.push('check');
            if (first === 'throw') throw Error('FIXTURE_FAILURE');
            return { status: first, data: { checked: first === 'completed' } };
          });
          registry.register({ id: 'test.report', version: '1', description: 'local report fixture', effect: 'build',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
            requiredCapabilities: [], resourceLocks: ['fixture:report'], timeoutMs: 5000, outputLimit: 1024 },
          () => { calls.push('report'); return { data: {} }; },
          { projectRoot: root, targets: [root], configRevision: 1, executableHash: 'a'.repeat(64) });
        } }
    });
    assert.deepEqual(calls, first === 'completed' ? ['check', 'approval', 'report'] : first === 'invalid' ? [] : ['check']);
    if (first === 'cancelled') { assert.equal(run.status, 'cancelled'); return; }
    const replies = seen[1].filter(message => message.role === 'tool');
    assert.deepEqual(replies.map(reply => reply.toolCallId), ['check', 'report']);
    if (first !== 'completed') {
      assert.equal(run.status, 'incomplete');
      assert.match(replies[1].content, /TOOL_NOT_EXECUTED/);
      assert.equal(run.data.steps.some(step => step.tool === 'test.report'), false);
    }
  });
}

test('P1-16 parallel failure drains launched reads in model order but never starts queued reads', async () => {
  const started = [], events = [], seen = [];
  const names = ['test.slow', 'test.failed', 'test.queued'];
  const run = await runAgent({ projectRoot: project, prompt: '并行检查' }, {
    knowledge, maxParallelTools: 2,
    model: scripted([{ calls: names.map(name => ({ id: name, name, arguments: '{}' })) }, { text: '检查结束' }], seen),
    onEvent: event => { if (event.phase === 'tool-start') events.push(event.text.split(' ')[0]); },
    tools: { analysis, configure: async registry => {
      for (const name of names) register(registry, name, 'read', async () => {
        started.push(name);
        if (name === names[0]) await new Promise(resolve => setImmediate(resolve));
        return { data: {}, status: name === names[1] ? 'failed' : 'completed' };
      });
    } }
  });
  assert.deepEqual(started, names.slice(0, 2));
  assert.deepEqual(events, started);
  assert.deepEqual(run.data.steps.map(step => [step.tool, step.status]), [[names[0], 'completed'], [names[1], 'rejected']]);
  const replies = seen[1].filter(message => message.role === 'tool');
  assert.deepEqual(replies.map(message => message.toolCallId), names);
  assert.match(replies[1].content, /TOOL_ERROR/);
  assert.match(replies[2].content, /TOOL_NOT_EXECUTED/);
  assert.deepEqual([run.data.toolGraph.calls, run.data.toolGraph.skipped], [2, 1]);
  assert.equal(run.evidence.length, 1);
});

test('P1-16 a cited independent read cannot turn a partially failed batch into a complete run', async () => {
  const names = ['test.checked', 'test.unavailable'];
  const run = await runAgent({ projectRoot: project, prompt: '检查两份质量记录' }, {
    knowledge, model: batchDriver(names.map(name => ({ id: name, name, arguments: '{}' }))),
    tools: { analysis, configure: async registry => {
      register(registry, names[0], 'read', () => ({ data: {} }));
      register(registry, names[1], 'read', () => ({ status: 'failed', data: null, missing: ['fixture unavailable'] }));
    } }
  });
  assert.equal(run.data.toolGraph.skipped, 0);
  assert.equal(run.evidence.length, 1);
  assert.match(run.data.answer, new RegExp(run.evidence[0].id));
  assert.equal(run.status, 'incomplete');
  assert.match(run.missing.join(' '), /test\.unavailable/);
});

test('P1-16 pending approval is not usable input for a second approval', async () => {
  const root = fs.realpathSync(project), calls = [], asked = [], policy = new ApprovalPolicy();
  const names = ['test.firstReport', 'test.secondReport'];
  const run = await runAgent({ projectRoot: root, prompt: '检查批准状态' }, {
    knowledge, model: batchDriver(names.map(name => ({ id: name, name, arguments: '{}' }))),
    tools: { analysis, policy, locks: { projectRoot: root },
      journal: { append: async (type, record) => { if (type === 'pipeline' && record.asked) asked.push(record.toolId); },
        checkpoint: async () => {} },
      configure: async registry => {
        for (const id of names) registry.register({ id, version: '1', description: id, effect: 'build',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
          resourceLocks: ['fixture:report'], requiredCapabilities: [], timeoutMs: 5000, outputLimit: 1024 },
        () => { calls.push(id); return { data: {} }; },
        { projectRoot: root, targets: [root], configRevision: 1, executableHash: 'a'.repeat(64) });
      } }
  });
  assert.deepEqual(asked, names.slice(0, 1));
  assert.deepEqual(calls, []);
  assert.equal(run.status, 'incomplete');
});

for (const mode of ['failed', 'throw', 'retry', 'cancelled']) {
  test(`P1-16 DAG ${mode}: only a successful attempt feeds dependent arguments`, async () => {
    const calls = [], resolved = [];
    const node = (id, extra = {}) => ({ id, toolId: id, args: {}, effect: 'read', ...extra });
    const dag = await executeToolDag([node('check', { maxRetries: mode === 'retry' || mode === 'cancelled' ? 1 : 0 }),
      node('report', { effect: 'build', dependsOn: ['check'], resolveArgs: done => {
        resolved.push(done.check); return { checked: done.check.status };
      } }), node('independent')], async n => {
      calls.push(n.id);
      if (n.id === 'check') {
        if (mode === 'throw') throw Error('FIXTURE_FAILURE');
        if (mode !== 'retry' || calls.length === 1) return { status: mode === 'cancelled' ? mode : 'failed' };
      }
      return { status: 'completed' };
    }, { maxConcurrent: 1, resultStatus: result => result.status, continueIndependentReads: true });
    assert.equal(dag.outcomes.check.status, mode === 'throw' ? 'failed' : mode === 'retry' ? 'completed' : mode);
    assert.equal(dag.stats.retries, Number(mode === 'retry'));
    assert.equal(dag.outcomes.check.attempts, mode === 'retry' ? 2 : 1);
    assert.equal(dag.outcomes.report.status, mode === 'retry' ? 'completed' : 'skipped');
    assert.deepEqual(resolved, mode === 'retry' ? [{ status: 'completed' }] : []);
    assert.equal(calls.filter(name => name === 'report').length, Number(mode === 'retry'));
    assert.equal(calls.filter(name => name === 'independent').length, Number(mode !== 'cancelled'));
    if (mode === 'failed') assert.deepEqual(dag.outcomes.check.result, { status: 'failed' });
  });
}

test('P1-16 cancelled read never journals its late success as a completed result', async () => {
  const records = [], started = Promise.withResolvers(), finish = Promise.withResolvers();
  const registry = new ToolRegistry({ journal: { append: async (type, record) => records.push({ type, ...record }) } });
  register(registry, 'test.read', 'read', async () => { started.resolve(); return finish.promise; });
  const controller = new AbortController();
  const pending = registry.execute('id', 'test.read', {}, controller.signal);
  await started.promise;
  controller.abort(Error('CANCELLED'));
  await assert.rejects(pending, /CANCELLED/);
  finish.resolve({ data: { late: true } });
  await registry.drain();
  assert.deepEqual(records.filter(r => r.type === 'result').map(r => r.status), ['cancelled']);
});

test('P1-16 cancelling a parallel batch retains the prior read and stops later reads', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers();
  let started = 0;
  const handler = async (_args, signal) => {
    started++;
    entered.resolve();
    await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED')), { once: true }));
    return { data: {} };
  };
  const running = runAgent({ projectRoot: project, prompt: '取消并行' }, {
    model: batchDriver(['test.done', 'test.p1', 'test.p2'].map(name => ({ id: name, name, arguments: '{}' }))),
    knowledge, maxParallelTools: 1, signal: controller.signal,
    tools: { analysis, configure: async registry => { register(registry, 'test.done', 'read', () => ({ data: {} }));
      register(registry, 'test.p1', 'read', handler);
      register(registry, 'test.p2', 'read', handler); } }
  });
  await entered.promise;
  controller.abort(Error('CANCELLED'));
  const run = await running;
  assert.equal(run.status, 'cancelled');
  assert.equal(started, 1, 'after cancellation the second read is never started');
  assert.deepEqual(run.evidence.map(item => item.source), ['test.done']);
});

test('HTTP failures are terminal and never retried', async () => {
  for (const status of [401, 429, 500]) {
    let requests = 0;
    const server = await raw((_request, response) => {
      requests++;
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end('{"error":"fixture"}');
    });
    try {
      const model = streamingModel({ type: 'local', endpoint: server.url, model: 'm' }, { toolCalling: true });
      await assert.rejects(async () => {
        for await (const _event of model.stream([{ role: 'user', content: 'x' }], [], new AbortController().signal)) { /* drain */ }
      }, new RegExp(`MODEL_HTTP: ${status}`));
      assert.equal(requests, 1, 'failed request is not retried automatically');
    } finally { await server.close(); }
  }
});

test('truncated streams fail instead of becoming a clean stop', async () => {
  const openai = await sse((_request, response) => {
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '半' } }] })}\n\n`);
    response.end();
  });
  try {
    const model = streamingModel({ type: 'local', endpoint: openai.url, model: 'm' }, { toolCalling: true });
    await assert.rejects(async () => {
      for await (const _event of model.stream([{ role: 'user', content: 'x' }], [], new AbortController().signal)) { /* drain */ }
    }, /MODEL_INCOMPLETE/);
  } finally { await openai.close(); }
});

test('model probe sends one minimal request and reports capabilities', async () => {
  let requests = 0, received;
  const server = await raw((request, response) => {
    requests++;
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      received = JSON.parse(body);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"ok":true}');
    });
  });
  try {
    const probe = await probeModel({ type: 'local', endpoint: server.url, model: 'm', reasoning: 'low',
      capabilities: { tools: true, reasoning: true, contextTokens: 32000 } });
    assert.equal(probe.ok, true);
    assert.equal(probe.tools, true);
    assert.deepEqual(probe.reasoning, ['low', 'medium', 'high']);
    assert.equal(requests, 1);
    assert.equal(received.max_tokens, 1);
    assert.equal(received.stream, false);
    assert.equal(received.tools, undefined, 'probe must not declare tools');
  } finally { await server.close(); }
  const denied = await raw((_request, response) => { response.writeHead(429, { 'content-type': 'application/json' }); response.end(); });
  try {
    const probe = await probeModel({ type: 'local', endpoint: denied.url, model: 'm' });
    assert.equal(probe.ok, false);
    assert.equal(probe.status, 429);
    assert.match(probe.error, /MODEL_HTTP: 429/);
  } finally { await denied.close(); }
});

test('usage is reported only when the provider supplies it', async () => {
  const driver = { capabilities, async *stream() {
    yield { type: 'start' };
    yield { type: 'text-delta', text: '完成' };
    yield { type: 'usage', inputTokens: 12, outputTokens: 7 };
    yield { type: 'finish', reason: 'stop' };
  } };
  const run = await runAgent({ projectRoot: project, prompt: '用量' }, { model: driver, ...options() });
  assert.equal(run.status, 'completed');
  assert.equal(run.data.timing.modelCalls, 1);
  assert.equal(run.data.timing.usage.input, 12);
  assert.equal(run.data.timing.usage.output, 7);
  const silent = { capabilities, async *stream() {
    yield { type: 'start' }; yield { type: 'text-delta', text: '完成' }; yield { type: 'finish', reason: 'stop' };
  } };
  const absent = await runAgent({ projectRoot: project, prompt: '无用量' }, { model: silent, ...options() });
  assert.equal(absent.data.timing.usage.input, null);
  assert.equal(absent.data.timing.usage.output, null);
  assert.equal(absent.data.timing.modelCalls, 0);
});

/** 仅在显式设置 QUALLENS_LIVE_EVIDENCE 时记录；只写状态/时延/错误码，不写密钥、推理或请求正文。 */
function recordLive(provider, record) {
  const file = process.env.QUALLENS_LIVE_EVIDENCE;
  if (!file) return;
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 首次写入。 */ }
  if (!data || data.schemaVersion !== 'quallens.live-evidence/1')
    data = { schemaVersion: 'quallens.live-evidence/1', generatedAt: new Date().toISOString(), runs: [] };
  data.runs = [...(Array.isArray(data.runs) ? data.runs.filter(run => run?.provider !== provider) : []),
    { provider, ...record }];
  data.generatedAt = new Date().toISOString();
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}
async function liveRun(provider, body) {
  const started = Date.now();
  try {
    const observed = await body();
    const pluginSha256 = createHash('sha256').update(fs.readFileSync(
      path.resolve(`adapters/deveco/build/distributions/quallens-deveco-plugin-${packageVersion}.zip`))).digest('hex');
    recordLive(provider, { status: 'success', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started, errorCode: null, pluginSha256, ...observed });
  } catch (error) {
    recordLive(provider, { status: 'failure', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      errorCode: /MODEL_[A-Z_]+|MODEL_HTTP: \d+/.exec(String(error))?.[0] ?? 'UNKNOWN', usageObserved: false });
    throw error;
  }
}

const liveDeepseek = process.argv.includes('--credential-file');
test('live DeepSeek replays reasoning across a tool turn', { skip: !liveDeepseek && '未显式提供 --credential-file' }, async t => {
  const provider = { type: 'deepseek', endpoint: 'https://api.deepseek.com',
    model: process.env.QUALLENS_LIVE_MODEL || 'deepseek-flash', reasoning: 'high' };
  const fd = fs.openSync(path.resolve('.local-model-key'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 4096 || (stat.mode & 0o077)) throw Error('MODEL_CREDENTIAL_FILE_PERMISSIONS');
    await isolatedModelVault(t, provider, fs.readFileSync(fd, 'utf8').trim());
  } finally { fs.closeSync(fd); }
  await liveRun('deepseek', async () => {
    const model = streamingModel(provider);
    const tools = [{ name: 'project.context', description: '工程上下文', parameters: { type: 'object', properties: {} } }];
    const alias = toolNames('deepseek', [], tools).encode(tools[0].name);
    const request = [{ role: 'system', content: `必须调用已注册的 ${alias} 工具，不要直接回答。` },
      { role: 'user', content: '检查工程' }];
    const first = [];
    for await (const event of model.stream(request, tools, AbortSignal.timeout(45000))) first.push(event);
    const call = first.find(event => event.type === 'tool-call-end');
    const state = first.find(event => event.type === 'reasoning-state');
    assert.ok(call, 'live model must call the tool');
    assert.equal(call.name, 'project.context');
    assert.equal(first.at(-1)?.reason, 'tool-calls');
    assert.deepEqual(JSON.parse(call.arguments), {});
    const second = [];
    for await (const event of model.stream([...request,
      { role: 'assistant', content: '', ...(state ? { reasoning: state.state } : {}),
        toolCalls: [{ id: call.id, name: call.name, arguments: call.arguments }] },
      { role: 'tool', toolCallId: call.id, content: '工程上下文：ok' }],
    [], AbortSignal.timeout(45000))) second.push(event);
    assert.ok(second.filter(event => event.type === 'text-delta').map(event => event.text).join('').trim());
    assert.equal(second.at(-1)?.reason, 'stop');
    return { usageObserved: second.some(event => event.type === 'usage'), toolTurns: 2, toolResultReplayed: true,
      reasoningReplayed: Boolean(state) };
  });
});

test('DeepSeek configuration keeps native tools and reasoning capabilities', () => {
  const driver = createAgentModel({ type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-chat' });
  assert.equal(driver.capabilities.toolCalling, true);
  assert.equal(typeof driver.stream, 'function');
  const local = createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' });
  assert.equal(local.capabilities.toolCalling, false);
  assert.equal(typeof local.complete, 'function');
  assert.equal(local.stream, undefined);
});

test('parallel read tools do not collide on development exposure', async () => {
  const driver = { capabilities, async *stream(messages) {
    const observations = messages.filter(message => message.role === 'tool');
    if (observations.length) {
      const ids = observations.map(message => /工具观察 ([^\s]+)/.exec(message.content)?.[1]).filter(Boolean);
      yield { type: 'start' };
      yield { type: 'text-delta', text: `结论。引用 ${ids.join(' ')}` };
      yield { type: 'finish', reason: 'stop' };
      return;
    }
    yield { type: 'start' };
    for (const [index, path] of ['oh-package.json5', 'hvigorfile.ts'].entries()) {
      const id = `call-${index}`;
      yield { type: 'tool-call-start', id, name: 'source.read' };
      yield { type: 'tool-call-delta', id, arguments: JSON.stringify({ path }) };
      yield { type: 'tool-call-end', id, name: 'source.read', arguments: JSON.stringify({ path }) };
    }
    yield { type: 'finish', reason: 'tool-calls' };
  } };
  const run = await runAgent({ projectRoot: project, prompt: '读取两个文件' }, { model: driver, knowledge, tools: { analysis } });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  assert.equal(run.data.steps.filter(step => step.status === 'completed').length, 2);
  assert.equal(run.attempts?.length ?? 0, 0);
});

test('image messages project to OpenAI-compatible image content blocks', () => {
  const wire = wireMessage({ role: 'user', content: '看图', images: [{ mediaType: 'image/png', base64: 'AAAA' }] }, 'deepseek');
  assert.ok(Array.isArray(wire.content));
  assert.deepEqual(wire.content[0], { type: 'text', text: '看图' });
  assert.equal(wire.content[1].type, 'image_url');
  assert.match(wire.content[1].image_url.url, /^data:image\/png;base64,AAAA$/);
  const local = modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'm',
    capabilities: { images: true } }, 0);
  assert.deepEqual(local.capabilities.inputModalities, ['text', 'image']);
});
