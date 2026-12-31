import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeHeapSnapshot } from 'node:v8';
import { channel } from 'node:diagnostics_channel';
import * as core from '../../core/src/index.ts';
import { WorkbenchQueries } from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { quallensQuality } from '../../hvigor-plugin/src/index.ts';
import { stableHash } from '../../contracts/src/index.ts';
import { discoverParser } from '../../core/src/parser.ts';
import { qualitySdk, sdkDeclarationFingerprint } from '../../core/src/quality-sdk.ts';
import { QualityReader, qualityLimits } from '../../core/src/quality-inputs.ts';
import { createHash } from 'node:crypto';
import { matchScanBuildSdk } from '../../core/src/quality-build-cache.ts';
import { QualityAnalysis, MAX_QUALITY_FINDINGS } from '../../core/src/quality-analysis.ts';
import { importSummaries } from '../../core/src/quality-deprecated.ts';
import { buildPolicy, transformKitModule, DEBUG_KIT_PACKAGE } from '../../core/src/build-policy.ts';

const projectRoot = 'packages/QualLensDebugKit';
test('渲染调用从同步列表项经别名抵达项目辅助函数，事件、遮蔽和动态调用不参与', async () => {
  const code = page(`ForEach([1], (x: number) => { Text(same()) }, (x: number): string => x.toString())
    Button('event').onClick(() => delayed())
    Text(this.masked())
    Text(this.dynamic())`, '', `masked(): string { const JSON = { parse(s: string): string { return s; } }; return JSON.parse('{}'); }
    dynamic(): string { const options = { read: delayed }; return options.read(); }`);
  const view = `import { read as imported } from './utils'; const alias = imported;
    function same(): string { return alias() + alias(); }
    function delayed(): string { return JSON.parse('[]').toString(); }
    ${code}`;
  const helper = `export function read(): string { const json = JSON; return json.parse('{}').toString(); }`;
  const snapshot = (file, text) => ({ file, text, revision: 'b2', contentHash: contentHash(text) });
  const viewFile = 'src/View.ets', helperFile = 'src/utils.ets';
  const input = { projectRoot, targetApi: 26, scanScope: 'project', qualityFiles: [] };
  const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'quality-b2-cache-'));
  try {
    const select = run => run.findings.filter(f => f.ruleId === 'ARKUI-RENDER-JSON-PARSE');
    const files = [snapshot(viewFile, view), snapshot(helperFile, helper)];
    const cold = await core.scan({ ...input, files, cacheDirectory });
    assert.deepEqual(cold.errors, []);
    assert.deepEqual(select(cold).map(f => f.file), [helperFile]);
    assert.ok(select(cold)[0].renderEvidence.some(e => e.stage === 'list-item' && e.path.some(p => p.file === viewFile)));
    const warm = await core.scan({ ...input, files, cacheDirectory });
    assert.deepEqual(select(warm), select(cold));
    const batched = await core.scanBatched({ ...input, files }, { maxFiles: 1 });
    assert.deepEqual(select(batched), select(cold));
    const changed = await core.scan({ ...input, files: [files[0], snapshot(helperFile, "export function read(): string { return 'plain'; }")], cacheDirectory });
    assert.equal(select(changed).length, 0);
    const missing = await core.scan({ ...input, files: [files[0]], cacheDirectory });
    assert.equal(select(missing).length, 0);
    const ambiguous = [...files, snapshot('src/utils.ts', helper)];
    for (const maxFiles of [1, 2])
      assert.equal(select(await core.scanBatched({ ...input, files: ambiguous }, { maxFiles })).length, 0);
    const incomplete = [files[0], snapshot(helperFile, helper + '\nfunction unfinished(')];
    assert.equal(select(await core.scan({ ...input, files: incomplete, cacheDirectory })).length, 0);
    const key = snapshot(viewFile, view.replace('Text(same())', 'Text(x.toString())').replace('=> x.toString())', '=> same())'));
    assert.deepEqual(select(await core.scan({ ...input, files: [key, files[1]], cacheDirectory }))
      .flatMap(f => f.renderEvidence.map(e => e.stage)), ['list-key', 'list-key']);
  } finally { await fs.rm(cacheDirectory, { recursive: true, force: true }); }
});

test('全量列表规模只对可静态确认的 Array.from 长度给出数量', async () => {
  const find = async code => (await inspect(page(code))).findings.find(f => f.ruleId === 'ARKUI-EAGER-DYNAMIC-LIST');
  const list = arg => 'List() { ForEach(' + arg + ', (_: number) => { ListItem() { Text("row") } }) }';
  assert.match((await find(list('Array.from({ length: 12 })'))).message, /12 项/);
  assert.equal(await find(list('Array.from({ length: 2 })')), undefined);
  for (const value of ['Array.from({ length: 12.4 })', 'Array.from({ length: 12, 0: 1 })']) {
    const finding = await find(list(value));
    assert.equal(finding.severity, 'low');
    assert.match(finding.message, /规模未知/);
  }
});

test('只将同步路径里的嵌套循环与定时器注册保留为低等级观察', async () => {
  const source = page(`Text(work())
    Button('event').onClick(() => outside())`) + `
    function work(): string {
      for (let i = 0; i < 2; i++) { for (let j = 0; j < 2; j++) { const n = i + j; } }
      setTimeout(() => { JSON.parse('{}'); }, 1);
      return 'done';
    }
    function outside(): void { setInterval(() => {}, 1); }`;
  const run = await inspect(source);
  const observations = run.findings.filter(f => ['ARKUI-RENDER-NESTED-LOOP', 'ARKUI-RENDER-TIMER-REGISTRATION'].includes(f.ruleId));
  assert.deepEqual(observations.map(f => [f.ruleId, f.severity]), [
    ['ARKUI-RENDER-NESTED-LOOP', 'low'], ['ARKUI-RENDER-TIMER-REGISTRATION', 'low']]);
  assert.ok(!run.findings.some(f => f.ruleId === 'ARKUI-RENDER-JSON-PARSE'));
});

test('故障知识按精确 ID 排序，证据卡解释来源和判定边界', async () => {
  const result = await core.searchFaultRules(projectRoot, { query: 'NATIVE-HEAP-UAF', limit: 1 });
  assert.equal(result.items[0]?.ruleId, 'NATIVE-HEAP-UAF');
  assert.equal(result.items[0]?.matchKind, 'exact-id');
  const detail = await core.queryFaultRules(projectRoot, { id: result.items[0].id, sourceHash: result.sourceHash });
  assert.ok(detail.evidenceCard.exclusions.length && detail.evidenceCard.sources.length && detail.evidenceCard.verification.length);
  assert.ok(detail.evidenceCard.sources.some(item => item.source.endsWith('asan-detection')));
  assert.match(detail.evidenceCard.conditions.join(' '), /GWP-ASan.*ASan/s);
  const knowledge = new core.KnowledgeIndex({ schemaVersion: '1.0', sources: [] });
  const global = await new WorkbenchQueries(projectRoot, async () => knowledge)
    .read({ operation: 'knowledge.searchGlobal', query: 'NATIVE-HEAP-UAF' });
  assert.equal(global.items[0]?.ruleId, 'NATIVE-HEAP-UAF');
});

test('扫描继续分析只有声明的 ArkUI 方法和生命周期', async () => {
  const reuse = await inspect('@Component struct Partial { build(); aboutToReuse(); }');
  assert.notEqual(reuse.status, 'failed');
  const shutdown = await inspect("@Entry @Component struct Partial { aboutToDisappear(); aboutToAppear(); build() { Text('x') } }");
  assert.notEqual(shutdown.status, 'failed');
});

