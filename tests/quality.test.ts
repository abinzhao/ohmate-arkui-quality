import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scan, type ScanInput } from '../packages/core/src/scan.js';
import { executeTask } from '../packages/core/src/index.js';
import { contentHash, validateMessage, type TextSnapshot } from '../packages/contracts/src/index.js';

const snapshot = (text: string, file = 'entry/src/main/ets/pages/Index.ets'): TextSnapshot =>
  ({ text, file, revision: '1', contentHash: contentHash(text) });
const ui = (body: string, fields = '') => `@ComponentV2\nstruct Sample {\n${fields}\nbuild() {\n${body}\n}\n}`;
const runSource = (text: string, extra: Record<string, unknown> = {}) =>
  scan({ projectRoot: process.cwd(), files: [snapshot(text)], ...extra } as ScanInput);
const data = (run: Awaited<ReturnType<typeof scan>>): any => run.data;
const dimension = (run: Awaited<ReturnType<typeof scan>>, id: string): any =>
  data(run)?.qualityDimensions?.find((d: any) => d.id === id);

test('真实 SDK WithTheme 无通用属性，TabContent 支持通用属性，未知用户对象不臆造限制', async () => {
  const run = await runSource(ui("WithTheme({}) {\nColumn() { Text('x') }\n}.width(100).onClick(() => {})"), { targetApi: 26 });
  assert.equal(run.findings.filter(f => f.ruleId === 'ARKUI-UNSUPPORTED-COMMON-ATTRIBUTE').length, 2);
  assert.match(run.findings[0].suggestion, /with_theme\.d\.ts/);
  assert.match(run.findings[0].applicableVersions, /12/);
  assert.equal((await runSource(ui("TabContent() { Text('x') }.width(100)"), { targetApi: 26 })).findings.length, 0);
  assert.equal((await runSource('class WithTheme { width(v: number): void {} }\nnew WithTheme().width(100);')).findings.length, 0);
  const missing = await runSource(ui("WithTheme({}) { Text('x') }.width(100)"), { sdkDeclarationsPath: '/missing-sdk' });
  assert.ok(dimension(missing, 'common-attributes').missing.length);
  assert.ok(!missing.findings.some(f => f.ruleId === 'ARKUI-UNSUPPORTED-COMMON-ATTRIBUTE'));
});

test('组件规范与稳定键由 AST 识别，字符串、业务方法和稳定 ID 不误报', async () => {
  const mixed = await runSource(ui("List() {\nForEach(this.items, (item: number) => { ListItem() { Text('x') } }, () => 'same')\n}",
    '@State items: number[] = [];'));
  assert.ok(mixed.findings.some(f => f.ruleId === 'ARKUI-V2-V1-DECORATOR'));
  assert.ok(mixed.findings.some(f => f.ruleId === 'ARKUI-ITERATION-CONSTANT-KEY'));
  const index = await runSource(ui("List() {\nForEach(this.items, (item: number, index: number) => { ListItem() { Text('x') } }, (item: number, index: number) => index.toString())\n}",
    '@Local items: number[] = [];'));
  assert.ok(index.findings.some(f => f.ruleId === 'ARKUI-ITERATION-INDEX-KEY'));
  const stable = await runSource(ui("ForEach(this.items, (item: Item) => { Text(item.id) }, (item: Item) => item.id)",
    '@Local items: Item[] = [];'));
  assert.ok(!stable.findings.some(f => /ITERATION-.*-KEY/.test(f.ruleId)));
  const theme = await runSource(ui("WithTheme({}) {\nText('x')\nText('y')\n}"));
  assert.ok(theme.findings.some(f => f.ruleId === 'ARKUI-SINGLE-CHILD'));
});

