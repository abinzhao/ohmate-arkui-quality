import test, { after } from 'node:test';
import './docs-cache-cases.mjs';
import './docs-bridge-identity.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnDeveco } from './cli-path.mjs';
import { randomUUID } from 'node:crypto';
import { contentHash } from '../../contracts/src/index.ts';
import { executeTask, discoverFiles, projectContext, withinRoot, redact, DOCS_MANIFEST_SCHEMA, exampleStruct, docs,
  renderDocsJson, renderDocsOutputs, attachTaskReport, previewNativeComponent, stageNativeComponent } from '../../core/src/index.ts';
import { exampleCompilePlan, attributeExampleBuild, recordExampleCompilation, verifyExamples } from '../../hvigor-plugin/src/examples.ts';
import * as compiler from '../../hvigor-plugin/src/examples.ts';

// Real docs extraction over this project's components/utils. Compilation itself runs only with --live-build.
const fixtureProject = path.resolve('packages/QualLensDebugKit');
const projectAt = process.argv.indexOf('--project');
if (projectAt >= 0 && (!process.argv[projectAt + 1] || !process.argv.includes('--live-build')))
  throw Error('A real --project requires --live-build');
const project = projectAt >= 0 ? path.resolve(process.argv[projectAt + 1]) : fixtureProject;

const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-docs-suite-'));
after(() => fs.rm(cacheDirectory, { recursive: true, force: true }));

test('单文件文档不把未选择的页面或卡片当作缺失', async () => {
  const file = 'entry/src/main/ets/components/LabExamples.ets';
  const text = await fs.readFile(path.join(fixtureProject, file), 'utf8');
  const input = { projectRoot: fixtureProject, files: [{ file, text, revision: 'single', contentHash: contentHash(text) }],
    cacheDirectory };
  const single = await executeTask('docs', { ...input, scanScope: 'current-file' });
  assert.equal(single.status, 'completed', single.missing.join('; '));
  assert.ok(single.data.symbols.length > 0);
  assert.deepEqual(single.data.pages, []);
  assert.deepEqual(single.data.cards, []);
  const projectReport = await executeTask('docs', input);
  assert.equal(projectReport.status, 'incomplete');
  assert.ok(projectReport.missing.some(item => item.includes('pages/Index')));
});

test('公共欠账独立计算说明和可编译示例，保留受控重导出、合法必选 slot 与过期回执', async () => {
  const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });
  const file = 'entry/src/main/ets/components/Public.ets';
  const entry = 'entry/src/main/ets/components/Index.ets';
  const run = await docs({ projectRoot: project, targetApi: 24, files: [
    snapshot(file, `/** 展示公开组件。 */
      @Component export struct Legacy { @Prop caption: string = 'seed'; build() { Text(this.caption) } }
      @ComponentV2 export struct Required {
        @BuilderParam @Require content: () => void;
        @Param labelWidth: number = 144;
        @Require @Param caption: string;
        build() { Column() { this.content() }.width(this.labelWidth) }
      }
      @ComponentV2 struct Private { build() { Text('internal') } }
      export function generic<T>(input: T): T { return input; }`),
    snapshot(entry, "export { Required as PublicSlot } from './Public';")
  ] });
  const rows = run.data.debt.rows;
  const slot = rows.find(item => item.name === 'Required');
  const legacy = rows.find(item => item.name === 'Legacy');
  assert.deepEqual(run.data.debt.summary, { publicSymbols: 3, documented: 1, runnableExamples: 2, compiledExamples: 0 });
  assert.ok(!rows.some(item => item.name === 'Private'));
  assert.ok(slot.entries.some(item => item.file === entry && item.name === 'PublicSlot'));
  assert.equal(slot.exampleStatus, 'unverified');
  const slotPage = run.data.examples.find(item => item.symbolId === slot.id).text;
  assert.match(slotPage, /content: this.sampleContent/);
  assert.match(slotPage, /caption: 'QualLens example'/);
  assert.doesNotMatch(slotPage, /labelWidth:/, '让示例使用组件声明的 144vp 宽度');
  assert.equal(legacy.exampleStatus, 'unverified');
  assert.match(run.data.examples.find(item => item.symbolId === legacy.id).text, /\n@Component\nstruct/);
  const sample = run.data.examples.find(item => item.symbolId === slot.id);
  const sdk = compiler.exampleCompilerSdk({ sdkInfo: 'false:26:26.0.0.105:Release', compileSdkVersion: 26,
    compatibleSdkVersion: 20, etsLoaderVersion: '26.0.0.105', etsLoaderReleaseType: 'Release' });
  const receipt = recordExampleCompilation(run, [sample], { targetApi: 24, sdk, exitCode: 0 }, '');
  assert.equal(run.data.debt.rows.find(item => item.id === slot.id).exampleStatus, 'passed');
  assert.equal(receipt.targetApi, 24);
  assert.equal(receipt.sdk.compileApi, 26);
  receipt.targetApi = 25;
  renderDocsOutputs(run);
  assert.equal(run.data.debt.rows.find(item => item.id === slot.id).exampleStatus, 'stale');
  receipt.targetApi = 24;
  sample.text += '\n// changed example';
  renderDocsOutputs(run);
  assert.equal(run.data.debt.rows.find(item => item.id === slot.id).exampleStatus, 'stale');
  assert.deepEqual(JSON.parse(run.data.json).debt, run.data.debt);
  assert.match(run.data.markdown, /公共 API 欠账/);
  assert.match(run.data.html, /公共 API 欠账/);
});

test('示例按声明读取同一行字段、忽略旧注释并省略可空剩余参数', async () => {
  const file = 'entry/src/main/ets/utils/Issue73.ts';
  const text = `export interface Info {
    title: string;
    size: number; flag: boolean;
  }
  export type Mode = 'live';
  export function show(arg: Info, mode: Mode, ...names: string[]): void {}
  // export type Mode = 'removed';`;
  const run = await docs({ projectRoot: project, files: [{ file, text, revision: 'review', contentHash: contentHash(text) }] });
  const sample = run.data.examples.find(e => e.symbolId === run.data.symbols.find(s => s.name === 'show').id);
  assert.equal(sample.status, 'unverified');
  assert.match(sample.text, /Subject\(\{ title: 'QualLens example', size: 1, flag: true \}, 'live'\);/);
});

test('示例类型绑定不依赖文件顺序，调用别名避开来源类型', async () => {
  const make = (name, text) => ({ file: 'entry/src/main/ets/utils/' + name + '.ts', text, revision: 'review', contentHash: contentHash(text) });
  const local = make('Sample', `import { Info as OtherInfo } from './Right';
    export interface Info {
      title: string;
    }
    export interface Subject {
      count: number;
    }
    export function show(a: Info, b: OtherInfo, c: Subject): void {}`);
  const right = make('Right', 'export interface Info {\n flag: boolean;\n}');
  const wrong = make('Wrong', 'export interface Info {\n cost: number;\n}');
  const render = async files => {
    const run = await docs({ projectRoot: project, files });
    return run.data.examples.find(e => e.symbolId === run.data.symbols.find(s => s.name === 'show').id);
  };
  const a = await render([local, right, wrong]), b = await render([wrong, right, local]);
  assert.equal(a.status, 'unverified');
  assert.equal(a.text, b.text);
  assert.match(a.text, /import \{ show as (?!Subject \})\w+ \} from '\.\.\/utils\/Sample';/);
  assert.doesNotMatch(a.text, /utils\/Wrong/);
  assert.match(a.text, /\(\{ title: 'QualLens example' \}, \{ flag: true \}, \{ count: 1 \}\);/);
});

async function generate() {
  const { files } = await discoverFiles(project);
  return executeTask('docs', { projectRoot: project, files, product: 'default', locale: 'zh-CN', cacheDirectory });
}

