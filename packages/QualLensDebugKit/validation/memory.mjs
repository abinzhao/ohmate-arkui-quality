import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/index.ts';
import { initialMessages, nativeMessages } from '../../agent-runtime/src/context/messages.ts';
import { DEFAULT_GLOBAL_RULES, LEGACY_DEFAULT_GLOBAL_RULES, PREVIOUS_DEFAULT_GLOBAL_RULES } from '../../agent-runtime/src/memory/default-rules.ts';

async function fixture(action) {
  // Ordinary FS fixtures only; never scaffold another HarmonyOS project.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-memory-'));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-memory-home-'));
  const previous = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  try { await action(root, new runtime.ConfigStore(root)); }
  finally {
    if (previous === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = previous;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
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
  assert.ok(resolved.userContext.rules.includes('工程规则'), 'compact mode keeps project rules');
  assert.ok(!resolved.userContext.rules.includes(runtime.DEFAULT_GLOBAL_RULES.split('\n')[0]),
    'compact mode omits disabled product default rules');
  assert.ok(resolved.userContext.rules.includes('个人风格'), 'personal style remains available');
  assert.equal(resolved.contexts.rules.status, 'active');
}));

test('rules mode changes the request budget and preserves the configured priority', async () => fixture(async (root, store) => {
  const rule = (id, text) => ({ id, title: id, text, enabled: true });
  const first = rule('first', '甲'.repeat(2400)), second = rule('second', '第二条必须靠前才会采用');
  const config = await store.update(0, { ...runtime.defaultConfig(),
    rules: { entries: [first, second] },
    globalRules: { entries: [...runtime.defaultConfig().globalRules.entries, rule('personal', '个人约定放在默认指导之前')] } });
  const manager = new runtime.ProjectMemory(root);
  const full = await manager.resolve();
  assert.equal(full.rulesUsage.limitBytes, 16 * 1024);
  assert.ok(full.userContext.rules.includes(second.text));
  assert.ok(full.userContext.rules.indexOf('个人约定放在默认指导之前') < full.userContext.rules.indexOf('# QualLens · 默认开发规则'));
  const compact = await store.update(config.revision, { ...config, rulesLength: 'compact' });
  const reduced = await manager.resolve();
  assert.equal(reduced.rulesUsage.limitBytes, 8 * 1024);
  assert.equal(reduced.budget.limitBytes, full.budget.limitBytes, 'the rule switch must not shrink reference memory');
  assert.ok(!reduced.userContext.rules.includes(second.text));
  assert.ok(reduced.rulesUsage.project.truncated);
  compact.rules.entries.reverse();
  await store.update(compact.revision, compact);
  assert.ok((await manager.resolve()).userContext.rules.startsWith(second.text));
  assert.equal((await manager.resolve([], undefined, { contextTokens: 8192 })).rulesUsage.limitBytes, 5 * 1024);
}));

test('stale project rules stay excluded after reordering until their bound source is reviewed', async () => fixture(async (root, store) => {
  await fs.writeFile(path.join(root, 'source.ts'), 'export const before = 1;');
  await fs.writeFile(path.join(root, 'AGENTS.md'), '# 工程来源\n保留工作区约定');
  const manager = new runtime.ProjectMemory(root);
  let config = await store.update(0, { ...runtime.defaultConfig(), rules: { entries: [
    { id: 'old', title: '旧约定', text: '人工登记的甲约定', enabled: true },
    { id: 'new', title: '另一个约定', text: '人工登记的乙约定', enabled: true }
  ] } });
  config = await manager.review('rules', config.revision, ['source.ts']);
  await fs.writeFile(path.join(root, 'source.ts'), 'export const after = 2;');
  let resolved = await manager.resolve();
  assert.equal(resolved.contexts.rules.status, 'needs-review');
  assert.ok(!resolved.userContext.rules.includes('人工登记的'));
  assert.ok(resolved.userContext.rules.includes('保留工作区约定'));
  assert.equal(resolved.rulesUsage.project.bytes, 0);
  config.rules.entries.reverse();
  config = await store.update(config.revision, config);
  assert.ok((await manager.resolve()).contexts.rules.reasons.includes('source:source.ts'));
  config = await manager.review('rules', config.revision, ['source.ts']);
  resolved = await manager.resolve();
  assert.equal(resolved.contexts.rules.status, 'active');
  assert.ok(resolved.userContext.rules.startsWith('人工登记的乙约定'));
}));

