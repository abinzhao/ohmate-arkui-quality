import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/index.ts';
import { initialMessages, nativeMessages } from '../../agent-runtime/src/context/messages.ts';
import { DEFAULT_GLOBAL_RULES, LEGACY_DEFAULT_GLOBAL_RULES } from '../../agent-runtime/src/memory/default-rules.ts';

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

test('plain chat applies saved development rules in system context while references remain data', async () =>
  fixture(async (root, store) => {
    await store.update(0, { ...runtime.defaultConfig(), memory: { text: '项目使用观察摘要甲', enabled: true },
      rules: { entries: [{ id: 'answer-style', title: '回答约定', text: '回答先列出缺失的版本信息', enabled: true }] } });
    const app = new runtime.ProjectRuntime(root);
    try {
      const run = await app.run({ threadId: 'plain-rules', turnId: 'one', generation: 1, inputHash: contentHash('plain') },
        { projectRoot: root, prompt: '请解释错误处理' },
        { knowledge: new KnowledgeIndex({ schemaVersion: '1.0', sources: [] }), model: {
          async complete(messages) {
            assert.match(messages[0].content, /回答先列出缺失的版本信息/);
            assert.match(messages[0].content, /不能.*权限/);
            assert.ok(!messages[0].content.includes('项目使用观察摘要甲'));
            assert.ok(messages.at(-1).content.includes('项目使用观察摘要甲'));
            return { type: 'final', text: '缺少目标版本信息。', tool: '', arguments: {}, citations: [] };
          }
        } });
      assert.equal(run.status, 'completed', JSON.stringify(run.errors));
    } finally { await app.close(); }
  }));

test('both model transports separate enabled rules from reference memory', async () => {
  const input = { projectRoot: '/unused', prompt: '解释', history: [], snapshots: [],
    userContext: { rules: '回答先列出缺失的版本信息', memory: '只读历史参考' } };
  for (const build of [initialMessages, nativeMessages]) {
    const messages = build(input, new runtime.ToolRegistry());
    assert.ok(messages[0].content.includes('回答先列出缺失的版本信息'));
    assert.ok(!messages[0].content.includes('只读历史参考'));
    assert.ok(!messages.at(-1).content.includes('回答先列出缺失的版本信息'));
    assert.ok(messages.at(-1).content.includes('只读历史参考'));
  }
});

test('local experience matches the question and bound files and exposes report provenance', async () => fixture(async root => {
  for (const [id, ruleId, file, message] of [
    ['state-report', 'arkui-state-01', 'entry/Home.ets', '状态刷新范围过大'],
    ['network-report', 'network-timeout-01', 'entry/Request.ets', '网络请求需要超时取消']
  ]) await runtime.recordProjectLearnings(root, { runId: id, taskType: 'scan', status: 'completed', inputHash: contentHash(id),
    findings: [{ ruleId, file, category: 'state', severity: 'medium', message }] });
  const memory = await new runtime.ProjectMemory(root).resolve([], undefined, { prompt: '状态刷新如何优化', files: ['entry/Home.ets'] });
  assert.match(memory.userContext.memory, /arkui-state-01/);
  assert.ok(!memory.userContext.memory.includes('network-timeout-01'));
  assert.equal(memory.learnings.selection.selected[0].runId, 'state-report');
  assert.equal(memory.learnings.selection.selected[0].inputHash, contentHash('state-report'));
  assert.equal(memory.learnings.selection.skipped, 1);
  await runtime.recordProjectLearnings(root, { runId: 'state-report', taskType: 'scan', status: 'completed',
    inputHash: contentHash('state-report'), findings: [{ ruleId: 'arkui-state-01', file: 'entry/Home.ets',
      category: 'state', severity: 'medium', message: '状态刷新范围过大' }] });
  const summary = await runtime.projectLearnings(root);
  assert.equal(summary.runs, 2);
  assert.equal(summary.rules.find(rule => rule.ruleId === 'arkui-state-01').reports, 1);
}));

