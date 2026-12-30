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

const sampleEntry = (text, status = 'active') => ({ ...runtime.parseMemoryMarkdown('- ' + text, 'project')[0], status });

test('缺失配对元数据时两种受管记忆都待确认，普通保存不得顺带批准', async () => fixture(async root => {
  for (const store of [runtime.projectStore(root), runtime.globalExtendedStore()]) {
    const entries = ['active','pending','rejected','stale'].map(status =>
      ({ ...runtime.parseMemoryMarkdown('- 条目_' + status, store.scope)[0], status }));
    const original = await store.write(entries);
    await fs.unlink(store.metaFile);
    const read = await store.read();
    assert.equal(read.text, original.text);
    assert.equal(read.reconciliation, 'needed');
    assert.deepEqual(read.entries.map(e => e.status), entries.map(() => 'pending'));
    await assert.rejects(store.append(entries), /MEMORY_STALE/);
    if (store.scope === 'project') assert.doesNotMatch((await new runtime.ProjectMemory(root).resolve()).userContext.memory ?? '', /条目_/);
    const saved = await store.writeMarkdown(read.text + '\n- 新手记\n', 0, contentHash(read.text));
    assert.deepEqual(saved.entries.map(e => e.status), ['pending','pending','pending','pending','pending']);
  }
}));

for (const [name, raw] of [
  ['混排', '# 手记\r\n\r\n> 注意：先备份\r\n\r\n普通说明，保留缩进。\r\n\r\n## 约定\r\n- 保留列表\r\n'],
  ['长行', '界'.repeat(700) + '最后一行\n']
]) test('无元数据的旧手记原样可读且不会被追加或复核截断：' + name, async () => fixture(async root => {
  const store = runtime.projectStore(root), manager = new runtime.ProjectMemory(root);
  await fs.mkdir(path.dirname(store.file), {recursive:true});
  await fs.writeFile(store.file, raw);
  const doc = await store.read();
  assert.equal(doc.text, raw);
  assert.equal(doc.reconciliation, 'needed');
  assert.equal((await manager.previewReview('memory')).fileReview.text, raw);
  await assert.rejects(store.append([sampleEntry('追加')]), /MEMORY_STALE/);
  const saved = await store.writeMarkdown(raw, 0, contentHash(raw));
  assert.equal(saved.text, raw);
  assert.equal(await fs.readFile(store.file,'utf8'), raw);
  const body = saved.entries.map(e => e.text).join('');
  for (const mark of name === '混排' ? ['先备份','普通说明','保留列表'] : ['界'.repeat(680),'最后一行']) assert.ok(body.includes(mark));
  assert.ok(saved.entries.every(e => Buffer.byteLength(e.text) <= runtime.MEMORY_LIMITS.entryBytes));
  const auto = {...sampleEntry('附加的自动条目'), origin:'auto'};
  const added = await store.appendExtracted(auto);
  assert.ok(added);
  assert.ok((await fs.readFile(store.file,'utf8')).startsWith(raw));
  const undo = await store.undoExtracted(auto.id,stableHash(added),(await store.read()).meta.revision);
  assert.equal(undo.removed,true);
  assert.equal(undo.document.text,raw);
}));

test('首次配对中断仅留下元数据时，不能用空稿清除，明确恢复保留原状态', async () => fixture(async root => {
  const store=runtime.projectStore(root), manager=new runtime.ProjectMemory(root);
  const saved=await store.write([sampleEntry('原条目'),sampleEntry('已拒绝','rejected')]);
  await fs.unlink(store.file);
  assert.equal((await manager.resolve()).userContext.memory,undefined);
  await assert.rejects(store.writeMarkdown('',saved.meta.revision,contentHash('')), /MEMORY_STALE/);
  const plan=await manager.previewReview('memory');
  assert.equal(plan.fileReview.text,saved.text);
  const restored=await store.writeMarkdown(plan.fileReview.text,plan.fileReview.revision,plan.fileReview.hash);
  assert.deepEqual(restored.entries,saved.entries);
}));