test('a new disabled rule cannot store private text or a private title', async () => fixture(async (_root, store) => {
  const config = runtime.defaultConfig();
  config.rules.entries.push({ id: 'disabled', title: '普通规则', text: 'token=synthetic-fixture-only', enabled: false });
  await assert.rejects(store.update(0, config), /CONTEXT_PRIVATE/);
  config.rules.entries[0].text = '普通正文';
  config.rules.entries[0].title = 'token=synthetic-fixture-only';
  await assert.rejects(store.update(0, config), /CONTEXT_PRIVATE/);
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
  assert.ok(resolved.userContext.rules.includes('使用 V2 状态管理'));
  assert.ok(resolved.userContext.rules.includes('列表必须提供稳定 key'));
  assert.ok(!resolved.userContext.rules.includes('synthetic-private-fixture'));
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

test('team law receives priority budget over personal and default guidance', async () => fixture(async (root, store) => {
  const body = '这是工程专属约定。'.repeat(500);
  const config = await store.update(0, { ...runtime.defaultConfig(),
    globalRules: { entries: [{ id: 'global', title: '默认', text: '全局指导说明。'.repeat(600), enabled: true }] },
    rules: { entries: [{ id: 'project', title: '工程', text: body, enabled: true }] } });
  const snapshot = await new runtime.ProjectMemory(root).resolve([], config);
  assert.ok(snapshot.userContext.rules.includes(body.slice(0, 200)));
  assert.ok(Buffer.byteLength(snapshot.userContext.rules) <= 16384);
  assert.ok(snapshot.rulesUsage.project.bytes > 0);
  assert.equal(snapshot.rulesUsage.project.truncated, true);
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

test('current built-in rules upgrade by exact body only', async () => fixture(async (root, store) => {
  const config = runtime.defaultConfig();
  const rules = config.globalRules.entries;
  rules[0].text = PREVIOUS_DEFAULT_GLOBAL_RULES;
  await fs.mkdir(path.join(root, '.quallens/agent'), { recursive: true });
  const file = path.join(root, '.quallens/agent/config.json');
  await fs.writeFile(file, JSON.stringify(config));
  assert.equal((await store.read()).globalRules.entries[0].text, DEFAULT_GLOBAL_RULES);
  rules[0].text += '\n个人补充：提交前记录复测结果。';
  await fs.writeFile(file, JSON.stringify(config));
  assert.equal((await store.read()).globalRules.entries[0].text, rules[0].text);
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

test('global personal style is machine-level, editable, and portable', async () => fixture(async root => {
  const home = process.env.QUALLENS_HOME;
  const before = await new runtime.ProjectMemory(root).resolve();
  assert.equal(before.global.usedDefault, true);
  assert.ok(before.personalStyle.text.includes('个人协作风格'));
  await runtime.writeGlobalStyle(home, '# 我的个人风格\n\n- 回答使用中文\n- 先给结论');
  const after = await new runtime.ProjectMemory(root).resolve();
  assert.ok(after.personalStyle.text.includes('回答使用中文'));
  assert.ok(after.userContext.rules.includes('回答使用中文'));
  const plan = await runtime.previewGlobalSync('codex', home);
  assert.ok(plan.content.includes('quallens:personal:start'));
  await runtime.applyGlobalSync(plan, plan.identity);
  assert.ok((await fs.readFile(plan.path, 'utf8')).includes('回答使用中文'));
}));

test('project team law outranks personal style and supports nested AGENTS.md', async () => fixture(async root => {
  const home = process.env.QUALLENS_HOME;
  await fs.writeFile(path.join(root, 'AGENTS.md'), '# 团队法则\n- 代码使用 2 空格缩进\n');
  await fs.mkdir(path.join(root, 'entry'), { recursive: true });
  await fs.writeFile(path.join(root, 'entry', 'AGENTS.md'), '# 模块法则\n- 新页面使用状态管理 V2\n');
  await runtime.writeGlobalStyle(home, '# 个人风格\n- 回答使用中文\n');
  const resolved = await new runtime.ProjectMemory(root).resolve([], undefined, { files: ['entry/Home.ets'] });
  assert.ok(resolved.userContext.rules.includes('2 空格缩进'));
  assert.ok(resolved.userContext.rules.includes('状态管理 V2'));
  assert.ok(resolved.userContext.rules.includes('回答使用中文'));
  assert.ok(resolved.userContext.rules.indexOf('2 空格缩进') < resolved.userContext.rules.indexOf('回答使用中文'));
}));

test('standard and compact budgets match the 32 KiB / 16 KiB design', async () => fixture(async (root, store) => {
  const standard = await new runtime.ProjectMemory(root).resolve();
  assert.equal(standard.budget.totalLimitBytes, 32 * 1024);
  assert.equal(standard.budget.limitBytes, 16 * 1024);
  assert.equal(standard.rulesUsage.limitBytes, 16 * 1024);
  const config = await store.update(0, { ...runtime.defaultConfig(),
    memoryConfig: { ...runtime.defaultConfig().memoryConfig, budget: 'compact' } });
  const compact = await new runtime.ProjectMemory(root).resolve([], config);
  assert.equal(compact.budget.totalLimitBytes, 16 * 1024);
  assert.equal(compact.budget.limitBytes, 8 * 1024);
  assert.equal(compact.rulesUsage.limitBytes, 8 * 1024);
  const tiny = await new runtime.ProjectMemory(root).resolve([], undefined, { contextTokens: 8192 });
  assert.equal(tiny.budget.tier, 'tiny');
  assert.equal(tiny.budget.totalLimitBytes, 4 * 1024);
  assert.ok(Buffer.byteLength(tiny.userContext.rules ?? '') <= 5 * 1024);
}));

test('silent extraction writes project knowledge, dedupes, and skips without a model', async () => fixture(async root => {
  const run = { schemaVersion: '1.0', runId: 'auto-run-1', taskType: 'agent', producer: 'test', projectId: 'p',
    inputHash: 'h', scope: [], environment: {}, status: 'completed', startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(), findings: [], evidence: [], missing: [], errors: [], attempts: [],
    data: { prompt: '验证这个工程', answer: '运行 pnpm test:all' } };
  const skipped = await runtime.extractProjectMemory(root, run, {});
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.reason, 'no-model');
  const transport = { identity: { provider: 'local', endpoint: 'http://127.0.0.1:1234/v1', model: 'fake' },
    async complete() { return JSON.stringify({ shouldRemember: true, entries: [{ scope: 'project', kind: 'environment',
      text: '验证命令是 pnpm test:all', trigger: '运行验证', confidence: 0.9, sensitivity: 'none' }] }); } };
  const first = await runtime.extractProjectMemory(root, run, { transport, threadId: 't', turnId: 'u1' });
  assert.equal(first.written, 1);
  const second = await runtime.extractProjectMemory(root, run, { transport, threadId: 't', turnId: 'u2' });
  assert.equal(second.written, 1);
  const document = await runtime.projectStore(root).read();
  assert.equal(document.entries.filter(entry => entry.text.includes('pnpm test:all')).length, 1);
  assert.equal(document.entries[0].origin, 'auto');
  assert.equal(document.entries[0].status, 'active');
  const globalTransport = { identity: { provider: 'local', endpoint: 'http://127.0.0.1:1234/v1', model: 'fake' },
    async complete() { return JSON.stringify({ shouldRemember: true, entries: [{ scope: 'global', kind: 'preference',
      text: '回答先给结论', confidence: 0.6, sensitivity: 'none' }] }); } };
  await runtime.extractProjectMemory(root, run, { transport: globalTransport, threadId: 't', turnId: 'u3' });
  const global = await runtime.globalExtendedStore(process.env.QUALLENS_HOME).read();
  assert.equal(global.entries[0].status, 'pending');
}));

test('legacy memory migrates to the editable project file without deleting config text', async () => fixture(async (root, store) => {
  const config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '旧工程记忆', enabled: true } });
  const migrated = await runtime.migrateProjectMemory(root, config);
  assert.equal(migrated.migrated, true);
  const document = await runtime.projectStore(root).read();
  assert.ok(document.entries.some(entry => entry.text.includes('旧工程记忆')));
  assert.equal((await store.read()).memory.text, '旧工程记忆');
}));

test('legacy disabled memory surfaces a one-time migration notice without enabling it', async () => fixture(async (root, store) => {
  const legacy = runtime.defaultConfig();
  delete legacy.memoryConfig;
  legacy.memory = { text: '', enabled: false };
  await fs.mkdir(path.join(root, '.quallens/agent'), { recursive: true });
  await fs.writeFile(path.join(root, '.quallens/agent/config.json'), JSON.stringify(legacy));
  const config = await store.read();
  assert.equal(config.memory.enabled, false);
  assert.equal(config.memoryConfig.migrationNotice, true);
  const saved = await store.update(config.revision, { ...config,
    memory: { ...config.memory, enabled: true },
    memoryConfig: { ...config.memoryConfig, migrationNotice: false } });
  assert.equal(saved.memory.enabled, true);
  assert.equal(saved.memoryConfig.migrationNotice, false);
}));

test('multi-line project memory keeps text and id across Markdown round-trips', async () => fixture(async root => {
  const now = new Date().toISOString(), text = '第一行约定\n第二行补充\n第三行细节';
  const entry = { id: runtime.memoryEntryId('project', 'convention', text, '改页面时'), scope: 'project',
    layer: 'project-knowledge', kind: 'convention', text, trigger: '改页面时', tags: ['convention'],
    confidence: 0.9, status: 'active', origin: 'auto', createdAt: now, updatedAt: now };
  const store = runtime.projectStore(root);
  await store.write([entry], 0);
  const document = await store.read();
  assert.ok(document.text.includes('\n  第二行补充'), 'continuation lines stay on their own indented lines');
  assert.ok(document.text.includes('\n  第三行细节'));
  assert.ok(document.text.includes('> 适用：改页面时'), 'trigger uses the unambiguous marker');
  const reparsed = runtime.parseMemoryMarkdown(document.text, 'project');
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].id, entry.id, 'id is stable after a settings-page save round-trip');
  assert.equal(reparsed[0].text, text);
  assert.equal(reparsed[0].trigger, '改页面时');
  const legacy = runtime.parseMemoryMarkdown('## 约定\n\n- 一条旧格式\n  - 适用：旧文件', 'project');
  assert.equal(legacy[0].trigger, '旧文件', 'legacy trigger lines still parse');
}));

test('settings save keeps auto provenance and never wipes project memory with empty text', async () => fixture(async (root, store) => {
  const config = await store.update(0, runtime.defaultConfig());
  const now = new Date().toISOString();
  const entry = { id: runtime.memoryEntryId('project', 'environment', '验证命令是 pnpm test:all'), scope: 'project',
    layer: 'project-knowledge', kind: 'environment', text: '验证命令是 pnpm test:all', tags: ['environment'],
    confidence: 0.9, status: 'active', origin: 'auto', createdAt: now, updatedAt: now };
  const memoryStore = runtime.projectStore(root);
  const written = await memoryStore.write([entry], 0);
  const revision = written.meta.revision;
  await runtime.configurationRequest(root, { operation: 'config.update', expectedRevision: config.revision,
    config: { ...config, memory: { text: written.text, enabled: true } } });
  const after = await memoryStore.read();
  assert.equal(after.entries[0].origin, 'auto', 'unchanged text keeps extraction provenance');
  assert.equal(after.meta.revision, revision, 'unchanged text does not rewrite the store');
  const current = await store.read();
  await runtime.configurationRequest(root, { operation: 'config.update', expectedRevision: current.revision,
    config: { ...current, memory: { text: '', enabled: true } } });
  assert.equal((await memoryStore.read()).entries.length, 1, 'empty config text never deletes project memory');
}));

test('empty managed memory files never turn their header into a fake entry', async () => fixture(async root => {
  const empty = runtime.renderMemoryMarkdown([], 'project');
  assert.equal(runtime.parseMemoryMarkdown(empty, 'project').length, 0);
  assert.equal(runtime.parseMemoryMarkdown(runtime.renderMemoryMarkdown([], 'global'), 'global').length, 0);
  const legacy = runtime.parseMemoryMarkdown('# 旧记忆标题\n\n旧的工程说明', 'project');
  assert.equal(legacy.length, 1);
  assert.ok(legacy[0].text.includes('旧的工程说明'));
}));

test('legacy config text does not resurface after the project memory file is emptied', async () => fixture(async (root, store) => {
  const config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '旧的配置内记忆', enabled: true } });
  await runtime.projectStore(root).write([], 0);
  const resolved = await new runtime.ProjectMemory(root).resolve([], config);
  assert.equal(resolved.projectKnowledge.legacy, false);
  assert.equal(resolved.projectKnowledge.text, '');
  assert.ok(!(resolved.userContext.memory ?? '').includes('旧的配置内记忆'));
  assert.equal(resolved.contexts.memory.status, 'empty');
}));

