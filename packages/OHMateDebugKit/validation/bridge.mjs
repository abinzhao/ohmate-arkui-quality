import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { contentHash, validateRuntimeMessage, EventCursor } from '../../contracts/src/index.ts';
import { buildBuiltinSkills } from '../../agent-integrations/src/skills.mjs';
const { build } = createRequire(path.resolve('package.json'))('esbuild');

test('real stdio Bridge2 shares config revisions and rejects forged operations', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-bridge-'));
  let child;
  try {
    const entry = path.join(temp, 'bridge.mjs');
    await build({ entryPoints: ['packages/core-bridge/src/main.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm',
      target: 'node22', banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
    const sourceText = '# Workbench\nArkTS knowledge fixture.';
    await fs.writeFile(path.join(temp, 'knowledge.json.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [
      { paths: ['development.md'], hash: contentHash(sourceText), kind: 'markdown', text: sourceText }
    ] })));
    await fs.writeFile(path.join(temp, 'skills.json'), JSON.stringify(await buildBuiltinSkills('packages/agent-integrations/resources/skills', '0.1.0')));
    child = spawn(process.execPath, [entry], { cwd: temp, stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map(), buffered = [];
    let buffer = '', approvalDecision;
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        if (message.payload?.agentEvent?.phase === 'approval-request' && approvalDecision) child.stdin.write(JSON.stringify({
          schemaVersion: '2.1', requestId: message.requestId, identity: message.identity, messageType: 'approve',
          payload: { ticketId: message.payload.agentEvent.approval.id, decision: approvalDecision }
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
    const skillList = await send('skill-list', { operation: 'skills.list' });
    assert.equal(skillList.payload.skills.length, 7);
    const skill = await send('skill-read', { operation: 'skills.read', key: skillList.payload.skills[0].key });
    assert.ok(skill.payload.skill.text.startsWith('---'));
    const catalog = await send('knowledge-catalog', { operation: 'knowledge.catalog' });
    assert.equal(catalog.payload.total, 1);
    const document = catalog.payload.items[0];
    const original = await send('knowledge-read', { operation: 'knowledge.read', id: document.id, sourceHash: document.sourceHash });
    assert.equal(original.payload.text, sourceText);
    const fakeHash = await send('knowledge-stale', { operation: 'knowledge.read', id: document.id, sourceHash: contentHash('wrong') });
    assert.equal(fakeHash.error.code, 'KNOWLEDGE_STALE');
    const extensions = await send('extensions-list', { operation: 'extensions.list' });
    assert.deepEqual(extensions.payload.extensions, []);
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
    const enableMcp = await send('extensions-preview', { operation: 'extensions.preview', action: 'enable', kind: 'mcp', id: 'deveco' });
    assert.equal(enableMcp.payload.plan.config.enabledMcpServers[0], 'deveco');
    assert.equal((await send('before-enable', { operation: 'config.read' })).payload.config.revision, 0);
    approvalDecision = 'reject';
    const rejectedMcp = await send('extensions-rejected', { operation: 'extensions.apply', plan: enableMcp.payload.plan });
    assert.equal(rejectedMcp.payload.toolResult.error.code, 'APPROVAL_REJECTED');
    assert.equal((await send('after-reject', { operation: 'config.read' })).payload.config.revision, 0);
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
    assert.equal(JSON.parse(await fs.readFile(path.join(temp, '.ohmate/agent/config.json'))).memory.text, 'preserve');
    const escaped = await send('wrong-project', { projectRoot: path.resolve('packages/OHMateDebugKit'), prompt: 'outside' }, 'agent');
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
      assert.equal(observed.userContext.memory, 'preserve', 'Crash resolves saved context in Runtime');
      await fs.writeFile(path.join(temp, 'sample.ts'), source + '\n// changed while model was running');
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        patternId: candidate.pattern.id, confidence: 0.8, evidenceIds: candidate.evidenceIds,
        explanation: '开发协议回归', suggestions: ['重新核对来源']
      }) } }] }));
    });
    await new Promise(resolve => changingModel.listen(0, '127.0.0.1', resolve));
    try {
      const changedSource = await send('crash-source-changed', { projectRoot: temp, text: crashText, sourceContext,
        provider: { type: 'local', model: 'fixture', endpoint: `http://127.0.0.1:${changingModel.address().port}/v1` } }, 'crash');
      assert.equal(changedSource.error.code, 'CRASH_SOURCE_CHANGED');
      assert.equal(changedSource.result, undefined, 'no exportable completed report from stale source');
    } finally { await new Promise(resolve => changingModel.close(resolve)); }
    const staleMemory = await send('memory-stale', { operation: 'config.read' });
    assert.equal(staleMemory.payload.memory.contexts.memory.status, 'needs-review');
    assert.equal(staleMemory.payload.memory.contexts.memory.injected, false);
    if (process.argv.includes('--native')) {
      const native = spawnSync(process.execPath, ['scripts/gradle.mjs', 'validateBridgeConfig'], {
        stdio: 'inherit', timeout: 60000, env: { ...process.env, OHMATE_VALIDATION_NODE: process.execPath, OHMATE_VALIDATION_BRIDGE: entry }
      });
      assert.equal(native.status, 0, native.error?.message ?? 'native Bridge2 config roundtrip');
    }
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.stdin.end(); child.kill('SIGTERM'); await exited;
    }
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('real Bridge steers an active Agent and emits an ordered stream for IDE and CLI consumers', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-steer-'));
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
    await fs.writeFile(path.join(temp, 'skills.json'), JSON.stringify(await buildBuiltinSkills('packages/agent-integrations/resources/skills', '0.1.0')));
    // This is a steering protocol test; personal SDK/managed-tool probes can consume its entire deadline.
    // Live tool discovery is covered by the toolchain and displayed-host checks.
    child = spawn(process.execPath, [entry], { cwd: temp, stdio: ['pipe', 'pipe', 'pipe'],
      env: { HOME: temp, PATH: '', LANG: 'en_US.UTF-8', DEVECO_CLI_STUDIO_PATH: '', DEVECO_CLI_CLT_PATH: '' } });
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
      prompt: '分析需求', provider: { type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture' },
      configRevision: 4 } });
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
    const saved = await fs.readFile(path.join(temp, '.ohmate/agent/threads/thread/events.jsonl'), 'utf8');
    assert.match(saved, /turn-start/);
    assert.match(saved, /turn-end/);
  } finally {
    clearTimeout(deadline);
    if (child && child.exitCode === null) {
      const exit = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM'); await exit;
    }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  }
});
