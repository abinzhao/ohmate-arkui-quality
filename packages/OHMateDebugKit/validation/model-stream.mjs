import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { createAgentModel, runAgent, modelSnapshot, ResourceLocks, probeModel } from '../../agent-runtime/src/index.ts';
import { streamingModel, wireMessage } from '../../agent-runtime/src/providers/streaming.ts';
import { providerCapabilities } from '../../agent-runtime/src/providers/capabilities.ts';
import { anthropicStreamingModel, anthropicMessages } from '../../agent-runtime/src/providers/anthropic.ts';

const project = path.resolve('packages/OHMateDebugKit');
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
    tools: { analysis, configure: async registry => {
      // 大型工具目录会撑大系统消息，使确定性摘录后仍超过80%预算，从而走原生模型摘要。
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
  assert.throws(() => modelSnapshot({ type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'm',
    reasoning: 'medium' }, 0), /MODEL_REASONING/);
  assert.throws(() => modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    reasoning: 'high' }, 0), /MODEL_REASONING/);
  assert.throws(() => createAgentModel({ type: 'anthropic', endpoint: 'https://api.deepseek.com', model: 'm' }),
    /MODEL_ENDPOINT/);
  assert.throws(() => createAgentModel({ type: 'anthropic', endpoint: 'https://example.com', model: 'm' }), /MODEL_ENDPOINT/);
  assert.throws(() => createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    capabilities: { contextTokens: 0 } }), /MODEL_CAPABILITIES/);
  assert.throws(() => createAgentModel({ type: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'm',
    capabilities: { tools: 'yes' } }), /MODEL_CAPABILITIES/);
});

test('Anthropic Messages adapter streams thinking, signature, text and tool args', async () => {
  const previous = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'fixture-anthropic-key-not-real';
  let received;
  const server = await sse((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      received = JSON.parse(body);
      const events = [
        ['message_start', { type: 'message_start', message: { usage: { input_tokens: 9 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先看依赖' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '我来检查。' } }],
        ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'crash.analyze' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"text":' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"x"}' } }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } }],
        ['message_stop', { type: 'message_stop' }]
      ];
      for (const [name, data] of events) response.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      response.end();
    });
  });
  try {
    const model = anthropicStreamingModel({ type: 'anthropic', endpoint: server.url, model: 'claude-test',
      reasoning: 'medium' });
    const events = [];
    for await (const event of model.stream([{ role: 'system', content: '规则' }, { role: 'user', content: '检查' }],
      [{ name: 'crash.analyze', description: '崩溃', parameters: { type: 'object', properties: {} } }],
      new AbortController().signal)) events.push(event);
    assert.deepEqual(events.filter(event => event.type === 'reasoning-delta').map(event => event.text), ['先看依赖']);
    assert.deepEqual(events.filter(event => event.type === 'text-delta').map(event => event.text), ['我来检查。']);
    const end = events.find(event => event.type === 'tool-call-end');
    assert.equal(end.id, 'toolu_1');
    assert.equal(end.arguments, '{"text":"x"}');
    assert.equal(events.at(-1).reason, 'tool-calls');
    assert.deepEqual(events.find(event => event.type === 'usage'), { type: 'usage', inputTokens: 9, outputTokens: 7 });
    assert.equal(received.system, '规则');
    assert.equal(received.thinking.type, 'enabled');
    assert.equal(received.thinking.budget_tokens, 4096);
    assert.equal(received.tools[0].input_schema.type, 'object');
    const state = events.find(event => event.type === 'reasoning-state').state;
    const projected = anthropicMessages([
      { role: 'system', content: '规则' },
      { role: 'assistant', content: '我来检查。', reasoning: state,
        toolCalls: [{ id: 'toolu_1', name: 'crash.analyze', arguments: '{"text":"x"}' }] },
      { role: 'tool', toolCallId: 'toolu_1', content: '观察' }
    ]);
    assert.deepEqual(projected.messages[0].content[0], { type: 'thinking', thinking: '先看依赖', signature: 'sig-1' });
    assert.equal(projected.messages[0].content.some(item => item.type === 'tool_use'), true);
    assert.equal(projected.messages[1].content[0].tool_use_id, 'toolu_1');
  } finally {
    await server.close();
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  }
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