test('echoing the legacy memory field never recreates a project entry', async () => fixture(async (root, store) => {
  const config = await store.update(0, { ...runtime.defaultConfig(), memory: { text: '旧的配置内记忆', enabled: true } });
  await runtime.projectStore(root).write([], 0);
  await runtime.configurationRequest(root, { operation: 'config.update', expectedRevision: config.revision, config });
  assert.equal((await runtime.projectStore(root).read()).entries.length, 0, 'unchanged echo is not an edit');
  const edited = { ...(await store.read()), memory: { text: '## 约定\n\n- 新约定', enabled: true } };
  await runtime.configurationRequest(root, { operation: 'config.update', expectedRevision: edited.revision, config: edited });
  const entries = (await runtime.projectStore(root).read()).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].text, '新约定');
}));

test('M5 auto extraction never overwrites handwritten project entries', async () => fixture(async (root, store) => {
  const now = new Date().toISOString();
  const manual = { id: runtime.memoryEntryId('project', 'environment', '验证命令是 pnpm test:all'), scope: 'project',
    layer: 'project-knowledge', kind: 'environment', text: '验证命令是 pnpm test:all', tags: ['environment'],
    confidence: 0.9, status: 'active', origin: 'user', createdAt: now, updatedAt: now };
  const autoCandidate = { ...manual, id: 'auto-1', origin: 'auto', confidence: 0.95,
    text: '验证命令是 pnpm test:all extra' };
  const merged = runtime.mergeEntries([manual], [autoCandidate]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].text, manual.text, 'manual text must not be replaced by a longer auto suggestion');
  assert.equal(merged[0].origin, 'user');
  await runtime.projectStore(root).write([manual], 0);
  const direct = await runtime.extractProjectMemory(root, { schemaVersion: '1.0', runId: 'manual-run', taskType: 'agent',
    producer: 'test', projectId: 'p', inputHash: 'h', scope: [], environment: {}, status: 'completed',
    startedAt: now, finishedAt: now, findings: [], evidence: [], missing: [], errors: [], attempts: [],
    data: { prompt: '验证这个工程', answer: '运行 pnpm test:all' } }, {
    transport: { identity: { provider: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'fake' },
      async complete() { return JSON.stringify({ shouldRemember: true, entries: [{ scope: 'project', kind: 'environment',
        text: '验证命令是 pnpm test:all extra', confidence: 0.95, sensitivity: 'none' }] }); } } });
  assert.equal(direct.status, 'completed');
  const document = await runtime.projectStore(root).read();
  const entry = document.entries.find(item => item.id === manual.id);
  assert.equal(entry?.text, manual.text);
  assert.equal(entry?.origin, 'user');
}));