function unsupportedContracts(run) {
  const symbols = new Map(run.data.symbols.map(symbol => [symbol.id, symbol]));
  return run.data.examples.filter(example => example.status === 'unsupported').map(example => {
    assert.ok(example.reason?.trim(), example.symbolId);
    const { file, name } = symbols.get(example.symbolId);
    return { symbolId: example.symbolId, file, name, reason: example.reason };
  });
}

function injectTypeError(sample) {
  const marker = 'build() {', at = sample.text.indexOf(marker);
  assert.notEqual(at, -1, '示例中必须存在注入位置');
  const line = sample.text.slice(0, at).split('\n').length;
  sample.text = sample.text.replace(marker, "private broken: number = 'not a number';\n  " + marker);
  return line;
}

function checkProfileControls(profile, positive, broken, target, line) {
  const passed = positive.environment.exampleCompilation, failed = broken.environment.exampleCompilation;
  const pageProfile = 'entry/src/main/resources/base/profile/' + profile + '.json';
  const input = receipt => receipt.inputs.find(item => item.file === target.file && item.pageProfile === pageProfile);
  assert.equal(passed.inputHash, positive.inputHash);
  assert.equal(failed.inputHash, broken.inputHash);
  assert.equal(passed.sdk.status, 'observed');
  assert.equal(passed.exitCode, 0);
  assert.equal(input(passed)?.compilerObserved, true);
  assert.ok(input(failed));
  assert.ok(Number.isInteger(failed.exitCode) && failed.exitCode !== 0);
  assert.equal(target.status, 'failed');
  const location = failed.firstErrors.find(error => error.symbolId === target.symbolId && error.file === target.file);
  assert.equal(location?.line, line);
  assert.ok(location.column > 0);
  console.log(JSON.stringify({ profile, inputHash: positive.inputHash, positive: { exitCode: 0, input: input(passed), sdk: passed.sdk },
    negative: { exitCode: failed.exitCode, inputHash: broken.inputHash, location }, unsupported: unsupportedContracts(positive) }));
}

