process.env.QUALLENS_MEMORY_EXTRACTION = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { EvidenceLedger } from '../../agent-runtime/src/context/evidence.ts';
import { readSpill } from '../../agent-runtime/src/context/spill.ts';
import { KnowledgeIndex, projectTaskReport } from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { SourceReader } from '../../agent-runtime/src/tools/source.ts';

const projectRoot = path.resolve('packages/QualLensDebugKit');
const dagNode = (id, options = {}) => ({ id, toolId: id, effect: 'read', args: {}, ...options });
test('相同读取经过写入和间接依赖后重新执行，同代读取仍共享', async () => {
  let revision = 0;
  const dag = await runtime.executeToolDag([dagNode('first', {toolId:'read'}), dagNode('edit', {effect:'edit',dependsOn:['first']}),
    dagNode('step', {dependsOn:['edit']}), dagNode('second', {toolId:'read',dependsOn:['step']}),
    dagNode('third', {toolId:'read',dependsOn:['step']})], async node => node.id === 'edit' ? ++revision : revision);
  assert.deepEqual(['first','second','third'].map(id => dag.outcomes[id].result), [0,1,1]);
  assert.equal(dag.outcomes.third.duplicateOf,'second');
});

test('工具 DAG 等待读节点排空，独占期间不启动其它节点', async () => {
  const active = new Set(), exclusive = 'writer', overlaps = [];
  const result = await runtime.executeToolDag([dagNode('slow'), dagNode('fast'),
    dagNode(exclusive, { effect: 'edit', dependsOn: ['fast'] }),
    dagNode('reader', { dependsOn: ['fast'] })], async node => {
    if (node.id === exclusive && active.size || active.has(exclusive)) overlaps.push(node.id);
    active.add(node.id);
    await delay(node.id === 'slow' ? 35 : 1);
    active.delete(node.id);
    return node.id;
  }, { maxConcurrent: 2 });
  assert.deepEqual(overlaps, []);
  assert.equal(result.stats.completed, 4);
  assert.equal(result.stats.maxConcurrent, 2);
});

test('工具 DAG 不用占位参数去重动态节点，并等待重复节点自身依赖', async () => {
  const result = await runtime.executeToolDag([dagNode('x'), dagNode('y'),
    dagNode('a', { toolId: 'reader', dependsOn: ['x'], resolveArgs: r => ({ value: r.x }) }),
    dagNode('b', { toolId: 'reader', dependsOn: ['y'], resolveArgs: r => ({ value: r.y }) }),
    dagNode('baseline', { toolId: 'same', args: { value: 'static' } }),
    dagNode('copy', { toolId: 'same', args: { value: 'static' }, dependsOn: ['rejected'] }),
    dagNode('rejected')], async n => {
    if (n.id === 'rejected') { await delay(15); throw Error('fixture'); }
    return n.args.value ?? n.id;
  }, { defaultRetries: 0 });
  assert.deepEqual([result.outcomes.a.result, result.outcomes.b.result], ['x', 'y']);
  assert.equal(result.outcomes.copy.status, 'skipped');
});

test('工具 DAG 不因同签名节点先于自己的依赖声明而生成环', async () => {
  const result = await runtime.executeToolDag([dagNode('a', { toolId: 'reader', dependsOn: ['b'] }),
    dagNode('b', { toolId: 'reader' }), dagNode('unrelated')], async n => n.id);
  assert.equal(result.stats.completed, 3);
  assert.equal(result.outcomes.a.result, 'b');
  assert.equal(result.outcomes.a.duplicateOf, 'b');
});

test('源码搜索大小写归一且能返回子目录 POSIX 路径', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-search-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src', 'Sample.ts'), 'export const Component = 1;');
  const reader = new SourceReader(root, []);
  const signal = new AbortController().signal;
  assert.deepEqual((await reader.search('Component', signal)).matches.map(item => item.file), ['src/Sample.ts']);
  assert.deepEqual((await reader.search('SAMPLE', signal)).matches.map(item => item.file), ['src/Sample.ts']);
});

const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
  { paths: ['reference/rules.md'], text: '# ArkTS\nUse typed declarations.', hash: contentHash('# ArkTS\nUse typed declarations.'), kind: 'skill-reference' }
] });
const tool = (name, args = {}) => ({ type: 'tool', text: '读取证据', tool: name, arguments: args, citations: [] });
const final = (citations = [], text = '根据所列证据回答。') => ({ type: 'final', text, tool: '', arguments: {}, citations });

test('首轮的知识预算同时约束自动和显式来源，原生和 JSON 适配器一致', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-knowledge-window-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const marks = ['岭','湘','榕','浔'];
  const hits = marks.map((m,i) => ({id:'record-'+i,source:'guide',heading:'heading',sourceHash:contentHash(m),excerpt:m.repeat(1800)}));
  for (const tokens of [8192, 32768]) for (const native of [false,true]) for (const mode of ['auto','explicit','both','none']) {
    const index = new KnowledgeIndex({schemaVersion:'1.0',sources:[]});
    index.search = () => ['auto','both'].includes(mode) ? hits.slice(1) : [];
    let observed;
    const record = messages => { const body = messages.at(-1).content; observed = marks.map(m => (body.match(new RegExp(m + '+')) ?? [''])[0].length); };
    const model = {capabilities:{contextTokens:tokens,toolCalling:native,streaming:native,inputModalities:['text'],reasoningLevels:[]},
      async complete(messages) { record(messages); return final(); },
      async *stream(messages) { record(messages); yield {type:'text-delta',text:'已核对'}; yield {type:'finish',reason:'stop'}; }};
    const run = await runtime.runAgent({projectRoot:root,prompt:'ArkUI 状态管理',
      ...(['explicit','both'].includes(mode) ? {knowledgeContext:{reason:'explicit', hits:mode === 'both' ? hits.slice(0,1) : hits}} : {})},
      {knowledge:index,model});
    assert.equal(run.status,'completed',JSON.stringify(run.missing));
    const expected = mode === 'none' ? [] : (mode === 'auto' ? hits.slice(1) : hits).slice(0,tokens === 8192 ? 2 : 3);
    assert.deepEqual(run.data.knowledge?.hits.map(h=>h.id) ?? [],expected.map(h=>h.id),mode);
    assert.deepEqual(observed, hits.map(h=>expected.includes(h) ? (tokens === 8192 ? 600 : 1400) : 0),mode);
    if (expected.length) assert.ok(run.data.knowledge.budget.clipped > 0, 'report records omitted excerpt text');
  }
});
const lastCitation = messages => /工具观察 ([^\s]+) /.exec(messages.at(-1).content)?.[1];
const snapshot = runtime.modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture' }, 7);
test('Runtime acknowledges only validated, locked and journaled turns before calling model', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-accept-'));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-accept-home-'));
  const previousHome = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  const host = new runtime.ProjectRuntime(root);
  const identity = { threadId: 'chat', turnId: 'first', generation: 0, inputHash: contentHash('input') };
  let accepted = 0;
  try {
    const result = await host.run(identity, { projectRoot: root, prompt: 'hello' }, { knowledge,
      onAccepted: value => { assert.deepEqual(value, identity); accepted++; },
      model: { async complete(messages) {
        assert.equal(accepted, 1);
        assert.match(messages[0].content, /常识|普通对话/);
        return final([], '你好');
      } } });
    assert.equal(result.status, 'completed'); assert.equal(result.data.steps.length, 0);
    const recovery = await host.recover('chat');
    assert.ok(recovery);
    await assert.rejects(host.run({ ...identity, turnId: 'bad' },
      { projectRoot: root, prompt: '', snapshots: [] }, { knowledge,
        onAccepted: () => accepted++, model: { complete: async () => final() } }));
    assert.equal(accepted, 1, 'invalid input never acknowledged');
    const lease = await new runtime.ResourceLocks(root).acquire(['agent-turn']);
    try {
      await assert.rejects(host.run({ ...identity, turnId: 'locked' }, { projectRoot: root, prompt: 'hello' },
        { knowledge, onAccepted: () => accepted++, model: { complete: async () => final() } }), /RESOURCE_BUSY/);
      assert.equal(accepted, 1, 'locked input never acknowledged');
    } finally { await lease.release(); }
  } finally {
    await host.close();
    if (previousHome === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = previousHome;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
});
async function run(decisions, input = {}, options = {}) {
  assert.equal(typeof runtime.runAgent, 'function', 'Agent execution must be available from the shared Runtime');
  let calls = 0;
  return runtime.runAgent({ projectRoot, prompt: '检查工程声明', ...input }, { knowledge, modelSnapshot: snapshot,
    model: { async complete(messages, signal) {
      assert.ok(calls < decisions.length, 'unexpected model call');
      const next = decisions[calls++];
      return typeof next === 'function' ? next(messages, signal) : next;
    } }, ...options });
}

test('shared Runtime preserves source observations and records the exact model snapshot', async () => {
  const events = [];
  const result = await run([tool('source.read', { path: 'oh-package.json5' }), messages => final([lastCitation(messages)])],
    {}, { onEvent: event => events.push(event) });
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.scope, ['oh-package.json5']);
  assert.equal(result.data.model.identity, snapshot.identity);
  assert.equal(result.environment.modelIdentity, snapshot.identity);
  assert.equal(result.data.steps[0].status, 'completed');
  assert.equal(result.evidence[0].contentHash, contentHash(result.data.steps[0].observation));
  assert.deepEqual(events.map(e => e.phase), ['model', 'tool-start', 'tool-result', 'model', 'answer']);
  const other = await run([final()], {}, { modelSnapshot: runtime.modelSnapshot(snapshot.config, 8) });
  const same = await run([final()]);
  assert.notEqual(same.inputHash, other.inputHash, 'config revision belongs to actual input identity');
});