test('M5 memory extraction comparison filters noise, secrets and ungrounded claims with recomputable report', async () => fixture(async (root, store) => {
  const now = new Date().toISOString();
  const run = { schemaVersion: '1.0', runId: 'eval-run', taskType: 'agent', producer: 'test', projectId: 'p',
    inputHash: 'h', scope: [], environment: {}, status: 'completed', startedAt: now, finishedAt: now,
    findings: [], evidence: [], missing: [], errors: [], attempts: [],
    data: { prompt: '验证这个工程并记录约定', answer: '运行 pnpm test:all 通过' } };
  const rawEntries = [
    { scope: 'project', kind: 'environment', text: '验证命令是 pnpm test:all', trigger: '运行验证',
      confidence: 0.9, sensitivity: 'none', evidence: '运行 pnpm test:all' },
    { scope: 'project', kind: 'lesson', text: '临时日志在 /tmp/quallens-debug.log', trigger: '调试', confidence: 0.9, sensitivity: 'none' },
    { scope: 'project', kind: 'environment', text: '本地配置 api_key=sk-live-secret123456', trigger: '配置',
      confidence: 0.95, sensitivity: 'none' },
    { scope: 'project', kind: 'lesson', text: '构建耗时约 5 秒', trigger: '构建', confidence: 0.9, sensitivity: 'none',
      evidence: '从未出现过的证据' }
  ];
  const transportFor = entries => ({ identity: { provider: 'local', endpoint: 'http://127.0.0.1:1/v1', model: 'candidate' },
    async complete(messages) {
      assert.match(messages[0].content, /evidence 必须摘录/);
      return JSON.stringify({ shouldRemember: true, entries });
    } });
  const candidate = await runtime.extractProjectMemory(root, run, { dryRun: true, transport: transportFor(rawEntries.slice(0, 3)) });
  const ungroundedRun = await runtime.extractProjectMemory(root, run, { dryRun: true,
    transport: transportFor([rawEntries[0], rawEntries[3]]) });
  assert.equal(candidate.status, 'completed');
  assert.equal(candidate.prompt.locale, 'zh');
  assert.equal(candidate.entries.length, 1);
  assert.match(candidate.entries[0].text, /pnpm test:all/);
  assert.ok(candidate.rejected.noise >= 1);
  assert.ok(candidate.rejected.sensitive >= 1);
  assert.ok(ungroundedRun.rejected.ungrounded >= 1);
  assert.equal(ungroundedRun.entries.length, 1);
  const baseline = rawEntries.map((raw, index) => ({ id: `baseline-${index}`, scope: raw.scope,
    layer: 'project-knowledge', kind: raw.kind, text: raw.text, tags: [raw.kind], confidence: raw.confidence,
    status: 'active', origin: 'auto', createdAt: now, updatedAt: now }));
  const expectation = { expected: [{ scope: 'project', kind: 'environment', contains: 'pnpm test:all' }],
    distractors: ['/tmp/quallens-debug.log', '构建耗时约 5 秒'], sensitive: ['sk-live-secret123456'] };
  const report = runtime.compareMemoryExtraction({ datasetHash: stableHash(rawEntries), expectation, baseline, candidate: candidate.entries });
  assert.equal(report.schemaVersion, 'quallens.memory-evaluation/1');
  assert.ok(report.candidate.accuracy > report.baseline.accuracy);
  assert.ok(report.candidate.precision > report.baseline.precision);
  assert.ok(report.candidate.distractorAccepted < report.baseline.distractorAccepted);
  assert.equal(report.candidate.sensitiveAccepted, 0);
  assert.deepEqual(report.verdicts, { accuracyNotLower: true, precisionNotLower: true,
    distractorsNotHigher: true, sensitiveZero: true });
  assert.equal(runtime.recomputeMemoryEvaluationHash(report), report.resultHash);
}));
