import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { scan } from '../../core/src/index.ts';
import { compareApiLevels, comparePlatformVersions, formatApiLevel, meetsApi, meetsPlatformVersion,
  parseApiLevel, parseApiVersion, parsePlatformVersion } from '../../core/src/api-version.ts';
import { projectContext } from '../../core/src/context.ts';
import { qualitySdkRoot } from '../../core/src/quality-sdk.ts';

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

test('API Level 相同仍按真实 SDK 声明的 platformVersion 判定补丁成员差异，未知版本不判违规', async () => {
  // 26.0.0 与 26.0.1 的 Level 都是 26，但补丁声明可能不同；未知版本不猜测。
  assert.deepEqual(parseApiVersion('26.0.1'), { level: 26, raw: '26.0.1', platform: '26.0.1' });
  assert.equal(compareApiLevels('26.0.0', '26.0.1'), 0);
  assert.equal(comparePlatformVersions('26.0.0', '26.0.1'), -1);
  assert.equal(meetsPlatformVersion('26.0.0', '26.0.0'), true);
  assert.equal(meetsPlatformVersion('26.0.0', '26.0.1'), false);
  assert.equal(parsePlatformVersion('unknown'), undefined);
  assert.equal(meetsPlatformVersion('unknown', '26.0.1'), undefined);

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-sdk-patch-'));
  const sdk = path.join(work, 'sdk');
  const component = path.join(sdk, 'ets/component');
  const real = qualitySdkRoot();
  const text = `
@ComponentV2
struct Demo {
  build() {
    Text('x').systemMaterial(new uiMaterial.ImmersiveMaterial())
  }
}
`;
  const scanWith = async (targetApi = 26) => scan({ projectRoot: work,
    files: [{ file: 'entry/src/main/ets/pages/Index.ets', text, revision: 'patch', contentHash: contentHash(text) }],
    scanScope: 'current-file', targetApi, maxDepth: 5, maxBuildComponents: 80,
    configurationHash: 'sdk-patch', sdkDeclarationsPath: component });
  try {
    await fs.mkdir(component, { recursive: true });
    // 从本机真实的 26.0.0 SDK 复制声明，保证正反例基于真实成员与注释格式。
    await fs.copyFile(path.join(real, 'common.d.ts'), path.join(component, 'common.d.ts'));
    await fs.copyFile(path.join(real, 'text.d.ts'), path.join(component, 'text.d.ts'));
    const metadata = async platformVersion => fs.writeFile(path.join(sdk, 'ets/oh-uni-package.json'),
      JSON.stringify({ apiVersion: '26', platformVersion, version: '26.0.0.105' }));
    await metadata('26.0.0');
    const available = await scanWith();
    assert.ok(!available.findings.some(f => f.ruleId === 'ARKUI-SDK-DECLARATION-VERSION'),
      '真实 26.0.0 声明在当前 SDK 可用，不得误报');

    const commonFile = path.join(component, 'common.d.ts');
    const common = await fs.readFile(commonFile, 'utf8');
    const patched = common.replace(/(@since )26\.0\.0(\s*\*\/\s*systemMaterial\(material: SystemUiMaterial)/,
      '$126.0.1$2');
    assert.notEqual(patched, common, '真实 systemMaterial 声明应包含可替换的 @since 26.0.0 注释');
    await fs.writeFile(commonFile, patched);
    await metadata('26.0.0');
    const missing = await scanWith();
    const finding = missing.findings.find(f => f.ruleId === 'ARKUI-SDK-DECLARATION-VERSION');
    assert.ok(finding, '编译 SDK 补丁版本缺少 26.0.1 声明时必须报出');
    assert.equal(finding.severity, 'high');
    assert.equal(finding.confidence, 1);
    assert.match(finding.message, /26\.0\.1/);
    assert.match(finding.suggestion, /运行时/);
    assert.ok(finding.evidence.some(id => id.includes('common.d.ts')), '证据应包含实际 SDK 声明');
    assert.ok(!missing.findings.some(f => f.ruleId === 'ARKUI-API-VERSION'), 'API Level 为 26 不命中旧 API26 规则');

    await metadata('26.0.1');
    const patchedSdk = await scanWith();
    assert.ok(!patchedSdk.findings.some(f => f.ruleId === 'ARKUI-SDK-DECLARATION-VERSION'),
      '升级到包含该声明的 26.0.1 SDK 后不应报缺声明');

    await metadata('unknown');
    const unknown = await scanWith();
    assert.ok(!unknown.findings.some(f => f.ruleId === 'ARKUI-SDK-DECLARATION-VERSION'),
      '未知 SDK 平台版本不得判违规');

    await fs.writeFile(commonFile, common);
    await metadata('26.0.0');
    const api20 = await scanWith(20);
    assert.ok(api20.findings.some(f => f.ruleId === 'ARKUI-API-VERSION'), 'API20 底线仍命中既有 API26 规则');
    assert.ok(!api20.findings.some(f => f.ruleId === 'ARKUI-SDK-DECLARATION-VERSION'),
      'API20 与补丁声明规则分开：声明存在时不重复报缺声明');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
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