test('正文已外改时普通编辑只授权新手写内容，不顺带批准未确认改动', async () => fixture(async root => {
  const store=runtime.projectStore(root);
  const original=await store.write([sampleEntry('原约定'),sampleEntry('之前待确认','pending'),sampleEntry('拒绝项','rejected')]);
  const external=original.text.replace('原约定','外部改动');
  await fs.writeFile(store.file,external);
  const manager=new runtime.ProjectMemory(root),plan=await manager.previewReview('memory');
  assert.deepEqual(plan.fileReview.pending.map(e=>e.text),['外部改动']);
  assert.deepEqual(plan.fileReview.metadataOnly.map(e=>e.text),['原约定']);
  await assert.rejects(store.writeMarkdown(external+'\n- 新手写\n',1,contentHash(external)),/MEMORY_STALE/);
  assert.equal(await fs.readFile(store.file,'utf8'),external);
  const policy=new runtime.ApprovalPolicy();
  try {
    const registry=new runtime.ToolRegistry({policy,locks:new runtime.ResourceLocks(await fs.realpath(root))});
    await manager.registerReview(registry,plan);
    const gate=await registry.execute('gate','memory.review',{},new AbortController().signal);
    policy.respond(gate.result.data.id,'approve');
    assert.equal((await registry.execute('apply','memory.review',{},new AbortController().signal)).result.status,'completed');
    assert.deepEqual((await store.read()).entries.map(e=>[e.text,e.status]),
      [['外部改动','active'],['之前待确认','pending'],['拒绝项','rejected']]);
  } finally { policy.close(); }
}));

test('无元数据的超长旧列表项能按字节复核，触发条件覆盖每片；新超长条目仍拒收', async () => fixture(async root => {
  const store=runtime.projectStore(root), body='决定𠮷'.repeat(530), raw='- '+body+'\n  - 适用：API 26\n';
  await fs.mkdir(path.dirname(store.file),{recursive:true});await fs.writeFile(store.file,raw);
  const read=await store.read();
  assert.ok(read.entries.length>1 && read.entries.every(e=>e.status==='pending' && e.trigger==='API 26' && Buffer.byteLength(e.text)<=2048));
  assert.equal(read.entries.map(e=>e.text).join(''),body);
  const saved=await store.writeMarkdown(raw,0,contentHash(raw));
  assert.equal(saved.text,raw);
  await assert.rejects(store.writeMarkdown(raw+'\n- '+body+'另一条',saved.meta.revision,contentHash(raw)),/MEMORY_SIZE/);
  assert.equal(await fs.readFile(store.file,'utf8'),raw);
}));

test('外部已替换为长列表的受管文件仍可打开；只有显式复核才采用新正文', async () => fixture(async root => {
  const store=runtime.projectStore(root), saved=await store.write([sampleEntry('此前内容')]);
  const raw=saved.text.replace('此前内容','很长的旧内容'.repeat(180));
  await fs.writeFile(store.file,raw);
  const read=await store.read();
  assert.equal(read.text,raw);
  assert.ok(read.entries.length>1 && read.entries.every(e=>e.status==='pending'));
  const plan=await new runtime.ProjectMemory(root).previewReview('memory');
  assert.deepEqual(plan.fileReview.metadataOnly.map(e=>e.text),['此前内容']);
  const reviewed=await store.reviewMarkdown(plan.fileReview);
  assert.equal(reviewed.text,raw);
  assert.ok(reviewed.entries.every(e=>e.status==='active'));
}));

test('静默近似重复不能把待确认、拒绝或过期的同一决定写成新的 active', async () => fixture(async root => {
  const store=runtime.projectStore(root);
  const body='所有设备通用的离线构建验收流程在提交之前始终先运行完整的本地源码扫描并核对报告';
  for (const status of ['pending','rejected','stale']) {
    const existing=sampleEntry(body,status);
    const saved=await store.write([existing]);
    const incoming={...sampleEntry(body+'结果'),origin:'auto'};
    assert.equal(await store.appendExtracted(incoming),undefined);
    assert.deepEqual((await store.read()).meta,saved.meta);
  }
}));