test('component docs match a deep explicit root with standard relative path notation', async () => {
  const directory = `entry/src/main/ets/${'feature/'.repeat(12)}widgets`;
  const source = `${directory}/LongPathFixture.ets`;
  const text = 'export function deepPathFixture(): number { return 1; }';
  const snapshot = (file) => ({ file, text, revision: '1', contentHash: contentHash(text) });
  const run = await docs({ projectRoot: project, roots: [`./${directory}/`],
    files: [snapshot(source), snapshot(`${directory}-other/LongPathFixture.ets`)] });
  assert.deepEqual(run.scope, [source]);
  assert.equal(run.data.symbols[0]?.file, source);
  assert.ok(Object.values(run.data.site).some(page => page.includes('deepPathFixture')));
});
test('文档按全局身份与单文件内容 hash 增量提取，输出与冷生成一致且阶段可见', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-docs-incremental-'));
  const cacheDirectory = path.join(root, '.quallens/cache/docs');
  const fileA = 'entry/src/main/ets/components/AlphaCard.ets';
  const fileB = 'entry/src/main/ets/components/BetaCard.ets';
  const textA = '@ComponentV2\nexport struct AlphaCard {\n  @Require @Param title: string;\n  build() { Text(this.title) }\n}\n';
  const textB = 'export function betaUtility(value: number = 1): number { return value; }\n';
  const snap = (file, text) => ({ file, text, revision: 'inc-1', contentHash: contentHash(text) });
  try {
    const cold = await docs({ projectRoot: project, files: [snap(fileA, textA), snap(fileB, textB)], cacheDirectory });
    assert.equal(cold.data.incremental.status, 'miss');
    assert.equal(cold.data.incremental.parsedFiles, 2);
    assert.equal(cold.data.incremental.reusedFiles, 0);
    assert.deepEqual(cold.data.incremental.stages.map(item => item.stage), ['extract', 'examples', 'render']);
    const warm = await docs({ projectRoot: project, files: [snap(fileA, textA), snap(fileB, textB)], cacheDirectory });
    assert.equal(warm.data.incremental.status, 'hit');
    assert.equal(warm.data.incremental.parsedFiles, 0);
    assert.equal(warm.data.incremental.reusedFiles, 2);
    const semantics = run => { const manifest = JSON.parse(run.data.json);
      delete manifest.runId; delete manifest.generatedAt; delete manifest.incremental; return manifest; };
    assert.deepEqual(semantics(warm), semantics(cold), '命中缓存不改变机器清单语义');
    assert.equal(warm.data.markdown, cold.data.markdown, '命中缓存不改变输出正文');

    const changedTextA = textA.replace('Text(this.title)', 'Text(this.title).fontSize(13)');
    const partial = await docs({ projectRoot: project, files: [snap(fileA, changedTextA), snap(fileB, textB)], cacheDirectory });
    assert.equal(partial.data.incremental.status, 'partial');
    assert.equal(partial.data.incremental.parsedFiles, 1);
    assert.equal(partial.data.incremental.reusedFiles, 1);
    const fresh = await docs({ projectRoot: project, files: [snap(fileA, changedTextA), snap(fileB, textB)] });
    assert.deepEqual(semantics(partial), semantics(fresh), '部分增量与冷生成结果一致');
    assert.equal(partial.data.examples.every(item => item.inputHash === partial.inputHash), true);

    const invalidated = await docs({ projectRoot: project, files: [snap(fileA, changedTextA), snap(fileB, textB)],
      cacheDirectory, locale: 'en' });
    assert.equal(invalidated.data.incremental.status, 'invalidated');
    assert.equal(invalidated.data.incremental.reusedFiles, 0);

    await fs.writeFile(path.join(cacheDirectory, 'docs-cache.json'), '{broken');
    const corrupt = await docs({ projectRoot: project, files: [snap(fileA, textA)], cacheDirectory });
    assert.equal(corrupt.data.incremental.status, 'corrupt');
    assert.equal(corrupt.data.symbols.length > 0, true);
    // 编译回执绑定 inputHash；同一输入的缓存命中保留回执，输入变化后旧回执由 verifyExamples 重新核对。
    const receipt = { product: 'default', buildMode: 'debug', contextHash: 'c', inputHash: warm.inputHash, exitCode: 0 };
    warm.environment.exampleCompilation = receipt;
    assert.equal(JSON.parse(renderDocsJson(warm)).compilation.inputHash, warm.inputHash);
    assert.notEqual(partial.inputHash, warm.inputHash, '源码变化必须产生新输入身份，旧编译回执不得沿用');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

for (const directory of ['models', 'utils']) {
  test(`docs regenerate cached examples when an imported type changes under ${directory}`, async () => {
    const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-docs-type-cache-'));
    const cacheDirectory = path.join(cacheRoot, 'cache');
    const componentFile = 'entry/src/main/ets/components/DocItemCard.ets';
    const typeFile = `entry/src/main/ets/${directory}/DocItem.ets`;
    const componentText = `import { DocItem } from '../${directory}/DocItem';\n@ComponentV2\n` +
      'export struct DocItemCard {\n  @Require @Param item: DocItem;\n  build() { Text(this.item.name) }\n}\n';
    const snap = (file, text) => ({ file, text, revision: 'type-cache', contentHash: contentHash(text) });
    const input = typeText => ({ projectRoot: project, files: [snap(componentFile, componentText), snap(typeFile, typeText)] });
    const sample = run => run.data.examples.find(example => run.data.symbols
      .find(symbol => symbol.id === example.symbolId)?.name === 'DocItemCard');
    try {
      const first = await docs({ ...input('export interface DocItem {\n  name: string;\n}\n'), cacheDirectory });
      assert.equal(sample(first).status, 'unverified');
      const changed = input('export interface DocItem {\n  name: string;\n  count: number;\n}\n');
      const warm = await docs({ ...changed, cacheDirectory });
      const cold = await docs(changed);
      assert.match(sample(cold).text, /count:\s*1/, 'cold generation includes the new required field');
      assert.match(sample(warm).text, /count:\s*1/, 'a cached component must use the changed type contract');
      assert.equal(sample(warm).text, sample(cold).text);
      assert.notEqual(warm.inputHash, first.inputHash, 'type inputs must invalidate the previous compilation identity');
      assert.equal(warm.inputHash, cold.inputHash);
      assert.equal(sample(warm).inputHash, warm.inputHash);
      assert.ok(warm.evidence.some(item => item.source === typeFile && item.contentHash === changed.files[1].contentHash),
        'compilation must be able to recheck the type source');
      if (directory === 'models') assert.equal(warm.data.incremental.parsedFiles, 0,
        'regenerating examples must not reparse the unchanged component contract');
    } finally { await fs.rm(cacheRoot, { recursive: true, force: true }); }
  });
}

test('docs reject an imported type snapshot whose text no longer matches its hash', async () => {
  const componentFile = 'entry/src/main/ets/components/InvalidTypeCard.ets';
  const typeFile = 'entry/src/main/ets/models/InvalidDocItem.ets';
  const text = "import { InvalidDocItem } from '../models/InvalidDocItem';\n@ComponentV2\n" +
    'export struct InvalidTypeCard {\n  @Require @Param item: InvalidDocItem;\n  build() { Text(this.item.name) }\n}\n';
  const run = await docs({ projectRoot: project, files: [
    { file: componentFile, text, revision: 'type-hash', contentHash: contentHash(text) },
    { file: typeFile, text: 'export interface InvalidDocItem {\n  name: string;\n}\n', revision: 'type-hash', contentHash: '0'.repeat(64) }
  ] });
  assert.equal(run.status, 'incomplete');
  assert.ok(run.errors.some(error => error.includes(`HASH: ${typeFile}`)), 'unverified type bytes cannot produce trusted examples');
  assert.ok(run.data.examples.every(example => !example.text));
});

test('a failed example is projected as failed coverage rather than a checked zero', async () => {
  const file = 'entry/src/main/ets/utils/FailedCoverage.ets';
  const text = 'export function failedExample(): void {}\n';
  const run = await docs({ projectRoot: project,
    files: [{ file, text, revision: 'failed-coverage', contentHash: contentHash(text) }] });
  assert.equal(run.data.examples.length, 1);
  run.data.examples[0].status = 'failed';
  run.status = 'failed';
  attachTaskReport(run);
  const coverage = run.report.coverage.find(item => item.id === 'examples');
  assert.equal(coverage.status, 'failed');
  assert.equal(coverage.checkedFiles, 0);
  assert.equal(coverage.totalFiles, 1);
  assert.ok(coverage.missing.some(message => message.includes('编译失败')));
});

for (const scenario of [
  { name: 'success', exitCode: 0, namedErrors: 0, statuses: ['passed', 'passed'], coverage: 'checked', passed: 2 },
  { name: 'all failed', exitCode: 1, namedErrors: 2, statuses: ['failed', 'failed'], coverage: 'failed', passed: 0 },
  { name: 'partially attributed failure', exitCode: 1, namedErrors: 1, statuses: ['failed', 'unverified'], coverage: 'failed', passed: 0 }
]) {
  test(`docs compilation recording refreshes the task report after ${scenario.name}`, async () => {
    const file = 'entry/src/main/ets/utils/CompilationReport.ets';
    const text = 'export function first(): void {}\nexport function second(): void {}\n';
    const run = await docs({ projectRoot: project,
      files: [{ file, text, revision: 'compile-report', contentHash: contentHash(text) }] });
    assert.equal(run.data.examples.length, 2);
    attachTaskReport(run);
    const originalStatus = run.status;
    const log = run.data.examples.slice(0, scenario.namedErrors)
      .map(example => `ERROR ${example.file}:1:1 compilation failed`).join('\n');
    recordExampleCompilation(run, run.data.examples,
      { product: 'default', buildMode: 'debug', exitCode: scenario.exitCode }, log);
    const manifest = JSON.parse(run.data.json);
    assert.deepEqual(run.data.examples.map(example => example.status), scenario.statuses);
    assert.equal(manifest.status, scenario.exitCode === 0 ? originalStatus : 'failed');
    assert.equal(run.report.status, manifest.status, 'the machine task report cannot retain the pre-compilation status');
    const coverage = run.report.coverage.find(item => item.id === 'examples');
    assert.equal(coverage.status, scenario.coverage);
    assert.equal(coverage.checkedFiles, scenario.passed);
    assert.equal(coverage.totalFiles, 2);
    assert.equal(manifest.summary.examples.passed, scenario.passed);
    assert.equal(run.report.verification.status, 'not-run', 'example compilation is not a same-condition quality retest');
    if (scenario.exitCode !== 0) assert.ok(coverage.missing.some(message => message.includes('编译失败')));
    else assert.deepEqual(coverage.missing, []);
    assert.ok(run.data.html.includes(scenario.exitCode === 0 ? '编译通过' : '编译失败'));
    assert.ok(run.data.markdown.includes(scenario.exitCode === 0 ? '编译通过' : '编译失败'));
  });
}

test('example synthesis preserves generic and callback constructor parameters and tries union alternatives', async () => {
  const text = `export class Cache {
    constructor(opts: Map<string, number> | string, size: number) {}
  }
  export class CallbackOwner {
    constructor(opts: ((left: number, right: number) => void) | string, size: number) {}
  }
  export function useCache(value: Cache): void {}
  export function useCallback(value: CallbackOwner): void {}
  export function useUnion(value: UnknownType | string): void {}`;
  const run = await docs({ projectRoot: project, files: [{
    file: 'entry/src/main/ets/utils/IssueReview.ets', text, revision: 'review', contentHash: contentHash(text)
  }] });
  for (const [name, pattern] of [['useCache', /new Cache\('QualLens example', 1\)/],
    ['useCallback', /new CallbackOwner\('QualLens example', 1\)/], ['useUnion', /Subject\('QualLens example'\)/]]) {
    const symbol = run.data.symbols.find(item => item.name === name);
    assert.match(run.data.examples.find(item => item.symbolId === symbol.id).text, pattern);
  }
});

test('Markdown keeps the same source version and return contract as the machine manifest',
  { skip: projectAt >= 0 ? '内置 VersionedContract 夹具仅适用于唯一验证工程；外部工程只跑提取与实编' : false }, async () => {
  const file = 'entry/src/main/ets/utils/VersionedContract.ets';
  const text = '/** Returns the label.\n * @since 20\n */\nexport function label(count: number = 1): string { return String(count); }';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory, locale: 'zh-CN',
    files: [{ file, text, revision: '1', contentHash: contentHash(text) }] });
  const [symbol] = JSON.parse(run.data.json).symbols;
  assert.equal(symbol.version, '20');
  assert.equal(symbol.returnType, 'string');
  assert.ok(run.data.markdown.includes(`${symbol.file} · ${symbol.version}`));
  assert.ok(run.data.markdown.includes(`返回: ${symbol.returnType}`));
});

