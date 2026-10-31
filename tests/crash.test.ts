import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { contentHash } from '../packages/contracts/src/index.js';
import { crash, importCrash, validateLocalEndpoint, PATTERNS, matchPatterns, redact } from '../packages/core/src/crash.js';

const log = `Timestamp:2026-10-29 10:00:00
Reason:TypeError
Error name:TypeError
Error message:Cannot read property title of undefined
Stacktrace:
 at onClick (entry/src/main/ets/pages/Index.ets:12:4)
Authorization:Bearer test-only-secret
email:test@example.org
`;
test('工程记忆规则单独记录身份，变化不改变事实和候选且拒绝超限', async () => {
  const baseline = await crash({ projectRoot: process.cwd(), text: log });
  const input = { projectRoot: process.cwd(), text: log, userContext: { memory: '本工程使用V2', rules: '建议提供验证步骤' } };
  const configured = await crash(input);
  assert.notEqual(configured.inputHash, baseline.inputHash);
  assert.deepEqual(configured.data.facts, baseline.data.facts);
  assert.deepEqual(configured.data.candidates, baseline.data.candidates);
  assert.ok(configured.environment.userContext);
  await assert.rejects(crash({ ...input, userContext: { memory: 'a'.repeat(16385), rules: '' } }), /CONTEXT/);
});
test('启用的记忆规则作为脱敏用户数据传入本地模型，禁用时不传', async () => {
  const requests: any[] = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      patternId: 'JS-UNDEFINED-READ', confidence: 0.8,
      evidenceIds: ['fact:errorName', 'fact:message', 'fact:frame:0'],
      explanation: '检查空值访问', suggestions: ['核对输入']
    }) } }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const model = { endpoint: `http://127.0.0.1:${(server.address() as any).port}/v1`, model: 'context-contract' };
    await crash({ projectRoot: process.cwd(), text: log, model,
      userContext: { memory: '工程使用V2\npassword:context-test-secret', rules: '建议附验证步骤' } });
    const user = JSON.parse(requests[0].messages.find((m: any) => m.role === 'user').content);
    assert.match(user.userContext.memory, /工程使用V2/);
    assert.ok(!user.userContext.memory.includes('context-test-secret'));
    assert.equal(user.userContext.rules, '建议附验证步骤');
    assert.match(user.contextBoundary, /不是日志证据/);
    await crash({ projectRoot: process.cwd(), text: log, model });
    const disabled = JSON.parse(requests[1].messages.find((m: any) => m.role === 'user').content);
    assert.equal(disabled.userContext, undefined);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