test('Anthropic adapter drives the same agent loop end to end', async () => {
  const previous = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'fixture-anthropic-key-not-real';
  const server = await sse((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const payload = JSON.parse(body), last = payload.messages.at(-1);
      const toolResult = last.content?.find?.(item => item.type === 'tool_result');
      const send = data => response.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
      send({ type: 'message_start', message: { usage: { input_tokens: 5 } } });
      if (!toolResult) {
        send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_loop', name: 'crash.analyze' } });
        send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta',
          partial_json: JSON.stringify({ text: crashLog, modelPolicy: 'none' }) } });
        send({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 3 } });
      } else {
        const id = /tool-[A-Za-z0-9-]+/.exec(toolResult.content)?.[0];
        send({ type: 'content_block_start', index: 0, content_block: { type: 'text' } });
        send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `结论：空值读取。引用 ${id}` } });
        send({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } });
      }
      send({ type: 'message_stop' });
      response.end();
    });
  });
  try {
    const model = anthropicStreamingModel({ type: 'anthropic', endpoint: server.url, model: 'claude-test', reasoning: 'off' });
    const run = await runAgent({ projectRoot: project, prompt: `分析以下日志：\n${crashLog}` },
      { model: { capabilities: model.capabilities, stream: (messages, tools, signal) => model.stream(messages, tools, signal) },
        ...options() });
    assert.equal(run.status, 'completed', JSON.stringify(run.missing));
    assert.equal(run.data.modelMode, 'native-tools');
    assert.deepEqual(run.data.steps.map(step => [step.tool, step.status]), [['crash.analyze', 'completed']]);
  } finally {
    await server.close();
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  }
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

test('a failure during a parallel batch stops scheduling later reads', async () => {
  const controller = new AbortController();
  let started = 0;
  const handler = async (_args, signal) => {
    started++;
    await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('CANCELLED')), { once: true }));
    return { data: {} };
  };
  const running = runAgent({ projectRoot: project, prompt: '取消并行' }, {
    model: batchDriver([{ id: 'c1', name: 'test.p1', arguments: '{}' }, { id: 'c2', name: 'test.p2', arguments: '{}' }]),
    knowledge, maxParallelTools: 1, signal: controller.signal,
    tools: { analysis, configure: async registry => { register(registry, 'test.p1', 'read', handler);
      register(registry, 'test.p2', 'read', handler); } }
  });
  setTimeout(() => controller.abort(Error('CANCELLED')), 20);
  const run = await running;
  assert.equal(run.status, 'cancelled');
  assert.equal(started, 1, 'after cancellation the second read is never started');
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
  const previous = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'fixture-anthropic-key-not-real';
  const anthropic = await sse((_request, response) => {
    response.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 1 } } })}\n\n`);
    response.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })}\n\n`);
    response.end();
  });
  try {
    const model = anthropicStreamingModel({ type: 'anthropic', endpoint: anthropic.url, model: 'claude-test', reasoning: 'off' });
    await assert.rejects(async () => {
      for await (const _event of model.stream([{ role: 'user', content: 'x' }], [], new AbortController().signal)) { /* drain */ }
    }, /MODEL_INCOMPLETE/);
  } finally {
    await anthropic.close();
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  }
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

/** 仅在显式设置 OHMATE_LIVE_EVIDENCE 时记录；只写状态/时延/错误码，不写密钥、推理或请求正文。 */
function recordLive(provider, record) {
  const file = process.env.OHMATE_LIVE_EVIDENCE;
  if (!file) return;
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 首次写入。 */ }
  if (!data || data.schemaVersion !== 'ohmate.live-evidence/1')
    data = { schemaVersion: 'ohmate.live-evidence/1', generatedAt: new Date().toISOString(), runs: [] };
  data.runs = [...(Array.isArray(data.runs) ? data.runs.filter(run => run?.provider !== provider) : []),
    { provider, ...record }];
  data.generatedAt = new Date().toISOString();
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}
async function liveRun(provider, body) {
  const started = Date.now();
  try {
    const usageObserved = await body();
    recordLive(provider, { status: 'success', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started, errorCode: null, usageObserved });
  } catch (error) {
    recordLive(provider, { status: 'failure', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      errorCode: /MODEL_[A-Z_]+|MODEL_HTTP: \d+/.exec(String(error))?.[0] ?? 'UNKNOWN', usageObserved: false });
    throw error;
  }
}