test('SDK 通用属性 since 版本来自当前声明，已支持版本和未知 target 不误报', async () => {
  const text = ui("Text('x').allowForceDark(false)");
  const old = await runSource(text, { targetApi: 20 });
  const finding = old.findings.find(f => f.ruleId === 'ARKUI-SDK-MEMBER-VERSION');
  assert.ok(finding);
  assert.match(finding.applicableVersions, /21/);
  assert.match(finding.suggestion, /common\.d\.ts/);
  assert.ok(!(await runSource(text, { targetApi: 26 })).findings.some(f => f.ruleId === 'ARKUI-SDK-MEMBER-VERSION'));
  const unknown = await runSource(text, { targetApi: null });
  assert.ok(!unknown.findings.some(f => f.ruleId === 'ARKUI-SDK-MEMBER-VERSION'));
  assert.ok(dimension(unknown, 'common-attributes').missing.some((m: string) => /API/.test(m)));
});

test('状态更新粒度统计独立 UI 消费，事件内读取不算渲染依赖，build 直接写入独立提示', async () => {
  const run = await runSource(ui("Column() {\nText(this.count.toString())\nText(this.count.toString())\nText(this.count.toString())\n}",
    '@Local count: number = 0;'), { qualityOptions: { maxStateConsumers: 2 } });
  assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-STATE-FANOUT'));
  assert.equal(dimension(run, 'state-granularity').metrics.maxObservedConsumers, 3);
  const event = await runSource(ui("Text('x').onClick(() => { this.count = this.count + 1; })", '@Local count: number = 0;'));
  assert.ok(!event.findings.some(f => ['ARKUI-STATE-RENDER-WRITE', 'ARKUI-STATE-FANOUT'].includes(f.ruleId)));
  const write = await runSource(ui("this.count += 1;\nText(this.count.toString())", '@Local count: number = 0;'));
  assert.ok(write.findings.some(f => f.ruleId === 'ARKUI-STATE-RENDER-WRITE'));
});

test('页面性能标记全量动态列表与高频序列化风险，不捏造帧率，少量字面量不是长列表', async () => {
  const run = await runSource(ui("List() {\nForEach(this.items, (item: Item) => { ListItem() { Text(item.id) } }, (item: Item) => JSON.stringify(item))\n}",
    '@Local items: Item[] = [];'));
  assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-EAGER-DYNAMIC-LIST'));
  assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-KEY-SERIALIZATION'));
  assert.ok(dimension(run, 'page-performance').missing.some((m: string) => /Trace|帧率/.test(m)));
  assert.equal(data(run).fps, undefined);
  const small = await runSource(ui("List() {\nForEach([1, 2], (item: number) => { ListItem() { Text(item.toString()) } }, (item: number) => item.toString())\n}"));
  assert.ok(!small.findings.some(f => f.ruleId === 'ARKUI-EAGER-DYNAMIC-LIST'));
});