test('当前回合未声明系统时同文件也不能把专属系统条目作为通用知识', async () => fixture(async root => {
  const store=runtime.projectStore(root), manager=new runtime.ProjectMemory(root);
  const entry=runtime.parseMemoryMarkdown('- 只对该系统有用\n  > 适用：仅限 OpenHarmony 布局','project')[0], files=['entry/Page.ets'];
  await store.write([{...entry,source:{files}}]);
  for (const prompt of ['布局调整','HarmonyOS 布局'])
    assert.doesNotMatch((await manager.resolve([],undefined,{prompt,files})).userContext.memory ?? '', /只对该系统有用/);
  assert.match((await manager.resolve([],undefined,{prompt:'OpenHarmony 布局',files})).userContext.memory,/只对该系统有用/);
}));

test('外部孤本超过条数仍能看到全量原文及容量缺口，不能半写', async () => fixture(async root => {
  const store=runtime.projectStore(root), raw=Array.from({length:201},(_,i)=>'- 条目'+i).join('\n');
  await fs.mkdir(path.dirname(store.file),{recursive:true});await fs.writeFile(store.file,raw);
  const doc=await store.read();
  assert.equal(doc.text,raw);
  assert.equal(doc.truncated,true);
  await assert.rejects(store.writeMarkdown(raw,0,contentHash(raw)),/MEMORY_CAPACITY/);
  assert.equal(await fs.readFile(store.file,'utf8'),raw);
}));

test('旧配置长中文和非 BMP 字符显式迁移后按字节分条，不切半个字符', async () => fixture(async (root, configStore) => {
  const raw='界𠮷'.repeat(430), config=await configStore.update(0,{...runtime.defaultConfig(),memory:{text:raw,enabled:true}});
  const result=await runtime.migrateProjectMemory(root,config);
  assert.equal(result.migrated,true);
  const doc=await runtime.projectStore(root).read();
  assert.equal(doc.entries.map(e=>e.text).join(''),raw);
  assert.ok(doc.entries.every(e=>Buffer.byteLength(e.text)<=2048));
}));

test('审计达到 2000 行时保留最新整行，读取失败不能以空审计覆盖', async () => fixture(async root => {
  const file=runtime.auditPath(root);
  await fs.mkdir(path.dirname(file),{recursive:true});
  const seed=Array.from({length:2000},(_,i)=>JSON.stringify({i})).join('\n')+'\n';
  await fs.writeFile(file,seed);
  await runtime.appendAudit(root,{event:'last'});
  const lines=(await fs.readFile(file,'utf8')).trimEnd().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual([lines.length,lines[0].i,lines.at(-1).event],[2000,1,'last']);
  const old=Buffer.alloc(1024*1024+1,65);
  await fs.writeFile(file,old);
  await assert.rejects(runtime.appendAudit(root,{event:'never'}),/STORAGE_SIZE/);
  assert.deepEqual(await fs.readFile(file),old);
}));

test('关闭项目记忆不读损坏的存储，不影响下一轮会话规则', async () => fixture(async (root, configStore) => {
  const config = runtime.defaultConfig(); config.memory.enabled = false;
  await configStore.update(0, config);
  const store = runtime.projectStore(root);
  await fs.mkdir(path.dirname(store.file), { recursive:true }); await fs.writeFile(store.metaFile, '{');
  const view = await new runtime.ProjectMemory(root).resolve([], undefined, {prompt:'检查工程'});
  assert.equal(view.contexts.memory.status, 'disabled');
  assert.equal(view.userContext.memory, undefined);
  assert.ok(view.userContext.rules);
}));