test('只有实际 Worker 的同作用域清理才豁免泄漏提醒', async () => {
  const source = `import { worker } from '@kit.ArkTS';
    @Component struct A {
      w = new worker.ThreadWorker('worker.ets');
      aboutToDisappear() { const w = { terminate() {} }; w.terminate(); }
      build() { Text('a') }
    }
    @Component struct B {
      w = new worker.ThreadWorker('worker.ets');
      aboutToDisappear() { this.w.terminate(); }
      build() { Text('b') }
    }`;
  const result = await inspect(source);
  assert.equal(result.findings.filter(f => f.ruleId === 'ARKUI-WORKER-NOT-TERMINATED').length, 1);
});

test('Kit 别名导入使用公开导出名定位 SDK 声明', () => {
  const parser = discoverParser();
  const source = parser.parse('Test.ets', "import { router as localRouter } from '@kit.ArkUI';");
  assert.deepEqual(importSummaries(parser, [source]), [{ specifier: '@kit.ArkUI', bindings: ['router'] }]);
});

test('废弃 API 告警只命中导入绑定，不命中同名字段或属性键', async () => {
  const result = await inspect(`import { ActionExtensionAbility } from '@kit.AbilityKit';
    class Sample {
      ActionExtensionAbility: number = 1;
      value(): number { return this.ActionExtensionAbility; }
    }
    const sample = { ActionExtensionAbility: 1 };
    const imported = ActionExtensionAbility;`);
  const findings = result.findings.filter(f => f.ruleId.startsWith('ARKTS-DEPRECATED-API'));
  assert.equal(findings.length, 1);
});

test('只有动态 Debug Kit 依赖时仍执行集成及生产剥离策略', () => {
  const dynamic = { [DEBUG_KIT_PACKAGE]: '1.0.0', local: '1.0.0' };
  assert.throws(() => transformKitModule(buildPolicy('{}', 'default', 'release'), {}, {}, dynamic), /NOT_INTEGRATED/);
  const off = transformKitModule(buildPolicy('{debugKit:{enabled:true}}', 'default', 'release'), {}, {}, dynamic);
  assert.deepEqual(off.dynamicDependencies, { local: '1.0.0' });
  const on = transformKitModule(buildPolicy('{debugKit:{enabled:true}}', 'default', 'debug'), {}, {}, dynamic);
  assert.deepEqual(on.dynamicDependencies, dynamic);
  assert.deepEqual(on.profile.buildOption.arkOptions.runtimeOnly.packages, [DEBUG_KIT_PACKAGE]);
  assert.equal(dynamic[DEBUG_KIT_PACKAGE], '1.0.0');
});

test('finding capacity preserves checked coverage and dimension gaps after the limit', () => {
  const run = { findings: [], missing: [], status: 'completed' };
  const quality = new QualityAnalysis(run, 'project');
  const text = 'Text("x")', snapshot = { file: 'Limit.ets', text, revision: 'fixture', contentHash: contentHash(text) };
  const args = [snapshot, { start: 0, end: text.length }, 'ARKUI-IMAGE-DECODE-SIZE', 'structure',
    '风险', 'Risk', '建议', 'Suggestion', '26'];
  for (let i = 0; i < MAX_QUALITY_FINDINGS; i++) assert.ok(quality.add('component-spec', ...args));
  assert.equal(run.status, 'completed');
  const unavailableRange = { getStart() { throw Error('discarded range evaluated'); }, getEnd() { throw Error('discarded range evaluated'); } };
  for (const id of ['component-spec', 'nesting']) {
    quality.checked(id, snapshot.file);
    assert.equal(quality.node(id, snapshot, {}, unavailableRange, ...args.slice(2)), undefined);
  }
  quality.finish();
  assert.equal(run.findings.length, MAX_QUALITY_FINDINGS);
  assert.equal(run.status, 'incomplete');
  assert.deepEqual(run.missing, [`风险数量达到 ${MAX_QUALITY_FINDINGS} 上限，结果未全量输出`]);
  for (const id of ['component-spec', 'nesting']) {
    assert.deepEqual(quality.dimension(id).checkedFiles, [snapshot.file]);
    assert.equal(quality.dimension(id).status, 'partial');
    assert.equal(quality.dimension(id).missing.length, 1);
  }
});
test('单文件读取只计算一个内容摘要，文本和二进制保留各自的原有身份', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-read-digest-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from([0x41, 0xff, 0x0a]);
  const reader = new QualityReader(root, qualityLimits());
  assert.ok(await reader.init());
  for (const name of ['sample.d.ts', 'sample.har']) await fs.writeFile(path.join(root, name), bytes);
  const proto = Object.getPrototypeOf(createHash('sha256'));
  const finish = proto.digest;
  for (const [file, binary, expected] of [
    ['sample.d.ts', false, contentHash(bytes.toString('utf8'))],
    ['sample.har', true, createHash('sha256').update(bytes).digest('hex')]
  ]) {
    let digests = 0;
    const probe = t.mock.method(proto, 'digest', function (...args) { digests++; return finish.apply(this, args); });
    try { assert.deepEqual(await reader.read(file, true, binary), bytes); } finally { probe.mock.restore(); }
    assert.equal(reader.identities.at(-1).contentHash, expected);
    assert.equal(digests, 1, '每个输入只完成一次摘要计算：' + file);
  }
});

test('SDK 声明元数据有限并行读取，乱序完成和文件消失仍生成相同指纹', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-stat-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'component');
  await fs.mkdir(root);
  const names = Array.from({ length: 37 }, (_, n) => 'part' + n + '.d.ts');
  for (const name of names) await fs.writeFile(path.join(root, name), name);
  const expected = [['component/api:missing', -1, -1], ['component/kits:missing', -1, -1]];
  for (const name of names) {
    const s = await fs.lstat(path.join(root, name));
    expected.push(name === 'part9.d.ts' ? ['component//' + name + ':unreadable', -1, -1] :
      ['component//' + name, s.size, Math.round(s.mtimeMs)]);
  }
  const stat = fs.lstat; let active = 0, peak = 0;
  const probe = t.mock.method(fs, 'lstat', async function (file, ...args) {
    if (path.dirname(file) !== root) return stat.call(this, file, ...args);
    active++; peak = Math.max(peak, active);
    try {
      await new Promise(resolve => setTimeout(resolve, path.basename(file) === 'part0.d.ts' ? 8 : 1));
      if (path.basename(file) === 'part9.d.ts') throw Object.assign(Error('gone'), { code: 'ENOENT' });
      return await stat.call(this, file, ...args);
    } finally { active--; }
  });
  let observed;
  try { observed = await sdkDeclarationFingerprint(root); } finally { probe.mock.restore(); }
  assert.equal(observed, stableHash(expected.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  assert.ok(peak > 1 && peak <= 16, '读取须重叠且有上限，实际 ' + peak);
});

