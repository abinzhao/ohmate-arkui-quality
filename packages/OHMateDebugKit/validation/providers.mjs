import test from 'node:test';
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
test('model snapshot freezes config and reports adapter capabilities', () => {
  assert.equal(typeof runtime.modelSnapshot, 'function');
  const config = { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-chat' };
  const snapshot = runtime.modelSnapshot(config, 3);
  config.model = 'changed';
  assert.equal(snapshot.config.model, 'deepseek-chat');
  assert.deepEqual(snapshot.capabilities.inputModalities, ['text']);
  assert.equal(snapshot.capabilities.streaming, true);
  assert.equal(snapshot.capabilities.toolCalling, true);
  assert.deepEqual(snapshot.capabilities.reasoningLevels, ['low', 'high', 'max']);
  assert.equal(snapshot.configRevision, 3);
  const local = runtime.modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' }, 0);
  assert.equal(local.capabilities.toolCalling, false, 'unknown local endpoints keep the JSON decision adapter');
});
