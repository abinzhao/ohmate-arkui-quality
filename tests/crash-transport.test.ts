import test from 'node:test';
import assert from 'node:assert/strict';
import { crash } from '../packages/core/src/crash.js';

const log = `Timestamp: 2026-10-31T12:00:00Z
sessionId: development-transport
Reason: TypeError
Error name: TypeError
Error message: Cannot read property 'title' of undefined
Stacktrace:
    at selectTitle (entry/src/main/ets/utils/Lab.ets:12:3)`;

test('Crash 的外部模型传输仍核对候选和全部必要证据', async () => {
  let calls = 0;
  const run = await crash({ projectRoot: process.cwd(), text: log, modelTransport: {
    identity: { endpoint: 'trae-cli', model: 'development-fixture', provider: 'trae-cli' },
    async complete(messages) {
      calls++;
      const data = JSON.parse(messages[1].content);
      const candidate = data.candidates[0];
      return JSON.stringify({ patternId: candidate.pattern.id, confidence: 0.8,
        evidenceIds: candidate.evidenceIds, explanation: '按原始异常及调用帧定位。',
        suggestions: ['检查未定义对象的来源。'] });
    }
  } });
  assert.equal(calls, 1);
  assert.equal(run.data.ai.status, 'completed');
  assert.equal(run.data.ai.identity?.provider, 'trae-cli');
});

test('Crash 的 TRAE 通道不能补造机制和证据，缺少候选时不调用模型', async () => {
  const transport = { identity: { endpoint: 'trae-cli', model: 'fixture', provider: 'trae-cli' },
    async complete() { return JSON.stringify({ patternId: 'invented', confidence: 1,
      evidenceIds: ['invented'], explanation: 'invented', suggestions: [] }); } };
  assert.equal((await crash({ projectRoot: process.cwd(), text: log, modelTransport: transport })).data.ai.status, 'invalid');
  let calls = 0;
  assert.equal((await crash({ projectRoot: process.cwd(), text: 'Unclassified log', modelTransport: {
    identity: transport.identity, async complete() { calls++; return '{}'; }
  } })).data.ai.status, 'refused');
  assert.equal(calls, 0);
});
