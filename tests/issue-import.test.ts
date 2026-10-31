import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { crash, importCrash } from '../packages/core/src/crash.js';
import { readZipEntries } from '../packages/core/src/crash-import.js';

const realIssue = path.resolve('docs/acceptance/IDE-expansion-20261030/runtime-device/crash-issue.zip');
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
type Entry = { name: string; data: Buffer };
// An independent ZIP32 writer lets corruption tests keep CRCs valid while changing semantic data.
function zip(files: Entry[]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    let crc = 0xffffffff;
    for (const byte of file.data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const name = Buffer.from(file.name), packed = deflateRawSync(file.data);
    const head = Buffer.alloc(30), dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6);
    head.writeUInt16LE(8, 8); head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(file.data.length, 22); head.writeUInt16LE(name.length, 26);
    dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x800, 8); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(file.data.length, 24);
    dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    local.push(head, name, packed); central.push(dir, name); offset += head.length + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.reduce((sum, part) => sum + part.length, 0), 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
async function fixture() {
  const files = readZipEntries(await fs.readFile(realIssue));
  const json = (name: string) => JSON.parse(files.find(file => file.name === name)!.data.toString());
  return { manifest: json('manifest.json'), session: json('session.json'), crashes: json('crashes.json') };
}
function archive(value: Awaited<ReturnType<typeof fixture>>, extras: Entry[] = []): Entry[] {
  const files = [
    { name: 'session.json', data: Buffer.from(JSON.stringify(value.session)) },
    { name: 'crashes.json', data: Buffer.from(JSON.stringify(value.crashes)) }, ...extras
  ];
  value.manifest.attachments = files.map(file => ({ name: file.name, bytes: file.data.length, sha256: hash(file.data) }));
  return [{ name: 'manifest.json', data: Buffer.from(JSON.stringify(value.manifest)) }, ...files];
}
async function withFile(action: (file: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-issue-import-'));
  try { await action(path.join(root, 'issue.zip')); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('真实设备问题包可直接导入，Crash、上一会话轨迹和限制保持关联', async () => {
  const bytes = await fs.readFile(realIssue), value = await fixture();
  const imported = await importCrash(realIssue);
  assert.equal(imported.contentHash, hash(bytes), '证据身份必须绑定整个包');
  assert.equal(imported.sessionId, value.manifest.session);
  const report = await crash({ projectRoot: process.cwd(), importPath: realIssue });
  assert.equal(report.data.facts.family, 'js');
  assert.equal(report.data.facts.errorName, 'Error');
  assert.equal(report.data.facts.message, 'OHMATE_DEMO_EXPECTED_JS_CRASH');
  assert.ok(report.data.facts.frames.some(frame => frame.file === 'entry/src/main/ets/DemoSession.ets' && frame.line === 214));
  assert.ok(report.data.facts.timeline.some(event => event.event.includes('即将触发 OHMATE_DEMO_EXPECTED_JS_CRASH')));
  assert.ok(report.missing.some(item => item.includes('历史Crash仅包含')));
  assert.ok(report.data.markdown.includes(value.manifest.session));
  assert.ok(report.data.markdown.includes('崩溃前时间线'));
  assert.equal(hash(await fs.readFile(realIssue)), hash(bytes), '导入不得修改文件');
});
test('真实Native问题包保留主动终止子码、应用帧与独立上一会话', async () => {
  const file = path.resolve('docs/acceptance/IDE-expansion-20261030/runtime-device/native-crash-issue.zip');
  const bytes = await fs.readFile(file);
  const report = await crash({ projectRoot: process.cwd(), importPath: file });
  assert.equal(report.data.facts.family, 'native');
  assert.equal(report.data.facts.signal, 'SIGABRT');
  assert.equal(report.data.facts.signalCode, 'SI_TKILL');
  assert.equal(report.data.facts.sessionId, report.data.issue?.session);
  assert.ok(report.data.facts.frames.some(frame =>
    frame.file === 'entry/src/main/ets/DemoSession.ets' && frame.line === 219 && frame.column === 42));
  assert.ok(report.data.facts.timeline.some(event => event.event.includes('OHMATE_DEMO_EXPECTED_NATIVE_CRASH')));
  assert.ok(!report.missing.some(item => item.includes('结构化堆栈缺失') || item.includes('si_code 缺失')));
  assert.ok(report.missing.some(item => item.includes('外部日志截断为64KiB')));
  assert.equal(report.data.top1, undefined, '主动abort不作为独立业务根因');
  assert.ok(report.evidence.every(e => e.contentHash === hash(bytes)));
  assert.equal(hash(await fs.readFile(file)), hash(bytes));
});
test('没有Crash的普通问题包仅展示会话；多Crash要求明确选择后导出', async () => withFile(async file => {
  const value = await fixture();
  value.crashes = [];
  await fs.writeFile(file, zip(archive(value)));
  const report = await crash({ projectRoot: process.cwd(), importPath: file });
  assert.equal(report.data.facts.family, 'unknown');
  assert.ok(report.data.facts.timeline.length > 0);
  assert.ok(report.missing.some(item => item.includes('未包含已关联的Crash')));
  const full = await fixture();
  full.crashes.push({ ...full.crashes[0], id: 'crash-second' });
  await fs.writeFile(file, zip(archive(full)));
  await assert.rejects(importCrash(file), /ISSUE_CRASH_AMBIGUOUS/);
}));
test('仅HiAppEvent结构化JsError也保留真实错误与栈，不能伪造faultlog字段', async () => withFile(async file => {
  const value = await fixture();
  value.crashes[0].stack = JSON.stringify({ name: 'TypeError', message: 'Cannot read property x of undefined',
    stack: '    at handle (entry/src/main/ets/pages/Index.ets:12:4)' });
  await fs.writeFile(file, zip(archive(value)));
  const report = await crash({ projectRoot: process.cwd(), importPath: file });
  assert.equal(report.data.top1?.pattern.id, 'JS-UNDEFINED-READ');
  assert.equal(report.data.facts.frames[0].line, 12);
  value.crashes[0].stack = JSON.stringify({ name: 'Error\nReason:Signal:SIGSEGV', message: 'x', stack: '' });
  await fs.writeFile(file, zip(archive(value)));
  await assert.rejects(importCrash(file), /ISSUE_CRASH_STACK/);
}));
test('问题包边界接受8MiB以内数据附件，旧日志仍保留2MiB和压缩率限制', async () => withFile(async file => {
  const value = await fixture(), data = Buffer.alloc(2 * 1024 * 1024 + 1, 97);
  await fs.writeFile(file, zip(archive(value, [{ name: 'logs.txt', data }])));
  assert.equal((await importCrash(file)).sessionId, value.manifest.session);
  await fs.writeFile(file, zip([{ name: 'fault.log', data }]));
  await assert.rejects(importCrash(file), /ZIP:/);
  await fs.writeFile(file, zip(archive(value, [{ name: 'heap-0.heapsnapshot', data: Buffer.alloc(8 * 1024 * 1024 + 1) }])));
  await assert.rejects(importCrash(file), /ZIP:/);
}));
test('即使CRC及附件hash有效，身份、时间、会话schema和数据路径不匹配仍拒绝', async () => withFile(async file => {
  const changes: [string, (value: Awaited<ReturnType<typeof fixture>>) => void][] = [
    ['version', v => v.manifest.schemaVersion = 2],
    ['manifest identity', v => v.manifest.session = 'other'],
    ['unknown manifest field', v => v.manifest.command = 'execute'],
    ['session identity', v => v.session.identity.build = 'other'],
    ['crash identity', v => v.crashes[0].session = 'other'],
    ['crash bundle', v => v.crashes[0].bundle = 'other'],
    ['crash time', v => v.crashes[0].timestamp = v.session.identity.startedAt - 1],
    ['flush identity', v => v.crashes[0].lastFlushedAt = v.session.flushedAt + 1],
    ['sequence', v => v.session.events[1].sequence = v.session.events[0].sequence],
    ['event time', v => v.session.events[0].timestamp = v.session.flushedAt + 1],
    ['event identity', v => v.session.events[0].id = 'other-1'],
    ['invalid time', v => v.session.flushedAt = 9e99],
    ['crash schema', v => v.crashes[0].stack = {}],
    ['stats schema', v => v.session.stats = []]
  ];
  for (const [label, change] of changes) {
    const value = await fixture(); change(value);
    await fs.writeFile(file, zip(archive(value)));
    await assert.rejects(importCrash(file), /ISSUE_/, label);
  }
  for (const name of ['../evil.txt', 'folder/a.txt', 'script.js', 'manifest.json']) {
    await fs.writeFile(file, zip(archive(await fixture(), [{ name, data: Buffer.from('data') }])));
    await assert.rejects(importCrash(file), /ZIP:|ISSUE_/, name);
  }
}));
test('问题包拒绝篡改附件、遗漏声明、重复声明和非规范ZIP尾部', async () => withFile(async file => {
  for (const mode of ['hash', 'bytes', 'missing', 'duplicate', 'extra']) {
    const files = archive(await fixture());
    const manifest = JSON.parse(files[0].data.toString());
    if (mode === 'hash') manifest.attachments[0].sha256 = '0'.repeat(64);
    if (mode === 'bytes') manifest.attachments[0].bytes++;
    if (mode === 'missing') manifest.attachments.pop();
    if (mode === 'duplicate') manifest.attachments[1] = manifest.attachments[0];
    if (mode === 'extra') files.push({ name: 'extra.txt', data: Buffer.from('not declared') });
    files[0].data = Buffer.from(JSON.stringify(manifest));
    await fs.writeFile(file, zip(files));
    await assert.rejects(importCrash(file), /ISSUE_/, mode);
  }
  const bytes = zip(archive(await fixture()));
  bytes.writeUInt16LE(1, bytes.length - 2);
  await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('x')]));
  await assert.rejects(importCrash(file), /ZIP:/);
}));

test('Core与原生ArkTS测试消费同一设备fixture及六个边界包', async () => {
  const root = path.resolve('packages/OHMateDebugKit/debugkit/src/ohosTest/resources/rawfile/issues');
  const bytes = await fs.readFile(path.join(root, 'device-crash.zip'));
  assert.deepEqual(bytes, await fs.readFile(realIssue));
  assert.equal((await importCrash(path.join(root, 'device-crash.zip'))).contentHash, hash(bytes));
  for (const name of ['version', 'identity', 'hash', 'missing', 'unknown', 'truncated']) {
    await assert.rejects(importCrash(path.join(root, `${name}.zip`)), /ISSUE_|ZIP:/, name);
  }
});