const liveDeepseek = process.env.OHMATE_LIVE_DEEPSEEK === '1' && Boolean(process.env.DEEPSEEK_API_KEY);
test('live DeepSeek replays reasoning across a tool turn', { skip: !liveDeepseek && '未设置 OHMATE_LIVE_DEEPSEEK=1 与 DEEPSEEK_API_KEY' }, async () => {
  await liveRun('deepseek', async () => {
    const model = streamingModel({ type: 'deepseek', endpoint: 'https://api.deepseek.com',
      model: process.env.OHMATE_LIVE_MODEL || 'deepseek-chat', reasoning: 'low' });
    const request = [{ role: 'system', content: '必须调用 project.context 工具，不要直接回答。' },
      { role: 'user', content: '检查工程' }];
    const first = [];
    for await (const event of model.stream(request,
      [{ name: 'project.context', description: '工程上下文', parameters: { type: 'object', properties: {} } }],
      AbortSignal.timeout(45000))) first.push(event);
    const call = first.find(event => event.type === 'tool-call-end');
    const state = first.find(event => event.type === 'reasoning-state');
    assert.ok(call, 'live model must call the tool');
    if (!state) return first.some(event => event.type === 'usage');
    const second = [];
    for await (const event of model.stream([...request,
      { role: 'assistant', content: '', reasoning: state.state, toolCalls: [{ id: call.id, name: call.name, arguments: call.arguments }] },
      { role: 'tool', toolCallId: call.id, content: '工程上下文：ok' }],
    [], AbortSignal.timeout(45000))) second.push(event);
    assert.ok(second.some(event => event.type === 'text-delta' || event.type === 'finish'));
    return second.some(event => event.type === 'usage');
  });
});

const liveAnthropic = process.env.OHMATE_LIVE_ANTHROPIC === '1' && Boolean(process.env.ANTHROPIC_API_KEY);
test('live Anthropic replays thinking signature across a tool turn', { skip: !liveAnthropic && '未设置 OHMATE_LIVE_ANTHROPIC=1 与 ANTHROPIC_API_KEY' }, async () => {
  await liveRun('anthropic', async () => {
    const model = anthropicStreamingModel({ type: 'anthropic', endpoint: 'https://api.anthropic.com',
      model: process.env.OHMATE_LIVE_ANTHROPIC_MODEL || 'claude-sonnet-4-5', reasoning: 'low' });
    const request = [{ role: 'system', content: '必须调用 project.context 工具，不要直接回答。' },
      { role: 'user', content: '检查工程' }];
    const first = [];
    for await (const event of model.stream(request,
      [{ name: 'project.context', description: '工程上下文', parameters: { type: 'object', properties: {} } }],
      AbortSignal.timeout(45000))) first.push(event);
    const call = first.find(event => event.type === 'tool-call-end');
    const state = first.find(event => event.type === 'reasoning-state');
    assert.ok(call, 'live model must call the tool');
    if (!state) return first.some(event => event.type === 'usage');
    const second = [];
    for await (const event of model.stream([...request,
      { role: 'assistant', content: '', reasoning: state.state, toolCalls: [{ id: call.id, name: call.name, arguments: call.arguments }] },
      { role: 'tool', toolCallId: call.id, content: '工程上下文：ok' }],
    [], AbortSignal.timeout(45000))) second.push(event);
    assert.ok(second.some(event => event.type === 'text-delta' || event.type === 'finish'));
    return second.some(event => event.type === 'usage');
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