// This repository permits only one HarmonyOS validation project. Register
// temporary pages here, with a recovery journal, instead of invoking the
// product's general-purpose isolated project-copy workflow.
async function compileHere(run, symbolIds) {
  if (process.argv.includes('--production-compiler')) {
    const built = await verifyExamples(project, run, { product: 'default', buildMode: 'debug', symbolIds });
    assert.equal(built.environment.sdk.status, 'observed', '实编没有可核对的 SDK：\n' +
      redact(built.log.replace(/\u001b\[[0-9;]*m/g, '')).split('\n')
        .filter(line => /ERROR|Error Message|FATAL|Unable|not found|BUILD FAILED/i.test(line)).slice(0, 16).join('\n'));
    assert.equal(built.environment.inputHash, run.inputHash, 'receipt must bind the docs input');
    return { exitCode: built.exitCode, log: built.log, firstErrors: built.environment.firstErrors };
  }
  const context = await projectContext(project);
  const groups = exampleCompilePlan(run, symbolIds);
  const createdDirectories = [];
  async function ensureDirectory(relative) {
    if (path.isAbsolute(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) throw Error('EXAMPLE_DIRECTORY_PATH');
    let parent = project;
    for (const part of relative.split('/')) {
      const directory = path.join(parent, part);
      const stat = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error('EXAMPLE_DIRECTORY_TYPE');
      if (!stat) { await fs.mkdir(directory); createdDirectories.push(directory); }
      await withinRoot(project, path.relative(project, directory));
      parent = directory;
    }
    return parent;
  }
  await ensureDirectory('.quallens');
  const directory = path.join(project, '.quallens/docs-validation');
  await fs.mkdir(directory); // Exclusive: a previous interrupted run needs recovery first.
  const changes = [];
  let retain = false;
  async function write(relative, text) {
    const parent = await ensureDirectory(path.posix.dirname(relative));
    const file = path.join(parent, path.posix.basename(relative));
    const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw Error('Example target must be a regular file');
    const before = await fs.readFile(file).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    changes.push({ file: relative, before: before?.toString('base64') ?? null, afterHash: contentHash(text) });
    await fs.writeFile(path.join(directory, 'recovery.json'), JSON.stringify(changes, null, 2));
    await fs.writeFile(file, text);
  }
  try {
    for (const evidence of run.evidence)
      assert.equal(contentHash(await fs.readFile(await withinRoot(project, evidence.source), 'utf8')), evidence.contentHash);
    const targets = [];
    for (const group of groups) {
      const module = context.modules.find(m => m.path === group.modulePath);
      assert.ok(module, `Example module is absent: ${group.modulePath}`);
      const target = module.targets.find(t => t.products.includes('default'));
      targets.push(`${module.name}@${target?.name ?? 'default'}`);
      for (const sample of group.examples) await write(sample.file, sample.text);
      if (module.type !== 'entry') continue; // HAR compiles its sources without a page registry.
      const registration = await compiler.examplePageRegistration(project, group);
      await write(registration.relative, registration.text);
    }
    const result = spawnDeveco(['build', '--product', 'default', '--modules', ...targets, '--build-mode', 'debug'],
      { cwd: project, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' } });
    if (result.error) {
      // Do not race a potentially surviving compiler or discard recovery bytes.
      retain = true; throw result.error;
    }
    const log = (result.stdout ?? '') + (result.stderr ?? '');
    const sdk = await fs.readFile(path.join(project, '.hvigor/cache/project-config.json'), 'utf8')
      .then(text => {
        const metadata = JSON.parse(text);
        return typeof metadata.buildMode === 'string' && metadata.buildMode.toLowerCase() === 'debug' ?
          compiler.exampleCompilerSdk(metadata) : { status: 'unverified' };
      }).catch(() => ({ status: 'unverified' }));
    const receipt = recordExampleCompilation(run, groups.flatMap(group => group.examples),
      { product: 'default', buildMode: 'debug', contextHash: context.inputHash, exitCode: result.status,
        parserVersion: run.environment.parserVersion, targetApi: context.products.find(item => item.name === 'default')?.targetApi,
        targets, sdk }, log);
    return { exitCode: result.status, log, firstErrors: receipt.firstErrors };
  } finally {
    if (!retain) {
      for (const change of changes.reverse()) {
        const file = await withinRoot(project, change.file);
        const current = await fs.readFile(file);
        if (contentHash(current) !== change.afterHash) {
          retain = true;
          throw Error('Concurrent example change; recovery retained: ' + change.file);
        }
        if (change.before === null) await fs.unlink(file);
        else await fs.writeFile(file, Buffer.from(change.before, 'base64'));
      }
      await fs.rm(directory, { recursive: true });
      for (const created of createdDirectories.reverse())
        await fs.rmdir(created).catch(error => { if (!['ENOTEMPTY', 'ENOENT'].includes(error.code)) throw error; });
    }
  }
}

if (projectAt >= 0) {
  test('existing real-project public examples compile and a type-error control fails', async () => {
    const run = await generate();
    console.log(JSON.stringify({ unsupported: unsupportedContracts(run) }));
    const before = JSON.parse(run.data.json).summary;
    assert.ok(before.publicComponents > 0, 'real-project compilation needs public component examples');
    assert.equal(before.publicComponentsWithExample, before.publicComponents, JSON.stringify(run.data.symbols
      .filter(symbol => symbol.kind === 'component').flatMap(symbol => run.data.examples
        .filter(example => example.symbolId === symbol.id && example.status === 'unsupported')
        .map(example => ({ name: symbol.name, reason: example.reason })))));
    const result = await compileHere(run);
    const manifest = JSON.parse(run.data.json);
    const directory = process.argv.includes('--export') ? path.resolve(process.argv[process.argv.indexOf('--export') + 1]) : null;
    if (directory) {
      assert.equal((await fs.stat(directory)).isDirectory(), true);
      await fs.writeFile(path.join(directory, 'component-docs.json'), run.data.json);
      await fs.writeFile(path.join(directory, 'compiler-diagnostics.txt'), redact(result.log.replace(/\u001b\[[0-9;]*m/g, '')));
    }
    assert.equal(result.exitCode, 0, result.log.split('\n').filter(line => /ERROR|error:/.test(line)).slice(0, 20).join('\n'));
    assert.equal(manifest.summary.examples.failed + manifest.summary.examples.unverified, 0);
    assert.equal(manifest.debt.summary.compiledExamples, manifest.summary.examples.passed,
      'the displayed per-symbol statuses must agree with the real build receipt');
    console.log(JSON.stringify({ project: path.basename(project), inputHash: run.inputHash,
      exitCode: result.exitCode, summary: manifest.summary, compilation: run.environment.exampleCompilation }));
    const broken = await generate();
    const target = broken.data.examples.find(example => example.status !== 'unsupported');
    assert.ok(target);
    const injectedLine = injectTypeError(target);
    const failed = await compileHere(broken);
    assert.notEqual(failed.exitCode, 0);
    assert.equal(target.status, 'failed');
    const first = failed.firstErrors.find(item => item.symbolId === target.symbolId);
    assert.equal(first?.file, target.file);
    assert.equal(first?.line, injectedLine);
    const row = broken.data.debt.rows.find(item => item.id === target.symbolId);
    assert.equal(row?.exampleStatus, 'failed');
    assert.equal(row?.firstError?.file, target.file);
    assert.ok(row.file.startsWith('entry/') || row.file.includes('/src/main/ets/'));
    console.log(JSON.stringify({ scenario: 'consumer-negative', exitCode: failed.exitCode, inputHash: broken.inputHash,
      compilerError: first, source: row.file }));
  });
} else {
test('required literal-union parameters receive a declared literal instead of an unsupported placeholder', async () => {
  const text = "export type ResultKind = 'error' | 'empty';\n@ComponentV2\nexport struct LiteralCase {\n" +
    "  @Require @Param kind: ResultKind;\n  build() { Text(this.kind) }\n}\n";
  const file = 'entry/src/main/ets/components/LiteralCase.ets';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory, files: [{ file, text, revision: 'literal-union', contentHash: contentHash(text) }], locale: 'zh-CN' });
  const sample = run.data.examples.find(example => run.data.symbols.find(symbol => symbol.id === example.symbolId)?.name === 'LiteralCase');
  assert.ok(sample);
  assert.notEqual(sample.status, 'unsupported');
  assert.match(sample.text, /kind: 'error'/);
});
test('an interface with required methods cannot become a fabricated empty-object argument', async () => {
  const text = 'export interface MethodContract {\n  execute(): void;\n}\n' +
    'export function acceptContract(value: MethodContract): void {}\n';
  const file = 'entry/src/main/ets/utils/MethodContract.ets';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory, files: [{ file, text, revision: 'method-contract', contentHash: contentHash(text) }] });
  const sample = run.data.examples.find(example => run.data.symbols.find(symbol => symbol.id === example.symbolId)?.name === 'acceptContract');
  assert.ok(sample);
  assert.equal(sample.status, 'unsupported');
  assert.equal(sample.text, '');
});
test('examples do not construct private instances or infer array result types', async () => {
  const text = 'export class Singleton {\n  private constructor() {}\n  close(): void {}\n  static count(): number { return 1; }\n}\n' +
    'export function bind(subject: Singleton): void {}\n' +
    'export async function asyncItems(): Promise<AnyType[]> { return []; }\n';
  const file = 'entry/src/main/ets/utils/ExampleContracts.ets';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory,
    files: [{ file, text, revision: 'typed-examples', contentHash: contentHash(text) }] });
  const example = name => run.data.examples.find(item => run.data.symbols.find(symbol => symbol.id === item.symbolId)?.name === name);
  assert.equal(example('Singleton.close').status, 'unsupported');
  assert.equal(example('bind').status, 'unsupported');
  assert.match(example('Singleton.count').text, /Subject\.count\(\)/);
  assert.match(example('asyncItems').text, /const result: Object = await Subject\(\)/);
});
test('a public instance example omits optional constructor dependencies and rejects missing required ones', async () => {
  const text = 'export interface HostHook { execute(): void; }\n' +
    'export class OptionalHook {\n  constructor(label: string, hook?: HostHook) {}\n  run(): void {}\n}\n' +
    'export class RequiredHook {\n  constructor(hook: HostHook) {}\n  run(): void {}\n}\n';
  const file = 'entry/src/main/ets/utils/ConstructorExamples.ets';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory,
    files: [{ file, text, revision: 'constructor-examples', contentHash: contentHash(text) }] });
  const example = name => run.data.examples.find(item => run.data.symbols.find(symbol => symbol.id === item.symbolId)?.name === name);
  assert.equal(example('OptionalHook.run').status, 'unverified');
  assert.match(example('OptionalHook.run').text, /new Subject\('QualLens example'\)/);
  assert.equal(example('RequiredHook.run').status, 'unsupported');
  assert.match(example('RequiredHook.run').reason, /hook: HostHook 无安全示例值/);
});
test('a callback returning an array keeps its declared component default instead of receiving an empty array', async () => {
  const text = '@ComponentV2\nexport struct CallbackCase {\n' +
    '  @Param selector: (value: string) => string[][] = (_value: string): string[][] => [];\n' +
    "  build() { Text('callback') }\n}\n";
  const file = 'entry/src/main/ets/components/CallbackCase.ets';
  const run = await executeTask('docs', { projectRoot: project, cacheDirectory, files: [{ file, text, revision: 'callback-array', contentHash: contentHash(text) }] });
  const sample = run.data.examples.find(example => run.data.symbols.find(symbol => symbol.id === example.symbolId)?.name === 'CallbackCase');
  assert.ok(sample);
  assert.notEqual(sample.status, 'unsupported');
  assert.doesNotMatch(sample.text, /selector:\s*\[\]/);
});
test('every safe example is a standalone page carrying both @Entry and @Preview', async () => {
  const run = await generate();
  const data = run.data;
  assert.ok(data.symbols.some(s => s.kind === 'component') && data.symbols.some(s => s.kind !== 'component'));
  const safe = data.examples.filter(e => e.status !== 'unsupported');
  assert.ok(safe.length >= 10, `expected real examples, got ${safe.length}`);
  for (const sample of safe) {
    const symbol = data.symbols.find(s => s.id === sample.symbolId);
    const page = exampleStruct(sample.symbolId);
    assert.equal(sample.file.endsWith(`/quallens_examples/${page}.ets`), true, sample.file);
    assert.equal(sample.text.match(/^@Entry$/gm)?.length, 1, `${page} must have exactly one @Entry`);
    assert.match(sample.text, new RegExp(`\\n\\n@Entry\\n@Preview\\(\\{ title: '[^\\n]*' \\}\\)\\n@ComponentV2\\nstruct ${page} \\{\\n`));
    assert.match(sample.text, /Text\('QualLens preview · /, `${page} must always render a visible preview header`);
    assert.match(sample.text, /Generated example · default data where available/, `${page} must explain its sample data scope`);
    // Exported @Entry triggers an SDK component-preview warning; examples are never imported elsewhere.
    assert.doesNotMatch(sample.text, /export struct/);
    if (symbol.kind !== 'component') {
      assert.match(sample.text, /\.onClick\(\(\): void => \{ this\.invokeExample\(\); \}\)/, 'methods run only on click');
      assert.doesNotMatch(sample.text.split('build()')[1], /Subject\(/, 'build must not call the method during render');
    }
  }
  for (const sample of data.examples.filter(e => e.status === 'unsupported')) {
    assert.equal(sample.text, '');
    assert.ok(sample.reason && run.missing.some(m => m.startsWith(sample.symbolId)), 'unsupported reason stays visible');
  }
});

test('machine manifest is versioned, same-source and lists every contract with its example state', async () => {
  const run = await generate();
  const manifest = JSON.parse(run.data.json);
  assert.equal(manifest.schema, DOCS_MANIFEST_SCHEMA);
  assert.equal(manifest.inputHash, run.inputHash);
  assert.equal(manifest.symbols.length, run.data.symbols.length);
  assert.equal(manifest.summary.symbols, run.data.symbols.length);
  const counts = manifest.summary.examples;
  assert.equal(counts.passed + counts.failed + counts.unverified + counts.unsupported, run.data.examples.length);
  assert.equal(manifest.compilation, null, 'no compilation is claimed before a real build');
  for (const symbol of manifest.symbols) {
    const sample = run.data.examples.find(e => e.symbolId === symbol.id);
    assert.equal(symbol.example.status, sample.status);
    assert.equal(symbol.example.text, sample.text || null);
    if (sample.text) assert.equal(symbol.example.preview.interactive, symbol.kind !== 'component');
  }
  assert.match(run.data.markdown, /quallensVerifyExamples/);
  assert.match(run.data.html, /quallensVerifyExamples/);
  assert.doesNotMatch(run.data.html, /<script/i, 'offline site has no script');
  assert.match(run.data.html, /<nav[^>]*>[\s\S]*?<details[^>]*><summary>[\s\S]*?<\/summary>[\s\S]*?<\/details>[\s\S]*?<\/nav>/,
    'long offline indexes can be collapsed without JavaScript');
  assert.match(run.data.html, /<a[^>]*href="#main"[^>]*>/, 'readers can skip the index');
  run.environment.exampleCompilation = { product: 'default', buildMode: 'debug', contextHash: 'c', exitCode: 0 };
  assert.deepEqual(JSON.parse(renderDocsJson(run)).compilation.exitCode, 0);
});

test('multi-page site covers every public contract and reports public component example coverage', async () => {
  const run = await generate();
  const site = run.data.site;
  assert.equal(typeof site?.['index.html'], 'string');
  assert.equal(typeof site?.['search-index.json'], 'string');
  assert.doesNotMatch(site['index.html'], /<script/i, 'static site has no script');
  assert.match(site['components.html'], /data-docs-query/);
  assert.match(site['components.html'], /data-docs-module/);
  assert.match(site['components.html'], /data-docs-status/);
  assert.match(site['components.html'], /script-src 'sha256-[^']+'/);
  const index = JSON.parse(site['search-index.json']);
  assert.ok(index.every(item => Array.isArray(item.aliases) && Array.isArray(item.parameters) && typeof item.module === 'string'));
  assert.ok(index.some(item => item.parameters.length));
  const manifest = JSON.parse(run.data.json);
  assert.equal(manifest.summary.publicComponentsWithExample, manifest.summary.publicComponents,
    'every public component must carry an example');
  for (const symbol of manifest.symbols) {
    const page = `pages/${symbol.id.replace(/[^A-Za-z0-9._-]/g, '_')}.html`;
    assert.deepEqual(index.find(item => item.page === page).parameters,
      symbol.parameters.map(({ name, role }) => ({ name, role })));
    assert.equal(typeof site[page], 'string', `${symbol.name} must have its own page`);
    if (symbol.example.text) assert.match(site[page], /data-docs-copy/);
    assert.match(site[page], new RegExp(symbol.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(site['index.html'], /公开组件示例覆盖/);
});

test('compile plan registers each example as a page; failures are attributed only when the log names the file', async () => {
  const run = await generate();
  const groups = exampleCompilePlan(run);
  assert.deepEqual(groups.map(g => g.modulePath), ['entry']);
  const [group] = groups;
  assert.equal(group.pages.length, group.examples.length);
  for (const [i, sample] of group.examples.entries())
    assert.equal(group.pages[i], `quallens_examples/${path.posix.basename(sample.file, '.ets')}`);
  assert.deepEqual(exampleCompilePlan(run, [group.examples[1].symbolId])
    .flatMap(selected => selected.examples.map(sample => sample.symbolId)), [group.examples[1].symbolId]);
  assert.throws(() => exampleCompilePlan(run, ['missing-symbol']), /EXAMPLE_SYMBOL/);
  const unsupported = run.data.examples.find(sample => sample.status === 'unsupported');
  if (unsupported) assert.throws(() => exampleCompilePlan(run, [group.examples[1].symbolId, unsupported.symbolId]), /EXAMPLE_SYMBOL/);
  const [first, second] = group.examples.map(e => ({ ...e }));
  const errors = attributeExampleBuild([first, second], 1,
    `ArkTS:WARN File: /tmp/x/entry/src/main/ets/quallens_examples/${path.posix.basename(second.file)}:3:1\n` +
    `ArkTS:ERROR File: /tmp/x/entry/src/main/ets/quallens_examples/${path.posix.basename(first.file)}:3:1`);
  assert.equal(first.status, 'failed');
  assert.equal(second.status, 'unverified', 'an unnamed example cannot be declared failed or passed');
  assert.deepEqual(errors, [{ symbolId: first.symbolId, file: first.file, line: 3, column: 1 }]);
  attributeExampleBuild([first, second], 0, '');
  assert.deepEqual([first.status, second.status, first.reason], ['passed', 'passed', undefined]);
  const bad = structuredClone(run);
  bad.data.examples[0] = { ...bad.data.examples.find(e => e.status !== 'unsupported'), file: '../outside/src/main/ets/quallens_examples/x.ets' };
  assert.throws(() => exampleCompilePlan(bad), /PATH/);
});

test('示例只登记到模块实际声明的页面表，缺失时不能开始编译', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-page-profile-'));
  try {
    const main = path.join(root, 'entry/src/main');
    const profiles = path.join(main, 'resources/base/profile');
    await fs.mkdir(profiles, { recursive: true });
    const routes = path.join(profiles, 'routes.json');
    const decoy = path.join(profiles, 'main_pages.json');
    await fs.writeFile(path.join(main, 'module.json5'), "{module:{pages:'$profile:routes'}}");
    await fs.writeFile(decoy, '{"src":["pages/Unused"]}');
    const group = { modulePath: 'entry', pages: ['quallens_examples/Generated'] };
    await assert.rejects(() => compiler.examplePageRegistration(root, group), /PAGES/);
    await fs.writeFile(routes, '{"src":["pages/Index"]}');
    const change = await compiler.examplePageRegistration(root, group);
    assert.equal(change.relative, 'entry/src/main/resources/base/profile/routes.json');
    assert.deepEqual(JSON.parse(change.text).src, ['pages/Index', 'quallens_examples/Generated']);
    assert.deepEqual(JSON.parse(await fs.readFile(decoy, 'utf8')).src, ['pages/Unused']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('saved preview examples in this project are byte-identical to the current generator output', async () => {
  const run = await generate();
  const directory = path.join(project, 'entry/src/main/ets/quallens_examples');
  for (const name of await fs.readdir(directory).catch(() => [])) {
    const text = await fs.readFile(path.join(directory, name), 'utf8');
    const sample = run.data.examples.find(e => e.file === `entry/src/main/ets/quallens_examples/${name}`);
    assert.ok(sample, `${name} has no current contract; remove or regenerate it`);
    assert.equal(contentHash(text), contentHash(sample.text), `${name} is stale`);
  }
});

test('stale docs inputs are rejected before starting an example compiler', async () => {
  const run = await generate();
  const [example] = run.data.examples.filter(e => e.status === 'unverified');
  const options = { symbolIds: [example.symbolId], command: '/quallens-test-no-compiler' };
  const staleProject = structuredClone(run);
  staleProject.environment.contextHash = '0'.repeat(64);
  await assert.rejects(verifyExamples(project, staleProject, options), /STALE: 工程配置/);
  const staleParser = structuredClone(run);
  staleParser.environment.parserVersion = 'old-parser';
  await assert.rejects(verifyExamples(project, staleParser, options), /STALE: ArkTS 解析器/);
  const staleSource = structuredClone(run);
  staleSource.evidence[0].contentHash = '0'.repeat(64);
  await assert.rejects(verifyExamples(project, staleSource, options), /STALE: 提取后源码/);
  assert.equal(staleProject.environment.exampleCompilation, undefined);
  assert.equal(staleParser.environment.exampleCompilation, undefined);
  assert.equal(staleSource.environment.exampleCompilation, undefined);
});

test('example receipts require matching SDK and compiler metadata from the observed build', async () => {
  assert.equal(typeof compiler.exampleCompilerSdk, 'function');
  const metadata = { sdkInfo: 'false:26:26.0.0.105:Release', compileSdkVersion: 26, compatibleSdkVersion: 20,
    etsLoaderVersion: '26.0.0.105', etsLoaderReleaseType: 'Release', sdkPath: '/ignored/local/path' };
  const observed = compiler.exampleCompilerSdk(metadata);
  assert.deepEqual(observed, { status: 'observed', compileApi: 26, compatibleApi: 20, version: '26.0.0.105',
    releaseType: 'Release', loaderVersion: '26.0.0.105', loaderReleaseType: 'Release' });
  assert.equal(compiler.exampleCompilerSdk({ ...metadata, compileSdkVersion: 25 }).status, 'unverified');
  assert.equal(compiler.exampleCompilerSdk({ compileSdkVersion: 26 }).status, 'unverified');
  assert.equal(compiler.exampleCompilerSdk({ ...metadata, sdkInfo: 'false:26:/untrusted/path:Release' }).status, 'unverified');
  const run = await generate();
  run.environment.exampleCompilation = { exitCode: 0, targetApi: 26, sdk: observed };
  renderDocsOutputs(run);
  assert.match(run.data.markdown, /实际编译 SDK 26\.0\.0\.105 \(API 26\)/);
  assert.match(run.data.html, /实际编译 SDK 26\.0\.0\.105 \(API 26\)/);
  run.environment.exampleCompilation = { exitCode: 0, targetApi: 26 };
  renderDocsOutputs(run);
  assert.match(run.data.markdown, /实际 SDK 未核验/);
});

if (process.argv.includes('--live-build')) test('real Hvigor build compiles every generated example in the unique validation project', async () => {
  const run = await generate();
  const result = await compileHere(run);
  const counts = JSON.parse(run.data.json).summary.examples;
  console.log(JSON.stringify({ exitCode: result.exitCode, examples: counts, compilation: run.environment.exampleCompilation }));
  if (result.exitCode !== 0) console.log(result.log.split('\n').filter(l => /ERROR|error:/.test(l)).slice(0, 40).join('\n'));
  assert.equal(result.exitCode, 0);
  assert.equal(counts.failed + counts.unverified, 0);
  assert.equal(run.report.status, run.status, 'real compilation refreshes the task report');
  const coverage = run.report.coverage.find(item => item.id === 'examples');
  assert.equal(coverage.checkedFiles, counts.passed);
  assert.equal(coverage.status, counts.unsupported ? 'partial' : 'checked');
  if (process.argv.includes('--export')) {
    const directory = path.resolve(process.argv[process.argv.indexOf('--export') + 1]);
    assert.equal((await fs.stat(directory)).isDirectory(), true, 'export directory must already exist');
    for (const [extension, text] of [['html', run.data.html], ['md', run.data.markdown], ['json', run.data.json]])
      await fs.writeFile(path.join(directory, 'component-docs.' + extension), text);
  }
  // Negative control: the build must really compile example pages, so one type error fails and is attributed.
  const broken = await generate();
  const target = broken.data.examples.find(e => e.file.startsWith('entry/') && e.status !== 'unsupported');
  assert.ok(target);
  const injectedLine = injectTypeError(target);
  const failed = await compileHere(broken, [target.symbolId]);
  assert.notEqual(failed.exitCode, 0);
  assert.equal(target.status, 'failed', 'the broken example is named by the compiler log');
  assert.equal(failed.firstErrors[0]?.file, target.file);
  assert.ok(broken.data.examples.every(e => e === target || e.status !== 'passed'),
    'a selected-symbol build must not mark other examples as compiled');
  assert.equal(JSON.parse(broken.data.json).compilation.exitCode, failed.exitCode);
  assert.equal(broken.report.status, 'failed');
  assert.equal(broken.report.coverage.find(item => item.id === 'examples').status, 'failed');
  if (process.argv.includes('--production-compiler')) checkProfileControls('main_pages', run, broken, target, injectedLine);
  await assert.rejects(fs.access(path.join(project, '.quallens/docs-validation')), { code: 'ENOENT' });
});

if (process.argv.includes('--live-build') && projectAt < 0) test('真实 ArkTS 编译验证重导出、V1、必选插槽、尺寸和联合回调', async () => {
  const folder = path.join(project, 'entry/src/main/ets/components');
  const files = [
    ['B3PublicContract.ets', await fs.readFile(path.join(fixtureProject, 'validation/fixtures/B3PublicContract.ets.txt'), 'utf8')],
    ['B3PublicEntry.ets', "export { B3RequiredSlot as B3Slot } from './B3PublicContract';\n"]
  ];
  const owned = [];
  try {
    for (const [name, text] of files) {
      const target = path.join(folder, name);
      await fs.writeFile(target, text, { flag: 'wx' });
      owned.push([target, text]);
    }
    const run = await generate();
    const ids = ['B3RequiredSlot', 'B3LegacyLabel', 'b3WithCallback', 'B3RequiredLabel'].map(name => {
      const row = run.data.debt.rows.find(item => item.name === name);
      assert.ok(row && row.exampleStatus === 'unverified', JSON.stringify(row));
      return row.id;
    });
    assert.match(run.data.examples.find(item => item.symbolId === ids[0]).text, /import \{ B3Slot as Subject \}/);
    assert.doesNotMatch(run.data.examples.find(item => item.symbolId === ids[0]).text, /labelWidth:/);
    assert.match(run.data.examples.find(item => item.symbolId === ids[3]).text, /caption: 'QualLens example'/);
    const result = await compileHere(run, ids);
    if (result.exitCode !== 0) console.error(result.log.split('\n').filter(l => /ERROR|Error Message/.test(l)).slice(0, 35).join('\n'));
    assert.equal(result.exitCode, 0);
    const compilation = run.environment.exampleCompilation;
    assert.equal(compilation.sdk.status, 'observed');
    assert.equal(compilation.examples.length, ids.length);
    assert.deepEqual(ids.map(id => run.data.debt.rows.find(row => row.id === id)?.exampleStatus), ids.map(() => 'passed'));
    console.log(JSON.stringify({ scenario: 'b3-examples', sdk: compilation.sdk, ids, statuses: compilation.examples.map(e => e.status) }));
  } finally {
    for (const [file, text] of owned) {
      assert.equal(await fs.readFile(file, 'utf8'), text, '并发改动时保留现场源文件');
      await fs.unlink(file);
    }
  }
});

if (process.argv.includes('--live-build') && process.argv.includes('--production-compiler') && projectAt < 0)
test('真实 Entry 经本地 HAR 编译两跳依赖并保留类型缺证', async () => {
  const relative = 'entry/src/main/ets/components/Qd08RelayContract.ets';
  const relay = path.join(project, 'qd08relay');
  const directories = [], changes = [];
  async function createDirectory(file) {
    await fs.mkdir(file);
    directories.push(file);
  }
  async function write(file, text, before) {
    await fs.writeFile(file, text, { flag: before === undefined ? 'wx' : 'w' });
    changes.push({ file, text, before });
  }
  try {
    await createDirectory(relay);
    await createDirectory(path.join(relay, 'src'));
    await createDirectory(path.join(relay, 'src/main'));
    await write(path.join(relay, 'build-profile.json5'), await fs.readFile(path.join(project, 'largefixture/build-profile.json5'), 'utf8'));
    await write(path.join(relay, 'hvigorfile.ts'), await fs.readFile(path.join(project, 'largefixture/hvigorfile.ts'), 'utf8'));
    await write(path.join(relay, 'oh-package.json5'), JSON.stringify({ name: 'qd08relay', version: '1.0.0',
      main: 'Index.ets', dependencies: { largefixture: 'file:../largefixture' } }));
    await write(path.join(relay, 'src/main/module.json5'), JSON.stringify({
      module: { name: 'qd08relay', type: 'har', deviceTypes: ['phone', 'tablet', '2in1'] }
    }));
    await write(path.join(relay, 'Index.ets'), `import { largeFixtureVersion } from 'largefixture';
export interface Qd08VersionReader { read(): string; }
export function qd08DefaultVersion(): string { return largeFixtureVersion; }
`);
    await write(path.join(project, relative), `import { qd08DefaultVersion, Qd08VersionReader } from 'qd08relay';
/** 返回经中间 HAR 读取的上游版本。 */
export function qd08Version(): string { return qd08DefaultVersion(); }
/** 调用由 HAR 提供的必选行为契约。 */
export function qd08ReadWith(reader: Qd08VersionReader): string { return reader.read(); }
`);
    const rootProfile = path.join(project, 'build-profile.json5');
    const rootBefore = await fs.readFile(rootProfile, 'utf8');
    assert.match(rootBefore, /"modules":\s*\[/);
    await write(rootProfile, rootBefore.replace(/"modules":\s*\[/, '$&{"name":"qd08relay","srcPath":"./qd08relay"},'), rootBefore);
    const entryPackage = path.join(project, 'entry/oh-package.json5');
    const entryBefore = await fs.readFile(entryPackage, 'utf8');
    assert.match(entryBefore, /"dependencies":\s*\{/);
    await write(entryPackage, entryBefore.replace(/"dependencies":\s*\{/, '$&"qd08relay":"file:../qd08relay",'), entryBefore);
    const run = await generate();
    const supported = run.data.debt.rows.find(row => row.file === relative && row.name === 'qd08Version');
    const unsupported = run.data.debt.rows.find(row => row.file === relative && row.name === 'qd08ReadWith');
    assert.equal(supported?.exampleStatus, 'unverified');
    assert.equal(unsupported?.exampleStatus, 'unsupported');
    assert.ok(unsupported.reason?.trim());
    const edges = [{ from: 'entry', to: 'qd08relay' }, { from: 'qd08relay', to: 'largefixture' }];
    for (const { from, to } of edges)
      assert.ok(run.data.dependencies.edges.some(edge => edge.from === from && edge.to === to), from + ' → ' + to);
    const result = await compileHere(run, [supported.id]);
    assert.equal(result.exitCode, 0, result.log.split('\n').filter(line => /ERROR|Error Message/.test(line)).slice(0, 20).join('\n'));
    const compilation = run.environment.exampleCompilation;
    const compiled = compilation.examples.find(example => example.symbolId === supported.id);
    assert.equal(compiled?.status, 'passed');
    assert.equal(compilation.sdk.status, 'observed');
    assert.ok(compilation.inputs.some(input => input.file === supported.exampleFile && input.compilerObserved === true));
    console.log(JSON.stringify({ scenario: 'entry-har-contract', edges, inputHash: run.inputHash,
      sdk: compilation.sdk, compiled, unsupported: { symbolId: unsupported.id, reason: unsupported.reason } }));
  } finally {
    for (const { file, text, before } of changes.reverse()) {
      assert.equal(await fs.readFile(file, 'utf8'), text, '并发修改时保留现场');
      if (before !== undefined) await fs.writeFile(file, before);
      else await fs.unlink(file);
    }
    for (const directory of directories.reverse()) await fs.rmdir(directory);
  }
});

if (process.argv.includes('--live-build') && process.argv.includes('--production-compiler')) {
  test('真实 Hvigor 在自定义页面表下编译示例并拒绝类型错误', async () => {
    const moduleFile = path.join(project, 'entry/src/main/module.json5');
    const profile = path.join(project, 'entry/src/main/resources/base/profile');
    const alternative = path.join(profile, 'quallens_p0_routes.json');
    const original = await fs.readFile(moduleFile, 'utf8');
    const source = await fs.readFile(path.join(profile, 'main_pages.json'));
    assert.ok(original.includes('$profile:main_pages'));
    const custom = original.replace('$profile:main_pages', '$profile:quallens_p0_routes');
    await fs.writeFile(alternative, source, { flag: 'wx' });
    try {
      await fs.writeFile(moduleFile, custom);
      const run = await generate();
      const selected = run.data.examples.find(example => example.file.startsWith('entry/') && example.status !== 'unsupported');
      assert.ok(selected);
      const compiled = await verifyExamples(project, run, { product: 'default', symbolIds: [selected.symbolId] });
      assert.equal(compiled.exitCode, 0, compiled.log);
      assert.deepEqual(compiled.environment.inputs, [{ file: selected.file, target: 'entry@default',
        pageProfile: 'entry/src/main/resources/base/profile/quallens_p0_routes.json', compilerObserved: true }]);
      const broken = await generate(), target = broken.data.examples.find(example => example.symbolId === selected.symbolId);
      assert.ok(target);
      const line = injectTypeError(target);
      const invalid = await verifyExamples(project, broken, { product: 'default', symbolIds: [selected.symbolId] });
      assert.notEqual(invalid.exitCode, 0);
      checkProfileControls('quallens_p0_routes', run, broken, target, line);
    } finally {
      assert.equal(await fs.readFile(moduleFile, 'utf8'), custom, '声明已被其它任务修改，停止还原');
      await fs.writeFile(moduleFile, original);
      assert.deepEqual(await fs.readFile(alternative), source, '自定义页面表已被其它任务修改，停止清理');
      await fs.unlink(alternative);
      assert.equal(await fs.readFile(moduleFile, 'utf8'), original);
    }
  });
}

if (process.argv.includes('--generated-handoff')) {
  if (!process.argv.includes('--live-build')) throw Error('--generated-handoff requires --live-build');
  const hostSourceAt = process.argv.indexOf('--handoff-source');
  const hostSource = hostSourceAt < 0 ? undefined : process.argv[hostSourceAt + 1];
  if (hostSourceAt >= 0 && (!hostSource || !/^HostComponent[a-f0-9]{8}\.ets$/.test(path.basename(hostSource))))
    throw Error('Expected a DevEco workbench handoff .ets');
  test('a staged native component becomes searchable with compiler-backed status in the same docs site', async () => {
    const name = hostSource ? path.basename(hostSource, '.ets') : `HandoffField${randomUUID().slice(0, 8)}`;
    const input = { projectRoot: project, name, product: 'default', template: 'form-field' };
    const preview = hostSource ? undefined : await previewNativeComponent(input);
    const staged = preview && await stageNativeComponent(input, preview.previewHash);
    if (staged) assert.equal(staged.status, 'unverified');
    const relative = `entry/src/main/ets/components/${name}.ets`, destination = path.join(project, relative);
    const examplePath = `entry/src/main/ets/components/${name}Example.ets`;
    const attached = new Map();
    try {
      const source = await fs.readFile(hostSource ?? await withinRoot(project, `${staged.root}/${name}.ets`), 'utf8');
      if (preview) assert.equal(source, preview.source);
      await fs.writeFile(destination, source, { flag: 'wx' });
      attached.set(relative, contentHash(source));
      if (hostSource) {
        const sample = await fs.readFile(path.join(path.dirname(hostSource), `${name}Example.ets`), 'utf8');
        await fs.writeFile(path.join(project, examplePath), sample, { flag: 'wx' });
        attached.set(examplePath, contentHash(sample));
      }
      const run = await generate();
      const symbol = run.data.symbols.find(item => item.name === name);
      assert.equal(symbol?.file, relative);
      assert.equal(symbol.parameters.find(item => item.name === 'onValueChange')?.role, 'event');
      const example = run.data.examples.find(item => item.symbolId === symbol.id);
      assert.equal(example?.status, 'unverified');
      const before = JSON.parse(run.data.site['search-index.json']).find(item => item.name === name);
      assert.equal(before?.example, 'unverified');
      const compiled = await compileHere(run);
      assert.equal(compiled.exitCode, 0, compiled.log.split('\n').filter(line => /ERROR|error:/.test(line)).slice(0, 20).join('\n'));
      const after = JSON.parse(run.data.site['search-index.json']).find(item => item.name === name);
      assert.equal(after?.page, before.page);
      assert.equal(after?.example, 'passed');
      assert.ok(run.data.site[after.page].includes('onValueChange'));
      console.log(JSON.stringify({ generated: name, sourceSha256: contentHash(source),
        page: after.page, example: after.example, exitCode: compiled.exitCode }));
    } finally {
      for (const [file, hash] of attached) {
        const target = await withinRoot(project, file);
        if (contentHash(await fs.readFile(target, 'utf8')) === hash) await fs.unlink(target);
        else throw Error(`HANDOFF_SOURCE_CHANGED: ${file}`);
      }
      if (staged) {
        for (const artifact of staged.artifacts) await fs.unlink(await withinRoot(project, artifact.path));
        await fs.rmdir(await withinRoot(project, staged.root));
      }
    }
  });
}
}
