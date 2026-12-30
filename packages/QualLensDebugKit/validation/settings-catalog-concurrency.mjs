import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { stableHash } from '../../contracts/src/identity.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '../../..');
const hash = text => createHash('sha256').update(text).digest('hex');
let scratch, bundle, locks;
before(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-concurrency-'));
  bundle = path.join(scratch, 'main.mjs');
  await build({ absWorkingDir: root, entryPoints: ['packages/core-bridge/src/main.ts', 'packages/agent-runtime/src/storage/locks.ts'],
    bundle: true, platform: 'node', format: 'esm', target: 'node22', outdir: scratch, entryNames: '[name]',
    outExtension: { '.js': '.mjs' }, banner: { js: 'import {createRequire as __r} from "node:module";const require=__r(import.meta.url);' } });
  ({ ResourceLocks: locks } = await import(path.join(scratch, 'locks.mjs')));
});
after(async () => { if (scratch) await fs.rm(scratch, { recursive: true, force: true }); });

// Observe actual failed O_EXCL and rename calls. Only the selected writer pauses;
// no filesystem result or stored bytes are replaced by the barrier.
const preload = 'data:text/javascript,' + encodeURIComponent([
  "import fs from 'node:fs/promises'; import {once} from 'node:events';",
  "const {rename,open}=fs; let first=true;",
  "fs.rename=async (a,b)=>{if(b.endsWith('/.agents/AGENTS.md')){process.send('rename');",
  "if(process.env.HOLD==='1' && first){first=false;await once(process,'message')}}return rename(a,b)};",
  "fs.open=async (...args)=>{try{return await open(...args)}catch(e){if(args[1]==='wx' && e.code==='EEXIST')process.send('busy:'+args[0]);throw e}};"
].join('\n'));

async function bridge(t, dir, home, held = false) {
  await fs.mkdir(dir, { recursive: true });
  await fs.mkdir(home, { recursive: true });
  const cli = path.join(dir, 'fixture-cli');
  await fs.writeFile(cli, '#!' + process.execPath + '\nconsole.log("1.0.0");\n', { mode: 0o700 });
  const p = fork(bundle, [], { cwd: dir, execArgv: ['--import', preload], silent: true,
    env: { HOME: home, QUALLENS_HOME: home, QUALLENS_MEMORY_EXTRACTION: 'off', HOLD: held ? '1' : '0',
      PATH: path.dirname(process.execPath), DEVECO_CLI_STUDIO_PATH: '', QUALLENS_NODE: process.execPath, QUALLENS_DEVECO_CLI: cli } });
  const closed = once(p, 'close');
  t.after(async () => { if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); await closed; });
  const barriers = [], frames = [];
  p.on('message', m => barriers.push(m));
  createInterface({ input: p.stdout }).on('line', line => frames.push(JSON.parse(line)));
  async function until(find) {
    const end = Date.now() + 8000;
    do { const value = find(); if (value) return value; await delay(5); } while (p.exitCode === null && Date.now() < end);
    throw Error('Bridge barrier timed out: ' + JSON.stringify(frames.map(m => [m.requestId, m.messageType, m.error?.code])));
  }
  await until(() => frames.find(m => m.messageType === 'hello'));
  const write = m => p.stdin.write(JSON.stringify({ schemaVersion: '2.1', ...m }) + '\n');
  return { p, frames, barriers, until, cancel: requestId => write({ requestId, messageType: 'cancel' }),
    send(requestId, payload) {
      write({ requestId, payload, messageType: 'request', taskType: 'runtime',
        identity: { threadId: 'ide-tool-' + requestId, turnId: requestId, generation: 0, inputHash: hash(JSON.stringify(payload)) } });
      return until(() => frames.find(m => m.requestId === requestId && ['result','error','cancelled'].includes(m.messageType)));
    } };
}

