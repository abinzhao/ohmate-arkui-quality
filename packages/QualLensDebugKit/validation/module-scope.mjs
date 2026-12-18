import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { quallensQuality } from '../../hvigor-plugin/src/index.ts';

const projectRoot = path.resolve('packages/QualLensDebugKit');
// 便携 CI 无真实 ETS 解析器时，扫描只能返回缺证，依赖解析器读取原生声明的用例跳过。
const parserAvailable = (() => { try { core.discoverParser(); return true; } catch { return false; } })();

test('source discovery excludes test/compiler caches that mirror src/main/ets paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-source-discovery-'));
  try {
    for (const file of ['entry/src/main/ets/components/Real.ets',
      'entry/.test/default/cache/entry/src/main/ets/components/Cached.ets',
      'entry/.hvigor/cache/src/main/ets/components/Cached.ets']) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), 'export const value: number = 1;');
    }
    const result = await core.discoverFiles(root);
    assert.deepEqual(result.files.map(file => file.file), ['entry/src/main/ets/components/Real.ets']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('product scope follows entry local dependencies and includes module public Index.ets', async () => {
  const scope = await core.resolveQualityScope(projectRoot, { product: 'default', mode: 'product' });
  assert.deepEqual(scope.selectedModules.map(module => module.path), ['debugkit', 'entry']);
  assert.deepEqual(scope.entryModules.map(module => module.path), ['entry']);
  assert.deepEqual(scope.harModules.map(module => module.path), ['debugkit']);
  assert.ok(scope.sourceRoots.includes('entry/src/main/ets'));
  assert.ok(scope.sourceRoots.includes('debugkit/src/main/ets'));
  assert.ok(scope.sourceRoots.includes('debugkit/Index.ets'));
  assert.ok(scope.excludedModules.some(module => module.path === 'largefixture' && module.reason === 'not-reachable-from-entry'));
  assert.equal(scope.unresolvedDependencies.length, 0);
});

test('official products/features/common layers select only the requested product chain', () => {
  const modules = [
    { name: 'phone', path: 'products/phone', type: 'entry', targets: [{ name: 'default', products: ['phone'] }] },
    { name: 'pc', path: 'products/pc', type: 'entry', targets: [{ name: 'default', products: ['pc'] }] },
    { name: 'catalog', path: 'features/catalog', type: 'har', targets: [] },
    { name: 'core', path: 'common/core', type: 'har', targets: [] },
    { name: 'largefixture', path: 'largefixture', type: 'har', targets: [] }
  ];
  const edges = [
    { from: 'products/phone', to: 'features/catalog', name: '@app/catalog', spec: 'file:../../features/catalog' },
    { from: 'features/catalog', to: 'common/core', name: '@app/core', spec: 'file:../../common/core' },
    { from: 'products/pc', to: 'features/catalog', name: '@app/catalog', spec: 'file:../../features/catalog' }
  ];
  const product = core.selectModulePaths(modules, edges, { product: 'phone', mode: 'product' });
  assert.deepEqual(product.selected, ['common/core', 'features/catalog', 'products/phone']);
  assert.ok(product.excluded.some(item => item.path === 'products/pc'));
  assert.ok(product.excluded.some(item => item.path === 'largefixture' && item.reason === 'not-reachable-from-entry'));

  const all = core.selectModulePaths(modules, edges, { mode: 'project' });
  assert.deepEqual(all.selected, ['common/core', 'features/catalog', 'products/pc', 'products/phone']);
  assert.ok(all.excluded.some(item => item.path === 'largefixture' && item.reason === 'development-module'));
});

test('parameterFile and @param local dependency are resolved without scanning external versions', async () => {
  const scope = await core.resolveQualityScope(projectRoot, {
    product: 'default', mode: 'product', configurationFiles: {
      'entry/oh-package.json5': JSON.stringify({
        name: 'entry',
        parameterFile: '../VersionFile.json5',
        dependencies: { '@quallens/debug-kit': '@param:dependencies.debug-kit-version' }
      }),
      'VersionFile.json5': JSON.stringify({ dependencies: { 'debug-kit-version': 'file:../debugkit' } })
    }
  });
  assert.deepEqual(scope.selectedModules.map(module => module.path), ['debugkit', 'entry']);
  assert.equal(scope.unresolvedDependencies.length, 0);
});

test('project scan binds a local Native declaration package without selecting it as a module',
  { skip: !parserAvailable && 'Requires the real ETS parser and SDK' }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-native-declaration-'));
  try {
    const root = path.join(temp, 'project');
    const source = 'entry/src/main/ets/Index.ets';
    const dir = 'entry/src/main/cpp/types/libdemo';
    const types = `${dir}/index.d.ts`;
    const put = async (file, text) => {
      const target = path.join(root, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, typeof text === 'string' ? text : JSON.stringify(text));
    };
    await put('build-profile.json5', { app: { products: [{ name: 'default', targetSdkVersion: '26.0.0',
      compatibleSdkVersion: '6.0.0(20)' }] }, modules: [{ name: 'entry', srcPath: './entry' }] });
    await put('oh-package.json5', { name: 'demo', version: '1.0.0' });
    await put('hvigorfile.ts', 'export default {};');
    await put('AppScope/app.json5', { app: { bundleName: 'io.quallens.nativefixture' } });
    await put('entry/src/main/module.json5', { module: { name: 'entry', type: 'entry' } });
    await put('entry/oh-package.json5', { name: 'entry', version: '1.0.0',
      dependencies: { 'libdemo.so': 'file:./src/main/cpp/types/libdemo' } });
    await put(`${dir}/oh-package.json5`, { name: 'libdemo.so', version: '1.0.0', types: './index.d.ts' });
    await put(types, 'export declare function value(): number;');
    const text = 'export function current(): number { return 1; }';
    await put(source, text);
    const run = () => core.executeTask('scan', { projectRoot: root, product: 'default', scanScope: 'project',
      cacheDirectory: path.join(root, '.quallens/scan-cache'),
      files: [{ file: source, text, revision: 'fixture', contentHash: contentHash(text) }] });

    const first = await run();
    assert.deepEqual(first.data.moduleScope.unresolvedDependencies, []);
    assert.deepEqual(first.data.moduleScope.selectedModules.map(module => module.path), ['entry']);
    assert.deepEqual(first.data.moduleScope.sourceRoots, ['entry/src/main/ets']);
    assert.ok(!first.missing.some(item => item.includes('libdemo.so')));
    assert.ok(first.evidence.some(item => item.source === types && item.result === 'read'));
    assert.ok(first.evidence.some(item => item.source === `${dir}/oh-package.json5` && item.result === 'read'));

    await put(types, 'export declare function value(): string;');
    const changed = await run();
    assert.notEqual(changed.environment.moduleScopeHash, first.environment.moduleScopeHash);
    assert.notEqual(changed.inputHash, first.inputHash);

    await fs.unlink(path.join(root, types));
    const unavailable = async () => {
      const result = await run();
      assert.equal(result.status, 'incomplete');
      assert.ok(result.missing.some(item => item.includes('libdemo.so')));
      assert.ok(!result.evidence.some(item => item.source === types));
    };
    await unavailable();

    const outside = path.join(temp, 'outside.d.ts');
    await fs.writeFile(outside, 'export declare const outside: string;');
    await fs.symlink(outside, path.join(root, types), 'file');
    await unavailable();
    await fs.unlink(path.join(root, types));
    await put(`${dir}/oh-package.json5`, { name: 'libdemo.so', version: '1.0.0', types: '../index.d.ts' });
    await put('entry/src/main/cpp/types/index.d.ts', 'export declare const outsidePackage: string;');
    await unavailable();
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('project scan reads only selected module resources and does not report fixture resources missing', async () => {
  const scope = await core.resolveQualityScope(projectRoot, { product: 'default', mode: 'product' });
  const file = 'entry/src/main/ets/pages/Index.ets';
  const text = await fs.readFile(path.join(projectRoot, file), 'utf8');
  const result = await core.executeTask('scan', {
    projectRoot, product: 'default', files: [{ file, text, revision: 'fixture', contentHash: contentHash(text) }],
    scanScope: 'project', moduleScope: scope, selectedModules: scope.selectedModules.map(module => module.path)
  });
  assert.deepEqual(result.data.moduleScope.selectedModules.map(module => module.path), ['debugkit', 'entry']);
  assert.ok(result.scope.every(item => !item.startsWith('largefixture/')));
  assert.ok(result.scope.every(item => !item.includes('/quallens_examples/')));
  assert.ok(!result.data.qualityInputs.missing.join('\n').includes('largefixture'));
});

test('Hvigor default quality gate is code-scan scoped and selected example checks are explicit', async () => {
  const tasks = [];
  quallensQuality({ required: false }).apply({
    getNodeDir: () => ({ filePath: projectRoot }),
    registerTask: task => tasks.push(task)
  });
  const quality = tasks.find(task => task.name === 'quallensQuality');
  assert.deepEqual(quality.dependencies, ['quallensScan']);
  assert.ok(tasks.some(task => task.name === 'quallensDocs'));
  const selected = tasks.find(task => task.name === 'quallensVerifySelectedExamples');
  assert.ok(selected);
  const old = process.env.QUALLENS_EXAMPLE_SYMBOLS;
  try {
    process.env.QUALLENS_EXAMPLE_SYMBOLS = 'missing-id';
    await assert.rejects(selected.run(), /EXAMPLE_SYMBOL/);
  } finally {
    if (old === undefined) delete process.env.QUALLENS_EXAMPLE_SYMBOLS;
    else process.env.QUALLENS_EXAMPLE_SYMBOLS = old;
  }
});
