import test from 'node:test';
import { isolatedModelSettings } from './model-settings-fixture.mjs';
import assert from 'node:assert/strict';
import * as runtime from '../../agent-runtime/src/index.ts';
import * as providers from '../../agent-runtime/src/index.ts';
import { crash } from '../../core/src/crash.ts';

test('removed model provider has no new execution entry', () => {
  for (const removed of ['traeModel', 'traeTextModel', 'discoverTrae']) assert.equal(providers[removed], undefined);
  assert.equal(typeof runtime.createTextModel, 'function');
  assert.throws(() => runtime.createTextModel({ type: 'trae-cli', enabled: true }), /MODEL_PROVIDER/);
});
test('Core no longer fetches a model from a legacy endpoint', async t => {
  let requested = false;
  t.mock.method(globalThis, 'fetch', async () => { requested = true; throw Error('unexpected I/O'); });
  await assert.rejects(crash({ projectRoot: '.', text: 'TypeError: value is undefined',
    model: { endpoint: 'http://127.0.0.1:11434/v1', model: 'local' } }), /MODEL_TRANSPORT_REQUIRED/);
  assert.equal(requested, false);
});
test('local and remote configuration reject unknown providers, secrets and invalid endpoints', () => {
  assert.equal(typeof runtime.createTextModel, 'function');
  for (const config of [
    { type: 'other', endpoint: 'http://127.0.0.1', model: 'm' },
    { type: 'local', endpoint: 'https://example.org', model: 'm' },
    { type: 'local', endpoint: 'http://user@127.0.0.1', model: 'm' },
    { type: 'local', endpoint: 'http://localhost', model: 'm' },
    { type: 'local', endpoint: 'http://127.0.0.1', model: 'bad model' },
    { type: 'deepseek', endpoint: 'http://api.deepseek.com', model: 'm' },
    { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'm', apiKey: 'fixture-secret' }
  ]) assert.throws(() => runtime.createTextModel(config));
});
test('local transport uses bounded JSON, refuses truncation and aborts before sending', async t => {
  assert.equal(typeof runtime.createTextModel, 'function');
  const calls = [];
  let response = { choices: [{ finish_reason: 'stop', message: { content: '{"answer":"ok"}' } }] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), ...options }); return Response.json(response);
  });
  const model = runtime.createTextModel({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' });
  assert.equal(await model.complete([{ role: 'user', content: 'hello' }], new AbortController().signal), '{"answer":"ok"}');
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(calls[0].redirect, 'error');
  assert.equal(JSON.parse(calls[0].body).stream, false);
  response.choices[0].finish_reason = 'length';
  await assert.rejects(model.complete([], new AbortController().signal), /MODEL_INCOMPLETE/);
  const cancelled = AbortSignal.abort();
  const before = calls.length;
  await assert.rejects(model.complete([], cancelled), /CANCELLED/);
  assert.equal(calls.length, before);
  await assert.rejects(model.complete([{ role: 'user', content: 'x'.repeat(200 * 1024) }], new AbortController().signal), /MODEL_INPUT_LIMIT/);
});
test('structured model redaction keeps escaped evidence and assessments valid JSON', async t => {
  const input = JSON.stringify({ checks: [{ checkId: 'candidate-1' }],
    evidence: [{ excerpt: 'authorization = "fixture-input-secret";\n路径 C:\\review\\item', contentHash: 'fixture-hash' }],
    sessionToken: 123, enabled: true });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const sent = JSON.parse(JSON.parse(options.body).messages[0].content);
    assert.equal(sent.checks[0].checkId, 'candidate-1');
    assert.equal(sent.evidence[0].contentHash, 'fixture-hash');
    assert.ok(!sent.evidence[0].excerpt.includes('fixture-input-secret'));
    assert.equal(sent.sessionToken, '[redacted]');
    assert.equal(sent.enabled, true);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      schemaVersion: 'quallens.appgallery-ai/1.0', assessments: [{
        reason: 'token = "fixture-output-secret";\n请核验', evidenceRefs: ['candidate-1']
      }], missing: []
    }) } }] });
  });
  const model = runtime.createTextModel({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture' });
  const reply = JSON.parse(await model.complete([{ role: 'user', content: input }], new AbortController().signal));
  assert.equal(reply.schemaVersion, 'quallens.appgallery-ai/1.0');
  assert.deepEqual(reply.assessments[0].evidenceRefs, ['candidate-1']);
  assert.ok(!reply.assessments[0].reason.includes('fixture-output-secret'));
});
test('model snapshot freezes config and reports adapter capabilities', () => {
  assert.equal(typeof runtime.modelSnapshot, 'function');
  const config = { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-chat' };
  const snapshot = runtime.modelSnapshot(config, 3);
  config.model = 'changed';
  assert.equal(snapshot.config.model, 'deepseek-chat');
  assert.deepEqual(snapshot.capabilities.inputModalities, ['text']);
  assert.equal(snapshot.capabilities.streaming, true);
  assert.equal(snapshot.capabilities.toolCalling, true);
  assert.deepEqual(snapshot.capabilities.reasoningLevels, ['high', 'max']);
  assert.equal(snapshot.configRevision, 3);
  const local = runtime.modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' }, 0);
  assert.equal(local.capabilities.toolCalling, false, 'unknown local endpoints keep the JSON decision adapter');
  assert.deepEqual(local.capabilities.inputModalities, ['text'], 'local image support must be opted in');
});

test('explicit remote protocols validate HTTPS bases and credential references without storing a key', () => {
  for (const type of ['openai', 'anthropic']) {
    const config = { type, endpoint: 'https://models.example.org/v1', model: 'fixture-model',
      credential: { source: 'env', name: 'QUALLENS_FIXTURE_MODEL_KEY' }, maxOutputTokens: 8192 };
    assert.equal(runtime.modelSnapshot(config, 1).config.type, type);
    for (const endpoint of ['http://models.example.org/v1', 'https://user@models.example.org/v1',
      'https://models.example.org/v1?key=fixture', 'https://models.example.org/v1#fragment'])
      assert.throws(() => runtime.createTextModel({ ...config, endpoint }), /MODEL_ENDPOINT/);
    assert.throws(() => runtime.createTextModel({ ...config, credential: { source: 'inline', name: 'fixture-secret' } }), /MODEL_CREDENTIAL/);
    assert.throws(() => runtime.createTextModel({ ...config, credential: { source: 'env', name: 'secret value' } }), /MODEL_CREDENTIAL/);
    for (const maxOutputTokens of [0, -1, 1.5, 1_000_001])
      assert.throws(() => runtime.createTextModel({ ...config, maxOutputTokens }), /MODEL_OUTPUT_TOKENS/);
  }
});

test('configured output tokens apply to existing local transport and stream', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"answer":"ok"}' } }] });
  });
  const config = { type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture', maxOutputTokens: 2048 };
  await runtime.createTextModel(config).complete([{ role: 'user', content: 'hello' }], new AbortController().signal);
  const driver = runtime.createAgentModel(config, { toolCalling: true });
  for await (const _event of driver.stream([{ role: 'user', content: 'hello' }], [], new AbortController().signal)) { }
  assert.deepEqual(calls.map(call => call.max_tokens), [2048, 2048]);
});

