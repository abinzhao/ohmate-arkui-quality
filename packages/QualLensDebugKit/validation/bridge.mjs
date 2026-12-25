import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { contentHash, stableHash, validateRuntimeMessage, EventCursor, MAX_MESSAGE_BYTES } from '../../contracts/src/index.ts';
import { faultRuleLibrary } from '../../core/src/fault-rules.ts';
import { executeTask } from '../../core/src/tasks.ts';
import { discoverFiles } from '../../core/src/context.ts';
import { ModelSettingsStore } from '../../agent-runtime/src/storage/model-settings.ts';
import { scanPressure } from './scan-pressure.mjs';
const { build } = createRequire(path.resolve('package.json'))('esbuild');

if (process.argv.includes('--live-large-report')) test('Bridge delivers the 5,000-file report in bounded parts and preserves legacy clients', { timeout: 60000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-scan-parts-'));
  let child, closed;
  try {
    const payload = await scanPressure(process.cwd(), folder);
    const { projectRoot, files } = payload;
    const entry = path.join(folder, 'bridge.mjs');
    await build({entryPoints:['packages/core-bridge/src/main.ts'],outfile:entry,bundle:true,platform:'node',format:'esm',target:'node22',
      banner:{js:'import {createRequire as __require} from "node:module"; const require=__require(import.meta.url);'}});
    const paced = path.join(folder,'paced.mjs');
    await fs.writeFile(paced, `
      const write=process.stdout.write.bind(process.stdout);
      process.stdout.write=(frame,callback)=>write(frame,failure=>{
        // 接收方有处理延迟时仍须能在传输途中取消；管道实际内容不变。
        if(Buffer.isBuffer(frame)&&frame.subarray(0,512).includes('"messageType":"result-part"'))
          setTimeout(()=>callback(failure),4);
        else callback(failure);
      });
    `);
    child = spawn(process.execPath,['--import',paced,entry], {cwd:projectRoot,stdio:['pipe','pipe','pipe'],
      env:{...process.env,QUALLENS_HOME:path.join(folder,'home'),QUALLENS_MEMORY_EXTRACTION:'off',DEVECO_CLI_DISABLE_TELEMETRY:'1',DEVECO_CLI_DISABLE_UPDATE:'all'}});
    closed=once(child,'close');
    let stderr=''; child.stderr.on('data', data => { stderr=(stderr+data).slice(-8192); });
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    const next=async()=>{const {value,done}=await lines.next(); assert.ok(!done,stderr); return validateRuntimeMessage(value);};
    const hello=await next(); assert.equal(hello.messageType,'hello');
    const write=message=>child.stdin.write(JSON.stringify({schemaVersion:'2.1',...message})+'\n');
    const send=(id, resultParts, input=payload)=>write({requestId:id,messageType:'request',taskType:'scan',
      identity:{threadId:'large-report',turnId:id,generation:0,inputHash:contentHash(JSON.stringify(input))},payload:input,...(resultParts?{resultParts:true}:{})});
    async function terminal(id){
      for(;;){const msg=await next();assert.equal(msg.requestId,id);if(msg.messageType!=='event')return msg;}
    }
    send('legacy',false);
    assert.equal((await terminal('legacy')).error?.code,'RESULT_TOO_LARGE');
    send('chunked',true);
    const blocks=[]; let bytes=0, declared, ended=false;
    for (;;) {
      const msg=await next();assert.equal(msg.requestId,'chunked');
      if(msg.messageType==='event'){ ended=msg.status!=='running'; continue; }
      assert.ok(['result-part','result'].includes(msg.messageType), JSON.stringify(msg.error));
      if(msg.messageType==='result-part') {
        assert.equal(ended,false); assert.equal(msg.payload.index,blocks.length);
        const part=Buffer.from(msg.payload.data,'base64'); blocks.push(part); bytes+=part.length;
        declared??=msg.payload.bytes; assert.equal(msg.payload.bytes,declared);
        continue;
      }
      assert.equal(hello.payload.scanResultParts,true);
      assert.equal(ended,true); assert.equal(bytes,declared); assert.ok(bytes>MAX_MESSAGE_BYTES);
      const json=Buffer.concat(blocks,bytes).toString('utf8');
      assert.deepEqual(msg.payload,{bytes,sha256:contentHash(json)});
      const result=JSON.parse(json), reference=await executeTask('scan',payload);
      const comparable=run=>({inputHash:run.inputHash,scope:run.scope,status:run.status,findings:run.findings,
        evidence:run.evidence.map(({id,source,sourceVersion,contentHash,result})=>({id,source,sourceVersion,contentHash,result})),
        missing:run.missing,errors:run.errors});
      assert.equal(stableHash(comparable(result)),stableHash(comparable(reference)));
      assert.equal(result.findings.length,2000); assert.equal(result.status,'incomplete');
      break;
    }
    send('stop-parts',true);
    const running=await next(); assert.equal(running.status,'running');
    const part=await next(); assert.equal(part.messageType,'result-part');
    write({requestId:'stop-parts',messageType:'cancel'});
    for (;;) {
      const msg=await next(); assert.equal(msg.requestId,'stop-parts');
      if(msg.messageType==='cancelled') break;
      assert.ok(msg.messageType==='result-part'||(msg.messageType==='event'&&msg.status==='cancelled'), `${msg.messageType}/${msg.status}`);
    }
    send('after',true,{...payload,files:files.slice(0,1)});
    assert.equal((await terminal('after')).messageType,'result');
    child.stdin.end(); assert.deepEqual(await closed,[0,null]);
  } finally {
    if (child && child.exitCode===null && child.signalCode===null) child.kill();
    if (closed) await closed;
    await fs.rm(folder,{recursive:true,force:true});
  }
});

