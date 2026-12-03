import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

const json = (value) => JSON.stringify(value, null, 2);

async function project(ets, targetApi = '26') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-material-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: targetApi, compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.material', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone', 'tablet', '2in1'],
      pages: '$profile:main_pages' } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'page_background', value: '#FFFFFF' }, { name: 'text_primary', value: '#1A1A1A' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }] }),
    'entry/src/main/ets/pages/Index.ets': ets
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return root;
}

test('HarmonyOS 7 系统材质规则命中低目标、非 HDS 层级与非 HDS 容器', async () => {
  const source = `import { uiMaterial } from '@kit.ArkUI';
@Entry
@ComponentV2
struct Index {
  build() {
    Column() {
      Text('内容')
    }
    .systemMaterial(new uiMaterial.ImmersiveMaterial())
    .materialLevel(hdsMaterial.MaterialLevel.EXQUISITE)
    .systemMaterialEffect({ materialType: hdsMaterial.MaterialType.IMMERSIVE })
  }
}
`;
  const root = await project(source, '20');
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    const ids = new Set(run.findings.map(finding => finding.ruleId));
    assert.ok(ids.has('DESIGN-SYSTEM-MATERIAL-SCOPE'), [...ids].join(','));
    assert.ok(ids.has('DESIGN-SYSTEM-MATERIAL-CAPABILITY'), [...ids].join(','));
    assert.ok(ids.has('DESIGN-MATERIAL-LEVEL'), [...ids].join(','));
    assert.ok(ids.has('DESIGN-HDS-MATERIAL-EFFECT'), [...ids].join(','));
    assert.ok(!ids.has('DESIGN-IMMERSIVE-MATERIAL'), '新系统材质规则与旧沉浸材质规则不得重复命中');
    const scope = run.findings.find(finding => finding.ruleId === 'DESIGN-SYSTEM-MATERIAL-SCOPE');
    assert.match(scope.message, /API 26/);
    const matrix = run.data.audit.breakpointCoverage;
    assert.equal(matrix.length, 8);
    assert.deepEqual(matrix.map(item => item.id), ['WIDTH_XS', 'WIDTH_SM', 'WIDTH_MD', 'WIDTH_LG', 'WIDTH_XL',
      'HEIGHT_SM', 'HEIGHT_MD', 'HEIGHT_LG']);
    assert.ok(matrix.every(item => item.page === 'pages/Index'));
    assert.ok(matrix.every(item => item.status === 'unchecked'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('API26 合法 HDS 材质与能力探测不误报，断点矩阵标记已覆盖宽度档', async () => {
  const source = `import { uiMaterial } from '@kit.ArkUI';
@Entry
@ComponentV2
struct Index {
  private supported: boolean = uiMaterial.isImmersiveMaterialSupported();
  build() {
    HdsNavigation() {
      Column() {
        Text('内容').fontSize(16)
      }
      .systemMaterial(this.supported ? new uiMaterial.ImmersiveMaterial() : undefined)
      .onAreaChange((_old, area) => {
        const width = Number(area.width);
        if (width >= 600) { this.supported = false; }
      })
    }
    .systemMaterialEffect({ materialLevel: hdsMaterial.MaterialLevel.SMOOTH })
  }
}
`;
  const root = await project(source, '26');
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone', 'tablet', 'pc'] });
    const ids = new Set(run.findings.map(finding => finding.ruleId));
    for (const id of ['DESIGN-SYSTEM-MATERIAL-SCOPE', 'DESIGN-SYSTEM-MATERIAL-CAPABILITY', 'DESIGN-MATERIAL-LEVEL',
      'DESIGN-HDS-MATERIAL-EFFECT', 'DESIGN-IMMERSIVE-MATERIAL'])
      assert.ok(!ids.has(id), `${id} 不应在合法样本上报出：${[...ids].join(',')}`);
    const matrix = run.data.audit.breakpointCoverage;
    assert.equal(matrix.length, 8);
    assert.ok(matrix.filter(item => item.id.startsWith('WIDTH_')).every(item => item.status === 'unchecked'),
      '仅窗口宽度比较不冒充 WidthBreakpoint 覆盖');
    assert.ok(run.data.markdown.includes('## 8 档断点覆盖矩阵'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('WidthBreakpoint 与 ContainerReader 被识别为宽度/高度断点覆盖线索', async () => {
  const source = `@Entry
@ComponentV2
struct Index {
  @Local widthBreakpoint: WidthBreakpoint = WidthBreakpoint.WIDTH_SM;
  @Local heightBreakpoint: HeightBreakpoint = HeightBreakpoint.HEIGHT_MD;
  build() {
    ContainerReader({ widthBreakpoint: $widthBreakpoint, heightBreakpoint: $heightBreakpoint }) {
      Text('响应式内容')
    }
  }
}
`;
  const root = await project(source, '26');
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone', 'tablet'] });
    const matrix = run.data.audit.breakpointCoverage;
    assert.equal(matrix.length, 8);
    assert.ok(matrix.every(item => item.status === 'covered'), JSON.stringify(matrix));
    assert.ok(matrix.every(item => item.evidence.length === 1));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