test('渲染中的序列化和真实同步文件 API 被识别，事件、异步和同名业务对象不误报', async () => {
  const source = "import { fileIo as fs } from '@kit.CoreFileKit';\n" +
    ui("Column() { Text(JSON.stringify(this.items))\nText(String(fs.readTextSync('sample'))) }",
      '@Local items: string[] = [];');
  const run = await runSource(source);
  assert.equal(run.findings.filter(f => f.ruleId === 'ARKUI-RENDER-SERIALIZATION').length, 1);
  assert.equal(run.findings.filter(f => f.ruleId === 'ARKUI-RENDER-SYNC-IO').length, 1);
  const event = await runSource("import { fileIo } from '@kit.CoreFileKit';\n" +
    ui("Text('x').onClick(() => { JSON.stringify(this.items); fileIo.readTextSync('sample'); })",
      '@Local items: string[] = [];'));
  assert.ok(!event.findings.some(f => /^ARKUI-RENDER-/.test(f.ruleId)));
  const business = await runSource("class fileIo { static readTextSync(path: string): string { return path; } }\n" +
    ui("Text(fileIo.readTextSync('sample'))"));
  assert.ok(!business.findings.some(f => f.ruleId === 'ARKUI-RENDER-SYNC-IO'));
  const key = await runSource(ui("ForEach(this.items, (item: string) => { Text(item) }, (item: string) => JSON.stringify(item))",
    '@Local items: string[] = [];'));
  assert.equal(key.findings.filter(f => f.ruleId === 'ARKUI-KEY-SERIALIZATION').length, 1);
  assert.ok(!key.findings.some(f => f.ruleId === 'ARKUI-RENDER-SERIALIZATION'));
});

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-quality-'));
  await fs.mkdir(path.join(root, 'entry/src/main/resources/base/element'), { recursive: true });
  const profile = '{app:{products:[{name:"default",targetSdkVersion:"26"}]},modules:[{name:"entry",srcPath:"entry"}]}';
  const files: Record<string, string> = {
    'build-profile.json5': profile, 'hvigorfile.ts': '', 'AppScope/app.json5': '{app:{}}',
    'oh-package.json5': '{dependencies:{"unsafe":"*","local":"file:./large.har"}}',
    'entry/oh-package.json5': '{dependencies:{"unsafe":"2.0.0"},overrides:{"unsafe":"1.0.0"}}',
    'entry/src/main/module.json5': '{module:{type:"entry"}}',
    'oh-package-lock.json5': '{lockfileVersion:3,packages:{"unsafe@1.0.0":{name:"unsafe",version:"1.0.0",integrity:"sha512-a"},"unsafe@2.0.0":{name:"unsafe",version:"2.0.0"}}}',
    'entry/src/main/resources/base/element/string.json': '{"string":[{"name":"title","value":"Open %s"},{"name":"body","value":"Body"}]}',
    'entry/src/main/resources/en_US/element/string.json': '{"string":[{"name":"title","value":"Open %d"}]}',
    'entry/src/main/resources/base/element/color.json': '{"color":[{"name":"background","value":"#ffffff"},{"name":"text","value":"#111111"}]}',
    'entry/src/main/resources/dark/element/color.json': '{"color":[{"name":"background","value":"#000000"}]}'
  };
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  await fs.writeFile(path.join(root, 'large.har'), Buffer.alloc(32, 1));
  return root;
}
const projectScan = (root: string, extra: Record<string, unknown> = {}) => scan({
  projectRoot: root, files: [snapshot(ui("Text('x')"))], scanScope: 'project',
  qualityOptions: { maxArchiveBytes: 16 }, ...extra
} as ScanInput);