test('只修改命令换行不能复用旧正文，拒绝条目仍不因改换行复活', async () => fixture(async root => {
  const store = runtime.projectStore(root);
  const initial = await store.write(runtime.parseMemoryMarkdown('- pnpm build\n  pnpm test\n- 保留\n  拒绝', 'project')
    .map((e,i) => i === 1 ? {...e,status:'rejected'} : e));
  const edited = initial.text.replace('pnpm build\n  pnpm test','pnpm build pnpm test').replace('保留\n  拒绝','保留 拒绝');
  await fs.writeFile(store.file, edited);
  const read = await store.read();
  assert.deepEqual(read.entries.map(e=>[e.text,e.status]), [['pnpm build pnpm test','pending'],['保留 拒绝','rejected']]);
  const plan = await new runtime.ProjectMemory(root).previewReview('memory');
  assert.equal(plan.fileReview.revision,initial.meta.revision);
  assert.equal(plan.fileReview.hash,contentHash(edited));
  await store.reviewMarkdown(plan.fileReview);
  assert.equal((await store.read()).text, edited);
}));

test('已有待确认替换只接受显式用户确认，已拒绝或已过期的替换不复活', () => {
  const old = sampleEntry('原决定');
  const replacement = {...sampleEntry('新决定','pending'), origin:'auto', supersedes:old.id};
  const pending = runtime.mergeEntries([old], [replacement]);
  assert.deepEqual(runtime.mergeEntries(pending, [{...replacement,status:'active'}]).map(e=>e.status), ['active','pending']);
  const confirmed = runtime.mergeEntries(pending, [{...replacement,status:'active',origin:'user'}]);
  assert.deepEqual(confirmed.map(e=>e.status), ['stale','active']);
  for (const status of ['rejected','stale']) {
    assert.deepEqual(runtime.mergeEntries([old,{...replacement,status}], [{...replacement,status:'active',origin:'user'}])
      .map(e=>e.status), ['active',status]);
  }
});

test('确认计划列明待确认替换，普通保存不晋升，批准后才更新两条决定', async () => fixture(async root => {
  const store = runtime.projectStore(root), manager = new runtime.ProjectMemory(root);
  const old = sampleEntry('旧选择'), next = {...sampleEntry('新选择','pending'), origin:'auto', supersedes:old.id};
  const saved = await store.write([old,next,sampleEntry('不启用','rejected')]);
  await store.writeMarkdown(saved.text, saved.meta.revision, contentHash(saved.text));
  const plan = await manager.previewReview('memory');
  assert.deepEqual(plan.fileReview?.pending?.map(e=>[e.id,e.text]), [[next.id,next.text]]);
  const policy = new runtime.ApprovalPolicy();
  try {
    const registry = new runtime.ToolRegistry({policy, locks:new runtime.ResourceLocks(await fs.realpath(root))});
    await manager.registerReview(registry, plan);
    const gate = await registry.execute('before','memory.review',{},new AbortController().signal);
    assert.deepEqual((await store.read()).entries.map(e=>e.status), ['active','pending','rejected']);
    policy.respond(gate.result.data.id,'approve');
    assert.equal((await registry.execute('after','memory.review',{},new AbortController().signal)).result.status,'completed');
    assert.deepEqual((await store.read()).entries.map(e=>e.status), ['stale','active','rejected']);
  } finally { policy.close(); }
}));

test('同一显式文件也不能覆盖记忆的硬版本，缺少适用依据不注入', async () => fixture(async root => {
  const store = runtime.projectStore(root), manager = new runtime.ProjectMemory(root);
  const entry = runtime.parseMemoryMarkdown('- 只在新系统采用\n  > 适用：API 26 布局', 'project')[0];
  const files = ['entry/View.ets'];
  await store.write([{...entry,source:{files}}]);
  for (const q of [undefined, {files}, {prompt:'API20 布局',files}]) {
    assert.doesNotMatch((await manager.resolve([],undefined,q)).userContext.memory ?? '', /只在新系统采用/);
  }
  assert.match((await manager.resolve([],undefined,{prompt:'API26 布局',files})).userContext.memory, /只在新系统采用/);
}));

