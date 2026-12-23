import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { docs, attachTaskReport, discoverFiles, executeTask } from '../../core/src/index.ts';
import { quallensQuality, verifyExamples } from '../../hvigor-plugin/src/index.ts';
import { recordExampleCompilation } from '../../hvigor-plugin/src/examples.ts';

const project = path.resolve('packages/QualLensDebugKit');
const snap = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'fixture' });
const source = 'entry/src/main/ets/utils/FaultCases.ets';
const model = 'entry/src/main/ets/pages/StartupLabHeavy.ets';
const profile = name => 'entry/src/main/resources/base/profile/' + name + '.json';
const contract = "import { Info } from '../pages/StartupLabHeavy';\nfunction format(info: Info): void {}\nexport { format as before };\n";
const barrel = "export { other } from './other';\n";

async function extraction(t, files) {
  const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-extract-'));
  t.after(() => fs.rm(cacheDirectory, { recursive: true, force: true }));
  const generate = () => docs({ projectRoot: project, files, cacheDirectory,
    configurationFiles: { 'build-profile.json5': '{modules:[]}' } });
  return { generate, cacheDirectory };
}

test('P1-03: partial contracts, barrel-only files and their coverage survive a hot extraction', async t => {
  const files = [snap(source, 'export function keep(): void {}\n' + barrel),
    snap('entry/src/main/ets/utils/OnlyExports.ts', barrel)];
  const { generate } = await extraction(t, files);
  const cold = attachTaskReport(await generate()), hot = attachTaskReport(await generate());
  assert.equal(cold.status, 'incomplete');
  assert.equal(cold.missing.filter(item => item.includes('外部重导出')).length, 2);
  const projection = run => ({ status: run.status, missing: run.missing, errors: run.errors,
    symbols: run.data.symbols.map(s => s.id), examples: run.data.examples, coverage: run.report.coverage });
  assert.deepEqual(projection(hot), projection(cold));
  assert.equal(hot.data.incremental.parsedFiles, 0);
  for (const run of [cold, hot]) for (const { file } of files)
    assert.deepEqual(run.evidence.find(item => item.source === file).missing, run.missing.filter(item => item.startsWith(file + ':')));
  files[0] = snap(source, 'export function keep(): void {}');
  const partial = await generate();
  assert.equal(partial.data.incremental.reusedFiles, 1);
  assert.deepEqual(partial.missing, cold.missing.filter(item => !item.startsWith(source + ':')));
});

test('P1-03: a legacy symbol-only cache cannot certify a complete extraction', async t => {
  const { generate, cacheDirectory } = await extraction(t, [snap(source, 'export function keep(): void {}\n' + barrel)]);
  const cold = await generate();
  const target = path.join(cacheDirectory, 'docs-cache.json');
  const legacy = JSON.parse(await fs.readFile(target, 'utf8'));
  legacy.schema = 'quallens.docs-cache/1';
  for (const entry of Object.values(legacy.files)) { delete entry.missing; delete entry.errors; }
  await fs.writeFile(target, JSON.stringify(legacy));
  const next = await generate();
  assert.equal(next.data.incremental.reusedFiles, 0);
  assert.deepEqual(next.missing, cold.missing);
  const malformed = JSON.parse(await fs.readFile(target, 'utf8'));
  delete malformed.files[source].missing;
  await fs.writeFile(target, JSON.stringify(malformed));
  const rebuilt = await generate();
  assert.equal(rebuilt.data.incremental.status, 'corrupt');
  assert.deepEqual(rebuilt.missing, cold.missing);
  const tainted = JSON.parse(await fs.readFile(target, 'utf8'));
  tainted.files[source].examples[0].status = 'passed';
  await fs.writeFile(target, JSON.stringify(tainted));
  assert.equal((await generate()).data.examples[0].status, 'unverified', '提取缓存不是编译回执');
});

test('P1-03: a parse failure stays visible beside a hot file with no symbols', async t => {
  const files = [snap(source, 'export function broken( {'), snap('entry/src/main/ets/utils/Empty.ts', '// empty')];
  const { generate } = await extraction(t, files);
  const cold = await generate(), hot = await generate();
  assert.equal(hot.status, 'incomplete');
  assert.match(cold.errors.join('\n'), /无法完整解析/);
  assert.deepEqual(hot.errors, cold.errors);
  assert.deepEqual(hot.evidence.map(e => [e.source, e.missing]), cold.evidence.map(e => [e.source, e.missing]));
  assert.equal(hot.data.incremental.parsedFiles, 1);
  assert.equal(hot.data.incremental.reusedFiles, 1);
});