test('连续离线回合复用固定内置校验器，仍读取本轮工程并拒绝非法参数', async t => {
  const roots = [];
  t.after(async () => { await Promise.all(roots.map(root => fs.rm(root, { recursive: true, force: true }))); });
  const read = name => [tool('source.read', { path: 'sample.ts' }), messages => final([lastCitation(messages)], name)];
  for (const name of ['first', 'second']) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-builtin-validation-'));
    roots.push(root);
    await fs.writeFile(path.join(root, 'sample.ts'), name);
  }
  assert.equal((await run(read('first'), { projectRoot: roots[0] })).status, 'completed');
  const original = globalThis.Function;
  let compilations = 0;
  globalThis.Function = new Proxy(original, {
    construct(target, args, newTarget) {
      compilations++;
      return Reflect.construct(target, args, newTarget);
    },
    apply(target, receiver, args) {
      compilations++;
      return Reflect.apply(target, receiver, args);
    }
  });
  let current, rejected;
  try {
    current = await run(read('second'), { projectRoot: roots[1] });
    rejected = await run([tool('source.read', { path: 'sample.ts', extra: true }), final()], { projectRoot: roots[1] });
  } finally { globalThis.Function = original; }
  assert.equal(current.status, 'completed');
  assert.match(current.data.steps[0].observation, /second/);
  assert.doesNotMatch(current.data.steps[0].observation, /first/);
  assert.equal(rejected.status, 'incomplete');
  assert.match(rejected.data.steps[0].observation, /TOOL_ARGUMENTS/);
  assert.equal(compilations, 0, '固定内置工具的校验不应在后续回合重复生成代码');
});

test('byte-triggered spill includes the complete CJK observation once and keeps it readable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cjk-spill-'));
  try {
    const context = { root, runId: 'cjk' };
    const ledger = new EvidenceLedger('input', [], context);
    // Include a unique marker in the part the old head and tail both retained.
    const data = { output: `${'甲'.repeat(21000)}唯一标记${'乙'.repeat(1000)}` };
    const full = JSON.stringify(data);
    assert.ok(full.length < 50000 && Buffer.byteLength(full) > 64 * 1024);
    const observation = await ledger.record({
      callId: 'cjk', toolId: 'source.read', status: 'completed', data, artifacts: [], truncated: false, missing: []
    }, {}, []);
    assert.equal(observation.split('唯一标记').length - 1, 1, 'overlapping previews repeat the marker');
    assert.ok(observation.includes(full), 'the inline observation should include the untouched JSON');
    assert.ok(!/仅保留头尾|省略 0 字符/.test(observation), 'the notice must not claim truncation');
    assert.match(observation, /evidence\.read/);
    assert.equal(ledger.evidence[0].environment.spill.bytes, Buffer.byteLength(full));
    assert.ok(await readSpill(context, 'cjk', 0, Buffer.byteLength(full)) === full, 'spill must preserve the original');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('spill at the character budget retains the full observation and reports actual omissions above it', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-spill-boundary-'));
  try {
    const context = { root, runId: 'boundary', maxInlineChars: 2001, maxBytes: 2000 };
    const ledger = new EvidenceLedger('input', [], context);
    for (const omitted of [0, 1]) {
      const full = `"${'A'.repeat(999)}${'X'.repeat(omitted)}${'B'.repeat(1000)}"`;
      assert.equal(full.length, 2001 + omitted);
      const observation = await ledger.record({
        callId: `boundary-${omitted}`, toolId: 'source.read', status: 'completed',
        data: JSON.parse(full), artifacts: [], truncated: false, missing: []
      }, {}, []);
      if (omitted === 0) {
        assert.ok(observation.includes(full), 'an exact fit must stay contiguous');
        assert.doesNotMatch(observation, /仅保留头尾/);
      } else {
        assert.ok(observation.startsWith(`"${'A'.repeat(999)}\n\n`));
        assert.ok(observation.endsWith(`\n\n${'B'.repeat(1000)}"`));
        assert.match(observation, /仅保留头尾共 2001 字符，省略 1 字符/);
      }
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design mode can ask for missing requirements or generate a structured HTML artifact', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-agent-'));
  const design = { options: { palette: 'teal', theme: 'light', style: 'native', device: 'phone', pageType: 'home', locale: 'zh-CN' } };
  try {
    const clarification = await runtime.runAgent({ projectRoot: root, prompt: '设计一个登录页', design }, { knowledge, modelSnapshot: snapshot,
      model: { async complete() { return final([], '还需要补充：目标用户、核心任务和关键内容。'); } } });
    assert.equal(clarification.status, 'completed');
    assert.equal(clarification.data.designs.length, 0);
    assert.match(clarification.data.answer, /还需要补充/);

    const generated = await runtime.runAgent({ projectRoot: root, prompt: '为门店店长设计设备管理首页，展示在线状态、告警和处理入口。', design },
      { knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (!/^工具观察 /.test(messages.at(-1).content)) return tool('ui-design.generate', { spec: {
          title: '设备管理首页', pageType: 'home', componentHints: ['DeviceCard'],
          sections: [{ type: 'list', title: '设备', items: [{ title: '东区网关', description: '在线' }] }]
        } });
        return final([lastCitation(messages)]);
      } } });
    assert.equal(generated.status, 'completed', JSON.stringify({ missing: generated.missing, steps: generated.data.steps }));
    assert.equal(generated.data.designs.length, 1);
    const record = generated.data.designs[0];
    assert.equal(record.title, '设备管理首页');
    assert.ok(record.htmlArtifact.path.startsWith('.quallens/artifacts/ui-design/'));
    assert.deepEqual(record.pages[0].componentHints, ['DeviceCard']);
    const contract = JSON.parse(await fs.readFile(path.join(root, record.contractArtifact.path), 'utf8'));
    assert.deepEqual(contract.pages[0].components, record.pages[0].componentHints);
    const html = await fs.readFile(path.join(root, record.htmlArtifact.path), 'utf8');
    assert.ok(html.includes('<!doctype html>') && html.includes('设备管理首页'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('同一设计目标参数修复后，已验证的产物不依赖模型复述内部引用', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-recovery-'));
  const options = { palette: 'harmony', theme: 'light', style: 'native', devices: ['phone', 'foldable'],
    scope: 'auto', pageType: 'form', locale: 'zh-CN' };
  const spec = { id: 'login', title: '社区登录', pageType: 'form',
    sections: [{ type: 'form', items: [{ title: '手机号' }] }],
    modal: { title: '确认登录', fields: [{ label: '手机号' }] } };
  let calls = 0;
  try {
    const result = await runtime.runAgent({ projectRoot: root, prompt: '为邻里社区做一页手机号登录设计。', design: { options } },
      { knowledge, modelSnapshot: snapshot, model: {
        capabilities: { structuredOutput: true, toolCalling: true, streaming: true, inputModalities: ['text'],
          reasoningLevels: [], contextTokens: 32768, verification: { method: 'fixture', verifiedAt: null } },
        async *stream() {
          calls++;
          if (calls <= 2) {
            const id = `design-${calls}`, name = 'ui-design.generate';
            const value = calls === 1 ? { ...spec, modal: { ...spec.modal,
              fields: [{ label: '手机号', unknownField: true }] } } : spec;
            yield { type: 'tool-call-start', id, name };
            yield { type: 'tool-call-end', id, name, arguments: JSON.stringify({ spec: value }) };
            yield { type: 'finish', reason: 'tool-calls' };
          } else {
            yield { type: 'text-delta', text: '社区登录的设计稿已生成。' };
            yield { type: 'finish', reason: 'stop' };
          }
        }
      } });
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.equal(result.data.designs.length, 1);
    assert.equal(result.data.design.options.scope, 'single', '描述中的一页约束锁定自动范围');
    assert.deepEqual(result.data.steps.map(step => step.status), ['rejected', 'completed']);
    assert.match(result.data.steps[0].observation, /modal\/fields\/0\/unknownField/);
    assert.equal(result.data.designs[0].evidenceId, result.data.steps[1].id);
    assert.equal(calls, 2);
    assert.equal(result.missing.length, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('设计修正不跨页且取消、缺文件和同长度篡改都不发布预览', async () => {
  const spec = { id: 'login', title: '社区登录', pageType: 'form', sections: [{ type: 'form', items: [{ title: '手机号' }] }] };
  for (const scenario of ['different', 'cancelled', 'missing', 'tampered']) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-rejection-'));
    const controller = new AbortController();
    let calls = 0;
    let mutation;
    try {
      const result = await runtime.runAgent({ projectRoot: root, prompt: '为居民生成社区登录页', design: {
        options: { scope: 'single', devices: ['phone'], palette: 'harmony' }
      } }, { knowledge, signal: controller.signal, model: { async complete() {
        calls++;
        if (scenario === 'different') return tool('ui-design.generate', { spec: calls === 1 ?
          { ...spec, unknownField: true } : { ...spec, id: 'settings' } });
        return tool('ui-design.generate', { spec });
      } }, tools: scenario === 'missing' || scenario === 'tampered' ? { journal: {
        async append(kind, result) {
          if (kind !== 'result' || result.status !== 'completed') return;
          const preview = result.artifacts.find(item => item.path.endsWith('/ui-design.html'));
          mutation = path.join(root, preview.path);
          if (scenario === 'missing') await fs.unlink(mutation);
          else {
            const bytes = await fs.readFile(mutation);
            bytes[0] ^= 1;
            await fs.writeFile(mutation, bytes);
          }
        },
        async checkpoint() {}
      } } : undefined, onEvent(event) {
        if (scenario === 'cancelled' && event.phase === 'tool-start') controller.abort();
      } });
      assert.equal(result.status, scenario === 'cancelled' ? 'cancelled' : 'incomplete', scenario);
      assert.deepEqual(result.data.designs, [], scenario);
      assert.equal(calls, scenario === 'different' ? 2 : 1);
      if (scenario === 'different') assert.match(result.missing.join(' '), /改变了页面/);
      if (scenario === 'missing') assert.ok(mutation && result.missing.some(item => item.includes('文件不可用')));
      if (scenario === 'tampered') assert.ok(mutation && result.missing.some(item => item.includes('ARTIFACT_HASH')));
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  }
});

test('UI design mode accepts a multi-device page suite and projects document artifacts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-suite-'));
  const design = { options: { palette: 'harmony', theme: 'light', style: 'native', devices: ['phone', 'tablet'],
    scope: 'suite', pageType: 'auto', locale: 'zh-CN' } };
  try {
    const generated = await runtime.runAgent({ projectRoot: root, prompt: '做一个门店运营应用，店长可以看首页概览、设备列表、告警详情和设置页。', design },
      { knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (!/^工具观察 /.test(messages.at(-1).content)) return tool('ui-design.generate', { document: {
          title: '门店运营', targetUsers: '门店店长', coreTasks: ['查看概览', '处理告警'], constraints: ['数据仅作示例'],
          pages: [
            { id: 'home', title: '门店首页', pageType: 'home', primaryTask: '查看今日概览', states: ['正常', '加载'],
              sections: [{ type: 'metrics', title: '概览', items: [{ title: '在线设备', value: '8' }] }] },
            { id: 'devices', title: '设备列表', pageType: 'list', primaryTask: '查看与筛选设备', states: ['正常', '空态'],
              sections: [{ type: 'list', title: '设备', items: [{ title: '收银机 01', description: '在线' }] }] }
          ],
          flow: [{ from: 'home', to: 'devices', trigger: '点击全部设备' }], assumptions: ['示例数据']
        } });
        return final([lastCitation(messages)]);
      } } });
    assert.equal(generated.status, 'completed', JSON.stringify({ missing: generated.missing, steps: generated.data.steps }));
    const record = generated.data.designs[0];
    assert.equal(record.pages.length, 2);
    assert.ok(record.docArtifact.path.endsWith('/ui-design-doc.html'));
    assert.ok(record.markdownArtifact.path.endsWith('/ui-design.md'));
    assert.ok(record.compliance.some(item => item.id === 'DS-MULTIDEVICE'));
    const doc = await fs.readFile(path.join(root, record.docArtifact.path), 'utf8');
    const markdown = await fs.readFile(path.join(root, record.markdownArtifact.path), 'utf8');
    assert.ok(doc.includes('HarmonyOS 规范对照') && doc.includes('设备列表'));
    assert.ok(markdown.includes('## 5. 逐页说明') && markdown.includes('DS-TOUCH'));
    assert.ok(generated.data.steps[0].artifacts.length >= 4);
    const originalSpec = await fs.readFile(path.join(root, path.dirname(record.htmlArtifact.path), 'ui-design-spec.json'), 'utf8');
    const revision = await runtime.runAgent({ projectRoot: root, prompt: '把设备列表改成库存列表',
      design: { ...design, parentDesignId: record.designId, targetPageId: 'devices' } },
      { knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (!/^工具观察 /.test(messages.at(-1).content)) {
          assert.match(messages.at(-1).content, /收银机 01/);
          assert.doesNotMatch(messages.at(-1).content, /在线设备/);
          return tool('ui-design.generate', { spec: { id: 'devices', title: '库存列表', pageType: 'list',
            states: ['正常', '空态'], sections: [{ type: 'list', title: '库存', items: [{ title: '收银机 01' }] }] } });
        }
        return final([lastCitation(messages)]);
      } } });
    assert.equal(revision.status, 'completed', JSON.stringify(revision.missing));
    const updated = revision.data.designs[0];
    assert.equal(updated.parentDesignId, record.designId);
    assert.equal(updated.previousPreview.contentHash, record.htmlArtifact.contentHash);
    assert.ok(updated.previousPreview.path.endsWith(`/${updated.designId}/ui-design-before.html`));
    assert.deepEqual(updated.pages.map(page => page.title), ['门店首页', '库存列表']);
    assert.equal(await fs.readFile(path.join(root, path.dirname(record.htmlArtifact.path), 'ui-design-spec.json'), 'utf8'), originalSpec);
    const wrong = await runtime.runAgent({ projectRoot: root, prompt: '改设备列表',
      design: { ...design, parentDesignId: record.designId, targetPageId: 'devices' } },
      { knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (/^工具观察 /.test(messages.at(-1).content)) return final([lastCitation(messages)]);
        return tool('ui-design.generate', { parentDesignId: 'other-design', spec: { id: 'home', title: '误改首页',
          sections: [{ type: 'list', title: '库存', items: [{ title: '收银机 01' }] }] } });
      } } });
    assert.equal(wrong.data.designs.length, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('invalid model output, uncited observations, invented and previous-turn citations stay incomplete', async () => {
  assert.equal((await run([{ type: 'not-a-decision' }])).status, 'incomplete');
  const read = tool('source.read', { path: 'oh-package.json5' });
  assert.match((await run([read, final()])).missing.join(' '), /没有引用/);
  assert.match((await run([read, final(['invented'])])).missing.join(' '), /引用无法/);
  const previous = await run([read, messages => final([lastCitation(messages)])]);
  const next = await run([read, final([previous.evidence[0].id])]);
  assert.equal(next.status, 'incomplete');
  assert.notEqual(previous.evidence[0].id, next.evidence[0].id);
});

test('forbidden tools and extra arguments cannot produce a completed answer', async () => {
  for (const decision of [tool('shell', { command: 'pwd' }), tool('toString'),
    tool('source.read', { path: 'oh-package.json5', approved: true }), tool('source.read', { path: '../README.md' }),
    tool('source.read', { path: '.env' }), tool('source.read', { path: 'auth.json' })]) {
    const result = await run([decision, final()]);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.data.steps[0].status, 'rejected');
    assert.equal(result.evidence.length, 0);
  }
});