test('并发审计不丢行；达到字节上限只淘汰最旧完整行', async () => fixture(async root => {
  const file = runtime.auditPath(root);
  await fs.mkdir(path.dirname(file),{recursive:true});
  const seed = JSON.stringify({event:'old',text:'旧'.repeat(1000)})+'\n';
  await fs.writeFile(file,seed.repeat(Math.floor(1024*1024/Buffer.byteLength(seed))));
  await Promise.all(Array.from({length:8},(_,n)=>runtime.appendAudit(root,{event:'recent',n,text:'新'.repeat(900)})));
  const raw = await fs.readFile(file,'utf8');
  assert.ok(Buffer.byteLength(raw) <= 1024*1024);
  assert.ok(raw.endsWith('\n'));
  const events = raw.trimEnd().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(events.filter(e=>e.event==='recent').map(e=>e.n).sort(), [0,1,2,3,4,5,6,7]);
}));

test('only active and applicable memory reaches the next turn, history remains visible', async () => fixture(async root => {
  const store = runtime.projectStore(root), manager = new runtime.ProjectMemory(root);
  const states = ['active', 'pending', 'rejected', 'stale'];
  const entries = states.map(s => sampleEntry('marker_' + s, s));
  entries.push({ ...sampleEntry('marker_guarded'), trigger: '相册导入' });
  await store.write(entries, 0);
  for (const contextTokens of [4096, 65536]) {
    const view = await manager.resolve([], undefined, { prompt: '运行构建', contextTokens });
    assert.deepEqual(view.projectKnowledge.entries.map(e => e.status), [...states, 'active']);
    assert.match(view.userContext.memory, /marker_active/);
    assert.doesNotMatch(view.userContext.memory, /marker_(pending|rejected|stale|guarded)/);
  }
  await store.write(entries.map(e => ({ ...e, status: 'rejected' })), 1);
  assert.doesNotMatch((await manager.resolve()).userContext.memory ?? '', /marker_/);
}));

test('explicit replacements keep both records even if shorter, near identical or a version change', () => {
  for (const [a,b] of [['默认开启','默认关闭'],['默认开启自动检测','关闭'],['允许','禁止'],['API 20','API 26']]) {
    const prefix = '团队约定在所有端侧验证工作流的首轮检查中都使用同一项配置：';
    const old = sampleEntry(prefix + a), next = { ...sampleEntry(prefix + b), supersedes: old.id };
    const merged = runtime.mergeEntries([old], [next, next]);
    assert.deepEqual(merged.map(e => [e.id, e.status]), [[old.id,'stale'], [next.id,'active']]);
  }
  const base = sampleEntry('同一约定'); assert.equal(runtime.mergeEntries([base], [base]).length, 1);
});

test('a decimal separator, operator or numeric sign must not disappear during deduplication', () => {
  for (const [a, b] of [['1.2', '12'], ['-1', '1'], ['!=0', '=0'], ['1%', '1']]) {
    const prefix = '所有测试设备本轮的采样阈值设置为 ';
    assert.equal(runtime.mergeEntries([sampleEntry(prefix + a)], [sampleEntry(prefix + b)]).length, 2, a + ' / ' + b);
  }
});