test('SDK evidence retains identity and inheritance without retaining declaration text', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-identity-'));
  const declarations = path.join(root, 'component');
  const texts = [
    ['common.d.ts', 'declare class CommonAttribute {\n/**\n * @since 12\n */\nwidth(value: number): this;\n}'],
    ['text.d.ts', 'declare class TextAttribute extends CommonAttribute { fontSize(value: number): this; }'],
    ['oh-uni-package.json', JSON.stringify({ version: 'fixture', apiVersion: '26' })]
  ];
  try {
    await fs.mkdir(declarations);
    for (const [name, text] of texts) await fs.writeFile(path.join(name.endsWith('.d.ts') ? declarations : root, name), text);
    const sdk = await qualitySdk(discoverParser(), new Set(['Text']), declarations);
    assert.deepEqual(sdk.missing, []);
    assert.deepEqual(sdk.files.map(({ file, contentHash: hash }) => [file, hash]),
      texts.map(([name, text]) => [name, contentHash(text)]));
    for (const file of sdk.files) {
      assert.deepEqual(Object.keys(file).sort(), ['contentHash', 'file', 'revision']);
      assert.equal(typeof file.revision, 'string');
    }
    assert.equal(sdk.hash, stableHash({ root: declarations, version: 'fixture', api: '26', platformVersion: null,
      files: texts.map(([name, text]) => [name, contentHash(text)]), missing: [] }));
    assert.equal(sdk.supports('Text', 'width'), true);
    assert.equal(sdk.supports('Text', 'fontSize'), true);
    assert.equal(sdk.supports('Text', 'unknown'), false);
    assert.equal(sdk.supports('Unknown', 'width'), undefined);
    assert.deepEqual(sdk.memberVersion('Text', 'width'), { since: '12', file: 'common.d.ts' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('超过 1 MiB 的 common.d.ts 保留继承关系，并按内容复核构建缓存', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-common-'));
  const sdkHome = process.env.DEVECO_SDK_HOME;
  const declarations = path.join(work, 'default/openharmony/ets/component');
  const common = path.join(declarations, 'common.d.ts');
  const text = '/*' + 'x'.repeat(1152 * 1024) + '*/\ndeclare class CommonAttribute { width(value: number): this; }';
  const fixedTime = new Date('2026-01-01T00:00:00Z');
  try {
    const parser = discoverParser();
    await fs.mkdir(declarations, { recursive: true });
    await fs.writeFile(path.join(declarations, '..', 'oh-uni-package.json'), '{"version":"fixture","apiVersion":"26"}');
    await fs.writeFile(path.join(declarations, 'text.d.ts'), 'declare class TextAttribute extends CommonAttribute {}');
    await fs.writeFile(common, text);
    await fs.utimes(common, fixedTime, fixedTime);
    const observed = { api: [] };
    const sdk = await qualitySdk(parser, new Set(['Text']), declarations, undefined, observed);
    assert.deepEqual(sdk.missing, []);
    assert.equal(sdk.supports('Text', 'width'), true);
    assert.deepEqual(observed.components[0], ['common.d.ts', contentHash(text)]);
    process.env.DEVECO_SDK_HOME = work;
    assert.equal(await matchScanBuildSdk(observed), true, '可复用未变化的大声明');
    await fs.writeFile(common, text.replace('width', 'style'));
    await fs.utimes(common, fixedTime, fixedTime);
    assert.equal(await matchScanBuildSdk(observed), false, '尺寸和时间不变时仍按内容失效');
  } finally {
    if (sdkHome === undefined) delete process.env.DEVECO_SDK_HOME;
    else process.env.DEVECO_SDK_HOME = sdkHome;
    await fs.rm(work, { recursive: true, force: true });
  }
});
test('大型公共声明额度不放宽其它 SDK 声明，超限仍报告缺口', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-limit-'));
  const declarations = path.join(work, 'component');
  const common = path.join(declarations, 'common.d.ts');
  const padding = bytes => '/*' + 'x'.repeat(bytes - 4) + '*/';
  try {
    await fs.mkdir(declarations);
    await fs.writeFile(path.join(work, 'oh-uni-package.json'), '{"version":"fixture","apiVersion":"26"}');
    await fs.writeFile(common, padding(2 * 1024 * 1024));
    await fs.writeFile(path.join(declarations, 'text.d.ts'), padding(1024 * 1024 + 1));
    const parser = discoverParser();
    const bounded = await qualitySdk(parser, new Set(['Text']), declarations);
    assert.deepEqual(bounded.missing, ['text.d.ts: 无法完整读取 (SIZE)']);
    await fs.appendFile(common, '\n');
    const oversized = await qualitySdk(parser, new Set(), declarations);
    assert.deepEqual(oversized.missing, ['common.d.ts: 无法完整读取 (SIZE)']);
    assert.ok(!oversized.files.some(file => file.file === 'common.d.ts'));
  } finally { await fs.rm(work, { recursive: true, force: true }); }
});
test('SDK 废弃接口扫描取消后不写增量缓存，下一次扫描仍返回真实结果', async t => {
  const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-deprecated-cancel-'));
  t.after(() => fs.rm(cacheDirectory, { recursive: true, force: true }));
  const text = "import fileio from '@ohos.fileio';\nexport function f() { fileio.openSync('/x', 0); }";
  const files = [{ file: 'src/Use.ets', revision: 'cancel-check', text, contentHash: contentHash(text) }];
  const phases = channel('quallens.scan.memory');
  const controller = new AbortController();
  const cancel = event => { if (event.stage === 'sdk-ready') controller.abort(); };
  phases.subscribe(cancel);
  try {
    const stopped = await core.scan({ projectRoot, files, cacheDirectory, signal: controller.signal });
    assert.equal(stopped.status, 'cancelled');
    assert.equal(stopped.findings.length, 0);
    assert.deepEqual(await fs.readdir(cacheDirectory), []);
  } finally { phases.unsubscribe(cancel); }
  const retried = await core.scan({ projectRoot, files, cacheDirectory });
  assert.ok(retried.findings.some(finding => finding.ruleId === 'ARKTS-DEPRECATED-API' && finding.file === 'src/Use.ets'));
});

test('SDK 声明内容相同才复用投影，即使同一文件改写后长度不变', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-projection-'));
  const declarations = path.join(root, 'component');
  try {
    await fs.mkdir(declarations);
    await fs.writeFile(path.join(root, 'oh-uni-package.json'), '{"version":"fixture","apiVersion":"26"}');
    const common = path.join(declarations, 'common.d.ts');
    const firstText = 'declare class CommonAttribute { oldMethod(value: number): this; }';
    await fs.writeFile(common, firstText);
    const base = discoverParser();
    let parses = 0;
    const parser = { ...base, parse(...args) { parses++; return base.parse(...args); } };
    const first = await qualitySdk(parser, new Set(), declarations);
    assert.equal(parses, 1);
    const again = await qualitySdk(parser, new Set(), declarations);
    assert.equal(again.hash, first.hash);
    assert.equal(parses, 1);
    await fs.writeFile(common, firstText.replace('oldMethod', 'newMethod'));
    const changed = await qualitySdk(parser, new Set(), declarations);
    assert.equal(parses, 2);
    assert.notEqual(changed.hash, first.hash);
    assert.equal(changed.supports('Common', 'oldMethod'), false);
    assert.equal(changed.supports('Common', 'newMethod'), true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('SDK declaration index releases the backing source of names and versions', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-retention-'));
  const marker = '__quallensSdkRetentionIndex';
  async function fixture() {
    const component = path.join(root, 'component');
    await fs.mkdir(component);
    const text = '/*' + 'SDK declaration padding '.repeat(35000) + '*/\n' +
      'declare class CommonAttribute {\n/**\n * @since 26.0.000000000000000\n */\n' +
      'declarationRetentionMethod(value: number): this;\n属性名称用于跨境组件属性回归(value: number): this;\n}\n';
    await fs.writeFile(path.join(component, 'common.d.ts'), text);
    await fs.writeFile(path.join(component, 'text.d.ts'), 'declare class TextAttribute extends CommonAttribute {}');
    await fs.writeFile(path.join(root, 'oh-uni-package.json'), '{"version":"fixture","apiVersion":"26"}');
    return qualitySdk(discoverParser(), new Set(['Text']), component);
  }
  try {
    const sdk = await fixture();
    assert.deepEqual(sdk.missing, []);
    assert.equal(sdk.supports('Text', 'declarationRetentionMethod'), true);
    assert.equal(sdk.supports('Text', '属性名称用于跨境组件属性回归'), true);
    assert.deepEqual(sdk.memberVersion('Text', 'declarationRetentionMethod'),
      { since: '26.0.000000000000000', file: 'common.d.ts' });
    globalThis[marker] = sdk.declarations;
    // 堆快照会触发 GC，仅检验实际索引的引用关系，不计入 RSS 或耗时验收。
    const heap = JSON.parse(await fs.readFile(writeHeapSnapshot(path.join(root, 'index.heapsnapshot')), 'utf8'));
    const { node_fields: nf, edge_fields: ef, node_types: nt, edge_types: et } = heap.snapshot.meta;
    const nw = nf.length, ew = ef.length, type = nf.indexOf('type');
    const size = nf.indexOf('self_size'), count = nf.indexOf('edge_count');
    const edgeType = ef.indexOf('type'), edgeName = ef.indexOf('name_or_index'), to = ef.indexOf('to_node');
    const starts = [], { nodes, edges, strings } = heap;
    let offset = 0, index;
    for (let n = 0; n < nodes.length; n += nw) {
      starts[n / nw] = offset;
      for (let end = offset + nodes[n + count] * ew; offset < end; offset += ew)
        if (et[0][edges[offset + edgeType]] === 'property' && strings[edges[offset + edgeName]] === marker)
          index = edges[offset + to] / nw;
    }
    starts.push(offset);
    assert.notEqual(index, undefined, '未找到真实 SDK 索引');
    const pending = [index], visited = new Set(), retained = [];
    while (pending.length) {
      const n = pending.pop();
      if (visited.has(n)) continue;
      visited.add(n);
      const kind = nt[0][nodes[n * nw + type]];
      if (kind.includes('string') && nodes[n * nw + size] > 1024 * 1024)
        retained.push({ kind, bytes: nodes[n * nw + size] });
      for (let p = starts[n]; p < starts[n + 1]; p += ew) {
        const edge = et[0][edges[p + edgeType]], key = strings[edges[p + edgeName]];
        // 只沿索引数据与字符串父链，排除原型、函数上下文和引擎形状元数据。
        if ((edge === 'property' && key !== '__proto__') || edge === 'element' ||
            (edge === 'internal' && (key === 'table' || key === 'elements' ||
              (kind === 'array' && /^\d+$/.test(key)) ||
              (kind.includes('string') && ['parent', 'first', 'second'].includes(key)))))
          pending.push(edges[p + to] / nw);
      }
    }
    assert.deepEqual(retained, [], 'SDK 索引仍保留大段声明原文');
    assert.ok(visited.size > 10, '索引数据未完整遍历');
  } finally {
    delete globalThis[marker];
    await fs.rm(root, { recursive: true, force: true });
  }
});
async function inspect(text, targetApi = 26) {
  const run = await core.scan({ projectRoot, targetApi, files: [
    { file: 'validation/Rules.ets', text, revision: 'development', contentHash: contentHash(text) }
  ] });
  assert.deepEqual(run.errors, []);
  return run;
}
const page = (body, fields = '', methods = '') =>
  `@Entry @ComponentV2 struct Page { ${fields} ${methods} build() { Column() { ${body} } } }`;
async function has(text, id, expected = true) {
  const run = await inspect(text);
  assert.equal(run.findings.some(f => f.ruleId === id), expected, id);
  for (const f of run.findings) assert.ok(f.range.start >= 0 && f.range.end <= text.length);
}
test('渲染排序只命中有明确数组绑定的直接调用，保留原地与复制排序区别', async () => {
  const id = 'ARKUI-RENDER-ARRAY-SORT';
  const source = page(`ForEach(this.items.sort(), (n: number) => { Text(n.toString()) }, (n: number) => n.toString())
    Text(this.items.toSorted().length.toString())
    Text(this.custom.sort()).onClick(() => { this.items.sort(); })`,
  'items: number[] = [2, 1]; custom: Custom = new Custom();');
  const text = 'class Custom { sort(): string { return "custom"; } }\n' + source;
  const hits = (await inspect(text)).findings.filter(f => f.ruleId === id);
  assert.deepEqual(hits.map(f => text.slice(f.range.start, f.range.end)),
    ['this.items.sort()', 'this.items.toSorted()']);
  assert.notEqual(hits[0].message, hits[1].message);
  assert.ok(hits.every(f => f.severity === 'low'));
});

test('只在 SDK 列表键的直接求值中识别随机数和当前时间', async () => {
  const id = 'ARKUI-LIST-UNSTABLE-KEY';
  const positive = page(`ForEach(this.items, (n: number) => { Text(n.toString()).onClick(() => { Date.now(); }) },
    (n: number) => Math.random().toString() + Date.now().toString())`, 'items: number[] = [1, 2];');
  const hits = (await inspect(positive)).findings.filter(f => f.ruleId === id);
  assert.equal(hits.length, 1);
  assert.match(positive.slice(hits[0].range.start, hits[0].range.end), /Math\.random/);
  await has(page('ForEach(this.items, (n: number) => { Text(n.toString()) }, (n: number) => n.toString())',
    'items: number[] = [1, 2];'), id, false);
  await has('class Clock { now(): number { return 1; } }\nconst Date: Clock = new Clock();\n' +
    page('ForEach(this.items, (n: number) => { Text(n.toString()) }, (n: number) => Date.now().toString())',
      'items: number[] = [1, 2];'), id, false);
  await has(page(`ForEach(this.items, (n: number) => { Text(n.toString()) }, (n: number) => this.delegate(() => Math.random()))`,
    'items: number[] = [1, 2];', 'delegate(fn: () => number): string { return "stable"; }'), id, false);
});

test('渲染写入复用现有规则并精确定位响应式成员和索引', async () => {
  const id = 'ARKUI-STATE-RENDER-WRITE';
  const text = 'class Counter { value: number = 0; }\n' +
    page(`Text((this.model.value += 1).toString())
      Text((++this.points[0]).toString())
      Text((this.raw[0] += 1).toString()).onClick(() => { this.points[0]++; })`,
    '@Local model: Counter = new Counter(); @Local points: number[] = [0]; raw: number[] = [0];');
  const hits = (await inspect(text)).findings.filter(f => f.ruleId === id);
  assert.deepEqual(hits.map(f => text.slice(f.range.start, f.range.end)), ['this.model.value += 1', '++this.points[0]']);
});

test('image decode review honors explicit downsampling, vector sources and shadowed components', async () => {
  const id = 'ARKUI-IMAGE-DECODE-SIZE';
  await has(page('Image("large.jpg").width(80).height(80)'), id);
  for (const body of ['Image("large.jpg").sourceSize({width:80,height:80})', 'Image("large.jpg").autoResize(true)',
    'Image("icon.svg").width(80)', 'Image(this.pixelMap)', 'Text("Image(\\"large.jpg\\")")'])
    await has(page(body), id, false);
  await has('function Image(value: string): Object { return {}; }' + page('Image("large.jpg")'), id, false);
});
test('image quick fix never inserts an attribute before an existing autoResize', async () => {
  const result = await inspect(page('Image("large.jpg").autoResize(false)'));
  const finding = result.findings.find(item => item.ruleId === 'ARKUI-IMAGE-DECODE-SIZE');
  assert.ok(finding);
  assert.equal(finding.fixCapability, 'manual');
  assert.equal(finding.fixPlan, undefined);
});
test('animated layout state requires the same local reactive field and actual UIContext', async () => {
  const id = 'ARKUI-ANIMATION-LAYOUT';
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { this.getUIContext().animateTo({duration:200}, () => { this.w = 160; }); }'), id);
  await has(page('Text("x").scale({x:this.w,y:this.w})', '@Local w: number = 1;',
    'play() { this.getUIContext().animateTo({duration:200}, () => { this.w = 2; }); }'), id, false);
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { other.animateTo({}, () => { this.w = 160; }); }'), id, false);
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { this.getUIContext().animateTo({}, () => { setTimeout(() => { this.w = 160; }, 100); }); }'), id, false);
});
test('disappear state writes and lifecycle animations are detected; nonreactive cleanup is allowed', async () => {
  await has(page('Text("x")', '@Local count: number = 0;', 'aboutToDisappear() { this.count++; }'),
    'ARKUI-DISAPPEAR-STATE-WRITE');
  await has(page('Text("x")', 'private live: boolean = true;', 'aboutToDisappear() { this.live = false; }'),
    'ARKUI-DISAPPEAR-STATE-WRITE', false);
  await has(page('Text("x")', '', 'aboutToAppear() { this.getUIContext().animateTo({}, () => {}); }'),
    'ARKUI-LIFECYCLE-ANIMATION');
  await has(page('Text("x")', '', 'async aboutToDisappear() { await Promise.resolve(); }'),
    'ARKUI-DISAPPEAR-ASYNC');
});
test('interval ownership checks matching handles through local cleanup methods', async () => {
  const id = 'ARKUI-INTERVAL-NOT-CLEARED', field = 'private timer: number = -1; @Local n: number = 0;';
  const start = 'aboutToAppear() { this.timer = setInterval(() => { this.n++; }, 100); }';
  const alias = 'aboutToAppear() { const t = setInterval(() => { this.n++; }, 100); this.timer = t; }';
  await has(page('Text(String(this.n))', field, alias + 'aboutToDisappear() { this.stop(); } stop() { clearInterval(this.timer); }'), id, false);
  await has(page('Text(String(this.n))', field, alias + 'aboutToDisappear() { clearInterval(this.other); }'), id);
  await has(page('Text(String(this.n))', field, start), id);
  await has(page('Text(String(this.n))', field, 'aboutToAppear() { this.timer = setInterval(() => this.n++, 100); this.timer = setInterval(() => this.n++, 200); } aboutToDisappear(){clearInterval(this.timer);}'), id);
  for (const clearFirst of [false, true]) {
    const replace = 'aboutToAppear() { const a = setInterval(() => this.n++, 100); this.timer = a; ' +
      (clearFirst ? 'clearInterval(this.timer); ' : '') +
      'const b = setInterval(() => this.n++, 200); this.timer = b; } aboutToDisappear(){clearInterval(this.timer);}';
    await has(page('Text(String(this.n))', field, replace), id, !clearFirst);
  }
  await has(page('Text(String(this.n))', field, start + 'aboutToDisappear(){if(this.n > 3){clearInterval(this.timer);}}'), id);
  await has(page('Text(String(this.n))', field, start +
    'aboutToDisappear() { this.stop(); } stop() { clearInterval(this.timer); }'), id, false);
  await has(page('Text(String(this.n))', field, start +
    'aboutToDisappear() { clearInterval(this.other); }'), id);
  await has(page('Text("x")', field,
    'aboutToAppear() { this.timer = setInterval(() => console.info("x"), 100); }'), id, false);
});
test('emitter cleanup matches event and callback identity', async () => {
  const prefix = "import { emitter as bus } from '@kit.BasicServicesKit';";
  const fields = '@Local n: number = 0; callback = () => { this.n++; };';
  const start = 'aboutToAppear() { bus.on({eventId:77}, this.callback); }';
  const id = 'ARKUI-EMITTER-NOT-RELEASED';
  await has(prefix + page('Text(String(this.n))', fields, start), id);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(77, this.callback); }'), id, false);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(78, this.callback); }'), id);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(77, () => {}); }'), id);
});
test('跨方法清理链识别资源生命周期线索，并对未配对清理保留低置信度发现', async () => {
  const id = 'ARKUI-LISTENER-NOT-OFF';
  const fields = '@Local n: number = 0; private eventHub = new EventHub(); private onEvent = () => { this.n++; };';
  const start = 'aboutToAppear() { this.bind(); } private bind() { this.eventHub.on("tick", this.onEvent); }';
  await has(page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { this.release(); } private release() { this.cleanup(); }' +
    ' private cleanup() { this.eventHub.off("tick", this.onEvent); }'), id, false);
  await has(page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { this.release(); } private release() { this.cleanup(); }' +
    ' private cleanup() { this.eventHub.off("other", this.onEvent); }'), id);
  const leak = await inspect(page('Text(String(this.n))', fields, start), 26);
  const finding = leak.findings.find(item => item.ruleId === id);
  assert.ok(finding);
  assert.ok(finding.confidence < 1, '缺少清理是线索，不伪装成确定泄漏');
});
test('persistent demo covers all seven new rules without flagging the lifecycle control', async () => {
  const files = await Promise.all(['ResourceLabExamples.ets', 'LifecycleLabExamples.ets'].map(async name => {
    const file = `entry/src/main/ets/components/${name}`;
    const text = await fs.readFile(path.join(projectRoot, file), 'utf8');
    return { file, text, revision: 'development', contentHash: contentHash(text) };
  }));
  const run = await core.scan({ projectRoot, targetApi: 26, files });
  assert.deepEqual(run.errors, []);
  for (const suffix of ['IMAGE-DECODE-SIZE', 'ANIMATION-LAYOUT', 'DISAPPEAR-ASYNC', 'DISAPPEAR-STATE-WRITE',
    'LIFECYCLE-ANIMATION', 'INTERVAL-NOT-CLEARED', 'EMITTER-NOT-RELEASED'])
    assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-' + suffix), suffix);
  const controlEnd = files[1].text.indexOf('// These are deliberately');
  assert.equal(run.findings.filter(f => f.file === files[1].file && f.range.start < controlEnd &&
    ['ARKUI-INTERVAL-NOT-CLEARED', 'ARKUI-EMITTER-NOT-RELEASED'].includes(f.ruleId)).length, 0);
});
test('rule library has 60 distinct mechanisms, complete fields and reproducible JSON/Markdown identity', () => {
  assert.equal(typeof core.faultRuleLibrary, 'function');
  const library = core.faultRuleLibrary();
  assert.equal(library.schema, 'quallens.fault-rules/1.0');
  assert.ok(library.counts.mechanisms >= 60);
  assert.ok(library.counts.total >= 50);
  assert.equal(library.counts.total, library.rules.length);
  assert.equal(library.counts.mechanisms + library.counts.signals + library.counts.faultClassifications +
    library.counts.staticRisks + library.counts.procedures, library.counts.total);
  assert.equal(new Set(library.rules.map(r => r.id)).size, library.rules.length);
  for (const r of library.rules) {
    for (const key of ['id', 'title', 'phenomenon', 'rootCause', 'osVersions']) assert.ok(r[key]?.trim(), `${r.id}.${key}`);
    for (const key of ['triggerConditions', 'locate', 'fix', 'codeFeatures', 'references']) assert.ok(r[key]?.length, `${r.id}.${key}`);
    assert.ok(['high', 'medium', 'low'].includes(r.severity));
  }
  assert.equal(library.contentHash, core.faultRuleLibrary().contentHash);
  const md = core.renderFaultRulesMarkdown(library);
  assert.ok(md.includes(library.contentHash));
  for (const r of library.rules) assert.ok(md.includes(`## ${r.id} ·`), r.id);
  assert.ok(library.rules.some(r => r.examples.some(e => e.kind === 'observed-log')));
  assert.ok(library.rules.some(r => r.tags.includes('ohpm')));
  assert.ok(library.rules.some(r => r.tags.includes('lifecycle')));
  assert.ok(library.rules.filter(r => r.examples.some(e => e.kind === 'official-case')).length >= 7,
    'published official log excerpts must retain source identity separately from synthetic examples');
});
test('official procedure references bind to current official snapshot hashes', async () => {
  const library = core.faultRuleLibrary();
  const catalogs = [];
  for (const directory of ['best-practices', 'deveco', 'capabilities', 'openharmony']) {
    const catalog = JSON.parse(await fs.readFile(`packages/core/resources/official/${directory}/sources.json`, 'utf8'));
    for (const item of catalog) catalogs.push(item);
  }
  const byUrl = new Map(catalogs.map(item => [item.url, item.textHash]));
  const officialRules = library.rules.filter(rule => rule.tags.includes('official'));
  assert.ok(officialRules.length >= 10);
  for (const rule of officialRules) {
    assert.ok(Array.isArray(rule.reproduce), rule.id);
    assert.ok(Array.isArray(rule.impactScope), rule.id);
    assert.ok(rule.references.length, rule.id);
    for (const reference of rule.references) {
      if (!reference.source.startsWith('https://developer.huawei.com/consumer/cn/doc/')) continue;
      assert.ok(byUrl.has(reference.source), `${rule.id}: ${reference.source}`);
      assert.equal(reference.contentHash, byUrl.get(reference.source), `${rule.id}: ${reference.source}`);
    }
  }
  const markdown = core.renderFaultRulesMarkdown(library);
  assert.match(markdown, /复现步骤：/);
  assert.match(markdown, /影响范围：/);
  assert.match(markdown, /官方来源未提供复现步骤/);
});
test('eight added TSan/FDSan fault procedures retain official provenance and never claim automatic detection', async () => {
  const library = core.faultRuleLibrary();
  const expected = ['PROC-TSAN-MEMORY-RACE', 'PROC-TSAN-VPTR-RACE', 'PROC-TSAN-CONCURRENT-FREE',
    'PROC-TSAN-SIGNAL-ERRNO', 'PROC-TSAN-SIGNAL-UNSAFE', 'PROC-TSAN-DOUBLE-UNLOCK',
    'PROC-FDSAN-OWNED-CLOSE', 'PROC-FDSAN-OWNER-EXCHANGE'];
  for (const id of expected) {
    const rule = library.rules.find(rule => rule.id === id);
    assert.ok(rule, id);
    assert.equal(rule.classification, 'procedure');
    assert.equal(rule.detector, null);
    assert.ok(rule.references.some(reference => reference.source.startsWith('https://developer.huawei.com/')));
    assert.ok(rule.triggerConditions.length && rule.locate.length && rule.fix.length);
  }
});
test('team rules are validated and cannot replace built-ins or claim an automatic detector', () => {
  assert.equal(typeof core.faultRuleLibrary, 'function');
  const base = core.faultRuleLibrary();
  const custom = { ...structuredClone(base.rules[0]), id: 'TEAM-ORDER-CACHE', detector: null, classification: 'procedure' };
  const extended = core.faultRuleLibrary([custom]);
  assert.equal(extended.rules.length, base.rules.length + 1);
  assert.notEqual(extended.contentHash, base.contentHash);
  for (const rule of [base.rules[0], { ...custom, detector: 'made-up' }, { ...custom, rootCause: '' },
    { ...custom, extra: true }, { ...custom, references: [] }])
    assert.throws(() => core.faultRuleLibrary([rule]), /FAULT_RULE/);
  assert.throws(() => core.faultRuleLibrary([custom, custom]), /FAULT_RULE/);
});
test('per-rule metrics preserve missing and incorrect outcomes in the denominator', () => {
  const cases = [{ id: 's', task: 'scan', input: 's.ets', inputHash: contentHash('s'),
    expectedFindings: [{ ruleId: 'A', file: 's.ets', start: 0, end: 10 }] },
  { id: 'c', task: 'crash', input: 'c.log', inputHash: contentHash('c'), expectedPattern: 'B' }];
  const metrics = core.evaluateOutcomes(cases, [{ id: 's', status: 'completed',
    findings: [{ ruleId: 'Z', file: 's.ets', range: { start: 0, end: 10 } }] }]);
  assert.ok(Array.isArray(metrics.byRule));
  assert.deepEqual(metrics.byRule.find(r => r.ruleId === 'A'), { task: 'scan', ruleId: 'A', expected: 1, matched: 0, falsePositives: 0, rate: 0 });
  assert.equal(metrics.byRule.find(r => r.ruleId === 'Z').falsePositives, 1);
  assert.equal(metrics.byRule.find(r => r.ruleId === 'B').expected, 1);
});
test('Hvigor exposes a separate offline fault-rule export task', () => {
  const tasks = [];
  quallensQuality({ required: false }).apply({ getNodeDir: () => ({ filePath: projectRoot }),
    registerTask: task => tasks.push(task), afterNodeEvaluate: () => {} });
  assert.ok(tasks.some(t => t.name === 'quallensFaultRules'));
});
test('native workbench reads rules without loading the full corpus and binds each read to its catalog hash', async () => {
  const queries = new WorkbenchQueries(projectRoot, async () => { throw Error('corpus not needed'); });
  const catalog = await queries.read({ operation: 'knowledge.rules', offset: 0, limit: 10 });
  assert.equal(catalog.items.length, 10);
  assert.ok(catalog.ruleCatalog);
  const item = catalog.items[0];
  const read = await queries.read({ operation: 'knowledge.rules', id: item.id, sourceHash: item.sourceHash });
  assert.equal(read.rule.id, item.id);
  assert.match(read.text, /根因：/);
  await assert.rejects(queries.read({ operation: 'knowledge.rules', id: item.id, sourceHash: '0'.repeat(64) }), /STALE/);
  await assert.rejects(queries.read({ operation: 'knowledge.rules', offset: -1 }), /ARGUMENT/);
});
test('team library file rejects malformed data and symlinks without partial application', async () => {
  // Ordinary filesystem fixture, not another HarmonyOS project.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-rule-data-'));
  const file = path.join(root, 'quallens.fault-rules.json');
  try {
    const builtin = await core.loadFaultRuleLibrary(root);
    await fs.writeFile(file, '{"schema":"wrong","rules":[]}');
    await assert.rejects(core.loadFaultRuleLibrary(root), /FAULT_RULE/);
    await fs.unlink(file);
    await fs.symlink(path.join(root, 'other.json'), file);
    await assert.rejects(core.loadFaultRuleLibrary(root), /FAULT_RULE_READ/);
    await fs.unlink(file);
    const rule = { ...builtin.rules[0], id: 'TEAM-LOCAL-RULE', detector: null, classification: 'procedure' };
    await fs.writeFile(file, JSON.stringify({ schema: builtin.schema, rules: [rule] }));
    assert.equal((await core.loadFaultRuleLibrary(root)).counts.team, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('project scan covers service cards and atomic service identity without inventing card behavior', async () => {
  const context = await core.projectContext(projectRoot, {
    'AppScope/app.json5': '{ app: { bundleType: "atomicService" } }'
  });
  assert.equal(context.status, 'ready');
  assert.equal(context.bundleType, 'atomicService');
  const run = await core.scan({ projectRoot, targetApi: 26, files: [], scanScope: 'project' });
  const dimension = run.data.qualityDimensions.find(d => d.id === 'component-spec');
  const config = 'entry/src/main/resources/base/profile/form_config.json';
  assert.ok(dimension.checkedFiles.includes(config));
  assert.ok(dimension.missing.some(message => /服务卡片/.test(message)));
  assert.equal(run.findings.some(f => f.ruleId.startsWith('CARD-FORM')), false);
  const app = JSON.stringify({ app: { bundleType: 'atomicService' } });
  const invalid = JSON.stringify({ forms: [{ name: 'card', description: 'd', src: 'ets/widget/pages/WidgetCard.ets',
    uiSyntax: 'arkts', defaultDimension: '4*4', supportDimensions: ['2*4'] }] });
  const run2 = await core.scan({ projectRoot, targetApi: 26, files: [], scanScope: 'project', qualityFiles: [
    { file: 'AppScope/app.json5', text: app, revision: 'test', contentHash: contentHash(app) },
    { file: config, text: invalid, revision: 'test', contentHash: contentHash(invalid) }] });
  const dimension2 = run2.data.qualityDimensions.find(d => d.id === 'component-spec');
  assert.ok(dimension2.missing.some(message => /元服务/.test(message)));
  assert.ok(run2.findings.some(f => f.ruleId === 'CARD-FORM-DIMENSION'));
});
const exportAt = process.argv.indexOf('--export');
if (exportAt >= 0) {
  const output = process.argv[exportAt + 1];
  if (!output || !(await fs.stat(output)).isDirectory()) throw Error('FAULT_RULE_EXPORT_DIRECTORY');
  const library = await core.loadFaultRuleLibrary(projectRoot);
  const json = JSON.stringify(library, null, 2) + '\n', markdown = core.renderFaultRulesMarkdown(library);
  await fs.writeFile(path.join(output, 'fault-rules.json'), json);
  await fs.writeFile(path.join(output, 'fault-rules.md'), markdown);
  console.log(JSON.stringify({ export: path.resolve(output), counts: library.counts, contentHash: library.contentHash,
    artifacts: { 'fault-rules.json': contentHash(json), 'fault-rules.md': contentHash(markdown) } }));
}

test('ArkTS contract rules detect syntax-level violations and allow legal constructs', async () => {
  await has('const value: any = 1;', 'ARKTS-NO-ANY-UNKNOWN');
  await has('const value: string = "x";', 'ARKTS-NO-ANY-UNKNOWN', false);
  await has('const { a } = obj;', 'ARKTS-NO-DESTRUCTURING');
  await has('const a = obj.a;', 'ARKTS-NO-DESTRUCTURING', false);
  await has('const fn = function() { return 1; };', 'ARKTS-NO-FUNC-EXPRESSION');
  await has('const fn = () => 1;', 'ARKTS-NO-FUNC-EXPRESSION', false);
  await has('function outer() { function inner() { return 1; } return inner(); }', 'ARKTS-NO-NESTED-FUNC');
  await has('async function load() { return 1; }', 'ARKTS-ASYNC-RETURN-TYPE');
  await has('async function load(): Promise<number> { return 1; }', 'ARKTS-ASYNC-RETURN-TYPE', false);
  await has('class A { static f() { return this; } }', 'ARKTS-STATIC-THIS');
  await has('class A { f() { return this; } }', 'ARKTS-STATIC-THIS', false);
  await has('class A { constructor(private x: number) {} }', 'ARKTS-CTOR-PROP-DECL');
  await has('interface A { [key: string]: number }', 'ARKTS-INDEX-SIGNATURE');
  await has('type A = B & C;', 'ARKTS-INTERSECTION-TYPE');
  await has('type A = Pick<B, "x">;', 'ARKTS-UNSUPPORTED-UTILITY-TYPE');
  await has('@Component struct A { }', 'ARKTS-COMPONENT-BUILD');
  await has('@Entry struct A { build() {} }', 'ARKTS-ENTRY-DECORATOR');
});

test('ArkUI extra rules cover rendering, container, Param and watcher contracts', async () => {
  const fields = '@Local items: string[] = [];';
  await has(page('ForEach(this.items, (item: string) => { Text(item) })', fields), 'ARKUI-FOREACH-MISSING-KEY');
  await has(page('ForEach(this.items, (item: string) => { Text(item) }, (item: string) => item)', fields), 'ARKUI-FOREACH-MISSING-KEY', false);
  await has(page('Scroll() { LazyForEach(this.source, (item: string) => { Text(item) }) }'), 'ARKUI-LAZYFOREACH-IN-SCROLL');
  await has(page('List() { LazyForEach(this.source, (item: string) => { Text(item) }) }'), 'ARKUI-LAZYFOREACH-IN-SCROLL', false);
  await has(page('List() { Text("x") }'), 'ARKUI-LIST-CHILD');
  await has(page('List() { ListItem() { Text("x") } }'), 'ARKUI-LIST-CHILD', false);
  await has(page('Grid() { Text("x") }'), 'ARKUI-GRID-CHILD');
  await has(page('Grid() { GridItem() { Text("x") } }'), 'ARKUI-GRID-CHILD', false);
  await has(page('WaterFlow() { Text("x") }'), 'ARKUI-WATERFLOW-CHILD');
  await has(page('WaterFlow() { FlowItem() { Text("x") } }'), 'ARKUI-WATERFLOW-CHILD', false);
  await has('@Component struct Page { build() { Column() { Repeat([1]).each(() => { Text("x") }) } } }', 'ARKUI-REPEAT-V1');
  await has('@ComponentV2 struct Page { build() { Column() { Repeat([1]).each(() => { Text("x") }) } } }', 'ARKUI-REPEAT-V1', false);
  await has('@ComponentV2 struct Page { build() { Column() { Repeat([1]).each(() => { Text("x") }).cachedCount(3) } } }', 'ARKUI-REPEAT-CACHED-COUNT');
  await has('@ComponentV2 struct Page { @Param value: string = ""; build() { Button("x").onClick(() => { this.value = "y"; }) } }', 'ARKUI-PARAM-MUTATION');
  await has(page('Image("https://example.com/a.png").syncLoad(true)'), 'ARKUI-SYNC-LOAD-IMAGE');
  await has(page('Image("https://example.com/a.png").syncLoad(false)'), 'ARKUI-SYNC-LOAD-IMAGE', false);
  await has('import { hiAppEvent } from "@kit.PerformanceAnalysisKit"; @ComponentV2 struct Page { aboutToAppear() { hiAppEvent.addWatcher({ name: "x" }); } build() { Text("x") } }', 'ARKUI-HIAPP-WATCHER-LEAK');
  const watcherPrefix = 'import { hiAppEvent } from "@kit.PerformanceAnalysisKit"; ';
  const first = 'hiAppEvent.addWatcher(this.first);';
  await has(watcherPrefix + page('Text("x")', '', `aboutToAppear() { ${first} } aboutToDisappear() { hiAppEvent.removeWatcher(this.first); }`),
    'ARKUI-HIAPP-WATCHER-LEAK', false);
  const savedWatcher = 'private watcher: hiAppEvent.Watcher | undefined;';
  const saveAndRegister = 'aboutToAppear() { const active = { name: "x" }; this.watcher = active; hiAppEvent.addWatcher(active); }';
  const literalPaired = await inspect(watcherPrefix + page('Text("x")', savedWatcher,
    saveAndRegister + ' aboutToDisappear() { hiAppEvent.removeWatcher(this.watcher!); }'));
  assert.equal(literalPaired.findings.filter(item => item.ruleId === 'ARKUI-HIAPP-WATCHER-LEAK').length, 0);
  const literalPairedElsewhere = await inspect(watcherPrefix + page('Text("x")', savedWatcher,
    saveAndRegister + ' aboutToDisappear() { this.cleanUp(); } cleanUp() { hiAppEvent.removeWatcher(this.watcher!); }'));
  assert.equal(literalPairedElsewhere.findings.filter(item => item.ruleId === 'ARKUI-HIAPP-WATCHER-LEAK').length, 0);
  const literalUnpaired = await inspect(watcherPrefix + page('Text("x")', savedWatcher,
    saveAndRegister + ' aboutToDisappear() { hiAppEvent.removeWatcher(this.other); }'));
  assert.equal(literalUnpaired.findings.filter(item => item.ruleId === 'ARKUI-HIAPP-WATCHER-LEAK').length, 1);
  const oneMissing = await inspect(watcherPrefix + page('Text("x")', '', `
    aboutToAppear() { ${first} hiAppEvent.addWatcher(this.second); hiAppEvent.removeWatcher(this.second); }
    aboutToDisappear() { this.cleanUp(); } cleanUp() { hiAppEvent.removeWatcher(this.first); }`));
  assert.equal(oneMissing.findings.filter(item => item.ruleId === 'ARKUI-HIAPP-WATCHER-LEAK').length, 1);
  await has(page('Text("x").onTouch((event) => { const x = event.touches[0].screenX; })'), 'ARKUI-DEPRECATED-TOUCH-COORD');
  await has(page('Text("x").clip(new Rect())'), 'ARKUI-DEPRECATED-CLIP-MASK');
});

test('watcher 规则区分真实 SDK 绑定、确定退订和无法证明的扩展分支', async () => {
  const rule = 'ARKUI-HIAPP-WATCHER-LEAK';
  const kit = 'import { hiAppEvent as events, FaultLogExtensionAbility } from "@kit.PerformanceAnalysisKit"; ';
  const fields = 'private watcher = { name: "faults" }; private enabled: boolean = false;';
  const setup = 'aboutToAppear() { events.addWatcher(this.watcher); }';
  await has(kit + page('Text("x")', fields, 'aboutToAppear(events: Observer) { events.addWatcher(this.watcher); }'), rule, false);
  await has(kit + page('Text("x")', fields, setup +
    'aboutToDisappear() { const events = this.fake; events.removeWatcher(this.watcher); }'), rule);
  await has(kit + page('Text("x")', fields, setup +
    'aboutToDisappear() { this.defer(() => events.removeWatcher(this.watcher)); }'), rule);
  await has(kit + page('Text("x")', fields, setup +
    'aboutToDisappear() { const active = this.watcher; events.removeWatcher(active); }'), rule, false);
  await has(kit + page('Text("x")', fields, setup +
    'aboutToDisappear() { let active = this.watcher; active = this.other; events.removeWatcher(active); }'), rule);
  const extension = cleanup => kit + `class Receiver extends FaultLogExtensionAbility { ${fields}
    onFaultReportReady() { events.addWatcher(this.watcher); }
    onDisconnect() { this.stop(); } private stop() { ${cleanup} } }`;
  await has(extension('events.removeWatcher(this.watcher);'), rule, false);
  const conditional = (await inspect(extension('if (this.enabled) { events.removeWatcher(this.watcher); }')))
    .findings.filter(item => item.ruleId === rule);
  assert.equal(conditional.length, 1);
  assert.ok(conditional[0].confidence <= 0.65);
  assert.match(conditional[0].message, /分支/);
  await has(extension(''), rule);
  const delayed = cleanup => kit + page('Text("x")',
    fields + ' private delayed = { name: "delayed" }; private api: number = 20;',
    `aboutToAppear() { events.addWatcher(this.watcher); if (this.api >= 21) events.addWatcher(this.delayed); }
     aboutToDisappear() { events.removeWatcher(this.watcher); ${cleanup} }`);
  const delayedGuard = (await inspect(delayed('if (this.api >= 21) events.removeWatcher(this.delayed);')))
    .findings.filter(item => item.ruleId === rule);
  assert.equal(delayedGuard.length, 1, '普通退订已证明，API 保护下的延迟分支单列待复核');
  assert.ok(delayedGuard[0].confidence <= 0.65);
  await has(delayed('events.removeWatcher(this.delayed);'), rule, false);
});

test('skill-derived rules carry source metadata without runtime skill reads', async () => {
  const run = await inspect('const value: any = 1;');
  const finding = run.findings.find(f => f.ruleId === 'ARKTS-NO-ANY-UNKNOWN');
  assert.ok(finding?.ruleSource);
  assert.equal(finding.ruleSource.skill, 'arkts-grammar-standards');
  assert.match(finding.ruleSource.path, /quick-rules/);
  assert.match(finding.ruleSource.hash, /^[a-f0-9]{64}$/);
  const sources = core.qualityRuleSources();
  for (const id of ['ARKTS-NO-ANY-UNKNOWN', 'ARKUI-FOREACH-MISSING-KEY', 'ARKUI-LIST-CHILD', 'ARKUI-PARAM-MUTATION',
    'ARKUI-HIAPP-WATCHER-LEAK'])
    assert.ok(sources[id], id);
});

test('performance batch 2 covers lifecycle, monitor, visibility, trace and preventDefault risks', async () => {
  await has(page('Text("x")', '', 'aboutToAppear() { JSON.parse("{}"); }'), 'ARKUI-STARTUP-SYNC-WORK');
  await has(page('Text("x")', '', 'aboutToReuse(params: Record<string, Object>) { JSON.stringify(params); }'), 'ARKUI-REUSE-HEAVY-WORK');
  await has(page('Text("x")', '@Local value: string = "";', '@Monitor("value") onValue() { JSON.parse("{}"); }'), 'ARKUI-MONITOR-SYNC-WORK');
  await has(page('List() { ListItem() { Text("x").onVisibleAreaChange([0.0, 1.0], (visible: boolean) => {}) } }'), 'ARKUI-ONVISIBLE-LIST');
  await has('import { hiTraceChain } from "@kit.PerformanceAnalysisKit"; @ComponentV2 struct Page { aboutToAppear() { hiTraceChain.begin("x"); } build() { Text("x") } }', 'ARKUI-HITRACE-UNPAIRED');
  await has('import { hiTraceChain } from "@kit.PerformanceAnalysisKit"; @ComponentV2 struct Page { aboutToAppear() { const id = hiTraceChain.begin("x"); hiTraceChain.end(id); } build() { Text("x") } }', 'ARKUI-HITRACE-UNPAIRED', false);
  await has(page('Text("x").onClick((event) => { event.preventDefault(); })'), 'ARKUI-PREVENTDEFAULT-UNSUPPORTED');
  await has(page('Hyperlink("https://example.com").onClick((event) => { event.preventDefault(); })'), 'ARKUI-PREVENTDEFAULT-UNSUPPORTED', false);
});

test('concurrency review covers worker lifecycle, worker UI code, @Concurrent this and TaskPool loops', async () => {
  const worker = "import worker from '@ohos.worker';";
  await has(worker + page('Column() {}', 'private w = new worker.ThreadWorker("entry/ets/workers/Worker.ets");'),
    'ARKUI-WORKER-NOT-TERMINATED');
  await has(worker + page('Column() {}', 'private w = new worker.ThreadWorker("entry/ets/workers/Worker.ets");',
    'aboutToDisappear() { this.w.terminate(); }'), 'ARKUI-WORKER-NOT-TERMINATED', false);
  await has(worker + 'const workerPort = worker.workerPort;' + page('Column() {}'),
    'ARKUI-WORKER-UI-CODE');
  await has('@Concurrent function work() { return this.value; }', 'ARKUI-CONCURRENT-THIS');
  await has('@Concurrent function work(v: number) { return v; }', 'ARKUI-CONCURRENT-THIS', false);
  const taskpool = "import taskpool from '@ohos.taskpool'; @Concurrent function work() {}";
  await has(taskpool + page('Column() { ForEach([1, 2], (i: number) => { taskpool.execute(work); }) }'),
    'ARKUI-TASKPOOL-IN-LOOP');
  await has(taskpool + page('Column() {}', '', 'run() { taskpool.execute(work); }'), 'ARKUI-TASKPOOL-IN-LOOP', false);
});

test('deprecated SDK API review uses the installed SDK declarations and kit re-exports', async () => {
  const deprecated = await inspect("import fileio from '@ohos.fileio';\nexport function f() { fileio.openSync('/x', 0); }");
  const finding = deprecated.findings.find(f => f.ruleId === 'ARKTS-DEPRECATED-API');
  assert.ok(finding, 'deprecated @ohos.fileio.openSync must be reported');
  assert.match(finding.message, /openSync/);
  assert.match(finding.suggestion, /@ohos\.file\.fs/);
  const safe = await inspect("import { fileIo } from '@kit.CoreFileKit';\nexport function f() { fileIo.openSync('/x', fileIo.OpenMode.READ_ONLY); }");
  assert.ok(!safe.findings.some(f => f.ruleId === 'ARKTS-DEPRECATED-API'), 'current @kit.CoreFileKit binding is not deprecated');
  // 目标 API 低于声明废弃版本时，接口在编译目标上仍然有效，单独成规则而不是写成现行废弃。
  const ahead = await inspect("import fileio from '@ohos.fileio';\nexport function f() { fileio.openSync('/x', 0); }", 8);
  const future = ahead.findings.find(f => f.ruleId === 'ARKTS-DEPRECATED-API-AHEAD');
  assert.ok(future, 'deprecated since 9 under target API 8 must be reported as ahead');
  assert.match(future.message, /目标 API 为 8/);
  assert.equal(future.confidence, 0.6);
  assert.ok(!ahead.findings.some(f => f.ruleId === 'ARKTS-DEPRECATED-API'), 'ahead deprecation must not use the active rule');
  const active = await inspect("import fileio from '@ohos.fileio';\nexport function f() { fileio.openSync('/x', 0); }", 9);
  assert.ok(active.findings.some(f => f.ruleId === 'ARKTS-DEPRECATED-API'), 'target API at the deprecation version is active');
});