// 只读唯一 Demo 的固定文件集合；缓存、回执与站点全部重定向至用例私有目录。
async function docsTask(t, pages) {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-hvigor-docs-'));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const overrides = new Map(Object.entries({
    'quallens.config.json5': JSON.stringify({ docsRoots: ['entry/src/main/ets/utils'] }),
    'build-profile.json5': JSON.stringify({ app: { products: [{ name: 'default', targetSdkVersion: 26 }],
      buildModeSet: [{ name: 'debug' }] }, modules: [{ name: 'entry', srcPath: './entry',
      targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'entry/src/main/module.json5': JSON.stringify({ module: { type: 'entry', pages: '$profile:' + pages } }),
    [profile(pages)]: '{"src":["pages/Index"]}', [source]: contract, [model]: 'export interface Info { label: string }'
  }));
  const managed = path.join(project, '.quallens') + path.sep;
  const visible = [source, model, 'entry/src/main/ets/pages/Index.ets', 'entry/src/main/ets/pages/ReleaseIndex.ets'];
  const redirect = file => typeof file === 'string' && file.startsWith(managed) ? path.join(scratch, file.slice(managed.length)) : file;
  for (const name of ['lstat', 'stat', 'readFile', 'writeFile', 'mkdir', 'rename', 'rm', 'unlink', 'readdir', 'realpath']) {
    const actual = fs[name];
    t.mock.method(fs, name, (file, ...args) => {
      if (name === 'readdir' && args[0]?.withFileTypes && (file === project || file.startsWith(project + path.sep))) {
        return actual(file, ...args).then(entries => entries.filter(entry => {
          const relative = path.relative(project, path.join(file, entry.name));
          return visible.some(name => name === relative || name.startsWith(relative + path.sep));
        }));
      }
      if (name === 'readFile' && typeof file === 'string') {
        const value = overrides.get(path.relative(project, file));
        if (value !== undefined) return Promise.resolve(args[0] === 'utf8' ? value : Buffer.from(value));
      }
      if (name === 'rename') args[0] = redirect(args[0]);
      return actual(redirect(file), ...args);
    });
  }
  t.mock.method(fs, 'cp', async () => { throw Error('unexpected compiler preparation'); });
  const tasks = [];
  quallensQuality({ required: false }).apply({ getNodeDir: () => ({ filePath: project }), registerTask: task => tasks.push(task) });
  const read = async name => JSON.parse(await fs.readFile(path.join(scratch, 'reports', name), 'utf8'));
  return { overrides, visible, output: path.join(scratch, 'reports'), read,
    run: tasks.find(task => task.name === 'quallensDocs').run,
    verify: tasks.find(task => task.name === 'quallensVerifyExamples').run,
    core: async () => executeTask('docs', { projectRoot: project, product: 'default',
      files: (await discoverFiles(project)).files, cacheDirectory: path.join(scratch, 'core') }) };
}

async function seedPriorReceipt(task) {
  // 用明确标记的历史回执夹具检查缓存边界，不启动编译器，也不作为实编证据。
  const run = await task.read('docs.json'), cache = await task.read('docs.cache.json');
  const log = 'test fixture: previous compilation';
  const environment = recordExampleCompilation(run, run.data.examples,
    { exitCode: 0, product: 'default', buildMode: 'debug' }, log);
  const text = JSON.stringify(run, null, 2);
  await fs.writeFile(path.join(task.output, 'docs.json'), text);
  await fs.writeFile(path.join(task.output, 'docs.cache.json'), JSON.stringify({ ...cache, compiled: true, hash: contentHash(text) }));
  await fs.writeFile(path.join(task.output, 'examples.json'), JSON.stringify({ environment, examples: run.data.examples, log }));
  await fs.writeFile(path.join(task.output, 'examples-build.log'), log);
}

for (const change of ['main_pages', 'release_pages', 're-export', 'public type']) {
  test('P1-04: Hvigor manifest, site and receipt follow Core after changing ' + change, async t => {
    const pages = change === 'release_pages' ? change : 'main_pages';
    const task = await docsTask(t, pages);
    await task.run();
    const before = await task.read('components.json');
    assert.equal(before.status, 'completed', JSON.stringify(before.missing));
    assert.equal(before.symbols.length, 1);
    await seedPriorReceipt(task);
    await task.run();
    const unchanged = await task.read('components.json');
    assert.equal(unchanged.compilation.inputHash, before.inputHash);
    assert.equal(unchanged.symbols[0].example.status, 'passed');
    assert.equal((await task.read('examples.json')).environment.inputHash, before.inputHash);
    if (change === 're-export') task.overrides.set(source, contract.replace('as before', 'as after') + barrel);
    else if (change === 'public type') task.overrides.set(model, 'export interface Info { count: number }');
    else task.overrides.set(profile(pages), '{"src":["pages/ReleaseIndex"]}');
    const direct = await task.core();
    assert.notEqual(direct.inputHash, before.inputHash);
    await task.run();
    const after = await task.read('components.json');
    assert.equal(after.inputHash, direct.inputHash, 'plugin must not reuse an older Core input');
    assert.deepEqual(after.symbols, JSON.parse(direct.data.json).symbols);
    assert.deepEqual(after.pages, direct.data.pages);
    assert.deepEqual(after.missing, direct.missing);
    assert.equal(after.compilation, null);
    assert.ok(after.symbols.every(symbol => symbol.example.status === 'unverified'));
    const site = await fs.readFile(path.join(task.output, 'site/pages.html'), 'utf8');
    assert.ok(site.includes(after.inputHash.slice(0, 16)));
    if (change === 're-export') {
      assert.equal(after.status, 'incomplete');
      const oldPage = 'site/pages/' + before.symbols[0].id + '.html';
      await assert.rejects(fs.access(path.join(task.output, oldPage)), { code: 'ENOENT' });
      assert.ok(!JSON.stringify(await task.read('site/search-index.json')).includes(before.symbols[0].id));
    } else if (change === 'public type') assert.match(after.symbols[0].example.text, /count: 1/);
    else assert.deepEqual(after.pages.map(page => page.route), ['pages/ReleaseIndex']);
    for (const name of ['examples.json', 'examples-build.log'])
      await assert.rejects(fs.access(path.join(task.output, name)), { code: 'ENOENT' });
  });
}

test('P1-04: a warm report keeps its receipt but refreshes the independent dependency generation', async t => {
  const task = await docsTask(t, 'main_pages');
  await task.run();
  const before = await task.read('components.json');
  await seedPriorReceipt(task);
  task.overrides.set('oh-package-lock.json5', JSON.stringify({ lockfileVersion: 3, packages: {
    demo: { name: 'test-docs-only', version: '1.0.0', registryType: 'local' }
  } }));
  await task.run();
  const warm = await task.read('components.json');
  assert.equal(warm.inputHash, before.inputHash);
  assert.ok(warm.dependencies.packages.some(pkg => pkg.name === 'test-docs-only'));
  assert.equal(warm.incremental.parsedFiles, 0);
  assert.equal(warm.compilation?.inputHash, before.inputHash);
});

test('P1-04: a changed declared page table rejects an old report before compiler preparation', async t => {
  const task = await docsTask(t, 'release_pages');
  const extracted = await task.core();
  task.overrides.set(profile('release_pages'), '{"src":["pages/ReleaseIndex"]}');
  await assert.rejects(verifyExamples(project, extracted), /STALE/);
  assert.equal(extracted.environment.exampleCompilation, undefined);
});

test('P1-04: an example from an older input cannot acquire a new compilation receipt', async t => {
  const task = await docsTask(t, 'main_pages');
  const oldRun = await task.core();
  task.overrides.set(model, 'export interface Info { count: number }');
  const current = await task.core();
  current.data.examples = oldRun.data.examples;
  await assert.rejects(verifyExamples(project, current), /STALE/);
});

test('P1-04: newly visible source invalidates a saved input before compiler preparation', async t => {
  const task = await docsTask(t, 'main_pages');
  const extracted = await task.core();
  task.visible.push('hvigorfile.ts');
  await assert.rejects(verifyExamples(project, extracted), /STALE: 提取后源码/);
});

test('同一内容的 IDE 枚举顺序和编辑器修订号不改变 Core 文档身份', async t => {
  await docsTask(t, 'main_pages');
  const { files } = await discoverFiles(project);
  const from = files => executeTask('docs', { projectRoot: project, product: 'default', files, locale: 'en' });
  const disk = await from(files);
  const editor = await from(files.toReversed().map((s, i) => ({ ...s, revision: String(i) })));
  assert.equal(editor.inputHash, disk.inputHash);
  assert.deepEqual(JSON.parse(editor.data.json).symbols, JSON.parse(disk.data.json).symbols);
});

test('P1-04: a failed verification cannot leave the previous successful site or receipt current', async t => {
  const task = await docsTask(t, 'main_pages');
  await task.run();
  await seedPriorReceipt(task);
  task.overrides.set(model, 'export interface Info { updated: boolean }');
  await assert.rejects(task.verify(), /unexpected compiler preparation/);
  const manifest = await task.read('components.json');
  assert.equal(manifest.status, 'failed');
  assert.equal(manifest.compilation, null);
  assert.equal(manifest.symbols[0].example.status, 'unverified');
  assert.match(manifest.symbols[0].example.text, /updated: true/);
  for (const name of ['examples.json', 'examples-build.log'])
    await assert.rejects(fs.access(path.join(task.output, name)), { code: 'ENOENT' });
});