test('two Bridge processes: same old global hash has exactly one winner and a matching receipt', async t => {
  const home = path.join(scratch, 'cas-home');
  const a = await bridge(t, path.join(scratch, 'project-a'), home, true);
  const b = await bridge(t, path.join(scratch, 'project-b'), home);
  const read = { operation: 'memory.global.read' };
  const expectedHash = (await a.send('read-a', read)).payload.hash;
  assert.equal((await b.send('read-b', read)).payload.hash, expectedHash);
  const write = { operation: 'memory.global.write', expectedHash };
  const first = a.send('first', { ...write, text: 'first style' });
  await a.until(() => a.barriers.includes('rename'));
  const second = b.send('second', { ...write, text: 'second style' });
  await b.until(() => b.barriers.length);
  a.p.send('release');
  const replies = await Promise.all([first, second]);
  assert.deepEqual(replies.map(m => m.error?.code ?? 'saved'), ['saved', 'MEMORY_STALE']);
  assert.equal(replies[0].payload.hash, hash('first style'));
  assert.deepEqual((await b.send('reread', read)).payload, replies[0].payload);
});

test('project/global receipts distinguish unchanged, committed and conflicting scopes', async t => {
  const dir = path.join(scratch, 'receipts');
  const c = await bridge(t, dir, path.join(scratch, 'receipt-home'));
  const initial = (await c.send('read', { operation: 'config.read' })).payload;
  const save = fields => ({ operation: 'settings.save', ...fields });
  const global = { expectedHash: initial.globalMemory.hash, text: 'new style' };
  const only = await c.send('global', save({ global }));
  assert.deepEqual(only.payload?.receipt, { project: 'unchanged', global: 'saved', globalHash: hash(global.text) });
  assert.equal(only.payload.globalMemory.hash, hash(global.text));
  assert.equal(only.payload.config.revision, initial.config.revision);
  const project = { expectedRevision: initial.config.revision, changes: { 'selection.automatic': false } };
  const mixed = await c.send('mixed', save({ project, global: { ...global, text: 'losing style' } }));
  assert.deepEqual(mixed.payload?.receipt, { project: 'saved', projectRevision: initial.config.revision + 1, global: 'conflict' });
  assert.equal(mixed.payload.globalMemory.text, global.text);
  assert.equal(mixed.payload.config.selection.automatic, false);
  assert.equal(mixed.payload.config.revision, initial.config.revision + 1);
  const stale = await c.send('stale', save({ project, global: { expectedHash: hash(global.text), text: 'skip' } }));
  assert.deepEqual(stale.payload?.receipt, { project: 'conflict', global: 'notAttempted' });
  assert.equal(stale.payload.globalMemory.text, global.text);
  const projectOnly = await c.send('project', save({ project: { ...project,
    expectedRevision: mixed.payload.config.revision, changes: { rulesLength: 'compact' } } }));
  assert.deepEqual(projectOnly.payload?.receipt, { project: 'saved', projectRevision: mixed.payload.config.revision + 1, global: 'unchanged' });
  assert.equal(projectOnly.payload.config.selection.automatic, false);
  const noop = await c.send('noop', save({}));
  assert.deepEqual(noop.payload?.receipt, { project: 'unchanged', global: 'unchanged' });
  assert.equal(noop.payload.config.revision, projectOnly.payload.config.revision);
});

test('设置窗绑定打开表单时的 Markdown 和审阅版本，冲突不消耗配置版本', async t => {
  const dir = path.join(scratch, 'memory-edit-cas');
  const home = path.join(scratch, 'memory-edit-home');
  const a = await bridge(t, dir, home), b = await bridge(t, dir, home);
  const initial = (await a.send('open', {operation:'config.read'})).payload;
  const before = {hash:hash(initial.projectMemory.text), revision:initial.projectMemory.meta?.revision ?? 0};
  await b.send('other', {operation:'memory.project.write',expectedHash:before.hash,text:'- 新增约定'});
  const change = expectedMemory => ({operation:'settings.save',project:{expectedRevision:initial.config.revision,
    expectedMemory, changes:{'memory.text':'- 窗口草稿','selection.automatic':false}}});
  const failed = await a.send('save-stale',change(before));
  assert.equal(failed.payload?.receipt.project,'conflict');
  assert.equal(failed.payload.config.revision,initial.config.revision);
  assert.equal(failed.payload.projectMemory.entries[0].text,'新增约定');
  const current = failed.payload.projectMemory;
  const ok = await a.send('save-current',change({revision:current.meta.revision,hash:hash(current.text)}));
  assert.equal(ok.payload?.receipt.project,'saved');
  assert.equal(ok.payload.projectMemory.entries[0].text,'窗口草稿');
});

