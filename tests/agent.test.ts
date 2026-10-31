import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../packages/contracts/src/index.js';
import { KnowledgeIndex } from '../packages/core/src/knowledge.js';
import { runAgent, type AgentModel, type AgentInput } from '../packages/core-bridge/src/agent.js';
import { analyzeDiagnostics } from '../packages/core/src/diagnostics.js';

const source = '# ArkTS null safety\nCannot read property of undefined: 检查对象生命周期，访问前验证非空。\n\n# API version\nAPI 20 起支持。\n';
const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [{
  paths: ['arkts-error-fixes/references/null.md'], hash: contentHash(source), kind: 'skill-reference', text: source
}] });
test('知识检索返回原文行号、哈希与来源，不允许伪造来源', () => {
  const result = knowledge.search('Cannot read property undefined');
  assert.equal(result[0].sourceHash, contentHash(source));
  assert.match(result[0].excerpt, /生命周期/);
  assert.equal(result[0].startLine, 1);
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources: [{
    paths: ['../escape.md'], hash: contentHash(source), kind: 'skill-reference', text: source
  }] }), /KNOWLEDGE/);
  assert.throws(() => new KnowledgeIndex({ schemaVersion: '1.0', sources: [{
    paths: ['safe.md'], hash: '0'.repeat(64), kind: 'skill-reference', text: source
  }] }), /HASH/);
});
test('构建和性能分析保留位置、错误码、必要证据及知识引用', () => {
  const result = analyzeDiagnostics('ERROR 10505001 ArkTS: Cannot read property of undefined\n at /src/Index.ets:12:4\nTHREAD_BLOCK_6S', knowledge);
  assert.equal(result.locations[0].line, 12);
  assert.ok(result.codes.includes('10505001'));
  assert.ok(result.knowledge.length);
  assert.ok(result.missing.some(value => /采样栈/.test(value)));
});
test('性能诊断区分Native内存增长、GC和CPU高负载，要求对应真实证据', () => {
  const native = analyzeDiagnostics('Native memory PSS keeps growing; DMA allocation; native hook smaps', knowledge);
  assert.ok(native.signals.includes('native-memory'));
  assert.ok(native.missing.some(value => /smaps/.test(value) && /分配.*释放/.test(value)));
  const gc = analyzeDiagnostics('[gc] FullGC SharedHeap pause 80ms OS_GC_Thread', knowledge);
  assert.ok(gc.signals.includes('gc'));
  assert.ok(gc.missing.some(value => /GC.*时间/.test(value)));
  const cpu = analyzeDiagnostics('CPU_HIGHLOAD; CPU usage 98%; startJsCpuProfiling trace', knowledge);
  assert.ok(cpu.signals.includes('cpu-performance'));
  assert.ok(cpu.missing.some(value => /CPU.*调用栈/.test(value)));
  assert.doesNotMatch([native.conclusion, gc.conclusion, cpu.conclusion].join(' '), /已确认根因/);
});
async function fixture(action: (input: AgentInput, root: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-agent-'));
  try {
    await fs.writeFile(path.join(root, 'Page.ets'), '@ComponentV2\nstruct Page { build() { Text("hello") } }');
    await action({ projectRoot: root, prompt: '定位 Page 组件并检查', history: [], snapshots: [] }, root);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('模型→读取→知识→结论形成有证据多轮循环，工具步骤可增量观察', async () => fixture(async input => {
  let turn = 0;
  const model: AgentModel = { async complete(messages) {
    turn++;
    if (turn === 1) return { type: 'tool', text: '读取入口', tool: 'source.read', arguments: { path: 'Page.ets' }, citations: [] };
    if (turn === 2) {
      assert.match(JSON.stringify(messages), /hello/);
      return { type: 'tool', text: '查找官方依据', tool: 'knowledge.search', arguments: { query: 'undefined' }, citations: [] };
    }
    return { type: 'final', text: '组件存在；非空访问需要核对生命周期。', tool: '', arguments: {}, citations: ['tool-1', 'tool-2'] };
  } };
  const events: string[] = [];
  const run = await runAgent(input, { model, knowledge, onEvent: event => events.push(event.phase) });
  assert.equal(run.status, 'completed');
  assert.equal(run.evidence.length, 2);
  assert.equal(events.filter(event => event === 'tool-result').length, 2);
  assert.equal((run.data as any).turns, 3);
}));
test('禁止 Shell、越界、秘密文件、符号链接和额外参数，未知引用不能成为已验证回答', async () => fixture(async (input, root) => {
  await fs.symlink('/etc/passwd', path.join(root, 'alias.ets'));
  const calls = [
    { tool: 'shell', arguments: { text: 'echo injected' } },
    { tool: 'source.read', arguments: { path: '../outside.ets' } },
    { tool: 'source.read', arguments: { path: 'alias.ets' } },
    { tool: 'source.read', arguments: { path: '.env' } },
    { tool: 'source.read', arguments: { path: 'Page.ets', command: 'touch illegal' } }
  ];
  let turn = 0;
  const model: AgentModel = { async complete() {
    const call = calls[turn++];
    return call ? { type: 'tool', text: '', ...call, citations: [] } :
      { type: 'final', text: '已确认', tool: '', arguments: {}, citations: ['fabricated'] };
  } };
  const run = await runAgent(input, { model, knowledge });
  assert.equal(run.status, 'incomplete');
  assert.ok((run.data as any).steps.every((step: any) => step.status === 'rejected'));
  assert.ok(run.missing.some(value => /引用/.test(value)));
}));
test('重复工具、取消、超时和预算终止，不发布迟到结果', async () => fixture(async input => {
  const repeat: AgentModel = { async complete() {
    return { type: 'tool', text: '', tool: 'source.read', arguments: { path: 'Page.ets' }, citations: [] };
  } };
  assert.equal((await runAgent(input, { model: repeat, knowledge })).status, 'incomplete');
  const controller = new AbortController();
  const hung: AgentModel = { complete: () => new Promise(() => {}) };
  const pending = runAgent(input, { model: hung, knowledge, signal: controller.signal });
  controller.abort();
  assert.equal((await pending).status, 'cancelled');
  const timed = await runAgent(input, { model: hung, knowledge, timeoutMs: 20 });
  assert.equal(timed.status, 'incomplete');
  assert.match(timed.missing.join(' '), /TIMEOUT/);
}));
test('未保存快照优先；来源改变后最终结论标记过期；所有模型和报告文本脱敏', async () => fixture(async (input, root) => {
  const text = 'const token = "fixture-secret";\nconst changed = true;';
  input.snapshots = [{ file: 'Page.ets', text, contentHash: contentHash(text), revision: 'unsaved:1' }];
  let turn = 0;
  const model: AgentModel = { async complete(messages) {
    assert.ok(!JSON.stringify(messages).includes('fixture-secret'));
    if (++turn === 1) return { type: 'tool', text: '', tool: 'source.read', arguments: { path: 'Page.ets' }, citations: [] };
    assert.match(JSON.stringify(messages), /changed/);
    return { type: 'final', text: 'token="fixture-secret"', tool: '', arguments: {}, citations: ['tool-1'] };
  } };
  assert.ok(!JSON.stringify(await runAgent(input, { model, knowledge })).includes('fixture-secret'));
  input.snapshots = []; turn = 0;
  model.complete = async () => {
    if (++turn === 1) return { type: 'tool', text: '', tool: 'source.read', arguments: { path: 'Page.ets' }, citations: [] };
    await fs.writeFile(path.join(root, 'Page.ets'), 'external change');
    return { type: 'final', text: '旧结论', tool: '', arguments: {}, citations: ['tool-1'] };
  };
  const run = await runAgent(input, { model, knowledge });
  assert.equal(run.status, 'incomplete');
  assert.match(run.missing.join(' '), /STALE/);
}));