test('工程资源与真实锁文件产生可定位质量风险和本地 HAR 字节，不等同最终包体积', async () => {
  const root = await fixture();
  try {
    const run = await projectScan(root);
    for (const rule of ['OHPM-UNPINNED-DEPENDENCY', 'OHPM-DUPLICATE-VERSIONS', 'OHPM-MODULE-OVERRIDES',
      'OHPM-ARCHIVE-BUDGET', 'RESOURCE-LOCALE-MISSING', 'RESOURCE-PLACEHOLDER-MISMATCH', 'RESOURCE-DARK-MISSING'])
      assert.ok(run.findings.some(f => f.ruleId === rule), rule);
    assert.equal(dimension(run, 'ohpm-size').metrics.localArchiveBytes, 32);
    assert.equal(dimension(run, 'ohpm-size').metrics.finalPackageBytes, undefined);
    assert.ok(dimension(run, 'ohpm-size').missing.length);
    for (const f of run.findings) {
      assert.ok(run.evidence.some(e => f.evidence.includes(e.id)));
      assert.ok(f.range.end >= f.range.start);
      assert.ok(f.messageEn && f.suggestionEn, f.ruleId);
    }
    for (const d of data(run).qualityDimensions) assert.equal(d.missing.length, d.missingEn.length);
    validateMessage(JSON.stringify({ schemaVersion: '1.0', requestId: 'quality', messageType: 'result', result: run }));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('current-file 不读取工程资源，工程快照、策略、SDK 声明、磁盘资源均参与输入身份', async () => {
  const root = await fixture();
  try {
    const current = await scan({ projectRoot: root, files: [snapshot(ui("Text('x')"))] });
    assert.equal(data(current)?.scanScope, 'current-file');
    assert.equal(dimension(current, 'dependencies').status, 'missing');
    assert.ok(!current.findings.some(f => f.ruleId.startsWith('RESOURCE-')));
    const base = await projectScan(root);
    const overridden = await projectScan(root, { qualityFiles: [snapshot(
      '{"string":[{"name":"title","value":"Open %s"},{"name":"body","value":"Body"}]}',
      'entry/src/main/resources/en_US/element/string.json')] });
    assert.notEqual(base.inputHash, overridden.inputHash);
    assert.ok(!overridden.findings.some(f => f.ruleId === 'RESOURCE-LOCALE-MISSING' || f.ruleId === 'RESOURCE-PLACEHOLDER-MISMATCH'));
    assert.notEqual(base.inputHash, (await projectScan(root, { qualityOptions: { requiredLocales: ['fr_FR'] } })).inputHash);
    assert.notEqual(base.inputHash, (await projectScan(root, { sdkDeclarationsPath: '/missing-sdk' })).inputHash);
    await fs.writeFile(path.join(root, 'entry/src/main/resources/dark/element/color.json'), '{"color":[]}');
    assert.notEqual(base.inputHash, (await projectScan(root)).inputHash);
    await assert.rejects(projectScan(root, { qualityFiles: [{ ...snapshot('{}', 'oh-package.json5'), contentHash: 'bad' }] }), /HASH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('工程读取不跟随任何 symlink，数量/字节截断和无真实模块明确 incomplete', async () => {
  const root = await fixture();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-quality-outside-'));
  try {
    await fs.writeFile(path.join(outside, 'secret.json'), '{"string":[{"name":"secret","value":"never-read"}]}');
    await fs.symlink(outside, path.join(root, 'entry/src/main/resources/fr_FR'));
    await fs.symlink(path.join(outside, 'secret.json'), path.join(root, 'entry/src/main/resources/base/element/linked.json'));
    const run = await projectScan(root);
    assert.equal(run.status, 'incomplete');
    assert.ok(run.missing.some(m => /符号链接/.test(m)));
    assert.ok(!JSON.stringify(run).includes('never-read'));
    const limited = await projectScan(root, { qualityOptions: { maxFiles: 2, maxBytes: 512 } });
    assert.equal(limited.status, 'incomplete');
    assert.ok(limited.missing.some(m => /上限/.test(m)));
    const badProfile = await projectScan(root, { qualityFiles: [snapshot('{modules:[{name:"bad",srcPath:"../outside"}]}', 'build-profile.json5')] });
    assert.equal(badProfile.status, 'incomplete');
    assert.ok(badProfile.missing.length);
    const alias = path.join(outside, 'alias');
    await fs.symlink(root, alias);
    assert.equal((await projectScan(alias)).status, 'incomplete');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test('扫描开始及逐文件阶段支持取消，不发布 partial 为 completed', async () => {
  const root = await fixture();
  try {
    const aborted = new AbortController(); aborted.abort();
    assert.equal((await projectScan(root, { signal: aborted.signal })).status, 'cancelled');
    const controller = new AbortController();
    const promise = scan({ projectRoot: root, files: Array.from({ length: 100 }, (_, i) => snapshot(ui("Text('x')"), `${i}.ets`)),
      signal: controller.signal } as ScanInput);
    setImmediate(() => controller.abort());
    assert.equal((await promise).status, 'cancelled');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('共用任务消费 project 与未保存质量输入，不把调用者配置身份丢掉', async () => {
  const root = await fixture();
  try {
    const files = [snapshot(ui("Text('x')"))];
    const baseline = await executeTask('scan', { projectRoot: root, files, scanScope: 'project', configurationHash: 'epoch-1' });
    assert.equal(data(baseline)?.scanScope, 'project');
    assert.ok(baseline.findings.some(f => f.ruleId === 'RESOURCE-DARK-MISSING'));
    const changed = await executeTask('scan', { projectRoot: root, files, scanScope: 'project', configurationHash: 'epoch-2' });
    assert.notEqual(baseline.inputHash, changed.inputHash);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('无效资源与未知锁版本有 coverage missing，不会把它们当成通过', async () => {
  const root = await fixture();
  try {
    await fs.writeFile(path.join(root, 'entry/src/main/resources/en_US/element/string.json'), '{"string":42}');
    await fs.writeFile(path.join(root, 'oh-package-lock.json5'), '{"lockfileVersion":999,"packages":{}}');
    const run = await projectScan(root);
    assert.equal(run.status, 'incomplete');
    assert.ok(dimension(run, 'dependencies').missing.some((m: string) => /锁文件版本/.test(m)));
    assert.ok(dimension(run, 'localization').missing.some((m: string) => /资源 JSON/.test(m)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('质量配置与快照双通道保留真实 revision，一致配置不冲突，不一致配置拒绝', async () => {
  const root = await fixture();
  try {
    const text = '{dependencies:{}}';
    const run = await executeTask('scan', { projectRoot: root, files: [snapshot(ui("Text('x')"))], scanScope: 'project',
      configurationFiles: { 'oh-package.json5': text },
      qualityFiles: [{ ...snapshot(text, 'oh-package.json5'), revision: 'document:9' }] });
    assert.equal(data(run).qualityInputs.files.find((f: any) => f.file === 'oh-package.json5').revision, 'document:9');
    await assert.rejects(executeTask('scan', { projectRoot: root, files: [snapshot(ui("Text('x')"))], scanScope: 'project',
      configurationFiles: { 'oh-package.json5': '{dependencies:{"other":"1.0.0"}}' },
      qualityFiles: [snapshot(text, 'oh-package.json5')] }), /IDENTITY/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('条件键生成器不能被误报为恒定键', async () => {
  const conditional = await runSource(ui("ForEach(this.items, (item: Item) => { Text(item.id) }, (item: Item) => { if (item.id) { return item.id; } return 'fallback'; })",
    '@Local items: Item[] = [];'));
  assert.ok(!conditional.findings.some(f => f.ruleId === 'ARKUI-ITERATION-CONSTANT-KEY'));
});
test('大型资源风险输出也有界', async () => {
  const root = await fixture();
  try {
    const resource = JSON.stringify({ string: Array.from({ length: 3000 }, (_, i) => ({ name: `key_${i}`, value: `Text ${i}` })) });
    await fs.writeFile(path.join(root, 'entry/src/main/resources/base/element/string.json'), resource);
    const run = await projectScan(root);
    assert.ok(run.findings.length <= 2000);
    assert.equal(run.status, 'incomplete');
    assert.ok(run.missing.some(m => /风险数量.*上限/.test(m)));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('共用任务不允许未知产品覆盖取消终态', async () => {
  const root = await fixture();
  try {
    const controller = new AbortController(); controller.abort();
    const run = await executeTask('scan', { projectRoot: root, files: [snapshot(ui("Text('x')"))],
      product: 'unknown', signal: controller.signal });
    assert.equal(run.status, 'cancelled');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('归档预算使用解析后的依赖归属，转义路径不导致扫描崩溃', async () => {
  const root = await fixture();
  try {
    await fs.writeFile(path.join(root, 'oh-package.json5'), String.raw`{dependencies:{"local":"file:./large\u002ehar"}}`);
    const run = await projectScan(root);
    assert.ok(run.findings.some(f => f.ruleId === 'OHPM-ARCHIVE-BUDGET' && f.file === 'oh-package.json5'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