test('OpenAI remote uses the referenced credential, refuses HTTP errors without retry, and probes without tools', async t => {
  const config = { type: 'openai', endpoint: 'https://models.example.org/v1', model: 'fixture',
    credential: { source: 'vault' }, maxOutputTokens: 3000 };
  await isolatedModelSettings(t, config, 'fixture-key-only-in-memory');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response('ignored', { status: 401 });
  });
    await assert.rejects(runtime.createTextModel(config).complete([{ role: 'user', content: 'hello' }],
      new AbortController().signal), /MODEL_HTTP/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://models.example.org/v1/chat/completions');
    assert.equal(calls[0].options.headers.authorization, 'Bearer fixture-key-only-in-memory');
    assert.equal(calls[0].options.redirect, 'error');
    const probe = await runtime.probeModel(config);
    assert.equal(probe.ok, false);
    assert.equal(probe.status, 401);
    assert.equal(calls.length, 2);
    assert.equal(JSON.parse(calls[1].options.body).tools, undefined);
    assert.ok(!JSON.stringify(probe).includes('fixture-key-only-in-memory'));
});

test('Anthropic stream projects system and tool results, completes tools only after message_stop, and rejects truncation', async t => {
  const config = { type: 'anthropic', endpoint: 'https://models.example.org/v1', model: 'fixture',
    credential: { source: 'vault' }, maxOutputTokens: 3000 };
  await isolatedModelSettings(t, config, 'fixture-key-only-in-memory');
  let events = [
    { type: 'message_start', message: { usage: { input_tokens: 20, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call-1', name: 'source.read', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"file.ts"}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } },
    { type: 'message_stop' }
  ];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    const toolName = JSON.parse(options.body).tools[0].name;
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(
      event.content_block?.type === 'tool_use' ? { ...event, content_block: { ...event.content_block, name: toolName } } : event
    )}\n\n`).join(''));
  });
    const driver = runtime.createAgentModel(config);
    const messages = [{ role: 'system', content: 'developer rules' },
      { role: 'user', content: 'read source' }, { role: 'assistant', content: '', toolCalls: [
        { id: 'previous-call', name: 'source.read', arguments: '{"path":"prior.ts"}' }] },
      { role: 'tool', toolCallId: 'previous-call', content: 'previous result' }];
    const stream = () => driver.stream(messages, [{ name: 'source.read', description: 'Read', parameters: { type: 'object' } }],
      new AbortController().signal);
    const received = [];
    for await (const event of stream()) received.push(event);
    assert.equal(calls[0].url, 'https://models.example.org/v1/messages');
    assert.equal(calls[0].options.headers['x-api-key'], 'fixture-key-only-in-memory');
    const body = JSON.parse(calls[0].options.body);
    assert.equal(body.system, 'developer rules');
    assert.equal(body.max_tokens, 3000);
    assert.equal(body.messages[1].content[0].type, 'tool_use');
    assert.equal(body.messages[1].content[0].name, body.tools[0].name);
    assert.match(body.tools[0].name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.equal(body.messages[2].content[0].tool_use_id, 'previous-call');
    assert.equal(body.tools[0].input_schema.type, 'object');
    assert.equal(received.find(e => e.type === 'tool-call-end').arguments, '{"path":"file.ts"}');
    assert.equal(received.find(e => e.type === 'tool-call-end').name, 'source.read');
    assert.equal(received.at(-1).reason, 'tool-calls');
    assert.equal(received.find(e => e.type === 'usage').inputTokens, 20);
    events = events.slice(0, -1);
    const truncated = [];
    await assert.rejects(async () => { for await (const event of stream()) truncated.push(event); }, /MODEL_INCOMPLETE/);
    assert.ok(!truncated.some(event => event.type === 'tool-call-end'));
});

test('remote tool aliases avoid collisions and preserve identity across the next turn', async t => {
    for (const type of ['openai', 'deepseek']) {
      const config = { type, endpoint: type === 'deepseek' ? 'https://api.deepseek.com' : 'https://api.openai.com/v1',
        model: 'fixture', credential: { source: 'vault' } };
      const { dispose } = await isolatedModelSettings(undefined, config, 'fixture-key-only-in-memory');
          try {
      const bodies = [];
      t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body); bodies.push(body);
        const chunk = bodies.length === 1
          ? { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: body.tools[0].function.name, arguments: '{}' } }] },
            finish_reason: 'tool_calls' }] }
          : { choices: [{ delta: { content: 'complete' }, finish_reason: 'stop' }] };
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
      });
      const driver = runtime.createAgentModel(config);
      const messages = [{ role: 'user', content: 'check' }];
      const tools = ['project.context', 'project_context', 'x'.repeat(100)].map(name =>
        ({ name, description: name, parameters: { type: 'object' } }));
      const first = [];
      for await (const event of driver.stream(messages, tools, new AbortController().signal)) first.push(event);
      const call = first.find(event => event.type === 'tool-call-end');
      assert.equal(call.name, 'project.context');
      const aliases = bodies[0].tools.map(tool => tool.function.name);
      aliases.forEach(name => assert.match(name, /^[a-zA-Z0-9_-]{1,64}$/));
      assert.equal(new Set(aliases).size, tools.length);
      for await (const _event of driver.stream([...messages, { role: 'assistant', content: '', toolCalls: [call] },
        { role: 'tool', toolCallId: call.id, content: 'ok' }], [], new AbortController().signal)) { }
      assert.equal(bodies[1].messages[1].tool_calls[0].function.name, aliases[0]);
      assert.equal(bodies[1].messages[2].tool_call_id, call.id);
      if (type === 'openai') assert.equal(bodies[0].temperature, undefined);
      } finally { await dispose(); }
    }
});

test('Anthropic rejects malformed text blocks and tool JSON using safe error codes', async t => {
  const config = { type: 'anthropic', endpoint: 'https://models.example.org/v1', model: 'fixture',
    credential: { source: 'vault' } };
  await isolatedModelSettings(t, config, 'fixture-key-only-in-memory');
    t.mock.method(globalThis, 'fetch', async () => Response.json({ stop_reason: 'end_turn',
      content: [{ type: 'text', text: 123 }] }));
    await assert.rejects(runtime.createTextModel(config).complete([{ role: 'user', content: 'hi' }],
      new AbortController().signal), /MODEL_INCOMPLETE/);
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
      const name = JSON.parse(options.body).tools[0].name;
      return new Response([
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c1', name, input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"private-data":' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } }, { type: 'message_stop' }
      ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''));
    });
    const received = [];
    await assert.rejects(async () => {
      for await (const event of runtime.createAgentModel(config).stream([{ role: 'user', content: 'read' }],
        [{ name: 'source.read', description: 'Read', parameters: { type: 'object' } }],
        new AbortController().signal)) received.push(event);
    }, error => error.message === 'MODEL_TOOL_INPUT');
    assert.ok(!received.some(event => event.type === 'tool-call-end'));
});

test('task profiles replace the single global 4096 output cap', () => {
  assert.deepEqual(runtime.OUTPUT_BUDGETS, { probe: 1, chat: 4096, agent: 8192,
    'design-single': 8192, 'design-suite': 12288, review: 8192 });
  assert.equal(runtime.outputBudget({ profile: 'chat' }), 4096);
  assert.equal(runtime.outputBudget({ profile: 'agent' }), 8192);
  assert.equal(runtime.outputBudget({ profile: 'agent', requested: 3000 }), 3000,
    'explicit user configuration wins over the task default');
  assert.equal(runtime.outputBudget({ profile: 'agent', reasoning: true }), 32768,
    'thinking tokens share the output budget');
  assert.equal(runtime.outputBudget({ profile: 'probe', requested: 100000 }), 1,
    'probe stays a one-token request');
  assert.equal(runtime.outputBudget({ profile: 'design-suite', contextTokens: 100000, estimatedInputTokens: 4000 }), 12288);
  assert.equal(runtime.outputBudget({ profile: 'agent', contextTokens: 9000, estimatedInputTokens: 4000 }), 3976);
  assert.throws(() => runtime.outputBudget({ profile: 'agent', contextTokens: 4000, estimatedInputTokens: 3500 }),
    /MODEL_CONTEXT_EXCEEDED/);
});

test('streamed provider text never returns a configured key split across chunks', async t => {
  const secret = 'fixture-secret-divided-into-chunks';
  for (const type of ['openai', 'anthropic']) {
    const config = { type, endpoint: 'https://models.example.org/v1', model: 'fixture' };
    const { dispose } = await isolatedModelSettings(undefined, config, secret);
    try {
      const chunks = ['start ', secret.slice(0, 11), secret.slice(11), ' end'];
      const events = type === 'openai'
        ? [...chunks.map(content => ({ choices: [{ delta: { content } }] })),
          { choices: [{ delta: {}, finish_reason: 'stop' }] }]
        : [...chunks.map(text => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } })),
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }];
      t.mock.method(globalThis, 'fetch', async () => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') +
        (type === 'openai' ? 'data: [DONE]\n\n' : '')));
      let received = '';
      for await (const event of runtime.createAgentModel(config).stream([{ role: 'user', content: 'hello' }], [],
        new AbortController().signal)) if (event.type === 'text-delta') received += event.text;
      assert.equal(received, 'start [redacted-key] end');
    } finally { await dispose(); }
  }
});

test('chat, agent and design transports send their own default max_tokens', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"answer":"ok"}' } }] });
  });
  const config = { type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture' };
  await runtime.createTextModel(config).complete([{ role: 'user', content: 'hello' }], new AbortController().signal);
  for await (const _event of runtime.createAgentModel(config, { toolCalling: true })
    .stream([{ role: 'user', content: 'hello' }], [], new AbortController().signal)) { }
  for await (const _event of runtime.createAgentModel(config, { toolCalling: true }, { outputProfile: 'design-suite' })
    .stream([{ role: 'user', content: 'hello' }], [], new AbortController().signal)) { }
  assert.deepEqual(calls.map(body => body.max_tokens), [4096, 8192, 12288]);
});
