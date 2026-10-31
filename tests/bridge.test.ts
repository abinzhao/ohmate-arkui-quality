import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import http from 'node:http';
import { contentHash, validateMessage, type BridgeMessage } from '../packages/contracts/src/index.js';

function start() {
  const child = spawn(process.execPath, ['build/node/bridge.mjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const messages: BridgeMessage[] = [];
  const waiters: { predicate: (m: BridgeMessage) => boolean; resolve: (m: BridgeMessage) => void }[] = [];
  readline.createInterface({ input: child.stdout }).on('line', line => {
    const m = validateMessage(line);
    messages.push(m);
    for (const w of [...waiters]) if (w.predicate(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  return { child, messages,
    send: (m: object) => child.stdin.write(JSON.stringify({ schemaVersion: '1.0', ...m }) + '\n'),
    wait: (predicate: (m: BridgeMessage) => boolean, timeout = 6000) => {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<BridgeMessage>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Bridge 未返回预期消息')), timeout);
        waiters.push({ predicate, resolve: m => { clearTimeout(timer); resolve(m); } });
      });
    } };
}
test('真实stdio握手、扫描与EOF退出', { timeout: 10000 }, async () => {
  const b = start();
  try {
    assert.equal((await b.wait(m => m.messageType === 'hello')).payload?.coreVersion, '0.1.0');
    const text = `@ComponentV2\nstruct A {\n build() {\n Text('x').width(10).width(10)\n }\n}`;
    b.send({ requestId: 'scan1', messageType: 'request', taskType: 'scan',
      payload: { projectRoot: process.cwd(), files: [{ file: 'a.ets', text, revision: '1', contentHash: contentHash(text) }] } });
    const result = await b.wait(m => m.requestId === 'scan1' && m.messageType === 'result');
    assert.equal(result.result?.findings[0].fixCapability, 'safe-local');
    b.child.stdin.end();
    await new Promise<void>(resolve => b.child.on('exit', () => resolve()));
  } finally { b.child.kill(); }
});
test('取消终止worker，确认后无迟到结果；协议错误明确失败', { timeout: 10000 }, async () => {
  const b = start();
  try {
    await b.wait(m => m.messageType === 'hello');
    const text = `@ComponentV2\nstruct A { build() { Text('x') } }`;
    b.send({ requestId: 'cancel1', messageType: 'request', taskType: 'scan',
      payload: { projectRoot: process.cwd(), scanScope: 'project', files: Array.from({ length: 300 }, (_, i) => ({ file: `${i}.ets`, text, revision: '1', contentHash: contentHash(text) })) } });
    b.send({ requestId: 'cancel1', messageType: 'cancel' });
    assert.equal((await b.wait(m => m.requestId === 'cancel1' && m.messageType === 'cancelled')).messageType, 'cancelled');
    b.send({ requestId: 'invalid', messageType: 'request', taskType: 'scan', payload: { projectRoot: process.cwd(), files: [{ file: 'bad.ets', text, revision: '1', contentHash: 'bad' }] } });
    assert.equal((await b.wait(m => m.requestId === 'invalid' && m.messageType === 'error')).error?.code, 'TASK_FAILED');
    assert.equal(b.messages.some(m => m.requestId === 'cancel1' && m.messageType === 'result'), false);
  } finally { b.child.kill(); }
});
test('真实 Bridge 显式工程质量、非源码身份与双语字段可消费，不输出配置原文', { timeout: 10000 }, async () => {
  const b = start();
  try {
    await b.wait(m => m.messageType === 'hello');
    const text = '@ComponentV2\nstruct Sample { build() { Text("x") } }';
    const resource = '{"color":[{"name":"quality_only_color","value":"#fafafa"}]}';
    const config = '{dependencies:{},description:"QUALITY_RAW_SHOULD_NOT_ESCAPE"}';
    b.send({ requestId: 'project-quality', messageType: 'request', taskType: 'scan', payload: {
      projectRoot: process.cwd() + '/tests/fixtures/OHMateIdeFixture', scanScope: 'project',
      files: [{ file: 'entry/src/main/ets/pages/Index.ets', text, revision: '1', contentHash: contentHash(text) }],
      qualityFiles: [
        { file: 'entry/src/main/resources/base/element/color.json', text: resource, revision: 'unsaved:7', contentHash: contentHash(resource) },
        { file: 'oh-package.json5', text: config, revision: 'unsaved:8', contentHash: contentHash(config) }
      ]
    } });
    const result = await b.wait(m => m.requestId === 'project-quality' && ['result', 'error'].includes(m.messageType));
    assert.equal(result.messageType, 'result');
    const run = result.result!;
    const data = run.data as any;
    assert.ok(data, 'Bridge 必须返回质量维度数据');
    assert.equal(data.qualitySchemaVersion, '1.0');
    assert.equal(data.scanScope, 'project');
    const file = data.qualityInputs.files.find((file: any) => file.file.endsWith('/color.json'));
    assert.equal(file.contentHash, contentHash(resource));
    assert.equal(file.revision, 'unsaved:7');
    assert.ok(run.scope.includes(file.file));
    const finding = run.findings.find(f => f.ruleId === 'RESOURCE-DARK-MISSING' && f.message.includes('quality_only_color'));
    assert.ok(finding?.messageEn && finding.suggestionEn);
    assert.equal(finding.file, file.file);
    assert.equal(finding.range.end, resource.length);
    assert.ok(!JSON.stringify(run).includes('QUALITY_RAW_SHOULD_NOT_ESCAPE'));
  } finally { b.child.kill(); }
});
test('工程上下文和文档通过相同真实stdio协议返回统一结果', { timeout: 10000 }, async () => {
  const b = start();
  try {
    await b.wait(m => m.messageType === 'hello');
    b.send({ requestId: 'context', messageType: 'request', taskType: 'context',
      payload: { projectRoot: process.cwd() + '/tests/fixtures/OHMateIdeFixture' } });
    const context = await b.wait(m => m.requestId === 'context' && ['result', 'error'].includes(m.messageType));
    assert.equal(context.result?.status, 'completed');
    assert.equal((context.result?.data as any).products[0].targetApi, 26);
    const text = 'export function sum(a: number, b: number): number { return a+b; }';
    b.send({ requestId: 'docs', messageType: 'request', taskType: 'docs',
      payload: { projectRoot: process.cwd() + '/tests/fixtures/OHMateIdeFixture', files: [{ file: 'entry/src/main/ets/utils/math.ets', text, revision: '1', contentHash: contentHash(text) }] } });
    const result = await b.wait(m => m.requestId === 'docs' && ['result', 'error'].includes(m.messageType));
    assert.equal(result.result?.status, 'completed');
    assert.match((result.result?.data as any).examples[0].text, /Subject\(1, 1\)/);
  } finally { b.child.kill(); }
});
test('Crash真实Bridge任务保留拒答与脱敏事实，不要求有模型', { timeout: 10000 }, async () => {
  const b = start();
  try {
    await b.wait(m => m.messageType === 'hello');
    b.send({ requestId: 'crash', messageType: 'request', taskType: 'crash', payload: {
      projectRoot: process.cwd(), text: 'Reason:TypeError\nError message:Cannot read property title of undefined\nStacktrace:\n at handler (entry/src/main/ets/pages/Index.ets:12:4)\ntoken=fixture-secret'
    } });
    const result = await b.wait(m => m.requestId === 'crash' && ['result', 'error'].includes(m.messageType));
    assert.equal(result.result?.status, 'incomplete');
    assert.equal((result.result?.data as any).top1.pattern.id, 'JS-UNDEFINED-READ');
    assert.equal((result.result?.data as any).ai.status, 'not-configured');
    assert.ok(!JSON.stringify(result).includes('fixture-secret'));
  } finally { b.child.kill(); }
});
test('设备schema1问题包经真实Bridge导入，保留会话轨迹、附件身份和缺失项', { timeout: 10000 }, async () => {
  const b = start();
  try {
    await b.wait(m => m.messageType === 'hello');
    b.send({ requestId: 'issue', messageType: 'request', taskType: 'crash', payload: {
      projectRoot: process.cwd(),
      importPath: process.cwd() + '/docs/acceptance/IDE-expansion-20261030/runtime-device/crash-issue.zip'
    } });
    const result = await b.wait(m => m.requestId === 'issue' && ['result', 'error'].includes(m.messageType));
    assert.equal(result.messageType, 'result');
    const data = result.result?.data as any;
    assert.equal(data.facts.message, 'OHMATE_DEMO_EXPECTED_JS_CRASH');
    assert.equal(data.facts.sessionId, data.issue.session);
    assert.ok(data.facts.timeline.some((event: any) => event.event.includes('即将触发')));
    assert.ok(data.issue.attachments.some((file: any) => file.name === 'crashes.json'));
    assert.ok(result.result?.missing.some(item => item.includes('历史Crash仅包含')));
    assert.equal(data.ai.status, 'refused', '受控Error不应虚构知识根因');
  } finally { b.child.kill(); }
});
test('真实Agent stdio保留多轮事件直至终态，重复对话隔离及取消后不发布结果', { timeout: 30000 }, async () => {
  let turn = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      if (++turn > 2) return;
      const decision = turn === 1
        ? { type: 'tool', text: '读取工程上下文', tool: 'project.context', arguments: {}, citations: [] }
        : { type: 'final', text: '当前目标为 API 26。', tool: '', arguments: {}, citations: ['tool-1'] };
      if (turn === 2) assert.match(body, /targetApi/);
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decision) } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const b = start();
  const request = (id: string) => b.send({ requestId: id, messageType: 'request', taskType: 'agent', payload: {
    projectRoot: process.cwd() + '/tests/fixtures/OHMateIdeFixture', prompt: '检查当前目标 API',
    provider: { type: 'local', endpoint: `http://127.0.0.1:${port}`, model: 'protocol-fixture' }
  } });
  try {
    await b.wait(m => m.messageType === 'hello');
    request('agent1');
    const result = await b.wait(m => m.requestId === 'agent1' && ['result', 'error'].includes(m.messageType), 15000);
    assert.equal(result.messageType, 'result');
    assert.equal(result.result?.status, 'completed');
    assert.equal(result.result?.evidence.length, 1);
    assert.ok(b.messages.filter(m => m.requestId === 'agent1' && m.payload?.agentEvent).length >= 4);
    request('agent-cancel');
    await b.wait(m => m.requestId === 'agent-cancel' && m.payload?.agentEvent !== undefined, 15000);
    request('agent-busy');
    assert.equal((await b.wait(m => m.requestId === 'agent-busy' && m.messageType === 'error')).error?.code, 'AGENT_BUSY');
    b.send({ requestId: 'agent-cancel', messageType: 'cancel' });
    await b.wait(m => m.requestId === 'agent-cancel' && m.messageType === 'cancelled');
    b.child.stdin.end();
    await new Promise(resolve => b.child.once('exit', resolve));
    assert.equal(b.messages.some(m => m.requestId === 'agent-cancel' && m.messageType === 'result'), false);
  } finally { b.child.kill(); server.closeAllConnections(); server.close(); }
});