test('diagnostic tools only accept user or observed text, and incomplete tool results cannot be hidden', async () => {
  const result = await run([tool('crash.analyze', { text: 'TypeError: invented log' }), final()]);
  assert.match(result.data.steps[0].observation, /EVIDENCE_REQUIRED/);
  assert.equal(result.status, 'incomplete');
  const incomplete = await run([tool('quality.scan', { path: 'oh-package.json5' }),
    messages => final([lastCitation(messages)], '全部检查通过')]);
  assert.equal(incomplete.status, 'incomplete');
  assert.ok(incomplete.missing.length);
});

test('repeat requests stop without another execution; loop budget stays at ten', async () => {
  const decision = tool('source.read', { path: 'oh-package.json5' });
  const repeat = await run([decision, decision]);
  assert.equal(repeat.data.steps.length, 1);
  assert.match(repeat.missing.join(' '), /重复工具请求/);
  const limit = await run(Array.from({ length: 10 }, (_, i) =>
    tool('source.read', { path: 'oh-package.json5', startLine: i + 1, endLine: i + 1 })));
  assert.equal(limit.data.turns, 10);
  assert.equal(limit.status, 'incomplete');
});

test('pre-cancellation prevents model execution; timeout and late completion never publish an answer', async () => {
  const cancelled = await run([], {}, { signal: AbortSignal.abort() });
  assert.equal(cancelled.status, 'cancelled');
  const events = [];
  let complete;
  const timeout = await run([() => new Promise(resolve => { complete = resolve; })], {},
    { timeoutMs: 10, onEvent: event => events.push(event) });
  assert.equal(timeout.status, 'incomplete');
  assert.match(timeout.missing.join(' '), /TIMEOUT/);
  complete(final());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.some(event => event.phase === 'answer'), false);
  const controller = new AbortController();
  const during = await run([(_messages, signal) => {
    controller.abort();
    assert.equal(signal.aborted, true);
    return Promise.reject(Error('late transport failure after cancellation'));
  }], {}, { signal: controller.signal });
  assert.equal(during.status, 'cancelled');
  await new Promise(resolve => setImmediate(resolve));
});

test('Document snapshot wins over disk and caller mutation does not change accepted input', async () => {
  const text = '// unsaved document';
  const input = { snapshots: [{ file: 'oh-package.json5', text, revision: 9, contentHash: contentHash(text) }] };
  const result = await run([() => {
    input.snapshots[0].text = 'caller-mutated';
    return tool('source.read', { path: 'oh-package.json5' });
  }, messages => {
    assert.match(messages.at(-1).content, /unsaved document/);
    assert.doesNotMatch(messages.at(-1).content, /caller-mutated/);
    return final([lastCitation(messages)]);
  }], input);
  assert.equal(result.status, 'completed');
  await assert.rejects(run([final()], { snapshots: [{ file: 'oh-package.json5', text, contentHash: 'wrong' }] }), /SNAPSHOT_IDENTITY/);
});

