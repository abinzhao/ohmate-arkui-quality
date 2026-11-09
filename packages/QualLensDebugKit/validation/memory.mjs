import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/index.ts';

async function fixture(action) {
  // Ordinary FS fixtures only; never scaffold another HarmonyOS project.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-memory-'));
  try { await action(root, new runtime.ConfigStore(root)); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('legacy context gains stable project provenance without losing text or switches', async () => fixture(async (root, store) => {
  const legacy = runtime.defaultConfig();
  legacy.memory = { text: '保留原文\n和换行', enabled: true };
  await fs.mkdir(path.join(root, '.quallens/agent'), { recursive: true });
  await fs.writeFile(path.join(root, '.quallens/agent/config.json'), JSON.stringify(legacy));
  const config = await store.read();
  assert.equal(config.memory.text, legacy.memory.text);
  assert.equal(config.memory.enabled, true);
  assert.equal(config.memory.metadata.origin, 'legacy-user');
  assert.equal(config.memory.metadata.scope, contentHash(await fs.realpath(root)));
  assert.deepEqual(config.memory.metadata.sourceRunIds, []);
  assert.equal(config.memory.metadata.version, 1);
  assert.deepEqual(await store.read(), config);
}));

test('new private context is refused, while existing private legacy bytes remain editable but are not injected', async () => fixture(async (root, store) => {
  const legacy = runtime.defaultConfig();
  legacy.memory = { text: 'password=synthetic-private-fixture', enabled: true };
  await fs.mkdir(path.join(root, '.quallens/agent'), { recursive: true });
  await fs.writeFile(path.join(root, '.quallens/agent/config.json'), JSON.stringify(legacy));
  const config = await store.read();
  assert.equal(config.memory.text, legacy.memory.text);
  const manager = new runtime.ProjectMemory(root);
  assert.equal((await manager.resolve()).userContext.memory, undefined);
  await assert.rejects(store.update(config.revision, { ...config,
    memory: { ...config.memory, text: 'token=another-private-fixture' } }), /CONTEXT_PRIVATE/);
  assert.equal((await store.read()).memory.text, legacy.memory.text);
  const changed = await store.update(config.revision, { ...config, memory: { text: '新约定', enabled: true } });
  assert.equal(changed.memory.metadata.version, 2);
  assert.equal(changed.memory.metadata.origin, 'user');
  assert.equal((await manager.resolve()).userContext.memory, '新约定');
}));

test('disabled, foreign-project, changed rules and changed source memories do not enter model context', async () => fixture(async (root, store) => {
  await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 1;');
  const manager = new runtime.ProjectMemory(root);
  let config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '记录约束', enabled: true } });
  config = await manager.review('memory', config.revision, ['source.ts']);
  assert.equal((await manager.resolve()).userContext.memory, '记录约束');
  await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 2;');
  let resolved = await manager.resolve();
  assert.equal(resolved.userContext.memory, undefined);
  assert.equal(resolved.contexts.memory.status, 'needs-review');
  assert.ok(resolved.contexts.memory.reasons.includes('source:source.ts'));
  config = await manager.review('memory', config.revision, ['source.ts']);
  config = await store.update(config.revision, { ...config, memory: { ...config.memory, enabled: false } });
  assert.equal((await manager.resolve()).userContext.memory, undefined);
  assert.equal((await store.read()).memory.text, '记录约束');
  config = await store.update(config.revision, { ...config, memory: { ...config.memory, enabled: true },
    rules: { entries: [{ id: 'project-rules', title: '工程规则', text: '新规则', enabled: true }] } });
  assert.equal((await manager.resolve()).userContext.memory, undefined);
  config = await manager.review('memory', config.revision);
  const metadata = structuredClone(config.memory.metadata);
  const environment = await runtime.memoryEnvironment(root, config);
  assert.ok(runtime.contextReasons(config.memory, { ...environment, sdkHash: contentHash('other-sdk') }).includes('sdk'));
  assert.ok(runtime.contextReasons(config.memory, { ...environment, scope: contentHash('other-root') }).includes('scope'));
  assert.deepEqual(config.memory.metadata, metadata);
}));

test('review binds files and revisions, rejects symlinks and untrusted provenance, and preserves draft on conflicts', async () => fixture(async (root, store) => {
  await fs.writeFile(path.join(root, 'source.ts'), 'export {};');
  let config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '约定', enabled: true } });
  const manager = new runtime.ProjectMemory(root);
  await fs.symlink(path.join(root, 'source.ts'), path.join(root, 'linked.ts'));
  await assert.rejects(manager.review('memory', config.revision, ['linked.ts']), /SYMLINK/);
  await assert.rejects(manager.review('memory', config.revision, ['.env']), /PATH_DENIED/);
  await assert.rejects(manager.review('memory', 0, []), /CONFIG_CONFLICT/);
  const forged = structuredClone(config);
  forged.memory.metadata.sourceRunIds = ['invented-run'];
  await assert.rejects(store.update(config.revision, forged), /CONTEXT_PROVENANCE/);
  assert.deepEqual(await store.read(), config);
}));

