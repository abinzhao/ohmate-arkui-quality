import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as contracts from '../../contracts/src/index.ts';

const identity = { threadId: 'thread-1', turnId: 'turn-1', generation: 1, inputHash: 'a'.repeat(64) };
const request = { schemaVersion: '2.1', requestId: 'request-1', messageType: 'request',
  taskType: 'agent', identity, payload: { projectRoot: '/project', prompt: '扫描' } };

test('TS and Kotlin consume the same Bridge 2.1 compatibility frames', async () => {
  const fixture = JSON.parse(await fs.readFile('packages/QualLensDebugKit/validation/bridge-v21-cases.json', 'utf8'));
  for (const entry of fixture.cases) {
    const value = { ...fixture.base, ...(entry.identity ? { identity: fixture.identity } : {}), ...entry.frame };
    const read = () => contracts.validateRuntimeMessage(JSON.stringify(value));
    if (entry.accept) assert.deepEqual(read(), value, entry.name);
    else assert.throws(read, undefined, entry.name);
  }
});

test('bounded scan hashing preserves canonical JSON and legacy report identities across array chunks', () => {
  const files = Array.from({ length: 137 }, (_, i) => ({ revision: 'r', text: `引号"\n雪🚀\u0000\ud800${i}`,
    file: `entry/A${i}.ets`, nested: { z: 0, a: [undefined, null, { y: 2, x: 1 }] } }));
  const input = { files, '10': '十', '2': '二', qualityFiles: [], optional: undefined, sparse: [, undefined, 1],
    settings: { z: true, a: '\r\n', missing: undefined }, modules: ['a', 'b'] };
  for (const value of [input, Object.fromEntries(Object.entries(input).reverse()), { ...input, files: [...files].reverse() },
    { ...input, files: files.slice(0, 64) }, { ...input, files: files.slice(0, 65) }, { files: [], qualityFiles: [] },
    { ...input, files: [...files, { toJSON: key => key }] }]) {
    assert.equal(contracts.stableHashWithArrayChunks(value), contracts.stableHash(value));
  }
  assert.notEqual(contracts.stableHashWithArrayChunks(input), contracts.stableHashWithArrayChunks({ ...input, files: files.slice().reverse() }));
});

test('Bridge 2 validates identity and rejects unknown fields, versions and invalid payloads', () => {
  assert.equal(typeof contracts.validateRuntimeMessage, 'function');
  assert.deepEqual(contracts.validateRuntimeMessage(JSON.stringify(request)), request);
  for (const taskType of ['design-review', 'assets']) {
    const typed = { ...request, taskType, payload: { projectRoot: '/project' } };
    assert.deepEqual(contracts.validateRuntimeMessage(JSON.stringify(typed)), typed);
  }
  for (const invalid of [
    { ...request, schemaVersion: '3.0' }, { ...request, approved: true },
    { ...request, identity: { ...identity, generation: -1 } },
    { ...request, identity: { ...identity, inputHash: 'unverified' } },
    { ...request, payload: [] }, { ...request, taskType: 'shell' },
    { ...request, messageType: 'steer', payload: { prompt: '', approved: true } }
  ]) assert.throws(() => contracts.validateRuntimeMessage(JSON.stringify(invalid)));
  assert.throws(() => contracts.validateRuntimeMessage('x'.repeat(contracts.MAX_MESSAGE_BYTES + 1)), /SIZE/);
});

test('event cursor refuses duplicates, gaps, other inputs and all late terminal updates', () => {
  assert.equal(typeof contracts.EventCursor, 'function');
  const cursor = new contracts.EventCursor('request-1', identity);
  const event = (sequence, status, extra = {}) => ({ schemaVersion: '2.1', messageType: 'event',
    requestId: 'request-1', identity, sequence, status, phase: 'model', payload: {}, ...extra });
  assert.equal(cursor.accept(event(1, 'running')), true);
  assert.equal(cursor.accept(event(1, 'running')), false);
  assert.equal(cursor.accept(event(3, 'running')), false);
  assert.equal(cursor.accept(event(2, 'running', { identity: { ...identity, generation: 2 } })), false);
  assert.equal(cursor.accept(event(2, 'cancelled')), true);
  assert.equal(cursor.accept(event(3, 'completed')), false);
  assert.equal(cursor.status, 'cancelled');
});

test('tool descriptors require bounded execution and explicit effects, not schema approval hints', () => {
  assert.equal(typeof contracts.validateToolDescriptor, 'function');
  const tool = { id: 'knowledge.search', version: '1.0.0', description: '搜索内置知识',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    outputSchema: { type: 'object' }, effect: 'read', requiredCapabilities: ['knowledge'],
    timeoutMs: 5000, outputLimit: 32000, resourceLocks: [] };
  assert.deepEqual(contracts.validateToolDescriptor(tool), tool);
  for (const invalid of [{ ...tool, effect: 'shell' }, { ...tool, timeoutMs: 0 },
    { ...tool, outputLimit: Infinity }, { ...tool, approved: true }, { ...tool, id: '../tool' }])
    assert.throws(() => contracts.validateToolDescriptor(invalid));
});

test('registry-scoped tool validators keep schemas isolated and enforce both directions', () => {
  const compile = contracts.createToolValidator();
  const descriptor = { id: 'read.first', version: '1', description: '',
    inputSchema: { $id: 'https://quallens.local/tool-input', type: 'string' },
    outputSchema: { type: 'number' }, effect: 'read', requiredCapabilities: [],
    timeoutMs: 1000, outputLimit: 1000, resourceLocks: [] };
  const first = compile(descriptor);
  const second = compile({ ...descriptor, id: 'read.second', inputSchema: {
    $id: 'https://quallens.local/tool-input', type: 'number' }, outputSchema: { type: 'string' } });
  first.input('text'); first.output(1); second.input(1); second.output('text');
  assert.throws(() => first.input(1), /TOOL_ARGUMENTS/);
  assert.throws(() => second.input('text'), /TOOL_ARGUMENTS/);
  assert.throws(() => first.output('text'), /TOOL_OUTPUT/);
  assert.throws(() => second.output(1), /TOOL_OUTPUT/);
  assert.throws(() => compile({ ...descriptor, id: 'read.cross',
    inputSchema: { $ref: 'https://quallens.local/tool-input' } }), /resolve reference/);
  assert.throws(() => compile({ ...descriptor, effect: 'shell' }), /TOOL_SCHEMA/);
  assert.throws(() => compile({ ...descriptor, inputSchema: { type: 'not-a-json-type' } }));
  // 前一项编译失败不能改变已有工具，也不能污染下一项注册。
  first.input('still valid'); second.output('still valid');
  compile(descriptor).input('recovered');
});

test('legacy reports and six-state task transitions remain compatible', () => {
  const old = { schemaVersion: '1.0', requestId: 'old', messageType: 'cancel' };
  assert.deepEqual(contracts.validateMessage(JSON.stringify(old)), old);
  for (const terminal of ['completed', 'incomplete', 'failed', 'cancelled'])
    for (const next of ['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'])
      assert.equal(contracts.canTransition(terminal, next), false);
});