test('Bridge waits for stdout drain and preserves pipelined message order at EOF', { timeout: 20000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bridge-drain-'));
  try {
    const entry = path.join(folder, 'bridge.mjs'), preload = path.join(folder, 'slow-stdout.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true,
      platform: 'node', format: 'esm', target: 'node22' });
    // 强制每帧遇到背压；只有宿主实际收到该帧后才允许继续提交下一帧。
    await fs.writeFile(preload, `
      const stdout = process.stdout, original = stdout.write.bind(stdout);
      let held = false;
      stdout.write = (line, callback) => {
        if (held) throw Error('WRITE_BEFORE_DRAIN');
        held = true;
        setTimeout(() => original(line, failure => {
          if (typeof callback === 'function') callback(failure);
          held = false;
          stdout.emit('drain');
        }), 2);
        return false;
      };
    `);
    const child = spawn(process.execPath, ['--import', preload, entry], { stdio: ['pipe', 'pipe', 'pipe'] });
    const closed = once(child, 'close');
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', value => { stdout += value; });
    child.stderr.setEncoding('utf8').on('data', value => { stderr += value; });
    child.stdin.on('error', () => {});
    const ids = Array.from({ length: 90 }, (_, i) => `drain-${i}`);
    child.stdin.end(ids.map(requestId => JSON.stringify({ schemaVersion: '2.1', requestId, messageType: 'cancel' })).join('\n') + '\n');
    const [code] = await closed;
    assert.equal(code, 0, stderr);
    const lines = stdout.trimEnd().split('\n').map(validateRuntimeMessage);
    assert.equal(lines[0].messageType, 'hello');
    assert.deepEqual(lines.slice(1).map(({ requestId, messageType }) => [requestId, messageType]), ids.map(id => [id, 'cancelled']));
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});

if (process.argv.includes('--live-doc-sdk')) test('example compilation is bound to the selected document, parser and project configuration', { timeout: 110000 }, async () => {
  const root = path.resolve('packages/QualLensDebugKit');
  const { files } = await discoverFiles(root);
  const child = spawn(process.execPath, [path.resolve('build/node/bridge.mjs')], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, QUALLENS_MEMORY_EXTRACTION: 'off', DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' } });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = '';
  child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-8192); });
  async function next() {
    const { value, done } = await lines.next();
    assert.ok(!done, stderr);
    return validateRuntimeMessage(value);
  }
  async function send(requestId, taskType, payload) {
    child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId, taskType, messageType: 'request', payload,
      identity: { threadId: 'docs-sdk', turnId: requestId, generation: 0, inputHash: contentHash(JSON.stringify(payload)) } }) + '\n');
    for (;;) {
      const message = await next();
      if (message.requestId === requestId && ['result', 'error'].includes(message.messageType)) return message;
    }
  }
  try {
    assert.equal((await next()).messageType, 'hello');
    const docs = await send('docs', 'docs', { projectRoot: root, product: 'default', files });
    assert.equal(docs.messageType, 'result', JSON.stringify(docs.error));
    const symbol = docs.result.data.symbols.find(s => s.name === 'LabMetric');
    const example = docs.result.data.examples.find(e => e.symbolId === symbol.id);
    const { parserVersion, contextHash } = docs.result.environment;
    assert.ok(parserVersion && contextHash && example?.text);
    const payload = { operation: 'docs.compileExample', projectRoot: root, product: 'default', symbolId: symbol.id,
      exampleHash: contentHash(example.text), parserVersion, contextHash, inputHash: docs.result.inputHash, locale: docs.result.data.locale };
    const staleParser = await send('stale-parser', 'runtime', { ...payload, parserVersion: `older-${parserVersion}` });
    assert.equal(staleParser.error?.code, 'STALE');
    const staleContext = await send('stale-context', 'runtime', { ...payload, contextHash: '0'.repeat(64) });
    assert.equal(staleContext.error?.code, 'STALE');
    const compiled = await send('valid', 'runtime', payload);
    assert.equal(compiled.messageType, 'result', JSON.stringify(compiled.error));
    assert.equal(compiled.payload.compilation.exitCode, 0);
    assert.equal(compiled.payload.compilation.parserVersion, parserVersion);
    assert.equal(compiled.payload.compilation.contextHash, contextHash);
    assert.equal(compiled.payload.compilation.inputHash, docs.result.inputHash);
    assert.equal(compiled.payload.compilation.sdk.status, 'observed');
    assert.deepEqual(compiled.payload.compilation.examples.map(e => [e.symbolId, e.status]), [[symbol.id, 'passed']]);
  } finally {
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
});