test('global default rules and rules length shape the injected context', async () => fixture(async (root, store) => {
  const manager = new runtime.ProjectMemory(root);
  let config = await store.update(0, { ...runtime.defaultConfig(),
    rules: { entries: [{ id: 'project-rules', title: '工程规则', text: '工程规则', enabled: true }] } });
  let resolved = await manager.resolve();
  assert.ok(resolved.userContext.rules.includes(runtime.DEFAULT_GLOBAL_RULES.split('\n')[0]),
    'default global rules are injected with the saved project rules');
  assert.ok(resolved.userContext.rules.includes('工程规则'));
  assert.ok(Buffer.byteLength(resolved.userContext.rules) <= 16384);
  config = await store.update(config.revision, { ...config, rulesLength: 'compact',
    globalRules: { entries: config.globalRules.entries.map(entry => ({ ...entry, enabled: false })) } });
  resolved = await manager.resolve();
  assert.equal(resolved.userContext.rules, '工程规则', 'compact mode keeps project rules and omits disabled global rules');
  assert.equal(resolved.contexts.rules.status, 'active');
}));

test('Runtime loads saved context once and archives the actual metadata; later turns honor disabling', async () => fixture(async (root, store) => {
  let config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '工程采用约束甲', enabled: true } });
  const app = new runtime.ProjectRuntime(root);
  const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [] });
  const identity = turn => ({ threadId: 'memory-thread', turnId: turn, generation: 1, inputHash: contentHash(turn) });
  let messages;
  try {
    const run = await app.run(identity('first'), { projectRoot: root, prompt: '列出约定' }, { knowledge,
      model: { async complete(value) {
        messages = value;
        config = await store.update(config.revision, { ...config, memory: { ...config.memory, enabled: false } });
        return { type: 'final', text: '约定回答', tool: '', arguments: {}, citations: [] };
      } } });
    assert.ok(JSON.stringify(messages).includes('工程采用约束甲'));
    assert.equal(run.data.memory.configRevision, 1);
    assert.equal(run.data.memory.contexts.memory.injected, true);
    const recovery = await app.recover('memory-thread');
    assert.ok(JSON.stringify(recovery).includes(run.data.memory.identity));
    const next = await app.run(identity('second'), { projectRoot: root, prompt: '列出约定' }, { knowledge,
      model: { async complete(value) {
        assert.ok(!JSON.stringify(value).includes('工程采用约束甲'));
        return { type: 'final', text: '无启用记忆', tool: '', arguments: {}, citations: [] };
      } } });
    assert.equal(next.data.memory.contexts.memory.injected, false);
    assert.notEqual(run.data.memory.identity, next.data.memory.identity);
  } finally { await app.close(); }
}));

test('stale memory review is a separately approved action and cannot be silently updated', async () => fixture(async (root, store) => {
  const config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '约定', enabled: true } });
  const manager = new runtime.ProjectMemory(root), plan = await manager.previewReview('memory', config.revision);
  const policy = new runtime.ApprovalPolicy();
  try {
    const registry = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(await fs.realpath(root)) });
    await manager.registerReview(registry, plan);
    const result = await registry.execute('review', 'memory.review', {}, new AbortController().signal);
    assert.equal(result.result.status, 'requiresApproval');
    assert.deepEqual(await store.read(), config);
    await assert.rejects(manager.registerReview(new runtime.ToolRegistry(), { ...plan, revision: 99 }), /MEMORY_STALE/);
    assert.equal(stableHash((await store.read()).memory), stableHash(config.memory));
    policy.respond(result.result.data.id, 'approve');
    assert.equal((await registry.execute('approved-review', 'memory.review', {}, new AbortController().signal)).result.status, 'completed');
    assert.equal((await store.read()).memory.metadata.version, 2);
  } finally { policy.close(); }
}));

test('project instruction files enter context as bounded, redacted references', async () => fixture(async root => {
  await fs.writeFile(path.join(root, 'AGENTS.md'), '# 工程约定\n使用 V2 状态管理\npassword=synthetic-private-fixture\n');
  await fs.mkdir(path.join(root, '.trae/rules'), { recursive: true });
  await fs.writeFile(path.join(root, '.trae/rules/list.md'), '列表必须提供稳定 key');
  await fs.symlink(path.join(root, 'AGENTS.md'), path.join(root, '.trae/rules/link.md')).catch(() => undefined);
  const resolved = await new runtime.ProjectMemory(root).resolve();
  assert.ok(resolved.userContext.memory.includes('使用 V2 状态管理'));
  assert.ok(resolved.userContext.memory.includes('列表必须提供稳定 key'));
  assert.ok(!resolved.userContext.memory.includes('synthetic-private-fixture'));
  assert.deepEqual(resolved.projectFiles.files.map(file => file.path), ['AGENTS.md', '.trae/rules/list.md']);
  assert.equal(resolved.projectFiles.injected, true);
}));

test('completed analysis records bounded local learnings and injects a summary', async () => fixture(async root => {
  const run = { runId: 'learning-run-1', taskType: 'scan', status: 'completed', inputHash: 'hash',
    findings: [
      { ruleId: 'arkui-state-01', category: 'state', severity: 'medium', file: 'entry/src/main/ets/pages/Home.ets', message: '状态刷新范围过大' },
      { ruleId: 'arkui-state-01', category: 'state', severity: 'medium', file: 'entry/src/main/ets/pages/Home.ets', message: '状态刷新范围过大' }
    ] };
  await runtime.recordProjectLearnings(root, run);
  const summary = await runtime.projectLearnings(root);
  assert.equal(summary.runs, 1);
  assert.equal(summary.rules[0].ruleId, 'arkui-state-01');
  assert.equal(summary.rules[0].count, 2);
  assert.ok(summary.text.includes('工程经验'));
  const resolved = await new runtime.ProjectMemory(root).resolve();
  assert.ok(resolved.userContext.memory.includes('arkui-state-01'));
  assert.equal(resolved.learnings.injected, true);
  assert.equal(resolved.learnings.runs, 1);
}));
