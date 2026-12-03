import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { scan } from '../../core/src/index.ts';
import { compareApiLevels, formatApiLevel, meetsApi, parseApiLevel, parseApiVersion } from '../../core/src/api-version.ts';
import { projectContext } from '../../core/src/context.ts';

test('API 版本同时接受数字、语义化与括号声明，只使用已核对映射', () => {
  assert.deepEqual(parseApiVersion(20), { level: 20, raw: '20' });
  assert.equal(parseApiLevel('20'), 20);
  assert.equal(parseApiLevel('6.0.0'), 20);
  assert.equal(parseApiLevel('7.0.0'), 26);
  assert.equal(parseApiLevel('26.0.0'), 26);
  assert.equal(parseApiLevel('26'), 26);
  assert.equal(parseApiLevel('5.0.0(12)'), 12);
  assert.equal(parseApiLevel('api 26'), 26);
  assert.equal(parseApiLevel('API Level 20'), 20);
  assert.equal(parseApiLevel('unknown'), undefined);
  assert.equal(parseApiLevel('5.1.0'), undefined, '未核对映射不能猜测 API Level');
  assert.equal(formatApiLevel('7.0.0'), '7.0.0 (API 26)');
  assert.equal(formatApiLevel('26'), 'API 26');
  assert.equal(compareApiLevels('7.0.0', '20'), 1);
  assert.equal(compareApiLevels('6.0.0', 20), 0);
  assert.equal(compareApiLevels('unknown', 20), undefined);
  assert.equal(meetsApi('7.0.0', 26), true);
  assert.equal(meetsApi('6.0.0', 26), false);
  assert.equal(meetsApi('unknown', 26), undefined);
});

test('工程配置接受 targetSdkVersion/compatibleSdkVersion 的语义化 API 26', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-api-version-'));
  try {
    await fs.mkdir(path.join(root, 'entry/src/main'), { recursive: true });
    await fs.mkdir(path.join(root, 'AppScope'), { recursive: true });
    await fs.writeFile(path.join(root, 'build-profile.json5'), `{
      app: { products: [{ name: 'default', targetSdkVersion: '7.0.0', compatibleSdkVersion: '6.0.0' }] },
      modules: [{ name: 'entry', srcPath: './entry' }]
    }`);
    await fs.writeFile(path.join(root, 'oh-package.json5'), '{}');
    await fs.writeFile(path.join(root, 'hvigorfile.ts'), 'export default {};');
    await fs.writeFile(path.join(root, 'AppScope/app.json5'), '{ app: { bundleName: "demo" } }');
    await fs.writeFile(path.join(root, 'entry/src/main/module.json5'), '{ module: { type: "entry" } }');
    const context = await projectContext(root);
    assert.equal(context.status, 'ready', JSON.stringify(context.missing));
    assert.equal(context.products[0].targetApi, 26);
    assert.equal(context.products[0].compatibleApi, 20);

    await fs.writeFile(path.join(root, 'build-profile.json5'), `{
      app: { products: [{ name: 'default', targetSdkVersion: '26.0.0', compatibleSdkVersion: 20 }] },
      modules: [{ name: 'entry', srcPath: './entry' }]
    }`);
    const numeric = await projectContext(root);
    assert.equal(numeric.products[0].targetApi, 26);
    assert.equal(numeric.products[0].compatibleApi, 20);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('API26 容器、生命周期装饰器与 systemMaterial 冲突规则在低目标命中且不误报 API26', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-api26-rules-'));
  const text = `
@ComponentV2
@ComponentActive
struct Demo {
  build() {
    Column()
      .systemMaterial(new uiMaterial.ImmersiveMaterial())
      .backgroundColor(Color.Transparent)
      .shadow({ radius: 8 })
    LazyColumnLayout() {
      Text('row')
    }
  }
}
`;
  try {
    const file = { file: 'entry/src/main/ets/pages/Index.ets', text, revision: 'api26', contentHash: contentHash(text) };
    const low = await scan({ projectRoot: work, files: [file], scanScope: 'current-file', targetApi: 20,
      maxDepth: 5, maxBuildComponents: 80, configurationHash: 'api26-low' });
    const ids = low.findings.map(finding => finding.ruleId);
    assert.ok(ids.includes('ARKUI-API26-CONTAINER'), ids.join(','));
    assert.ok(ids.includes('ARKUI-API26-DECORATOR'), ids.join(','));
    assert.ok(ids.includes('ARKUI-SYSTEM-MATERIAL-CONFLICT'), ids.join(','));
    const conflict = low.findings.find(finding => finding.ruleId === 'ARKUI-SYSTEM-MATERIAL-CONFLICT');
    assert.equal(conflict.severity, 'low');
    assert.match(conflict.message, /systemMaterial/);
    assert.ok(conflict.evidence.length > 0);

    const high = await scan({ projectRoot: work, files: [file], scanScope: 'current-file', targetApi: 26,
      maxDepth: 5, maxBuildComponents: 80, configurationHash: 'api26-high' });
    const highIds = high.findings.map(finding => finding.ruleId);
    assert.ok(!highIds.includes('ARKUI-API26-CONTAINER'), highIds.join(','));
    assert.ok(!highIds.includes('ARKUI-API26-DECORATOR'), highIds.join(','));
    assert.ok(!highIds.includes('ARKUI-API-VERSION'), highIds.join(','));
    assert.ok(highIds.includes('ARKUI-SYSTEM-MATERIAL-CONFLICT'), '材质冲突与 API 版本无关');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});