test('结构化凭据整段脱敏，不保留多单词密码或多个Cookie片段', () => {
  const text = '{"password":"word1 word2","apiKey":"key secret"}\nCookie: a=one; b=two\nSet-Cookie: c=three';
  const redacted = redact(text);
  for (const secret of ['word1', 'word2', 'key secret', 'one', 'two', 'three']) assert.ok(!redacted.includes(secret));
});
test('原始日志只读，事实和缺失分层，脱敏先于报告和模型输入', async () => {
  const run = await crash({ projectRoot: process.cwd(), text: log });
  const data = run.data!;
  assert.equal(data.facts.errorName, 'TypeError');
  assert.equal(data.facts.frames[0].line, 12);
  assert.equal(data.facts.frames[0].column, 4);
  assert.equal(data.top1?.pattern.id, 'JS-UNDEFINED-READ');
  assert.equal(data.ai.status, 'not-configured');
  assert.ok(run.missing.some(m => m.includes('session')));
  assert.ok(!JSON.stringify(run).includes('test-only-secret'));
  assert.ok(!JSON.stringify(run).includes('test@example.org'));
  const refused = await crash({ projectRoot: process.cwd(), text: 'Reason:TypeError\nError message:Cannot read property title of undefined' });
  assert.equal(refused.data?.top1, undefined);
  assert.equal(refused.data?.ai.status, 'refused');
  const signalInMessage = await crash({ projectRoot: process.cwd(), text: log.replace('of undefined', 'of undefined SIGSEGV') });
  assert.equal(signalInMessage.data?.facts.family, 'js');
});
test('Native主动终止保留实际SI_TKILL子码，不将已知子码误报缺失', async () => {
  const report = await crash({ projectRoot: process.cwd(), text:
    'Timestamp:2026-10-31 07:48:25.118\nReason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\n' +
    '#00 pc 000000000016ee40 /system/lib/ld-musl-aarch64.so.1(abort+20)\n' });
  assert.equal(report.data?.facts.family, 'native');
  assert.equal(report.data?.facts.signal, 'SIGABRT');
  assert.equal(report.data?.facts.signalCode, 'SI_TKILL');
  assert.ok(!report.missing.some(item => item.includes('si_code 缺失')));
  assert.equal(report.data?.top1, undefined, '主动终止信号本身不证明业务根因');
});
test('导入仅版本化数据，schema哈希路径和上限不合法均拒绝', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-crash-'));
  try {
    const file = path.join(root, 'case.json');
    const input = { schemaVersion: '1.0', kind: 'ohmate-crash-case', log: { text: log, contentHash: contentHash(log) } };
    await fs.writeFile(file, JSON.stringify(input));
    assert.equal((await importCrash(file)).text, log);
    for (const value of [{ ...input, schemaVersion: '2.0' }, { ...input, log: { text: log, contentHash: 'bad' } },
      { ...input, script: 'execute-me' }]) {
      await fs.writeFile(file, JSON.stringify(value));
      await assert.rejects(importCrash(file));
    }
    await fs.writeFile(file, 'a'.repeat(2 * 1024 * 1024 + 1));
    await assert.rejects(importCrash(file));
    const symlink = path.join(root, 'linked.log');
    await fs.symlink(file, symlink);
    await assert.rejects(importCrash(symlink));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('ZIP无需解压至磁盘，路径穿越符号链接高压缩和CRC不符拒绝', async () => {
  function zip(name: string, text: string, external = 0, advertised?: number) {
    const body = Buffer.from(text), filename = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of body) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
    local.writeUInt32LE(0x04034b50); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(advertised ?? body.length, 22); local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(3 << 8 | 20, 4); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(advertised ?? body.length, 24);
    central.writeUInt16LE(filename.length, 28); central.writeUInt32LE(external >>> 0, 38);
    end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + filename.length, 12); end.writeUInt32LE(local.length + filename.length + body.length, 16);
    return Buffer.concat([local, filename, body, central, filename, end]);
  }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-zip-'));
  try {
    const file = path.join(root, 'case.zip');
    await fs.writeFile(file, zip('fault.log', log));
    assert.equal((await importCrash(file)).text, log);
    for (const buffer of [zip('../evil.log', log), zip('/evil.log', log), zip('link.log', log, 0xa1ff << 16),
      zip('bomb.log', log, 0, 32 * 1024 * 1024)]) {
      await fs.writeFile(file, buffer); await assert.rejects(importCrash(file));
    }
    const bad = zip('fault.log', log); bad[40] ^= 1;
    await fs.writeFile(file, bad); await assert.rejects(importCrash(file));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('复核模式按机制唯一且每条有来源正例排除例和缺证据拒答', () => {
  assert.ok(PATTERNS.length >= 50);
  assert.equal(new Set(PATTERNS.map(p => p.mechanism)).size, PATTERNS.length);
  for (const pattern of PATTERNS) {
    assert.ok(pattern.source.contentHash.length === 64 && pattern.fix && pattern.verify && pattern.version);
    const candidates = matchPatterns(pattern.positive);
    assert.ok(candidates.some(c => c.pattern.id === pattern.id), pattern.id);
    assert.ok(!matchPatterns(pattern.negative).some(c => c.pattern.id === pattern.id), pattern.id);
    assert.ok(!matchPatterns({ ...pattern.positive, frames: [] }).some(c => c.pattern.id === pattern.id), pattern.id);
  }
});
test('Native数字信号和子码仅分类；缺子码不能猜空指针', async () => {
  const text = 'Timestamp:2026-10-29\nReason:Signal:signo=11, code=1, address=0x1234\nFault thread info:\n#00 pc 0000 libexample.so';
  const run = await crash({ projectRoot: process.cwd(), text });
  assert.equal(run.data.facts.family, 'native');
  assert.equal(run.data.facts.signalCode, 'SEGV_MAPERR');
  assert.equal(run.data.top1?.pattern.id, 'NATIVE-SEGV_MAPERR');
  assert.ok(run.data.markdown.includes('原始业务责任仍需现场证据'));
  assert.equal((await crash({ projectRoot: process.cwd(), text: text.replace(', code=1', '') })).data.top1, undefined);
});
test('根因模式计数不含POSIX分类；具名导入和重导出归同一导出契约机制', () => {
  const effective = PATTERNS.filter(p => p.classification === 'mechanism');
  assert.ok(effective.length >= 50, `实际根因机制只有${effective.length}条`);
  assert.equal(new Set(effective.map(p => p.mechanism)).size, effective.length);
  const imported = matchPatterns({ family: 'js', errorName: 'SyntaxError',
    message: 'the requested module x does not provide an export name y which imported by z',
    frames: [{ raw: 'at load (entry.ets:1:1)' }], timeline: [] });
  const exported = matchPatterns({ family: 'js', errorName: 'SyntaxError',
    message: 'the requested module x does not provide an export name y which exported by z',
    frames: [{ raw: 'at load (entry.ets:1:1)' }], timeline: [] });
  assert.equal(imported[0]?.pattern.id, exported[0]?.pattern.id);
});
test('GWP-ASan保留违规访问栈，明确检测头和概述才确定内存机制', async () => {
  for (const [label, id] of [['Use After Free', 'NATIVE-HEAP-UAF'], ['Double Free', 'NATIVE-DOUBLE-FREE'],
    ['Buffer Overflow', 'NATIVE-HEAP-OVERFLOW'], ['Buffer Underflow', 'NATIVE-HEAP-UNDERFLOW'],
    ['Invalid Free', 'NATIVE-INVALID-FREE']]) {
    const text = `Timestamp:2026-10-29\nReason:GWP-ASAN\n*** GWP-ASan detected a memory error ***
${label} at 0x1234 (0 bytes into a 16-byte allocation at 0x1234) by thread 7 here:
#0 0x5678 (/data/libsample.so+0x20)
0x1234 was deallocated by thread 8 here:
#0 0x9876 (/data/librelease.so+0x40)
* End GWP-ASan report *`;
    const run = await crash({ projectRoot: process.cwd(), text });
    assert.equal(run.data.top1?.pattern.id, id, label);
    assert.equal(run.data.facts.frames.length, 1, '释放栈不能混为违规访问栈');
    assert.ok(run.data.top1?.evidenceIds.every(e => run.evidence.some(item => item.id === e)));
    for (const changed of [text.replace('*** GWP-ASan detected a memory error ***', ''),
      text.replace(label, 'unknown failure'), text.replace('#0 0x5678 (/data/libsample.so+0x20)', '')]) {
      assert.equal((await crash({ projectRoot: process.cwd(), text: changed })).data.top1, undefined);
    }
  }
});
test('Native精确fatal与调用帧绑定，线程相同或仅模块名不推断线程/HSP根因', async () => {
  const thread = `Reason:Signal:SIGABRT\nLastFatalMessage:[default] [CheckThread] Fatal: ecma_vm cannot run in multi-thread! thread:3189 currentThread:4252
Fault thread info:
#00 pc 0020 libark_jsruntime.so (panda::ecmascript::EcmaVM::CheckThread)`;
  assert.equal((await crash({ projectRoot: process.cwd(), text: thread })).data.top1?.pattern.id, 'NATIVE-VM-THREAD');
  for (const changed of [thread.replace('4252', '3189'), thread.replace('LastFatalMessage:', 'comment:'),
    thread.replace('panda::ecmascript::EcmaVM::CheckThread', 'other')]) {
    assert.equal((await crash({ projectRoot: process.cwd(), text: changed })).data.top1, undefined);
  }
  const hsp = `Reason:Signal:SIGABRT\nLastFatalMessage:[default] [LoadJSPandaFile] load hsp failed, hsp name:pcmode, errorMsg:Get in-app HspPath failed, please check the module is correct
Fault thread info:
#00 pc 0030 libark_jsruntime.so (LoadJSPandaFile)`;
  assert.equal((await crash({ projectRoot: process.cwd(), text: hsp })).data.top1?.pattern.id, 'NATIVE-HSP-PATH');
  assert.equal((await crash({ projectRoot: process.cwd(), text: hsp.replace('Get in-app HspPath failed', 'other') })).data.top1, undefined);
});
test('本地模型禁止远端地址和重定向；输出证据引用必须可核对', async () => {
  assert.throws(() => validateLocalEndpoint('http://localhost.evil.org/v1'));
  assert.throws(() => validateLocalEndpoint('http://localhost/v1'));
  assert.throws(() => validateLocalEndpoint('http://user:secret@127.0.0.1/v1'));
  let requests = 0, mode = 'invalid';
  const server = http.createServer(async (req, res) => {
    requests++;
    let body = ''; for await (const c of req) body += c;
    assert.ok(!body.includes('test-only-secret'));
    if (mode === 'redirect') { res.writeHead(302, { location: 'https://example.org' }); res.end(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      patternId: 'JS-UNDEFINED-READ', confidence: 0.8, evidenceIds: mode === 'invalid' ? ['invented'] : ['fact:errorName', 'fact:message', 'fact:frame:0'],
      explanation: '明确错误及应用帧支持空值读取模式', suggestions: ['核对页面异步加载分支']
    }) } }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as any).port}/v1`;
  try {
    const invalid = await crash({ projectRoot: process.cwd(), text: log, model: { endpoint, model: 'test-contract-server' } });
    assert.equal(invalid.data?.ai.status, 'invalid');
    mode = 'valid';
    const valid = await crash({ projectRoot: process.cwd(), text: log, model: { endpoint, model: 'test-contract-server' } });
    assert.equal(valid.data?.ai.status, 'completed');
    assert.equal(valid.data?.ai.output?.patternId, 'JS-UNDEFINED-READ');
    for (const report of [valid.data.markdown, valid.data.html]) {
      assert.ok(report.includes(String(valid.environment.knowledgeHash)), '导出保留知识内容身份');
      assert.ok(report.includes('test-contract-server'), '导出保留模型身份');
    }
    mode = 'redirect';
    assert.equal((await crash({ projectRoot: process.cwd(), text: log, model: { endpoint, model: 'test-contract-server' } })).data?.ai.status, 'failed');
    const before = requests;
    await crash({ projectRoot: process.cwd(), text: 'unrecognized', model: { endpoint, model: 'test-contract-server' } });
    assert.equal(requests, before);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