test('首次创建仍兼容旧客户端，既有全局正文不接受无条件覆盖', async t => {
  const home = path.join(scratch, 'first-home'), c = await bridge(t, path.join(scratch, 'first-project'), home);
  await fs.rmdir(home);
  const read = await c.send('default', { operation: 'memory.global.read' });
  const first = await c.send('write', { operation: 'memory.global.write', expectedHash: read.payload.hash, text: 'first' });
  assert.equal(first.payload?.hash, hash('first'), JSON.stringify(first.error));
  const next = await c.send('legacy', { operation: 'memory.global.write', text: 'second' });
  assert.equal(next.error?.code, 'MEMORY_STALE');
  assert.equal((await c.send('check', { operation: 'memory.global.read' })).payload.text, 'first');
});

test('两个 Bridge 不给旧项目草稿代填哈希或版本，元数据独立变化也冲突', async t => {
  const dir=path.join(scratch,'project-write-cas'), home=path.join(scratch,'project-write-home');
  const a=await bridge(t,dir,home), b=await bridge(t,dir,home);
  const op={operation:'memory.project.write'}, read={operation:'memory.project.read'};
  const created=await a.send('create',{...op,text:'- 起始'});
  assert.ok(created.payload?.document);
  const before=(await a.send('open',read)).payload.document;
  const after=await b.send('change',{...op,text:'- 新版',expectedHash:hash(before.text),expectedRevision:before.meta.revision});
  assert.equal(after.payload?.document.entries[0].text,'新版');
  const doc=after.payload.document;
  for (const [index, opts] of [{},{expectedHash:hash(doc.text)},{expectedRevision:doc.meta.revision},
    {expectedRevision:before.meta.revision,expectedHash:hash(doc.text)}].entries()) {
    assert.equal((await a.send('old-'+index,{...op,...opts,text:'- 旧稿'})).error?.code,'MEMORY_STALE');
  }
  const initial=(await a.send('settings',{operation:'config.read'})).payload;
  const stale=await a.send('old-settings',{operation:'settings.save',project:{expectedRevision:initial.config.revision,
    changes:{'memory.text':'- 旧稿'}}});
  assert.equal(stale.payload?.receipt.project,'conflict');
  assert.equal((await a.send('verify',read)).payload.document.text,doc.text);
});

test('Bridge 撤销没有创建回执的手写条目时，不删除也不消耗版本', async t => {
  const dir=path.join(scratch,'undo-manual');
  const b=await bridge(t,dir,path.join(scratch,'undo-manual-home'));
  const doc=(await b.send('create',{operation:'memory.project.write',text:'- 手写记忆'})).payload.document;
  await b.send('audit',{operation:'memory.audit'});
  const result=await b.send('undo',{operation:'memory.undo',scope:'project',id:doc.entries[0].id});
  assert.equal(result.payload?.removed,false);
  assert.deepEqual((await b.send('check',{operation:'memory.project.read'})).payload.document,doc);
});

test('撤销绑定打开审计时的版本、条目和最后一次创建；竞争与重复撤销无副作用', async t => {
  const dir=path.join(scratch,'undo-revision'),home=path.join(scratch,'undo-revision-home');
  const a=await bridge(t,dir,home), b=await bridge(t,dir,home);
  const op={operation:'memory.project.write'};
  const doc=(await a.send('seed',{...op,text:'- 自动条目'})).payload.document;
  const meta=doc.meta, entry=meta.entries[0];
  entry.origin='auto'; entry.source={runId:'source-run'};
  const folder=path.join(dir,'.quallens/agent/memory'), file=path.join(folder,'audit.jsonl');
  await fs.writeFile(path.join(folder,'project.meta.json'),JSON.stringify(meta));
  const receipt={event:'extract-entry',entryId:entry.id,scope:'project',runId:'source-run',entryHash:stableHash(entry)};
  await fs.writeFile(file,JSON.stringify(receipt)+'\n');
  const audit={operation:'memory.audit'}, undo={operation:'memory.undo',id:entry.id,scope:'project'};
  await a.send('open',audit);
  await b.send('change',{...op,text:'- 自动条目\n- 另一个条目',expectedHash:hash(doc.text),expectedRevision:meta.revision});
  assert.equal((await a.send('old',undo)).error?.code,'MEMORY_STALE');
  await a.send('reopen',audit);
  await fs.appendFile(file,JSON.stringify({event:'extract-merged',scope:'project',entryId:entry.id})+'\n');
  assert.equal((await a.send('duplicate',undo)).payload?.removed,false);
  await fs.writeFile(file,JSON.stringify(receipt)+'\n');
  await Promise.all([a.send('preview-a',audit),b.send('preview-b',audit)]);
  const both=await Promise.all([a.send('undo-a',undo),b.send('undo-b',undo)]);
  assert.equal(both.filter(r=>r.payload?.removed===true).length,1);
  assert.equal(both.filter(r=>r.error?.code==='MEMORY_STALE' || r.payload?.removed===false).length,1);
  const current=(await a.send('read',{operation:'memory.project.read'})).payload.document;
  assert.deepEqual(current.entries.map(e=>e.text),['另一个条目']);
  await a.send('check-audit',audit);
  assert.equal((await a.send('again',undo)).payload?.removed,false);
  assert.equal((await a.send('end',{operation:'memory.project.read'})).payload.document.meta.revision,current.meta.revision);
});

