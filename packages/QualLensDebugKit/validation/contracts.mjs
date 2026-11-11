import test from 'node:test';
import assert from 'node:assert/strict';
import * as contracts from '../../contracts/src/index.ts';

const identity = { threadId: 'thread-1', turnId: 'turn-1', generation: 1, inputHash: 'a'.repeat(64) };
const request = { schemaVersion: '2.1', requestId: 'request-1', messageType: 'request',
  taskType: 'agent', identity, payload: { projectRoot: '/project', prompt: '扫描' } };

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

test('legacy reports and six-state task transitions remain compatible', () => {
  const old = { schemaVersion: '1.0', requestId: 'old', messageType: 'cancel' };
  assert.deepEqual(contracts.validateMessage(JSON.stringify(old)), old);
  for (const terminal of ['completed', 'incomplete', 'failed', 'cancelled'])
    for (const next of ['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'])
      assert.equal(contracts.canTransition(terminal, next), false);
});