test('hand edits and interrupted file pairs never use stale metadata or accept a stale editor', async () => fixture(async root => {
  const store = runtime.projectStore(root), original = await store.write([sampleEntry('旧约定'), sampleEntry('排除项','rejected')], 0);
  const manual = original.text.replace('旧约定','新约定');
  await fs.writeFile(store.file, manual);
  const edited = await store.read();
  assert.deepEqual(edited.entries.map(x => x.text), ['新约定','排除项']);
  assert.equal(edited.entries[1].status, 'rejected');
  assert.equal(edited.reconciliation, 'needed');
  await assert.rejects(store.write(original.entries, 1, contentHash(original.text)), /MEMORY_STALE/);
  assert.equal(await fs.readFile(store.file, 'utf8'), manual);
  const manager = new runtime.ProjectMemory(root), plan = await manager.previewReview('memory');
  const saved = await store.reviewMarkdown(plan.fileReview);
  assert.equal(saved.meta.revision, 2);
  assert.equal(saved.entries[1].status, 'rejected');
  assert.equal(saved.entries[0].status, 'active');
  const results = await Promise.allSettled(['左','右'].map(t => store.write([sampleEntry(t)], 2, contentHash(saved.text))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(String(results.find(r => r.status === 'rejected').reason), /MEMORY_STALE/);
  assert.equal((await store.read()).meta.revision, 3);
}));

test('199 and 200 items round-trip; count and byte overflow fail without changing either file', async () => fixture(async root => {
  const store = runtime.projectStore(root), entries = Array.from({length:201}, (_,i) => sampleEntry('容量项' + i));
  for (const n of [199,200]) {
    await store.write(entries.slice(0,n)); assert.equal((await store.read()).entries.length,n);
  }
  for (const oversized of [entries, entries.map(e => ({...e, text:e.text+'长'.repeat(140)}))])
    await assert.rejects(store.write(oversized), /MEMORY_CAPACITY/);
  await assert.rejects(store.write(entries.slice(0,200).map(e => ({...e, text:e.text+'长'.repeat(140)}))), /MEMORY_SIZE/);
  assert.equal((await store.read()).entries.at(-1).text, '容量项199');
  assert.throws(() => runtime.parseMemoryMarkdown(entries.map(e => '- '+e.text).join('\n'), 'project'), /MEMORY_CAPACITY/);
}));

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

test('CLI 复核只确认预览过的外部正文，旧的已拒绝条目不能复活', async () => fixture(async root => {
  const store = runtime.projectStore(root), manager = new runtime.ProjectMemory(root);
  const original = await store.write([sampleEntry('旧手记'),sampleEntry('不采用','rejected')]);
  await fs.writeFile(store.file,original.text.replace('旧手记','外部手记'));
  const plan = await manager.previewReview('memory');
  assert.match(plan.fileReview.text,/外部手记/);
  await fs.writeFile(store.file,original.text.replace('旧手记','外部手记二'));
  await assert.rejects(manager.registerReview(new runtime.ToolRegistry(),plan),/MEMORY_STALE/);
  const policy = new runtime.ApprovalPolicy();
  try {
    const registry = new runtime.ToolRegistry({policy,locks:new runtime.ResourceLocks(await fs.realpath(root))});
    await manager.registerReview(registry,await manager.previewReview('memory'));
    const gate = await registry.execute('preview','memory.review',{},new AbortController().signal);
    policy.respond(gate.result.data.id,'approve');
    assert.equal((await registry.execute('apply','memory.review',{},new AbortController().signal)).result.status,'completed');
    const view = await manager.resolve();
    assert.match(view.userContext.memory,/外部手记二/); assert.doesNotMatch(view.userContext.memory,/不采用/);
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

test('窄窗口的两种消息都优先保留精确版本的项目记忆', async () => fixture(async root => {
  const entry = (text, trigger, kind) => ({ ...sampleEntry(text), kind, trigger,
    id: runtime.memoryEntryId('project', kind, text, trigger) });
  const ranges = Array.from({ length: 7 }, (_, i) =>
    entry('范围' + i + '：' + '资源应于页面退出后释放。'.repeat(16), 'API 20–26', 'convention'));
  const exact = entry('精确版本处理指引', 'API 26', 'environment');
  await runtime.projectStore(root).write([...ranges, exact]);
  const config = runtime.defaultConfig();
  config.memory.enabled = true;
  const query = { prompt: 'API 26', contextTokens: 8192 };
  const view = await new runtime.ProjectMemory(root).resolve([], config, query);
  assert.ok(view.budget.truncated);
  for (const build of [initialMessages, nativeMessages]) {
    const messages = build({ projectRoot: root, ...query, history: [], snapshots: [], userContext: view.userContext }, new runtime.ToolRegistry());
    assert.ok(messages.some(m => typeof m.content === 'string' && m.content.includes(exact.text)));
  }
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
  assert.equal(second.written, 0, '精确重复不是另一次新增，也不能生成可撤销创建回执');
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