for (const cancel of [false, true]) test('startup reads contend at catalog: ' + (cancel ? 'cancel waiter' : 'both complete'), async t => {
  const dir = path.join(scratch, 'catalog-' + cancel), home = path.join(scratch, 'catalog-home');
  const a = await bridge(t, dir, home), b = await bridge(t, dir, home);
  const owner = new locks(dir), catalog = await owner.acquire(['thread-catalog']);
  const lockDir = path.dirname(catalog.paths[0]);
  const request = toolId => ({ operation: 'toolchain.execute', toolId });
  try {
    const first = a.send('doctor', request('toolchain.doctor')), second = b.send('env', request('toolchain.environment'));
    await Promise.all([a,b].map(c => c.until(() => c.barriers.includes('busy:' + catalog.paths[0]))));
    if (cancel) {
      b.cancel('env'); assert.equal((await second).messageType, 'cancelled');
      const thread = path.join(lockDir, hash(JSON.stringify('thread:ide-tool-env')) + '.lock');
      for (let i = 0; i < 100 && await fs.stat(thread).then(() => true, () => false); i++) await delay(5);
      await assert.rejects(fs.access(thread), { code: 'ENOENT' });
      await fs.access(catalog.paths[0]);
    }
    await catalog.release();
    const result = await first;
    assert.equal(result.payload?.toolResult.status, 'completed', JSON.stringify(result.error));
    if (!cancel) {
      const result = await second;
      assert.equal(result.payload?.toolResult.status, 'completed', JSON.stringify(result.error));
    } else {
      assert.ok(!b.frames.some(m => m.requestId === 'env' && m.status === 'running'), 'queued request did not start');
      const again = await b.send('after-cancel', request('toolchain.environment'));
      assert.equal(again.payload?.toolResult.status, 'completed');
      await assert.rejects(fs.access(path.join(dir, '.quallens/agent/threads/ide-tool-env/events.jsonl')), { code: 'ENOENT' });
    }
    assert.deepEqual(await fs.readdir(lockDir), []);
  } finally { await catalog.release(); }
});

test('only short transactions wait; catalog timeout does not remove its owner', async t => {
  const dir = path.join(scratch, 'timeout');
  const c = await bridge(t, dir, path.join(scratch, 'timeout-home'));
  const owner = new locks(dir), lease = await owner.acquire(['thread-catalog', 'project-build']);
  try {
    await assert.rejects(owner.acquire(['project-build']), /RESOURCE_BUSY: project-build/);
    const start = performance.now();
    const reply = await c.send('timeout', { operation: 'toolchain.execute', toolId: 'toolchain.environment' });
    assert.equal(reply.error?.code, 'RESOURCE_BUSY');
    assert.ok(performance.now() - start >= 1000, 'did not fail immediately');
    assert.ok(!c.frames.some(m => m.requestId === 'timeout' && m.status === 'running'));
    assert.deepEqual((await fs.readdir(path.dirname(lease.paths[0]))).sort(), lease.paths.map(file => path.basename(file)).sort());
  } finally { await lease.release(); }
});
