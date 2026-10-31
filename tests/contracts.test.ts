import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash, applyEdits, validateMessage, canTransition } from '../packages/contracts/src/index.js';

test('原始文本身份保留 CRLF 与 emoji，换行变化导致失效', () => {
  assert.match(contentHash('中文😀\r\n'), /^[a-f0-9]{64}$/);
  assert.notEqual(contentHash('中文😀\r\n'), contentHash('中文😀\n'));
});

test('安全编辑用 UTF-16，拒绝旧文本、越界和重叠，输入不变', () => {
  const text = '中文😀\r\nhello';
  const plan = { file: 'a.ets', revision: '7', contentHash: contentHash(text),
    edits: [{ start: 6, end: 11, expectedText: 'hello', newText: 'world' }] };
  assert.equal(applyEdits(text, '7', plan), '中文😀\r\nworld');
  assert.throws(() => applyEdits(text, '8', plan), /STALE/);
  assert.throws(() => applyEdits(text + '!', '7', plan), /STALE/);
  assert.throws(() => applyEdits(text, '7', { ...plan, edits: [{ start: -1, end: 20, expectedText: '', newText: '' }] }), /RANGE/);
  assert.throws(() => applyEdits(text, '7', { ...plan, edits: [...plan.edits, ...plan.edits] }), /OVERLAP/);
});

test('协议拒绝未知主版本和缺字段，接受未知可选字段', () => {
  const message = { schemaVersion: '1.0', requestId: 'r1', messageType: 'request',
    taskType: 'scan', payload: { files: [] }, futureOptional: true };
  assert.deepEqual(validateMessage(JSON.stringify(message)), message);
  assert.throws(() => validateMessage(JSON.stringify({ ...message, schemaVersion: '2.0' })), /VERSION/);
  assert.throws(() => validateMessage('{"schemaVersion":"1.0"}'), /SCHEMA/);
  assert.throws(() => validateMessage('broken'), /JSON/);
  assert.throws(() => validateMessage(' '.repeat(8 * 1024 * 1024 + 1)), /SIZE/);
});

test('取消和完成均为终态，不能被迟到结果或重试覆盖', () => {
  assert.equal(canTransition('queued', 'running'), true);
  assert.equal(canTransition('running', 'cancelled'), true);
  assert.equal(canTransition('cancelled', 'completed'), false);
  assert.equal(canTransition('failed', 'running'), false);
});