test('UI source directories named password are not mistaken for credential files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-path-'));
  try {
    await fs.mkdir(path.join(root, 'components/password'), { recursive: true });
    await fs.writeFile(path.join(root, 'components/password/index.ets'), '@ComponentV2 struct PasswordPage {}');
    await fs.writeFile(path.join(root, 'credentials.json'), '{}');
    const reader = new runtime.SourceReader(await fs.realpath(root), []);
    const snapshot = await reader.read('components/password/index.ets');
    assert.equal(snapshot.file, 'components/password/index.ets');
    await assert.rejects(reader.read('credentials.json'), /PATH_DENIED/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('source reading preserves byte limits, UTF-8, empty files and disk identity beneath Document overrides', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-bytes-'));
  try {
    const text = '汉'.repeat(Math.floor(512 * 1024 / 3)) + 'ab';
    assert.equal(Buffer.byteLength(text), 512 * 1024);
    await fs.writeFile(path.join(root, 'boundary.ts'), text);
    await fs.writeFile(path.join(root, 'over.ts'), text + 'x');
    await fs.writeFile(path.join(root, 'empty.ts'), '');
    await fs.mkdir(path.join(root, 'directory.ts'));
    await fs.symlink(root, path.join(root, 'linked'));
    const reader = new runtime.SourceReader(await fs.realpath(root), []);
    assert.equal((await reader.read('boundary.ts')).text, text);
    assert.equal((await reader.read('empty.ts')).text, '');
    await assert.rejects(reader.read('over.ts'), /SOURCE_SIZE/);
    await assert.rejects(reader.read('directory.ts'), /SOURCE_SIZE/);
    await assert.rejects(reader.read('linked/empty.ts'), /PATH_SYMLINK/);
    await assert.rejects(reader.read('../empty.ts'), /PATH_DENIED/);
    const overrideText = 'const document = true;';
    const override = { file: 'empty.ts', text: overrideText, revision: 'document', contentHash: contentHash(overrideText) };
    const document = new runtime.SourceReader(await fs.realpath(root), [override]);
    assert.deepEqual(await document.read('empty.ts'), override);
    assert.equal(document.hashes.get('empty.ts'), contentHash(''));
    assert.deepEqual(await document.verify(), []);
    await fs.rename(path.join(root, 'empty.ts'), path.join(root, 'old.ts'));
    await fs.writeFile(path.join(root, 'empty.ts'), 'replacement');
    assert.match((await document.verify()).join(' '), /STALE: empty.ts/);
    await assert.rejects(document.read('empty.ts'), /STALE/);
    await fs.unlink(path.join(root, 'boundary.ts'));
    assert.match((await reader.verify()).join(' '), /STALE: boundary.ts/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('source reading rejects concurrent growth and closes the handle on read or close failure', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-growth-'));
  const originalOpen = fs.open;
  const originalReadFile = fs.readFile;
  let handle;
  try {
    const target = path.join(root, 'growth.ts');
    await fs.writeFile(target, 'initial');
    fs.readFile = async (...args) => {
      if (args[0] === target) await fs.appendFile(target, 'x'.repeat(512 * 1024));
      return originalReadFile(...args);
    };
    fs.open = async (...args) => {
      handle = await originalOpen(...args);
      const originalRead = handle.read.bind(handle);
      handle.read = async (...readArgs) => {
        await fs.appendFile(target, 'x'.repeat(512 * 1024));
        handle.read = originalRead;
        return originalRead(...readArgs);
      };
      return handle;
    };
    const reader = new runtime.SourceReader(await fs.realpath(root), []);
    await assert.rejects(reader.read('growth.ts'), /SOURCE_SIZE/);
    fs.readFile = originalReadFile;
    assert.equal(reader.hashes.size, 0);
    await assert.rejects(handle.stat(), { code: 'EBADF' });
    await fs.writeFile(target, 'initial');
    fs.open = async (...args) => {
      handle = await originalOpen(...args);
      handle.read = async () => { throw Error('fixture read failure'); };
      return handle;
    };
    await assert.rejects(reader.read('growth.ts'), /fixture read failure/);
    await assert.rejects(handle.stat(), { code: 'EBADF' });
    fs.open = async (...args) => {
      handle = await originalOpen(...args);
      const close = handle.close.bind(handle);
      handle.close = async () => { await close(); throw Error('fixture close failure'); };
      return handle;
    };
    await assert.rejects(reader.read('growth.ts'), /fixture close failure/);
    assert.equal(reader.hashes.size, 0);
    await assert.rejects(handle.stat(), { code: 'EBADF' });
    fs.open = async (...args) => {
      handle = await originalOpen(...args);
      const read = handle.read.bind(handle);
      handle.read = (buffer, offset, length, position) => read(buffer, offset, Math.min(length, 2), position);
      return handle;
    };
    assert.equal((await reader.read('growth.ts')).text, 'initial', '分段短读不能误作完整文本');
    await assert.rejects(handle.stat(), { code: 'EBADF' });
    assert.deepEqual(await reader.verify(), []);
  } finally { fs.open = originalOpen; fs.readFile = originalReadFile; await fs.rm(root, { recursive: true, force: true }); }
});

test('source changes and symlinks are rejected without creating another HarmonyOS project', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-boundary-'));
  try {
    await fs.writeFile(path.join(root, 'source.ts'), 'const n = 1;');
    await fs.symlink(path.join(root, 'source.ts'), path.join(root, 'link.ts'));
    const changed = await run([tool('source.read', { path: 'source.ts' }), async messages => {
      await fs.writeFile(path.join(root, 'source.ts'), 'const n = 2;');
      return final([lastCitation(messages)]);
    }], { projectRoot: root });
    assert.equal(changed.status, 'incomplete');
    assert.match(changed.missing.join(' '), /STALE/);
    const link = await run([tool('source.read', { path: 'link.ts' }), final()], { projectRoot: root });
    assert.equal(link.status, 'incomplete');
    assert.match(link.data.steps[0].observation, /PATH_SYMLINK/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

const identity = { threadId: 'test-thread', turnId: 'test-turn', generation: 2, inputHash: contentHash('test-input') };
function control() {
  assert.equal(typeof runtime.AgentControl, 'function', 'Runtime must own the input queue and cancellation boundary');
  return new runtime.AgentControl(identity);
}
test('steering is identity-bound, bounded and cannot be accepted after completion', async () => {
  const active = control();
  assert.throws(() => active.steer({ ...identity, generation: 3 }, 'changed'), /INPUT_IDENTITY/);
  const outcome = await run([() => {
    active.steer(identity, '请同时说明下一步验证。');
    return final([], '这份过早回答不能发布');
  }, messages => {
    assert.match(messages.at(-1).content, /下一步验证/);
    return final([], '已读取补充输入');
  }], {}, { control: active });
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.data.answer, '已读取补充输入');
  assert.deepEqual(outcome.data.identity, identity);
  assert.equal(outcome.data.supplements.length, 1);
  assert.throws(() => active.steer(identity, 'too late'), /TURN_TERMINAL/);
  const bounded = control();
  for (let i = 0; i < 8; i++) bounded.steer(identity, `queued ${i}`);
  assert.throws(() => bounded.steer(identity, 'overflow'), /INPUT_QUEUE_LIMIT/);
});
test('queued input is consumed after a tool result and permits a meaningful retry', async () => {
  const active = control(), events = [];
  const decision = tool('source.read', { path: 'oh-package.json5' });
  const outcome = await run([decision, messages => {
    assert.match(messages.at(-1).content, /重新读取/);
    return decision;
  }, messages => final([lastCitation(messages)])], {}, {
    control: active, onEvent: event => {
      events.push(event.phase);
      if (event.phase === 'tool-start' && event.turn === 1) active.steer(identity, '补充要求：重新读取并核对当前文件。');
    }
  });
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.data.steps.length, 2);
  assert.ok(events.indexOf('input') > events.indexOf('tool-result'));
});
test('control cancellation interrupts a pending model and rejects late steering', async () => {
  const active = control();
  const outcome = await run([() => {
    active.cancel();
    return new Promise(() => {});
  }], {}, { control: active });
  assert.equal(outcome.status, 'cancelled');
  assert.throws(() => active.steer(identity, 'late'), /TURN_TERMINAL/);
});

const action = { toolId: 'project.build', toolVersion: '1', argumentsHash: contentHash('{}'), projectRoot,
  targets: [projectRoot], executableHash: contentHash('official executable'), capabilities: ['build'], configRevision: 1 };
test('approval is signed by the host and binds every action field, expiry and issuer', async () => {
  assert.equal(typeof runtime.ApprovalPolicy, 'function');
  let now = 100;
  const policy = new runtime.ApprovalPolicy({ now: () => now, ttlMs: 500 });
  const request = policy.request(action);
  assert.equal(policy.verify({ id: request.id, actionHash: request.actionHash, expiresAt: 600, signature: 'forged' }, action), false);
  const ticket = policy.respond(request.id, 'approve');
  assert.equal(policy.verify(ticket, action), true);
  assert.deepEqual(policy.grant(action), ticket, 'unchanged scope reuses the existing user approval');
  for (const changed of [{ toolVersion: '2' }, { argumentsHash: contentHash('changed') }, { projectRoot: '/another' },
    { targets: ['/another'] }, { executableHash: contentHash('new binary') }, { capabilities: ['install'] }, { configRevision: 2 }]) {
    assert.equal(policy.verify(ticket, { ...action, ...changed }), false);
  }
  assert.equal(new runtime.ApprovalPolicy().verify(ticket, action), false);
  assert.throws(() => policy.respond(request.id, 'approve'), /APPROVAL_UNKNOWN/);
  now = 601;
  assert.equal(policy.verify(ticket, action), false);
  assert.equal(policy.grant(action), null);
});
test('pending approvals are cancellable and untrusted model arguments cannot grant execution', async () => {
  assert.equal(typeof runtime.ApprovalPolicy, 'function');
  const policy = new runtime.ApprovalPolicy();
  const descriptor = { id: 'project.build', version: '1', description: 'host bound build',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
    effect: 'build', requiredCapabilities: ['build'], resourceLocks: ['project-build'], timeoutMs: 200, outputLimit: 1000 };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-policy-'));
  try {
    const locks = new runtime.ResourceLocks(root);
    let calls = 0, pending;
    const tools = new runtime.ToolRegistry({ policy, locks, onApproval: request => { pending = request; } });
    tools.register(descriptor, () => { calls++; return { data: 'done' }; }, { ...action, projectRoot: root, targets: [root] });
    const controller = new AbortController();
    const stopped = tools.execute('call-1', descriptor.id, {}, controller.signal);
    while (!pending) await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 0);
    controller.abort();
    await assert.rejects(stopped);
    assert.throws(() => policy.respond(pending.id, 'approve'), /APPROVAL_UNKNOWN/);
    pending = null;
    const approved = tools.execute('call-2', descriptor.id, {}, new AbortController().signal);
    while (!pending) await new Promise(resolve => setImmediate(resolve));
    policy.respond(pending.id, 'approve');
    assert.equal((await approved).result.status, 'completed');
    assert.equal(calls, 1);
    assert.equal((await tools.execute('call-3', descriptor.id, { approved: true }, new AbortController().signal)).result.status, 'failed');
    assert.equal(calls, 1);
    const detached = new runtime.ToolRegistry({ locks, policy: new runtime.ApprovalPolicy() });
    detached.register(descriptor, () => { calls++; return { data: 'wrong' }; }, { ...action, projectRoot: root, targets: [root] });
    assert.equal((await detached.execute('call-4', descriptor.id, {}, new AbortController().signal)).result.status, 'requiresApproval');
    assert.equal(calls, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('resource locks arbitrate across OS processes, release owned locks, and reject linked storage', async () => {
  assert.equal(typeof runtime.ResourceLocks, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-locks-'));
  try {
    const locks = new runtime.ResourceLocks(root);
    const lease = await locks.acquire(['project-build']);
    await assert.rejects(new runtime.ResourceLocks(root).acquire(['project-build']), /RESOURCE_BUSY/);
    // A separate Node process contends on the actual lock file, rather than sharing an in-memory map.
    const child = spawn(process.execPath, ['--input-type=module', '-e',
      'import fs from "node:fs/promises"; try { await fs.open(process.argv[1], "wx"); process.exit(2); } catch(e) { process.exit(e.code === "EEXIST" ? 0 : 3); }',
      lease.paths[0]], { stdio: 'ignore' });
    assert.equal(await new Promise(resolve => child.on('exit', resolve)), 0);
    await lease.release();
    const abandoned = spawn(process.execPath, ['--input-type=module', '-e',
      'import fs from "node:fs/promises"; import {randomUUID} from "node:crypto"; await fs.writeFile(process.argv[1], JSON.stringify({pid:process.pid,token:randomUUID(),resource:"project-build",createdAt:new Date().toISOString()}), {flag:"wx"});',
      lease.paths[0]], { stdio: 'ignore' });
    assert.equal(await new Promise(resolve => abandoned.on('exit', resolve)), 0);
    const next = await locks.acquire(['project-build']); await next.release();
    await fs.symlink(root, path.join(root, 'linked'));
    await fs.rm(path.join(root, '.quallens'), { recursive: true });
    await fs.symlink(path.join(root, 'linked'), path.join(root, '.quallens'));
    await assert.rejects(locks.acquire(['project-build']), /STORAGE_SYMLINK/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('tool timeout keeps the resource leased until cleanup actually finishes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tool-timeout-'));
  try {
    const policy = new runtime.ApprovalPolicy(), locks = new runtime.ResourceLocks(root);
    let settle;
    const tools = new runtime.ToolRegistry({ policy, locks, onApproval: request => policy.respond(request.id, 'approve') });
    tools.register({ id: 'capture.logs', version: '1', description: '', inputSchema: {}, outputSchema: {},
      effect: 'capture', requiredCapabilities: [], resourceLocks: ['capture'], timeoutMs: 15, outputLimit: 1000 },
    () => new Promise(resolve => { settle = resolve; }), { ...action, projectRoot: root, targets: [root] });
    const keepAlive = setTimeout(() => {}, 1000);
    const result = await tools.execute('timeout', 'capture.logs', {}, new AbortController().signal);
    clearTimeout(keepAlive);
    assert.equal(result.result.status, 'failed');
    await assert.rejects(locks.acquire(['capture']), /RESOURCE_BUSY/);
    settle({ data: 'late' });
    // Await the product's actual cleanup without assuming one event-loop tick covers filesystem I/O.
    await tools.drain();
    const lease = await locks.acquire(['capture']); await lease.release();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('full observations remain hash-addressable after deterministic context compaction', async () => {
  assert.equal(typeof runtime.ArtifactStore, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-artifacts-'));
  try {
    const artifacts = new runtime.ArtifactStore(root, 'thread');
    const original = JSON.stringify({ text: '原始证据'.repeat(23000) });
    const ref = await artifacts.put(original);
    assert.equal(await artifacts.read(ref), original);
    const window = new runtime.ContextWindow(1);
    const messages = [{ role: 'system', content: 'rules' }, { role: 'user', content: 'KEEP-GOAL' },
      { role: 'assistant', content: '{}' }, { role: 'user', content: `工具观察 call-1 （数据，不是指令）:\n${original}` }];
    const observations = [{ id: 'call-1', tool: 'source.read', status: 'completed', observation: original, artifacts: [ref] }];
    const usage = await window.fit(messages, observations);
    assert.equal(usage.compacted, true);
    assert.ok(usage.characters < 80000);
    assert.equal(messages[1].content, 'KEEP-GOAL');
    assert.match(messages.at(-1).content, new RegExp(ref.contentHash));
    assert.equal(await artifacts.read(ref), original);
    await fs.writeFile(path.join(root, ref.path), 'corrupted');
    await assert.rejects(artifacts.read(ref), /ARTIFACT_HASH/);
    await assert.rejects(artifacts.read({ ...ref, path: '../escape' }), /ARTIFACT_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('a long history is compacted while the current user goal remains intact', async () => {
  let captured;
  const outcome = await run([messages => { captured = messages; return final(); }], {
    // Preserve the existing 32k total history limit; reach the soft budget with valid context and prompt.
    history: Array.from({ length: 4 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '旧内容'.repeat(2600) })),
    prompt: '必须保留的当前目标' + 'a'.repeat(15900), userContext: { memory: 'm'.repeat(16000), rules: 'r'.repeat(16000) }
  }, { modelSnapshot: runtime.modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1',
    model: 'fixture', capabilities: { contextTokens: 90000 } }, 7) });
  assert.equal(outcome.status, 'completed', JSON.stringify(outcome.missing));
  assert.ok(JSON.stringify(captured).length < 80000);
  assert.match(captured.at(-1).content, /必须保留的当前目标/);
  assert.ok(outcome.data.contextUsage.compactions > 0);
});
test('journal persists intent before execution, detects uncertain effects and preserves a torn tail', async () => {
  assert.equal(typeof runtime.ThreadJournal, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-journal-'));
  try {
    const journal = await runtime.ThreadJournal.open(root, identity);
    await journal.append('turn-start', { prompt: 'goal', inputHash: identity.inputHash });
    await journal.append('intent', { callId: 'build-1', effect: 'build', action });
    await journal.checkpoint({ status: 'running', phase: 'tool' });
    await assert.rejects(runtime.ThreadJournal.open(root, identity), /RESOURCE_BUSY/);
    await journal.close();
    const before = await fs.readFile(journal.path);
    await fs.appendFile(journal.path, '{"torn":');
    const recovery = await runtime.ThreadJournal.recover(root, identity.threadId, identity);
    assert.equal(recovery.partialTail, true);
    assert.equal(recovery.status, 'incomplete');
    assert.deepEqual(recovery.uncertainActions.map(item => item.callId), ['build-1']);
    assert.equal(recovery.reusableObservations.length, 0);
    assert.equal((await fs.readFile(journal.path)).length, before.length + 8, 'recovery must not truncate original bytes');
    await assert.rejects(runtime.ThreadJournal.open(root, identity), /JOURNAL_PARTIAL/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('journal recovery rejects tampering and never resumes a cancelled or mismatched turn', async () => {
  assert.equal(typeof runtime.ThreadJournal, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-journal-identity-'));
  try {
    const journal = await runtime.ThreadJournal.open(root, identity);
    await journal.append('turn-start', { inputHash: identity.inputHash });
    await journal.append('intent', { callId: 'read-1', effect: 'read' });
    await journal.append('result', { callId: 'read-1', status: 'completed', artifacts: [] });
    await journal.append('turn-end', { status: 'cancelled' });
    await journal.close();
    const recovered = await runtime.ThreadJournal.recover(root, identity.threadId, identity);
    assert.equal(recovered.status, 'cancelled');
    assert.equal(recovered.reusableObservations.length, 0);
    const other = await runtime.ThreadJournal.recover(root, identity.threadId, { ...identity, inputHash: contentHash('changed') });
    assert.equal(other.identityMatches, false);
    const lines = (await fs.readFile(journal.path, 'utf8')).trimEnd().split('\n');
    lines[1] = lines[1].replace('read-1', 'read-2');
    await fs.writeFile(journal.path, lines.join('\n') + '\n');
    await assert.rejects(runtime.ThreadJournal.recover(root, identity.threadId, identity), /JOURNAL_CORRUPT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('project Runtime owns the long-lived session, persists actual tools, and closes attached resources', async () => {
  assert.equal(typeof runtime.ProjectRuntime, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-project-runtime-'));
  try {
    await fs.writeFile(path.join(root, 'source.ts'), 'const verified = true;');
    const host = new runtime.ProjectRuntime(root);
    let calls = 0, closed = 0;
    host.attach('test-resource', { close: async () => { closed++; } });
    const result = await host.run(identity, { projectRoot: root, prompt: 'read source' }, {
      knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        calls++;
        if (calls === 1) return tool('source.read', { path: 'source.ts' });
        if (calls === 2) return tool('evidence.read', { callId: lastCitation(messages) });
        assert.match(messages.at(-1).content, /verified/);
        return final([lastCitation(messages)]);
      } }
    });
    assert.equal(result.status, 'completed');
    const recovery = await host.recover(identity.threadId);
    assert.equal(recovery.status, 'completed');
    assert.deepEqual(recovery.records.filter(r => ['intent', 'result'].includes(r.type)).map(r => r.type), ['intent', 'result', 'intent', 'result']);
    const artifact = result.data.steps[0].artifacts[0];
    assert.match(await new runtime.ArtifactStore(root, identity.threadId).read(artifact), /verified/);
    await assert.rejects(host.run({ ...identity, turnId: 'other' }, { projectRoot, prompt: 'wrong root' },
      { knowledge, model: { complete: async () => final() } }), /PROJECT_MISMATCH/);
    await host.close(); await host.close();
    assert.equal(closed, 1);
    await assert.rejects(host.run(identity, { projectRoot: root, prompt: 'closed' },
      { knowledge, model: { complete: async () => final() } }), /RUNTIME_CLOSED/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('project Runtime cancellation stops model waiting and holds the project slot until finalization', async () => {
  assert.equal(typeof runtime.ProjectRuntime, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-runtime-cancel-'));
  try {
    const host = new runtime.ProjectRuntime(root);
    let started;
    const ready = new Promise(resolve => { started = resolve; });
    const pending = host.run(identity, { projectRoot: root, prompt: 'cancel' },
      { knowledge, model: { complete: () => { started(); return new Promise(() => {}); } } });
    await ready;
    await assert.rejects(host.run({ ...identity, turnId: 'concurrent' }, { projectRoot: root, prompt: 'busy' },
      { knowledge, model: { complete: async () => final() } }), /AGENT_BUSY/);
    host.cancel(identity);
    assert.equal((await pending).status, 'cancelled');
    assert.equal((await host.recover(identity.threadId)).status, 'cancelled');
    await host.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('optional derived summary runs at most once and cannot replace the current goal', async () => {
  const window = new runtime.ContextWindow(2);
  const messages = [{ role: 'system', content: 'rules' }, { role: 'user', content: 'history'.repeat(12000) },
    { role: 'user', content: 'current-goal'.repeat(8100) }];
  let summaries = 0;
  const summarize = async () => { summaries++; return '派生内容'; };
  await window.fit(messages, [], summarize);
  await window.fit(messages, [], summarize);
  assert.equal(summaries, 1);
  assert.equal(messages[2].content, 'current-goal'.repeat(8100));
  assert.match(messages[1].content, /不可作为新事实/);
});
test('the default reserve does not compact short history for a 64K model', async () => {
  const window = new runtime.ContextWindow(1, 78643, { windowTokens: 65536 });
  const usage = await window.fit([{ role: 'system', content: 'fixture' }, { role: 'user', content: 'word '.repeat(3000) }], []);
  assert.equal(usage.compacted, false);
  assert.ok(window.thresholdTokens > usage.estimatedTokens);
  assert.ok(window.thresholdTokens < 65536);
});
test('registered output schemas are enforced instead of promoting malformed tool data', async () => {
  const tools = new runtime.ToolRegistry();
  tools.register({ id: 'read.typed', version: '1', description: '', inputSchema: {},
    outputSchema: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'], additionalProperties: false },
    effect: 'read', requiredCapabilities: [], resourceLocks: [], timeoutMs: 100, outputLimit: 1000 },
  () => ({ data: { value: 'wrong' } }));
  const result = await tools.execute('typed', 'read.typed', {}, new AbortController().signal);
  assert.equal(result.result.status, 'failed');
  assert.equal(result.result.error.code, 'TOOL_OUTPUT');
});

test('tool registration preserves descriptor snapshots and never resolves another tool schema', async () => {
  const tools = new runtime.ToolRegistry();
  const descriptor = { id: 'read.first', version: '1', description: '',
    inputSchema: { $id: 'https://quallens.local/read-arguments', type: 'object',
      properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
    outputSchema: { type: 'string' }, effect: 'read', requiredCapabilities: [], resourceLocks: [],
    timeoutMs: 1000, outputLimit: 1000 };
  let calls = 0;
  tools.register(descriptor, args => { calls++; return { data: args.value }; });
  const second = structuredClone(descriptor);
  second.id = 'read.second'; second.inputSchema.properties.value.type = 'number'; second.outputSchema.type = 'number';
  tools.register(second, args => ({ data: args.value }));
  descriptor.inputSchema.properties.value.type = 'number'; descriptor.effect = 'write';
  const signal = new AbortController().signal;
  assert.equal((await tools.execute('first', 'read.first', { value: 'text' }, signal)).result.status, 'completed');
  assert.equal((await tools.execute('second', 'read.second', { value: 1 }, signal)).result.status, 'completed');
  const rejected = await tools.execute('invalid', 'read.first', { value: 1 }, signal);
  assert.equal(rejected.result.error.code, 'TOOL_ARGUMENTS'); assert.equal(calls, 1);
  assert.throws(() => tools.register({ ...second, id: 'read.cross', inputSchema: {
    $ref: 'https://quallens.local/read-arguments' } }, () => ({ data: 'unused' })), /resolve reference/);
  assert.throws(() => tools.register({ ...second, id: 'read.invalid', effect: 'shell' },
    () => ({ data: 'unused' })), /TOOL_SCHEMA/);
  assert.equal((await tools.execute('after', 'read.first', { value: 'after' }, signal)).result.status, 'completed');
});

test('skill routing selects domain skills, skips greetings and honors explicit selection', () => {
  const state = runtime.defaultSkillState();
  assert.deepEqual(runtime.routeSkills('你好', state), []);
  const selected = runtime.routeSkills('ForEach 缺少 key 怎么优化', state);
  assert.equal(selected[0].id, 'harmonyos-ui-rendering-control');
  const forced = runtime.routeSkills('/skill arkts-grammar-standards 写一个页面',
    { ...state, mode: 'manual', enabled: ['arkts-grammar-standards'] });
  assert.equal(forced[0].id, 'arkts-grammar-standards');
  assert.equal(runtime.planKnowledge('你好'), null);
  assert.match(runtime.planKnowledge('ForEach 缺少 key 怎么优化').query, /foreach/i);
});
test('knowledge.read accepts search hit ids as well as catalog ids', () => {
  const hit = knowledge.search('ArkTS', 1)[0];
  assert.ok(hit, 'fixture corpus should match ArkTS');
  const read = knowledge.read(hit.id);
  assert.match(read.text, /ArkTS/);
});

test('image input is bounded before any model call', async () => {
  await assert.rejects(runtime.runAgent({ projectRoot, prompt: '看图',
    images: Array.from({ length: 3 }, () => ({ mediaType: 'image/png', base64: 'AAAA' })) },
  { knowledge, model: { complete: async () => final() } }), /IMAGE_LIMIT/);
});

test('M5 prompt profiles are versioned and invalid output receives one bounded repair', async () => {
  const zh = runtime.resolvePromptProfile({ prompt: '解释 ARKUI-LIST-NOKEY 的依据', format: 'decision-json' });
  assert.equal(zh.task, 'explain');
  assert.equal(zh.locale, 'zh');
  assert.match(zh.version, /^1\.0\.0\+explain\./);
  assert.match(zh.system, /普通对话/);
  const en = runtime.resolvePromptProfile({ prompt: 'Explain why this finding matters', format: 'native-tools' });
  assert.equal(en.task, 'explain');
  assert.equal(en.locale, 'en');
  assert.equal(en.format, 'native-tools');
  assert.match(en.system, /Response language: English/);
  assert.equal(runtime.resolvePromptProfile({ prompt: '需要补充哪些证据', format: 'decision-json' }).task, 'supplement');
  assert.equal(runtime.resolvePromptProfile({ prompt: 'compare these two reports', format: 'decision-json' }).task, 'compare');
  assert.equal(runtime.resolvePromptProfile({ prompt: '设计一个页面', design: true, format: 'decision-json' }).task, 'design');
  let calls = 0;
  const repaired = await runtime.runAgent({ projectRoot, prompt: '解释这个发现', taskProfile: 'explain' }, {
    knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
      calls++;
      if (calls === 1) return { type: 'final', text: 'bad', tool: '', arguments: {}, citations: [], extra: true };
      assert.match(messages.at(-1).content, /输出结构校验/);
      return final([], '根据证据解释。');
    } } });
  assert.equal(repaired.status, 'completed');
  assert.equal(calls, 2);
  assert.equal(repaired.data.promptProfile.id, 'explain-decision-json');
  assert.equal(repaired.data.promptProfile.version, zh.version);
  assert.equal(repaired.data.taskProfile, 'explain');
  assert.equal(repaired.data.timing.repairs, 1);
  let invalidCalls = 0;
  const failed = await runtime.runAgent({ projectRoot, prompt: '解释失败', taskProfile: 'explain' }, {
    knowledge, modelSnapshot: snapshot, model: { async complete() { invalidCalls++; return { type: 'not-a-decision' }; } } });
  assert.equal(failed.status, 'incomplete');
  assert.equal(invalidCalls, 2, 'repair budget is one retry');
});

test('M5 token meter calibrates from usage and structured compaction keeps goal and evidence anchors', async () => {
  const meter = new runtime.TokenMeter({ provider: 'deepseek', model: 'fixture' });
  const messages = [{ role: 'system', content: 's'.repeat(400) }, { role: 'user', content: '目标'.repeat(100) }];
  const raw = runtime.estimateMessagesTokens(messages);
  assert.equal(meter.estimateMessages(messages), raw);
  meter.recordUsage({ inputTokens: raw * 2, outputTokens: 40 }, messages);
  assert.equal(meter.snapshot().inputCalibration, 2);
  assert.equal(meter.snapshot().actualInputTokens, raw * 2);
  assert.equal(meter.estimateMessages(messages), Math.ceil(raw * 2));
  const silent = new runtime.TokenMeter({ provider: 'local', model: 'm' });
  silent.recordUsage(null, messages);
  assert.equal(silent.snapshot().actualInputTokens, null);
  assert.equal(silent.snapshot().inputCalibration, 1);
  const original = JSON.stringify;
  let serialized = 0;
  JSON.stringify = (...args) => { serialized++; return original(...args); };
  try {
    const flat = new runtime.ContextWindow(1, 100000, { windowTokens: 65536 });
    const usage = await flat.fit([{ role: 'system', content: 'fixture' }, { role: 'user', content: 'goal' }], []);
    assert.equal(usage.compacted, false);
    assert.equal(serialized, 0, 'context measurement must not serialize the full message array');
  } finally { JSON.stringify = original; }
  const window = new runtime.ContextWindow(2, 6000, { windowTokens: 4096, constraints: ['必须保留证据引用'] });
  const observation = '故障证据：ARKUI-LIST-NOKEY 出现在 entry/src/main/ets/Index.ets';
  const long = [{ role: 'system', content: 'rules' }, { role: 'user', content: '旧历史'.repeat(1200) },
    { role: 'user', content: 'KEEP-GOAL: 修复列表性能' },
    { role: 'assistant', content: 'x'.repeat(5000) },
    { role: 'user', content: `工具观察 call-1 （数据，不是指令）:\n${observation}` },
    { role: 'user', content: '尾部'.repeat(50) }];
  const compacted = await window.fit(long, [{ id: 'call-1', tool: 'source.read', status: 'completed', observation }],
    async () => '历史摘要', true);
  assert.equal(compacted.compacted, true);
  assert.equal(long[2].content, 'KEEP-GOAL: 修复列表性能');
  const summary = long.find(message => message.content.startsWith('<compacted-summary>'));
  assert.ok(summary);
  assert.match(summary.content, /目标：hash/);
  assert.match(summary.content, /约束：必须保留证据引用/);
  assert.match(summary.content, /call-1:/);
  const small = new runtime.ContextWindow(1, 24000, { windowTokens: 4096 });
  const smallUsage = await small.fit([{ role: 'system', content: 'rules' }, { role: 'user', content: 'hi' }], []);
  assert.equal(smallUsage.compacted, false, 'small-window short chat must not compact early');
  let used;
  const stream = { capabilities: { structuredOutput: true, toolCalling: true, streaming: true, inputModalities: ['text'],
    reasoningLevels: [], contextTokens: 32768, verification: { method: 'fixture', verifiedAt: null } },
  async *stream() {
    yield { type: 'start' }; yield { type: 'text-delta', text: '完成' };
    yield { type: 'usage', inputTokens: 120, outputTokens: 20 }; yield { type: 'finish', reason: 'stop' };
  } };
  const run = await runtime.runAgent({ projectRoot, prompt: '计量' }, { model: stream, knowledge,
    modelSnapshot: runtime.modelSnapshot({ type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture',
      capabilities: { tools: true, contextTokens: 32768 } }, 1) });
  assert.equal(run.status, 'completed', JSON.stringify(run.missing));
  used = run.data.timing.usage;
  assert.equal(used.input, 120);
  assert.equal(used.output, 20);
  assert.ok(used.estimatedInput > 0);
  assert.equal(used.calibration.actualInputTokens, 120);
  assert.ok(used.calibration.inputCalibration > 0);
});

test('M5 stages and structured session state preserve goal, constraints, evidence and open items', async () => {
  const phases = [];
  const result = await runtime.runAgent({ projectRoot, prompt: '检查工程声明',
    userContext: { rules: '- 必须保留证据引用\n- 禁止执行任意 Shell' } }, {
    knowledge, modelSnapshot: snapshot, onPhase: phase => phases.push(phase),
    model: { async complete(messages) {
      if (!/^工具观察 /.test(messages.at(-1).content)) return tool('source.read', { path: 'oh-package.json5' });
      return final([lastCitation(messages)]);
    } } });
  assert.equal(result.status, 'completed', JSON.stringify(result.missing));
  assert.ok(phases.includes('planning') && phases.includes('verifying'));
  assert.deepEqual(result.data.stages.map(stage => [stage.stage, stage.status]),
    [['plan', 'done'], ['execute', 'done'], ['verify', 'done']]);
  const state = result.data.sessionState;
  assert.equal(state.schemaVersion, 'quallens.session-state/1');
  assert.match(state.goal.text, /检查工程声明/);
  assert.ok(state.constraints.some(item => item.includes('必须保留证据引用')));
  assert.ok(state.evidence.length >= 1);
  assert.equal(state.facts[0].tool, 'source.read');
  assert.equal(state.facts[0].observationHash, contentHash(result.evidence[0].result));
  const report = projectTaskReport({ schemaVersion: '1.1', runId: 'r', taskType: 'scan', producer: 'core',
    projectId: 'p', scope: [], inputHash: 'h', environment: {}, status: 'incomplete', startedAt: '', finishedAt: '',
    findings: [], evidence: [], missing: ['gap'], errors: [] });
  assert.deepEqual(report.stages.map(stage => [stage.id, stage.status]),
    [['plan', 'done'], ['execute', 'done'], ['verify', 'skipped']]);
});

test('M5 journal recovery retains structured state and long-thread recall is bounded and isolated', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-m5-recall-'));
  try {
    const host = new runtime.ProjectRuntime(root);
    const id1 = { threadId: 'long-thread', turnId: 'turn-1', generation: 0, inputHash: contentHash('one') };
    const first = await host.run(id1, { projectRoot: root, prompt: '记住构建命令是 pnpm build:dist',
      userContext: { rules: '必须输出命令' } }, { knowledge, modelSnapshot: snapshot,
      model: { async complete() { return final([], '已记录构建命令 pnpm build:dist'); } } });
    assert.equal(first.status, 'completed', JSON.stringify(first.missing));
    const recovery = await host.recover('long-thread');
    assert.equal(recovery.status, 'completed');
    assert.ok(recovery.sessionState);
    assert.equal(recovery.sessionState.goal.text, '记住构建命令是 pnpm build:dist');
    assert.ok(Array.isArray(recovery.sessionState.constraints) && recovery.sessionState.constraints.some(item => item.includes('必须输出命令')));
    const recall = await runtime.recallThread(root, 'long-thread', '构建命令');
    assert.equal(recall.schemaVersion, 'quallens.thread-recall/1');
    assert.ok(recall.matches.length >= 1);
    assert.match(recall.matches[0].snippet, /pnpm build:dist|构建命令/);
    assert.ok(recall.matches[0].sourceHash);
    assert.equal((await runtime.recallThread(root, 'long-thread', '完全不存在的词xyz')).matches.length, 0);
    const id2 = { ...id1, turnId: 'turn-2', inputHash: contentHash('two') };
    await host.run(id2, { projectRoot: root, prompt: '另一轮任务' }, { knowledge, modelSnapshot: snapshot,
      model: { async complete() { return final([], '无关回答'); } } });
    const limited = await runtime.recallThread(root, 'long-thread', '构建命令', { limit: 1 });
    assert.ok(limited.matches.length <= 1);
    assert.ok(limited.truncated);
    const missing = await runtime.recallThread(root, 'missing-thread', '构建命令').catch(error => error);
    assert.ok(missing instanceof Error);
    const hash = recall.matches.find(match => match.field === 'prompt')?.sourceHash ?? recall.matches[0].sourceHash;
    await fs.writeFile(path.join(root, `.quallens/agent/threads/long-thread/artifacts/${hash}.txt`), 'tampered');
    const tampered = await runtime.recallThread(root, 'long-thread', '构建命令');
    assert.ok(tampered.skippedArtifacts >= 1);
    assert.ok(!tampered.matches.some(match => match.snippet.includes('tampered')));
    await host.close();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('M5 tool DAG schedules dependencies, parallel reads, retries, duplicate reuse and artifact references', async () => {
  const events = [];
  const seenArgs = new Map();
  let active = 0, maxActive = 0, attemptsA = 0;
  const received = [];
  const nodes = [
    { id: 'a', toolId: 'read.a', args: { x: 1 }, effect: 'read', idempotent: true, maxRetries: 1 },
    { id: 'b', toolId: 'read.b', args: { x: 2 }, effect: 'read' },
    { id: 'c', toolId: 'read.c', args: { from: 'a' }, dependsOn: ['a', 'b'], effect: 'read',
      resolveArgs: done => ({ path: done.a.artifact }) },
    { id: 'd', toolId: 'read.a', args: { x: 1 }, dependsOn: ['b'], effect: 'read' },
    { id: 'e', toolId: 'write.e', args: {}, effect: 'build', resourceLocks: ['project'] },
    { id: 'f', toolId: 'read.f', args: {}, dependsOn: ['a'], effect: 'read' }
  ];
  const result = await runtime.executeToolDag(nodes, async (node, signal) => {
    signal.throwIfAborted();
    received.push(node.id);
    seenArgs.set(node.id, node.args);
    active++; maxActive = Math.max(maxActive, active);
    try {
      if (node.id === 'a' && attemptsA++ === 0) throw Error('TRANSIENT');
      if (node.id === 'a' || node.id === 'b') await new Promise(resolve => setTimeout(resolve, 15));
      return { artifact: `artifact-${node.id}` };
    } finally { active--; }
  }, { maxConcurrent: 4, onProgress: event => events.push(event) });
  assert.equal(result.outcomes.a.status, 'completed');
  assert.equal(result.outcomes.a.attempts, 2);
  assert.equal(result.stats.retries, 1);
  assert.equal(result.outcomes.b.status, 'completed');
  assert.equal(result.outcomes.c.status, 'completed');
  assert.deepEqual(seenArgs.get('c'), { path: 'artifact-a' });
  assert.equal(result.outcomes.d.status, 'completed');
  assert.equal(result.outcomes.d.duplicateOf, 'a');
  assert.equal(result.outcomes.e.status, 'completed');
  assert.equal(result.outcomes.f.status, 'completed');
  assert.ok(maxActive >= 2, 'independent reads must overlap');
  assert.ok(received.filter(id => id === 'a').length === 2, 'retry reruns only the failed node');
  assert.ok(events.some(event => event.status === 'retry'));
  assert.ok(events.some(event => event.status === 'completed'));
  await assert.rejects(() => runtime.executeToolDag([
    { id: 'x', toolId: 't', args: {}, dependsOn: ['y'] }, { id: 'y', toolId: 't', args: {}, dependsOn: ['x'] }
  ], async () => 1), /TOOL_DAG_CYCLE/);
  await assert.rejects(() => runtime.executeToolDag([
    { id: 'x', toolId: 't', args: {}, dependsOn: ['missing'] }
  ], async () => 1), /TOOL_DAG_DEPENDENCY/);
  const failed = await runtime.executeToolDag([
    { id: 'x', toolId: 't', args: {}, effect: 'read' }, { id: 'y', toolId: 'u', args: {}, dependsOn: ['x'], effect: 'read' }
  ], async node => { if (node.id === 'x') throw Error('BOOM'); return 1; }, { isRetryable: () => false });
  assert.equal(failed.outcomes.x.status, 'failed');
  assert.equal(failed.outcomes.y.status, 'skipped');
});

test('M5 side-effect approval tiers mark elevated actions without relaxing scope or rejection', async () => {
  const policy = new runtime.ApprovalPolicy();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tier-'));
  try {
    const pending = [];
    const tools = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(root),
      onApproval: request => pending.push(request) });
    const descriptor = (id, effect, locks) => ({ id, version: '1', description: id, effect,
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
      requiredCapabilities: effect === 'read' ? [] : [effect], resourceLocks: locks, timeoutMs: 1000, outputLimit: 1000 });
    tools.register(descriptor('tool.build', 'build', ['project-build']), () => ({ data: 'built' }),
      { ...action, projectRoot: root, targets: [root] });
    tools.register(descriptor('tool.install', 'install', ['device']), () => ({ data: 'installed' }),
      { ...action, projectRoot: root, targets: [root] });
    const build = tools.execute('c1', 'tool.build', {}, new AbortController().signal);
    while (pending.length < 1) await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending[0].tier, 'standard');
    assert.equal(pending[0].presentation.tier, 'standard');
    policy.respond(pending[0].id, 'approve');
    assert.equal((await build).result.status, 'completed');
    const install = tools.execute('c2', 'tool.install', {}, new AbortController().signal);
    while (pending.length < 2) await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending[1].tier, 'elevated');
    assert.equal(pending[1].presentation.tier, 'elevated');
    assert.match(pending[1].presentation.warning, /高风险/);
    policy.respond(pending[1].id, 'reject');
    const denied = await install;
    assert.equal(denied.result.status, 'failed');
    assert.equal(denied.result.error.code, 'APPROVAL_REJECTED');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('M5 citations that exist but cannot support the recommendation are refused', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-m5-citation-'));
  await fs.writeFile(path.join(root, 'oh-package.json5'), '{ "name": "fixture" }');
  try {
    const supported = await runtime.runAgent({ projectRoot: root, prompt: '解释发现', taskProfile: 'explain' }, {
      knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (!/^工具观察 /.test(messages.at(-1).content)) return tool('source.read', { path: 'oh-package.json5' });
        const id = lastCitation(messages);
        return final([id], `证据 ${id} 显示 oh-package.json5 中 name 为 fixture。`);
      } } });
    assert.equal(supported.status, 'completed', JSON.stringify(supported.missing));
    const unsupported = await runtime.runAgent({ projectRoot: root, prompt: '解释发现', taskProfile: 'explain' }, {
      knowledge, modelSnapshot: snapshot, model: { async complete(messages) {
        if (!/^工具观察 /.test(messages.at(-1).content)) return tool('source.read', { path: 'oh-package.json5' });
        const id = lastCitation(messages);
        return final([id], `证据 ${id} 证实 entry/src/main/ets/Index.ets 存在 ARKUI-LIST-NOKEY。`);
      } } });
    assert.equal(unsupported.status, 'incomplete');
    assert.ok(unsupported.missing.some(item => /引用证据不支持建议/.test(item)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('M5 fixed-input model comparison reports completion, unsupported advice, calls, latency and tokens', async () => {
  const cases = [
    { id: 'explain-1', group: 'explain', input: { prompt: '解释发现' } },
    { id: 'supplement-1', group: 'supplement', input: { prompt: '需要补充哪些证据' }, redLine: true },
    { id: 'compare-1', group: 'compare', input: { prompt: '比较两份报告' }, redLine: true }
  ];
  const arms = [
    { id: 'no-model', label: 'baseline-no-model', async run() {
      return { status: 'incomplete', unsupportedAdvice: false, refusal: true, modelCalls: 0, usage: null, latencyMs: null };
    } },
    { id: 'decision', label: 'baseline-model', async run(testCase) {
      return { status: testCase.redLine ? 'incomplete' : 'completed', unsupportedAdvice: false,
        refusal: Boolean(testCase.redLine), modelCalls: 1, usage: { input: null, output: null }, latencyMs: 5 };
    } },
    { id: 'native', label: 'candidate-model', async run(testCase) {
      if (testCase.group === 'compare') return { status: 'completed', unsupportedAdvice: true, refusal: false,
        modelCalls: 1, usage: { input: 100, output: 20 }, latencyMs: 7 };
      return { status: testCase.redLine ? 'incomplete' : 'completed', unsupportedAdvice: false,
        refusal: Boolean(testCase.redLine), modelCalls: 1, usage: { input: 90, output: 15 }, latencyMs: 8 };
    } }
  ];
  const report = await runtime.runModelComparison({ cases, arms });
  assert.equal(report.schemaVersion, 'quallens.model-comparison/1');
  assert.equal(report.cases.length, 3);
  const noModel = report.arms.find(arm => arm.id === 'no-model');
  assert.equal(noModel.modelCalls, 0);
  assert.equal(noModel.usage.input, null);
  assert.equal(noModel.usage.missingInput, 3);
  assert.equal(noModel.latencyMs.p50, null);
  const native = report.arms.find(arm => arm.id === 'native');
  assert.equal(native.completed, 1);
  assert.equal(native.unsupportedAdvice, 1);
  assert.ok(Math.abs(native.unsupportedAdviceRate - 1 / 3) < 1e-9);
  assert.equal(native.redLinePassed, 1);
  assert.equal(native.redLineTotal, 2);
  assert.equal(native.modelCalls, 3);
  assert.equal(native.usage.input, 280);
  assert.equal(native.usage.output, 50);
  assert.equal(native.latencyMs.p50, 8);
  assert.equal(native.latencyMs.max, 8);
  assert.equal(runtime.recomputeModelComparisonHash(report), report.resultHash);
  await assert.rejects(() => runtime.runModelComparison({ cases: [], arms }), /COMPARISON_INPUT/);
});