test('Chinese rule names are supported and reference budgets never sacrifice saved memory', async () => fixture(async (root, store) => {
  const body = '手写长期约定。'.repeat(700);
  await store.update(0, { ...runtime.defaultConfig(), memory: { text: body, enabled: true } });
  await fs.writeFile(path.join(root, 'AGENTS.md'), '工程补充约定。'.repeat(400));
  await fs.mkdir(path.join(root, '.trae/rules'), { recursive: true });
  await fs.writeFile(path.join(root, '.trae/rules/鸿蒙工程规则.md'), '这是中文文件名约定');
  const manager = new runtime.ProjectMemory(root), snapshot = await manager.resolve();
  assert.ok(snapshot.userContext.memory.startsWith(body));
  assert.ok(snapshot.projectFiles.files.some(file => file.path.endsWith('鸿蒙工程规则.md')));
  assert.ok(Buffer.byteLength(snapshot.userContext.memory) <= 16384);
  assert.equal(snapshot.budget.limitBytes, 16384);
  assert.equal(snapshot.budget.usedBytes, Buffer.byteLength(snapshot.userContext.memory));
}));

test('project-specific rules retain their full budget ahead of default guidance', async () => fixture(async (root, store) => {
  const body = '这是工程专属约定。'.repeat(500);
  const config = await store.update(0, { ...runtime.defaultConfig(),
    globalRules: { entries: [{ id: 'global', title: '默认', text: '全局指导说明。'.repeat(600), enabled: true }] },
    rules: { entries: [{ id: 'project', title: '工程', text: body, enabled: true }] } });
  const snapshot = await new runtime.ProjectMemory(root).resolve([], config);
  assert.ok(snapshot.userContext.rules.includes(body));
  assert.ok(Buffer.byteLength(snapshot.userContext.rules) <= 16384);
  assert.equal(snapshot.rulesUsage.project.bytes, Buffer.byteLength(body));
  assert.equal(snapshot.rulesUsage.global.truncated, true);
}));

test('default rules apply HarmonyOS guidance only to the current platform and prioritize verified context', () => {
  assert.match(DEFAULT_GLOBAL_RULES, /普通对话/);
  assert.match(DEFAULT_GLOBAL_RULES, /工程规则.*优先/);
  assert.match(DEFAULT_GLOBAL_RULES, /宿主插件/);
  assert.ok(!DEFAULT_GLOBAL_RULES.includes('必须做 `canIUse`'));
});

test('untouched builtin rule upgrades once while disabled state and custom text remain intact', async () =>
  fixture(async (root, store) => {
    const config = runtime.defaultConfig();
    config.globalRules.entries = [
      { id: 'global-default', title: '原默认标题', text: LEGACY_DEFAULT_GLOBAL_RULES, enabled: false, builtin: true },
      { id: 'custom', title: '用户规则', text: '保留用户原文', enabled: true }
    ];
    await fs.mkdir(path.join(root, '.quallens/agent'), { recursive: true });
    await fs.writeFile(path.join(root, '.quallens/agent/config.json'), JSON.stringify(config));
    const updated = await store.read();
    assert.equal(updated.globalRules.entries[0].text, DEFAULT_GLOBAL_RULES);
    assert.equal(updated.globalRules.entries[0].enabled, false);
    assert.equal(updated.globalRules.entries[0].title, '原默认标题');
    assert.deepEqual(updated.globalRules.entries[1], config.globalRules.entries[1]);
    assert.equal(updated.revision, 1);
    assert.deepEqual(await store.read(), updated);
  }));

test('source-bound learnings stop injection after source changes and reject foreign project records', async () =>
  fixture(async root => {
    const file = 'source.ts', body = 'export const limit = 1;';
    await fs.writeFile(path.join(root, file), body);
    await runtime.recordProjectLearnings(root, { runId: 'bound-source', taskType: 'scan', status: 'completed',
      inputHash: contentHash(body), findings: [{ ruleId: 'limit-rule', file, category: 'structure',
        severity: 'medium', message: '限制值需要核对' }],
      spec: { inputs: [{ role: 'source', ref: file, origin: 'workspace', contentHash: contentHash(body) }] } });
    const manager = new runtime.ProjectMemory(root);
    assert.ok((await manager.resolve([], undefined, { prompt: '核对限制值' })).learnings.injected);
    await fs.writeFile(path.join(root, file), 'export const limit = 2;');
    const stale = await manager.resolve([], undefined, { prompt: '核对限制值' });
    assert.equal(stale.learnings.injected, false);
    assert.equal(stale.learnings.sources[0].stale, true);
    const recordFile = path.join(root, '.quallens/agent/knowledge/run-bound-source.json');
    const record = JSON.parse(await fs.readFile(recordFile, 'utf8'));
    await fs.writeFile(recordFile, JSON.stringify({ ...record, scope: contentHash('other-project') }));
    assert.equal((await runtime.projectLearnings(root)).runs, 0);
  }));
