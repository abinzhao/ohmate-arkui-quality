import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { contentHash } from '../../contracts/src/index.ts';
import { discoverFiles, docs, projectContext } from '../../core/src/index.ts';

test('Bridge 将回执绑定到选中文档，单改已有页面表必须在调用编译器前拒绝', { timeout: 30000 }, async t => {
  const root = path.resolve('packages/QualLensDebugKit');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-docs-bridge-'));
  t.after(() => fs.rm(tmp, { force: true, recursive: true }));
  const entry = path.join(tmp, 'bridge.mjs');
  const { build } = createRequire(path.resolve('package.json'))('esbuild');
  await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true,
    platform: 'node', format: 'esm', target: 'node22', banner: { js:
      'import {createRequire as __r} from "node:module";const require=__r(import.meta.url);' } });
  // 只替换最后的编译边界，记录获准传入的符号；绝不启动真实编译器。
  const calls = path.join(tmp, 'calls'), preload = path.join(tmp, 'private-cache.mjs');
  await fs.writeFile(path.join(tmp, 'hvigor-plugin.cjs'), `exports.verifyExamples=async(root,run,{symbolIds})=>{
    require('node:fs').appendFileSync(${JSON.stringify(calls)},JSON.stringify(symbolIds)+'\\n');
    const hash=require('node:fs').existsSync(${JSON.stringify(path.join(tmp, 'wrong-receipt'))})?'0'.repeat(64):run.inputHash;
    return {exitCode:0,environment:{exitCode:0,inputHash:hash,examples:symbolIds.map(symbolId=>({symbolId,inputHash:hash,status:'passed'}))}};
  };`);
  await fs.writeFile(preload, `import fs from 'node:fs/promises';
    const prefix=${JSON.stringify(path.join(root, '.quallens/cache/docs'))}, to=${JSON.stringify(path.join(tmp, 'cache'))};
    const map=p=>typeof p==='string'&&(p===prefix||p.startsWith(prefix+'/'))?to+p.slice(prefix.length):p;
    for(const name of ['lstat','readFile','writeFile','mkdir','rename']){
      const original=fs[name];fs[name]=(file,...args)=>{if(name==='rename')args[0]=map(args[0]);return original(map(file),...args)};
    }`);
  const { files } = await discoverFiles(root);
  const ctx = await projectContext(root);
  const input = { projectRoot: root, files: files.toReversed().map((s,i) => ({ ...s, revision: String(i) })),
    roots: ctx.configuration.docsRoots, configurationHash: ctx.inputHash, targetApi: ctx.products.find(p => p.name === 'default').targetApi,
    locale: 'en' };
  const current = await docs(input);
  const old = await docs({ ...input, configurationFiles: {
    'entry/src/main/resources/base/profile/main_pages.json': '{"src":["pages/ReleaseIndex"]}'
  } });
  assert.notEqual(old.inputHash, current.inputHash);
  const example = current.data.examples.find(s => s.text && s.status === 'unverified');
  assert.equal(old.data.examples.find(s => s.symbolId === example.symbolId).text, example.text);
  const child = spawn(process.execPath, ['--import', preload, entry], { cwd: root, stdio: ['pipe','pipe','pipe'],
    env: { ...process.env, QUALLENS_HOME: path.join(tmp, 'home'), QUALLENS_MEMORY_EXTRACTION: 'off' } });
  const closed = once(child, 'close'), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => { const item = await lines.next(); assert.ok(!item.done); return JSON.parse(item.value); };
  let seq = 0;
  async function send(fields) {
    const requestId = 'docs-' + ++seq, payload = { operation: 'docs.compileExample', projectRoot: root, product: 'default',
      symbolId: example.symbolId, exampleHash: contentHash(example.text), contextHash: ctx.inputHash,
      parserVersion: current.environment.parserVersion, ...fields };
    child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId, taskType: 'runtime', messageType: 'request',
      identity: { threadId: 'docs', turnId: requestId, generation: 0, inputHash: contentHash(JSON.stringify(payload)) }, payload }) + '\n');
    for (;;) { const msg = await next(); if (msg.requestId === requestId && msg.messageType !== 'event') return msg; }
  }
  try {
    assert.equal((await next()).messageType, 'hello');
    assert.equal((await send({})).error?.code, 'EXAMPLE_SYMBOL', '缺少选中报告身份不得进编译器');
    assert.equal((await send({ inputHash: old.inputHash, locale: 'en' })).error?.code, 'STALE');
    assert.equal((await send({ inputHash: current.inputHash, locale: 'en', exampleHash: '1'.repeat(64) })).error?.code, 'STALE');
    assert.equal((await send({ inputHash: current.inputHash, locale: 'en', symbolId: '0'.repeat(24) })).error?.code, 'STALE');
    assert.equal((await send({ inputHash: current.inputHash, locale: 'en', command: 'no' })).error?.code, 'EXAMPLE_SYMBOL');
    await assert.rejects(fs.access(calls), { code: 'ENOENT' });
    const fresh = await send({ inputHash: current.inputHash, locale: 'en' });
    assert.equal(fresh.payload?.compilation.inputHash, current.inputHash, JSON.stringify(fresh.error));
    assert.deepEqual(JSON.parse((await fs.readFile(calls, 'utf8')).trim()), [example.symbolId]);
    await fs.writeFile(path.join(tmp, 'wrong-receipt'), '');
    assert.equal((await send({ inputHash: current.inputHash, locale: 'en' })).error?.code, 'STALE');
  } finally { child.stdin.end(); if (child.exitCode === null) child.kill(); await closed; }
});
