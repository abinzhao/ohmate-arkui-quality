import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { projectContext, discoverFiles, sarif, scan, executeTask } from '../packages/core/src/index.js';
import { contentHash } from '../packages/contracts/src/index.js';

test('真实工程从配置识别模块与API，不根据entry或product目录名猜测', async () => {
  const context = await projectContext(path.resolve('tests/fixtures/OHMateIdeFixture'));
  assert.equal(context.status, 'ready');
  assert.equal(context.products[0].targetApi, 26);
  assert.deepEqual(context.modules.map(m => [m.name, m.path, m.type]), [['entry', 'entry', 'entry']]);
  const input = await discoverFiles(context.root);
  assert.ok(input.files.some(f => f.file.endsWith('/Index.ets')));
  assert.ok(input.files.every(f => !f.file.includes('/build/') && !f.file.includes('/oh_modules/')));
});
test('缺标记非工程和越界模块均不可接入；分层模块保留真实路径', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-context-'));
  try {
    assert.equal((await projectContext(root)).status, 'not-project');
    await fs.mkdir(path.join(root, 'AppScope'));
    await fs.mkdir(path.join(root, 'products/phone/src/main'), { recursive: true });
    await fs.writeFile(path.join(root, 'AppScope/app.json5'), '{app:{bundleName:"io.test"}}');
    await fs.writeFile(path.join(root, 'oh-package.json5'), '{name:"test"}');
    await fs.writeFile(path.join(root, 'hvigorfile.ts'), 'export default {};');
    await fs.writeFile(path.join(root, 'products/phone/src/main/module.json5'), '{module:{name:"phone",type:"entry"}}');
    const profile = { app: { products: [{ name: 'domestic', targetSdkVersion: '6.0.0(20)', compatibleSdkVersion: '6.0.0(20)' }] },
      modules: [{ name: 'phone', srcPath: './products/phone', targets: [{ name: 'standard', applyToProducts: ['domestic'] }] }] };
    await fs.writeFile(path.join(root, 'build-profile.json5'), JSON.stringify(profile));
    const context = await projectContext(root);
    assert.equal(context.modules[0].path, 'products/phone');
    assert.equal(context.products[0].targetApi, 20);
    assert.equal(context.productionProducts.length, 0);
    profile.modules[0].srcPath = '../outside';
    await fs.writeFile(path.join(root, 'build-profile.json5'), JSON.stringify(profile));
    assert.equal((await projectContext(root)).status, 'incomplete');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('符号链接不被文件发现跟随；数量上限不会报告全量完成', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-files-'));
  try {
    await fs.writeFile(path.join(root, 'a.ets'), '');
    await fs.writeFile(path.join(root, 'b.ets'), '');
    await fs.symlink(os.tmpdir(), path.join(root, 'link'));
    const discovered = await discoverFiles(root, { maxFiles: 1 });
    assert.equal(discovered.files.length, 1);
    assert.ok(discovered.missing.length);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('原生Preview编译缓存不参与源码发现，真实组件仍保留', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-preview-source-'));
  try {
    for (const file of ['entry/src/main/ets/components/Card.ets', 'entry/.preview/default/components/Card.ts']) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), 'export class Card {}');
    }
    const discovered = await discoverFiles(root);
    assert.deepEqual(discovered.files.map(file => file.file), ['entry/src/main/ets/components/Card.ets']);
    assert.deepEqual(discovered.missing, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('空范围不通过；重复快照去重；SARIF保留UTF16位置和未完成原因', async () => {
  assert.equal((await scan({ projectRoot: process.cwd(), files: [] })).status, 'incomplete');
  const text = "@ComponentV2\nstruct Sample {\n build() {\n Text('中文😀').width(1).width(1)\n }\n}";
  const snapshot = { file: 'sample.ets', text, revision: '1', contentHash: contentHash(text) };
  const run = await scan({ projectRoot: process.cwd(), files: [snapshot, snapshot] });
  assert.equal(run.evidence.filter(e => e.source === snapshot.file).length, 1);
  assert.ok(run.evidence.some(e => e.source.startsWith('SDK/ets/')));
  assert.equal(run.findings.length, 1);
  const output = sarif(run, [snapshot]);
  assert.equal(output.runs[0].columnKind, 'utf16CodeUnits');
  assert.equal(output.runs[0].results[0].locations[0].physicalLocation.region.startLine, 4);
  const invalid = await scan({ projectRoot: process.cwd(), files: [{ ...snapshot, file: 'broken.ets', text: 'struct {',
    contentHash: contentHash('struct {') }] });
  assert.equal(sarif(invalid, []).runs[0].invocations[0].executionSuccessful, false);
});

test('IDE任务采用实际API和未保存配置；未知产品保留缺失而不猜API20', async () => {
  const projectRoot = path.resolve('tests/fixtures/OHMateIdeFixture');
  const text = "@ComponentV2\nstruct Sample {\n build() {\n Text('material').systemMaterial(1)\n }\n}";
  const files = [{ file: 'sample.ets', text, revision: '1', contentHash: contentHash(text) }];
  const current = await executeTask('scan', { projectRoot, files });
  assert.equal(current.environment.targetApi, 26);
  assert.ok(!current.findings.some(f => f.ruleId === 'ARKUI-API-VERSION'));
  const configured = await executeTask('scan', { projectRoot, files, configurationFiles: {
    'ohmate.config.json5': '{maxDepth:1,maxBuildComponents:1}',
    'build-profile.json5': '{app:{products:[{name:"default",targetSdkVersion:"6.0.0(20)"}]},modules:[{name:"entry",srcPath:"./entry"}]}'
  } });
  assert.equal(configured.environment.targetApi, 20);
  assert.ok(configured.findings.some(f => f.ruleId === 'ARKUI-API-VERSION'));
  assert.notEqual(configured.inputHash, current.inputHash);
  const unknown = await executeTask('scan', { projectRoot, files, product: 'missing-product' });
  assert.equal(unknown.status, 'incomplete');
  assert.equal(unknown.environment.targetApi, null);
  assert.ok(!unknown.findings.some(f => f.ruleId === 'ARKUI-API-VERSION'));
  assert.ok(unknown.missing.some(m => m.includes('product')));
});