const longScanSoak = process.argv.includes('--live-scan-endurance');
if (longScanSoak || process.argv.includes('--live-scan-soak')) test('persistent Bridge acknowledges cancellation and recovers on the same large input', { timeout: longScanSoak ? 240000 : 60000 }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bridge-soak-'));
  const projectRoot = path.resolve('packages/QualLensDebugKit');
  let child, exited, sampler;
  try {
    const entry = path.join(folder, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true,
      platform: 'node', format: 'esm', target: 'node22',
      banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    child = spawn(process.execPath, [entry], { cwd: projectRoot, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, QUALLENS_MEMORY_EXTRACTION: 'off', DEVECO_CLI_DISABLE_TELEMETRY: '1' } });
    exited = once(child, 'close');
    let stderr = '';
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-8192); });
    const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const next = async () => {
      let timer;
      try {
        const { value, done } = await Promise.race([reader.next(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('BRIDGE_SOAK_TIMEOUT')), 15000);
        })]);
        assert.ok(!done, stderr);
        return validateRuntimeMessage(value);
      } finally { clearTimeout(timer); }
    };
    assert.equal((await next()).messageType, 'hello');
    const files = Array.from({ length: 1000 }, (_, i) => {
      const text = `export function bench${i}(): number { return ${i}; }\n`;
      return { file: `entry/src/main/ets/bench/File${i}.ets`, text, contentHash: contentHash(text), revision: 'soak' };
    });
    const payload = { projectRoot, product: 'default', scanScope: 'project', files };
    const inputHash = contentHash(JSON.stringify(payload));
    const write = (message) => child.stdin.write(JSON.stringify({ schemaVersion: '2.1', ...message }) + '\n');
    const send = (id) => write({ requestId: id, messageType: 'request', taskType: 'scan',
      identity: { threadId: 'scan-soak', turnId: id, generation: 0, inputHash }, payload });
    const cancelled = new Set();
    const timings = [], rss = [], activeRss = [];
    function sampleRss() {
      const sample = spawnSync('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8', timeout: 1000 });
      const kib = Number(sample.stdout?.trim());
      return sample.status === 0 && Number.isFinite(kib) && kib > 0 ? Math.round(kib / 1024) : undefined;
    }
    if (longScanSoak) sampler = setInterval(() => {
      const sample = sampleRss();
      if (sample !== undefined) activeRss.push(sample);
    }, 200);
    const rounds = longScanSoak ? 120 : 3;
    const sinceStart = performance.now();
    let reportInput, scopeSize;
    for (let round = 0; round < rounds; round++) {
      const stop = `stop-${round}`, go = `go-${round}`;
      if (!longScanSoak || round % 10 === 0) {
        send(stop);
        const started = await next();
        assert.equal(started.requestId, stop);
        assert.equal(started.status, 'running');
        write({ requestId: stop, messageType: 'cancel' });
        const terminal = await next();
        assert.equal(terminal.requestId, stop);
        assert.equal(terminal.status, 'cancelled');
        const acknowledgement = await next();
        assert.equal(acknowledgement.requestId, stop);
        assert.equal(acknowledgement.messageType, 'cancelled');
        cancelled.add(stop);
      }
      const since = performance.now();
      send(go);
      for (;;) {
        const message = await next();
        assert.ok(!cancelled.has(message.requestId), 'cancelled scans must not emit late reports');
        assert.equal(message.requestId, go);
        if (message.messageType === 'event') continue;
        assert.equal(message.messageType, 'result', JSON.stringify(message.error));
        assert.equal(message.result.status, 'completed', JSON.stringify(message.result.missing));
        const actual = new Set(message.result.scope);
        assert.ok(files.every(file => actual.has(file.file)), 'the full workload must reach the scan');
        scopeSize ??= actual.size;
        assert.equal(actual.size, scopeSize, 'configured project inputs must stay the same');
        reportInput ??= message.result.inputHash;
        assert.equal(message.result.inputHash, reportInput);
        timings.push(Math.round(performance.now() - since));
        const sample = sampleRss();
        assert.ok(sample !== undefined, 'the same Bridge must still be running at scan completion');
        rss.push(sample);
        break;
      }
    }
    clearInterval(sampler);
    if (longScanSoak) assert.ok(activeRss.length > 0, 'the endurance run must sample Bridge RSS during the workload');
    child.stdin.end();
    assert.deepEqual(await exited, [0, null]);
    console.log(JSON.stringify({ cancelled: cancelled.size, completed: timings.length, snapshots: files.length, scopeSize,
      inputHash: reportInput, elapsedMs: Math.round(performance.now() - sinceStart),
      durationMs: timings, rssMiBAfterScan: rss, ...(longScanSoak && { periodicRssSamples: activeRss.length,
        sampledPeakRssMiB: Math.max(...activeRss, ...rss) }) }));
  } finally {
    clearInterval(sampler);
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    if (exited) await exited;
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test('Bridge 区分无效产品、漏选产品和损坏配置，不返回扫描报告', { timeout: 15000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bridge-product-'));
  const projectRoot = await fs.realpath(path.resolve('packages/QualLensDebugKit'));
  let child, closed;
  try {
    const entry = path.join(temp, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm',
      target: 'node22', banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    child = spawn(process.execPath, [entry], { cwd: projectRoot, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, QUALLENS_HOME: path.join(temp, 'home'), QUALLENS_MEMORY_EXTRACTION: 'off' } });
    closed = once(child, 'close');
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const receive = async (predicate = () => true) => {
      while (true) {
        const { value, done } = await lines.next();
        assert.ok(!done, '进程退出前未收到预期的 Bridge 消息');
        const message = validateRuntimeMessage(value);
        if (predicate(message)) return message;
      }
    };
    assert.equal((await receive()).messageType, 'hello');
    const projectScan = { projectRoot, files: [], scanScope: 'project', scopeMode: 'product' };
    const archiveDirectory = path.join(projectRoot, '.quallens', 'runs');
    const archiveNames = () => fs.readdir(archiveDirectory).then(names => names.sort(), error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const archivesBefore = await archiveNames();
    const profile = products => JSON.stringify({ app: { products: products.map(name => ({
      name, targetSdkVersion: '26', compatibleSdkVersion: '20'
    })) }, modules: [{ name: 'entry', srcPath: './entry' }] });
    for (const [name, product, config, expected] of [
      ['unknown-product', 'missing-release', profile(['default']), /未知产品.*missing-release.*default/],
      ['missing-product', undefined, profile(['default', 'review']), /多产品.*选择产品.*default.*review/],
      ['broken-profile', 'missing-release', '{ app:', /配置不完整.*build-profile\.json5/]
    ]) {
      const payload = { ...projectScan, product, configurationFiles: { 'build-profile.json5': config } };
      child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId: name, messageType: 'request', taskType: 'scan',
        identity: { threadId: 'product-scan', turnId: name, generation: 0, inputHash: contentHash(JSON.stringify(payload)) },
        payload }) + '\n');
      const result = await receive(m => m.requestId === name && ['result', 'error', 'cancelled'].includes(m.messageType));
      assert.equal(result.messageType, 'error', name);
      assert.match(result.error.message, expected, name);
      assert.equal(result.result, undefined, name);
    }
    assert.deepEqual(await archiveNames(), archivesBefore);
  } finally {
    if (child) {
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    }
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('real stdio Bridge2 shares config revisions and rejects forged operations', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bridge-'));
  const userHome = `${temp}-home`;
  await fs.mkdir(userHome);
  let child;
  try {
    const entry = path.join(temp, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm',
      target: 'node22', banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    const sourceText = '# Workbench\nArkTS knowledge fixture.', skillText = '# Skill fixture\nArkTS grammar rules.';
    await fs.writeFile(path.join(temp, 'knowledge.json.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [
      { paths: ['development.md'], hash: contentHash(sourceText), kind: 'markdown', text: sourceText },
      { paths: ['arkts-grammar-standards/SKILL.md'], hash: contentHash(skillText), kind: 'skill-guidance', text: skillText }
    ] })));
    child = spawn(process.execPath, [entry], { cwd: temp, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, QUALLENS_HOME: userHome, QUALLENS_MEMORY_EXTRACTION: 'off' } });
    const pending = new Map(), buffered = [];
    let buffer = '', approvalDecision;
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        if (message.payload?.agentEvent?.phase === 'approval-request' && approvalDecision) child.stdin.write(JSON.stringify({
          schemaVersion: '2.1', requestId: message.requestId, identity: message.identity, messageType: 'approve',
          payload: { ticketId: message.payload.agentEvent.approval.id,
            decision: typeof approvalDecision === 'function' ? approvalDecision(message.payload.agentEvent.approval) : approvalDecision }
        }) + '\n');
        const callback = pending.get(message.requestId);
        if (callback) callback(message); else buffered.push(message);
      }
    });
    child.stderr.resume();
    const wait = id => new Promise((resolve, reject) => {
      const messages = buffered.filter(m => m.requestId === id);
      const timer = setTimeout(() => reject(Error(`BRIDGE_TIMEOUT: ${id}`)), 10000);
      const accept = m => {
        messages.push(m);
        if (['hello', 'result', 'error', 'cancelled'].includes(m.messageType)) {
          clearTimeout(timer); pending.delete(id); resolve(messages);
        }
      };
      pending.set(id, accept);
      messages.slice().forEach(accept);
    });
    const hello = (await wait('hello')).at(-1);
    assert.equal(hello.schemaVersion, '2.1');
    validateRuntimeMessage(JSON.stringify(hello));
    const send = async (id, payload, taskType = 'runtime') => {
      const response = wait(id);
      child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId: id, messageType: 'request', taskType,
        identity: { threadId: 'config', turnId: id, generation: 0, inputHash: contentHash(JSON.stringify(payload)) }, payload }) + '\n');
      const messages = await response;
      messages.forEach(m => validateRuntimeMessage(JSON.stringify(m)));
      return messages.at(-1);
    };
    const read = await send('read', { operation: 'config.read' });
    assert.equal(read.messageType, 'result');
    const compile = await send('compile-unexpected-option', { operation: 'docs.compileExample', projectRoot: temp,
      symbolId: 'a'.repeat(24), exampleHash: 'b'.repeat(64), product: 'default',
      parserVersion: 'fixture-parser', contextHash: 'c'.repeat(64), inputHash: 'd'.repeat(64), command: 'fake-compiler' });
    assert.equal(compile.error.code, 'EXAMPLE_SYMBOL', 'the IDE cannot provide a compiler command or unchecked inputs');
    const unapproved = await send('component-unapproved', {
      operation: 'native-component.stage', template: 'empty-state', name: 'DeviceEmptyState'
    });
    assert.equal(unapproved.error.code, 'COMPONENT_ARGUMENT');
    const forged = await send('component-cross-project', {
      operation: 'native-component.preview', projectRoot: path.dirname(temp), template: 'empty-state', name: 'DeviceEmptyState'
    });
    assert.equal(forged.error.code, 'PROJECT_MISMATCH');
    const compare = { operation: 'crash.compare', projectRoot: temp, input: 'outside.log',
      sourceHash: 'a'.repeat(64), modelId: 'fixture', configRevision: 0 };
    assert.equal((await send('comparison-outside-project', { ...compare, projectRoot: path.dirname(temp) })).error.code,
      'PROJECT_MISMATCH');
    assert.equal((await send('comparison-not-imported', compare)).error.code, 'CRASH_COMPARE_IMPORT');
    assert.equal((await send('comparison-invalid-snapshot', { ...compare,
      input: '.quallens/imports/' + compare.sourceHash + '/fault.log' })).error.code, 'CRASH_COMPARE_IMPORT');
    const catalog = await send('knowledge-catalog', { operation: 'knowledge.catalog' });
    assert.equal(catalog.payload.total, 2);
    const rules = await send('knowledge-rules', { operation: 'knowledge.rules', offset: 0, limit: 5 });
    assert.equal(rules.messageType, 'result');
    assert.equal(rules.payload.total, faultRuleLibrary().counts.total);
    const rule = rules.payload.items[0];
    const ruleBody = await send('knowledge-rule-read', { operation: 'knowledge.rules', id: rule.id, sourceHash: rule.sourceHash });
    assert.equal(ruleBody.messageType, 'result');
    assert.ok(ruleBody.payload.text.includes(rule.id));
    const document = catalog.payload.items[0];
    const original = await send('knowledge-read', { operation: 'knowledge.read', id: document.id, sourceHash: document.sourceHash });
    assert.equal(original.payload.text, sourceText);
    const fakeHash = await send('knowledge-stale', { operation: 'knowledge.read', id: document.id, sourceHash: contentHash('wrong') });
    assert.equal(fakeHash.error.code, 'KNOWLEDGE_STALE');
    const skillRead = await send('skill-read', { operation: 'skill.read', skillId: 'arkts-grammar-standards', path: 'SKILL.md', startLine: 1, endLine: 3 });
    assert.equal(skillRead.messageType, 'result', JSON.stringify(skillRead.error));
    assert.ok(skillRead.payload.text.includes('Skill fixture'));
    assert.equal(skillRead.payload.totalLines, 2);
    const skillTraversal = await send('skill-path', { operation: 'skill.read', skillId: 'arkts-grammar-standards', path: '../secret' });
    assert.equal(skillTraversal.error.code, 'RUNTIME_ARGUMENT');
    const skillUnknown = await send('skill-unknown', { operation: 'skill.read', skillId: 'not-a-skill', path: 'SKILL.md' });
    assert.equal(skillUnknown.error.code, 'SKILL_NOT_FOUND');
    const evolution = await send('evolution-list', { operation: 'evolution.list' });
    assert.equal(evolution.messageType, 'result');
    assert.equal(evolution.payload.enabled, false);
    const enableEvolution = await send('evolution-preview', { operation: 'evolution.preview', action: 'enable' });
    assert.equal(enableEvolution.payload.plan.request.action, 'enable');
    approvalDecision = 'reject';
    assert.equal((await send('evolution-rejected', { operation: 'evolution.apply',
      plan: enableEvolution.payload.plan })).payload.toolResult.error.code, 'APPROVAL_REJECTED');
    assert.equal((await send('evolution-still-disabled', { operation: 'evolution.list' })).payload.enabled, false);
    approvalDecision = 'approve';
    assert.equal((await send('evolution-approved', { operation: 'evolution.apply',
      plan: enableEvolution.payload.plan })).payload.toolResult.status, 'completed');
    assert.equal((await send('evolution-enabled', { operation: 'evolution.list' })).payload.enabled, true);
    approvalDecision = undefined;
    const config = read.payload.config;
    assert.equal(config.revision, 0);
    const saved = await send('save', { operation: 'config.update', expectedRevision: 0,
      config: { ...config, memory: { text: 'preserve', enabled: true } } });
    assert.equal(saved.payload.config.revision, 1);
    assert.equal(saved.payload.memory.contexts.memory.status, 'active');
    const conflict = await send('conflict', { operation: 'config.update', expectedRevision: 0, config });
    assert.equal(conflict.error.code, 'CONFIG_CONFLICT');
    const denied = await send('denied', { operation: 'config.read', projectRoot: '/outside' });
    assert.equal(denied.error.code, 'RUNTIME_ARGUMENT');
    const malformed = await send('malformed', { operation: 'config.update', expectedRevision: 1 });
    assert.equal(malformed.error.code, 'RUNTIME_ARGUMENT');
    assert.equal(JSON.parse(await fs.readFile(path.join(temp, '.quallens/agent/config.json'))).memory.text, 'preserve');
    const escaped = await send('wrong-project', { projectRoot: path.resolve('packages/QualLensDebugKit'), prompt: 'outside' }, 'agent');
    assert.equal(escaped.error.code, 'PROJECT_MISMATCH');
    const noProject = await send('empty-project', { projectRoot: temp }, 'context');
    assert.equal(noProject.messageType, 'result');
    assert.equal(noProject.result.status, 'incomplete', 'an empty FS boundary is not a HarmonyOS project');
    // Ordinary source-path fixture, without HarmonyOS project markers.
    const source = 'const value = undefined;\nvalue.name;', crashText = 'Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (sample.ts:2:1)';
    await fs.writeFile(path.join(temp, 'sample.ts'), source);
    const contextPlan = await send('memory-preview', { operation: 'memory.preview', kind: 'memory', revision: 1, files: ['sample.ts'] });
    assert.equal(contextPlan.payload.plan.sourceHashes['sample.ts'], contentHash(source));
    approvalDecision = 'reject';
    assert.equal((await send('memory-rejected', { operation: 'memory.review', plan: contextPlan.payload.plan })).payload.toolResult.error.code, 'APPROVAL_REJECTED');
    approvalDecision = 'approve';
    assert.equal((await send('memory-approved', { operation: 'memory.review', plan: contextPlan.payload.plan })).payload.toolResult.status, 'completed');
    approvalDecision = undefined;
    assert.equal((await send('memory-read', { operation: 'config.read' })).payload.memory.contexts.memory.metadata.version, 2);
    const sourceContext = [{ frameIndex: 0, line: 2,
      snapshot: { file: 'sample.ts', text: source, contentHash: contentHash(source), revision: 'editor-1' } }];
    const associated = await send('crash-associated', { projectRoot: temp, text: crashText,
      expectedImportHash: contentHash(crashText), sourceContext }, 'crash');
    assert.equal(associated.messageType, 'result', JSON.stringify(associated.error));
    assert.equal(associated.result.data.sourceContext[0].linkage, 'user-selected-unverified');
    const changedLog = await send('crash-log-changed', { projectRoot: temp, text: crashText + '\n',
      expectedImportHash: contentHash(crashText), sourceContext }, 'crash');
    assert.equal(changedLog.error.code, 'CRASH_IMPORT_CHANGED');
    await fs.symlink('sample.ts', path.join(temp, 'linked.ts'));
    const linked = await send('crash-linked-source', { projectRoot: temp, text: crashText,
      sourceContext: [{ ...sourceContext[0], snapshot: { ...sourceContext[0].snapshot, file: 'linked.ts' } }] }, 'crash');
    assert.equal(linked.error.code, 'PATH_SYMLINK');
    const changingModel = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      const observed = JSON.parse(payload.messages[1].content), candidate = observed.candidates[0];
      assert.ok(observed.userContext.memory.includes('preserve'), 'Crash resolves saved context in Runtime');
      await fs.writeFile(path.join(temp, 'sample.ts'), source + '\n// changed while model was running');
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        patternId: candidate.pattern.id, confidence: 0.8, evidenceIds: candidate.evidenceIds,
        explanation: '开发协议回归', suggestions: ['重新核对来源']
      }) } }] }));
    });
    await new Promise(resolve => changingModel.listen(0, '127.0.0.1', resolve));
    try {
      const provider = { type: 'local', model: 'fixture', endpoint: `http://127.0.0.1:${changingModel.address().port}/v1` };
      const item = { id: 'crash-fixture', name: 'Crash fixture', provider };
      const modelSettings = (await send('crash-model-save', { operation: 'model.settings.save', expectedRevision: 0,
        models: [item], defaultModelId: item.id })).payload.modelSettings;
      const changedSource = await send('crash-source-changed', { projectRoot: temp, text: crashText, sourceContext,
        provider, modelPolicy: 'required', activeModelId: item.id, configRevision: modelSettings.revision }, 'crash');
      assert.equal(changedSource.error.code, 'CRASH_SOURCE_CHANGED');
      assert.equal(changedSource.result, undefined, 'no exportable completed report from stale source');
    } finally { await new Promise(resolve => changingModel.close(resolve)); }
    let pendingReview, sentReviews = 0;
    const review = createServer(async (request, response) => {
      sentReviews++;
      let body = '';
      for await (const chunk of request) body += chunk;
      const evidence = JSON.parse(JSON.parse(body).messages[1].content);
      assert.ok(!evidence.userContext, 'comparison must not use project memory');
      const candidate = evidence.candidates[0];
      if (pendingReview) {
        pendingReview.started.resolve();
        await pendingReview.release.promise;
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        patternId: candidate.pattern.id, evidenceIds: candidate.evidenceIds,
        ...(!evidence.schemaVersion ? { confidence: 0.8, explanation: '本机复核夹具', suggestions: ['核对复现条件'] } : {}),
      }) } }] }));
    });
    await new Promise(resolve => review.listen(0, '127.0.0.1', resolve));
    try {
      const current = (await send('comparison-config-read', { operation: 'config.read' })).payload.modelSettings;
      const stored = (await send('comparison-config-write', { operation: 'model.settings.save', expectedRevision: current.revision,
        defaultModelId: '', models: [{ id: 'comparison-local', name: 'comparison fixture', provider: { type: 'local',
          endpoint: `http://127.0.0.1:${review.address().port}/v1`, model: 'fixture' } }] })).payload.modelSettings;
      const value = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:7, Name:worker\n#00 pc 0001 libc.so\nRAW_BRIDGE_SENTINEL';
      const hash = contentHash(value), input = `.quallens/imports/${hash}/fault.log`;
      const folder = path.dirname(path.join(temp, input));
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(temp, input), value);
      await fs.writeFile(path.join(folder, 'identity.json'), JSON.stringify({
        schema: 'quallens.crash-import/1', contentHash: hash, name: 'fault.log', size: Buffer.byteLength(value)
      }));
      const query = { ...compare, input, sourceHash: hash, modelId: 'comparison-local', configRevision: stored.revision };
      const approvedQuery = { ...query, operation: 'crash.review' };
      const { modelId: _unused, ...rulesQuery } = approvedQuery;
      const rules = await send('review-rules', rulesQuery);
      assert.equal(rules.payload?.report?.schemaVersion, 'quallens.crash-comparison/2');
      assert.equal(rules.payload.report.review.status, 'not-requested');
      assert.equal(sentReviews, 0);
      const inspectApproval = expected => approval => {
        assert.equal(sentReviews, 0, 'approval must precede transport');
        assert.equal(approval.action.toolId, 'crash.review.send');
        assert.equal(approval.presentation.parameters.origin, `http://127.0.0.1:${review.address().port}`);
        return expected;
      };
      approvalDecision = inspectApproval('reject');
      const denied = await send('review-denied', approvedQuery);
      assert.equal(denied.payload.report.review.status, 'rejected');
      assert.equal(denied.payload.report.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
      approvalDecision = inspectApproval('approve');
      const approved = await send('review-approved', approvedQuery);
      approvalDecision = undefined;
      assert.equal(approved.payload.report.review.status, 'approved');
      assert.equal(approved.payload.report.cases[0].model.status, 'completed');
      assert.equal(sentReviews, 1);
      const result = await send('comparison-valid', query);
      assert.equal(result.messageType, 'result', JSON.stringify(result.error));
      const report = result.payload.report;
      assert.equal(report.cases[0].sourceHash, hash);
      assert.equal(report.cases[0].model.status, 'completed');
      assert.equal(report.cases[0].model.inputHash, report.cases[0].rule.inputHash);
      assert.match(result.payload.markdown, /NATIVE-SIGABRT/);
      assert.doesNotMatch(JSON.stringify(result), /RAW_BRIDGE_SENTINEL/);
      assert.equal((await send('comparison-stale-model', { ...query, configRevision: 0 })).error.code, 'CRASH_COMPARE_STALE');
      pendingReview = { started: Promise.withResolvers(), release: Promise.withResolvers() };
      const execution = send('comparison-cancelled', query);
      await Promise.race([pendingReview.started.promise, execution.then(value => assert.fail(JSON.stringify(value)))]);
      child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId: 'comparison-cancelled', messageType: 'cancel' }) + '\n');
      assert.equal((await execution).messageType, 'cancelled');
      pendingReview.release.resolve();
      await fs.appendFile(path.join(temp, input), 'changed');
      assert.equal((await send('comparison-changed-copy', query)).error.code, 'CRASH_COMPARE_IMPORT');
      assert.ok(!buffered.some(message => message.requestId === 'comparison-cancelled' && message.messageType === 'result'));
    } finally {
      pendingReview?.release.resolve();
      review.closeAllConnections();
      await new Promise(resolve => review.close(resolve));
    }
    const staleMemory = await send('memory-stale', { operation: 'config.read' });
    assert.equal(staleMemory.payload.memory.contexts.memory.status, 'needs-review');
    assert.equal(staleMemory.payload.memory.contexts.memory.injected, false);
    // 趋势只读聚合归档报告；IDE 历史页与 CLI 共用同一投影。
    const trendRoot = await fs.realpath(temp);
    await fs.mkdir(path.join(temp, '.quallens', 'runs'), { recursive: true });
    const archived = (id, findings) => ({ schemaVersion: '1.1', runId: id, taskType: 'scan', producer: 'core@test',
      projectId: contentHash(trendRoot), scope: ['entry/src/main/ets/pages/Index.ets'], inputHash: 'a'.repeat(64),
      environment: { coreVersion: '0.2.2', rulesVersion: '0.9.0', targetApi: 20 }, status: 'completed',
      startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
      findings: findings.map(([ruleId, file]) => ({ id: `${ruleId}:${file}`, ruleId, category: 'structure', severity: 'high',
        confidence: 1, file, range: { start: 0, end: 4 }, message: ruleId, evidence: [], applicableVersions: 'x',
        suggestion: '', fixCapability: 'manual', status: 'open' })), evidence: [], missing: [], errors: [] });
    await fs.writeFile(path.join(temp, '.quallens', 'runs', 'a.json'), JSON.stringify(archived('a', [['R1', 'A.ets'], ['R2', 'B.ets']])));
    await fs.writeFile(path.join(temp, '.quallens', 'runs', 'b.json'), JSON.stringify(archived('b', [['R2', 'B.ets']])));
    await fs.utimes(path.join(temp, '.quallens', 'runs', 'a.json'), 1000, 1000);
    await fs.utimes(path.join(temp, '.quallens', 'runs', 'b.json'), 2000, 2000);
    const trend = await send('quality-trend', { operation: 'quality.trend', limit: 20 });
    assert.equal(trend.messageType, 'result');
    assert.equal(trend.payload.toolResult.data.schemaVersion, 'quallens.trend/1');
    assert.equal(trend.payload.toolResult.data.runs, 2);
    assert.equal(trend.payload.toolResult.data.fixes.fixed, 1);
    if (process.argv.includes('--native')) {
      const native = spawnSync(process.execPath, ['scripts/gradle.mjs', 'validateBridgeConfig'], {
        stdio: 'inherit', timeout: 60000, env: { ...process.env, QUALLENS_VALIDATION_NODE: process.execPath, QUALLENS_VALIDATION_BRIDGE: entry }
      });
      assert.equal(native.status, 0, native.error?.message ?? 'native Bridge2 config roundtrip');
    }
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.stdin.end(); child.kill('SIGTERM'); await exited;
    }
    await fs.rm(userHome, { recursive: true, force: true });
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('real Bridge attaches a device retest without diagnosis or memory model traffic', { timeout: 12000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bridge-retest-'));
  const userHome = `${temp}-home`;
  await fs.mkdir(userHome);
  let requests = 0, child, closed;
  const server = createServer((request, response) => {
    requests++;
    request.resume();
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: '{"shouldRemember":false}' } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const entry = path.join(temp, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm',
      target: 'node22', banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    await fs.writeFile(path.join(temp, 'knowledge.json.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [] })));
    const file = 'entry/src/main/ets/Index.ets';
    await fs.mkdir(path.join(temp, path.dirname(file)), { recursive: true });
    for (const [relative, text] of [[file, 'export const value: number = 1;'],
      ['entry/oh-package.json5', '{}'], ['entry/src/main/module.json5', '{}']])
      await fs.writeFile(path.join(temp, relative), text);
    const text = `Error name: TypeError\nError message: Cannot read property title of undefined\nStacktrace:\n    at build (${file}:1:1)\n`;
    const checks = await Promise.all(['original-trigger', 'normal', 'negative'].map(async role => {
      const pathName = `${role}.txt`;
      await fs.writeFile(path.join(temp, pathName), role);
      return { role, outcome: 'pass', path: pathName, sha256: contentHash(role) };
    }));
    await fs.writeFile(path.join(temp, 'retest.json'), JSON.stringify({
      schema: 'quallens.device-retest/1', faultSha256: contentHash(text), modeId: 'JS-UNDEFINED-READ',
      candidateBuildId: 'sha256:' + 'a'.repeat(64), originalInputSha256: 'b'.repeat(64), replayInputSha256: 'b'.repeat(64),
      window: { start: '2026-11-30T10:00:00Z', end: '2026-11-30T10:00:20Z' }, newFaults: 0, checks
    }));
    const provider = { type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture' };
    const model = { id: 'fixture', name: 'Fixture', provider };
    const settings = await new ModelSettingsStore(userHome).update(temp, 0, [model], model.id);
    child = spawn(process.execPath, [entry], { cwd: temp, stdio: ['pipe', 'pipe', 'pipe'],
      env: { HOME: temp, PATH: '', QUALLENS_HOME: userHome } });
    closed = once(child, 'close');
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function next() {
      const { value, done } = await lines.next();
      assert.ok(!done, 'Bridge exited before sending a terminal response');
      return validateRuntimeMessage(value);
    }
    async function send(requestId, payload) {
      child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId, messageType: 'request', taskType: 'crash', payload,
        identity: { threadId: 'crash-retest', turnId: requestId, generation: 0, inputHash: contentHash(JSON.stringify(payload)) } }) + '\n');
      for (;;) {
        const message = await next();
        if (message.requestId === requestId && ['result', 'error'].includes(message.messageType)) return message;
      }
    }
    assert.equal((await next()).messageType, 'hello');
    const payload = { projectRoot: temp, text, provider, activeModelId: model.id, configRevision: settings.revision, modelPolicy: 'required' };
    const normal = await send('normal-crash', payload);
    assert.equal(normal.messageType, 'result');
    assert.ok(requests > 0, 'the local model control must observe real traffic');
    const before = requests;
    const result = await send('device-retest', { ...payload, deviceRetest: 'retest.json' });
    assert.equal(result.messageType, 'result');
    assert.equal(result.result.data.deviceRetest?.status, 'attached');
    assert.equal(result.result.data.repairPlan.verificationStages.staticRescan, 'not-run');
    assert.equal(requests, before, 'attaching device evidence must not call the model, including memory extraction');
    assert.equal(result.result.environment.modelPolicy, 'none');
    const rejected = await send('bad-device-retest', { ...payload, deviceRetest: 'missing.json' });
    assert.equal(rejected.result?.data.deviceRetest?.status, 'rejected');
    const offline = await send('no-model', { ...payload, modelPolicy: 'none' });
    assert.equal(offline.result?.environment.modelPolicy, 'none');
    assert.equal(requests, before, 'invalid evidence and explicit offline requests must also remain local');
  } finally {
    if (child) {
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await closed;
    }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(userHome, { recursive: true, force: true });
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('real Bridge steers an active Agent and emits an ordered stream for IDE and CLI consumers', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-steer-'));
  const userHome = `${temp}-home`;
  await fs.mkdir(userHome);
  const received = [];
  let firstResponse, notifyModel, child;
  const modelRequested = new Promise(resolve => { notifyModel = resolve; });
  const final = text => JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content:
    JSON.stringify({ type: 'final', text, tool: '', arguments: {}, citations: [] }) } }] });
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    received.push(JSON.parse(Buffer.concat(parts).toString()));
    response.setHeader('content-type', 'application/json');
    if (received.length === 1) { firstResponse = response; notifyModel(); }
    else response.end(final('已处理补充'));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const deadline = setTimeout(() => { child?.kill('SIGTERM'); firstResponse?.end(); }, 10000);
  try {
    const entry = path.join(temp, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm',
      target: 'node22', banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    await fs.writeFile(path.join(temp, 'knowledge.json.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [] })));
    // This is a steering protocol test; personal SDK/managed-tool probes can consume its entire deadline.
    // Live tool discovery is covered by the toolchain and displayed-host checks.
    const provider = { type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture' };
    const model = { id: 'fixture', name: 'Fixture', provider };
    const settings = await new ModelSettingsStore(userHome).update(temp, 0, [model], model.id);
    child = spawn(process.execPath, [entry], { cwd: temp, stdio: ['pipe', 'pipe', 'pipe'],
      env: { HOME: temp, PATH: '', LANG: 'en_US.UTF-8', DEVECO_CLI_STUDIO_PATH: '', DEVECO_CLI_CLT_PATH: '',
        QUALLENS_HOME: userHome, QUALLENS_MEMORY_EXTRACTION: 'off' } });
    child.stderr.resume();
    const events = [], waiters = [];
    let buffer = '';
    const until = predicate => new Promise((resolve, reject) => {
      const found = events.find(predicate);
      if (found) resolve(found); else waiters.push({ predicate, resolve, reject });
    });
    child.once('exit', () => waiters.forEach(w => w.reject(Error('Bridge exited before expected message'))));
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const event = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        events.push(event);
        for (const waiter of [...waiters]) if (waiter.predicate(event)) {
          waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(event);
        }
      }
    });
    await until(e => e.messageType === 'hello');
    const identity = { threadId: 'thread', turnId: 'turn', generation: 4, inputHash: contentHash('bridge-agent') };
    const send = value => child.stdin.write(JSON.stringify({ schemaVersion: '2.1', requestId: 'agent', identity, ...value }) + '\n');
    send({ messageType: 'request', taskType: 'agent', payload: { projectRoot: temp,
      prompt: '分析需求', provider, activeModelId: model.id, configRevision: settings.revision } });
    const terminal = until(e => e.requestId === 'agent' && ['result', 'error'].includes(e.messageType));
    await Promise.race([modelRequested, terminal.then(e => { throw Error(JSON.stringify(e)); })]);
    send({ messageType: 'steer', identity: { ...identity, generation: 99 }, payload: { text: 'forged-input' } });
    const rejected = await until(e => e.payload?.agentEvent?.phase === 'input-rejected');
    assert.match(rejected.payload.agentEvent.text, /INPUT_IDENTITY/);
    send({ messageType: 'steer', payload: { text: '补充：列出缺失证据' } });
    const acknowledgement = await until(e => e.requestId === 'agent' &&
      (e.payload?.agentEvent?.phase === 'input-queued' || e.messageType === 'error'));
    assert.equal(acknowledgement.messageType, 'event', JSON.stringify(acknowledgement));
    firstResponse.end(final('过早回答'));
    const result = await terminal;
    assert.equal(result.messageType, 'result', JSON.stringify(result));
    assert.equal(result.result.status, 'completed');
    assert.equal(result.result.data.answer, '已处理补充');
    assert.equal(received.length, 2);
    assert.match(received[1].messages.at(-1).content, /缺失证据/);
    assert.doesNotMatch(JSON.stringify(received[1]), /forged-input/);
    const cursor = new EventCursor('agent', identity);
    for (const event of events.filter(e => e.messageType === 'event')) {
      validateRuntimeMessage(JSON.stringify(event)); assert.equal(cursor.accept(event), true);
    }
    assert.equal(cursor.status, 'completed');
    const saved = await fs.readFile(path.join(temp, '.quallens/agent/threads/thread/events.jsonl'), 'utf8');
    assert.match(saved, /turn-start/);
    assert.match(saved, /turn-end/);
  } finally {
    clearTimeout(deadline);
    if (child && child.exitCode === null) {
      const exit = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM'); await exit;
    }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(userHome, { recursive: true, force: true });
    await fs.rm(temp, { recursive: true, force: true });
  }
});
