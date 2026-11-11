import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

const json = (value) => JSON.stringify(value, null, 2);

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-review-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] },
        { name: 'fixture', srcPath: './fixture', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.design', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone', 'tablet'],
      pages: '$profile:main_pages' } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'brand_primary', value: '#4F7CFF' }, { name: 'page_background', value: '#F6F7FB' },
      { name: 'text_primary', value: '#B8B8B8' }
    ] }),
    'entry/src/main/resources/dark/element/color.json': json({ color: [{ name: 'brand_primary', value: '#7A9BFF' }] }),
    'entry/src/main/resources/base/element/float.json': json({ float: [{ name: 'title_font_size', value: '24fp' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }, { name: 'go', value: '继续' },
      { name: 'welcome', value: '欢迎 %s' }] }),
    'entry/src/main/resources/en_US/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' },
      { name: 'welcome', value: 'Welcome %d' }] }),
    'entry/src/main/ets/pages/Index.ets': `@Entry\n@ComponentV2\nstruct Index {\n  @Local ready: boolean = false\n  build() {\n    Column({ space: 12 }) {\n      Text('继续').fontSize(13).fontColor('#123456')\n      Button('开始').onClick(() => { this.ready = true })\n    }.width(500).padding(7)\n  }\n}\n`,
    'entry/src/main/ets/components/StatusCard.ets': `@ComponentV2\nstruct StatusCard {\n  @State enabled: boolean = false\n  build() {\n    Column() {\n      Image('status.png')\n      Text('这是一个非常长的硬编码状态描述，用来测试多语言膨胀和文本溢出问题').fontColor('#654321')\n      Row() { Text('立即处理') }.onClick(() => {}).width(24).height(24).focusable(false)\n      TextInput().placeholder('请输入设备编号')\n      AlertDialog.show({ title: '提示' })\n    }.expandSafeArea([SafeAreaType.SYSTEM]).uiMaterial(Material.ADAPTIVE).animation({ duration: 600 })\n  }\n}\n`,
    'fixture/oh-package.json5': json({ name: 'fixture', version: '1.0.0' }),
    'fixture/src/main/module.json5': json({ module: { name: 'fixture', type: 'har', deviceTypes: ['phone'] } }),
    'fixture/src/main/ets/Fixture.ets': `@ComponentV2 struct Fixture { build() { Text('fixture') } }\n`
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return root;
}

test('design review audits the current product and emits a report without design generation', async () => {
  const root = await project();
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone', 'tablet'] });
    assert.equal(run.taskType, 'design-review');
    assert.equal(run.status, 'completed');
    const data = run.data;
    assert.equal(data.schemaVersion, 'quallens.design-review/1.0');
    assert.equal(data.profile.product, 'default');
    assert.equal(data.profile.pages.length, 1);
    assert.ok(data.profile.visualSystem.colors.some(color => color.name === 'brand_primary' && color.dark === '#7A9BFF'));
    assert.equal(data.theme.baseColors, 3);
    assert.equal(data.theme.darkColors, 1);
    assert.ok(data.theme.missingDark.includes('page_background'));
    assert.ok(data.html.includes('设计审阅') && data.markdown.includes('设计审阅报告'));
    assert.ok(data.json.includes('quallens.design-review/1.0'));
    assert.ok(data.artifacts.some(artifact => artifact.name === 'design-review.html'));
    assert.ok(data.artifacts.some(artifact => artifact.name === 'design-review.md'));
    assert.ok(data.artifacts.some(artifact => artifact.name === 'design-review.json'));
    assert.ok(!data.artifacts.some(artifact => artifact.name.includes('design-board') || artifact.name.endsWith('.ets')));
    assert.ok(run.scope.every(file => !file.startsWith('fixture/')));
    assert.ok(run.findings.some(finding => finding.ruleId === 'DESIGN-HARDCODED-COLOR'));
    const hardcoded = data.audit.groups.find(group => group.ruleId === 'DESIGN-HARDCODED-COLOR');
    assert.ok(hardcoded && hardcoded.count >= 2, 'same rule findings must be grouped across files');
    assert.ok(hardcoded.h7Rules.includes('H7-D02') && hardcoded.suggestion && hardcoded.verification,
      'grouped issue retains H7 source, suggestion and verification');
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-CONTRAST' && group.severity === 'high'),
      'low contrast token pair must become a high severity group');
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-IMAGE-A11Y'));
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-SAFE-AREA'));
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-DIALOG-CONTEXT'));
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-IMMERSIVE-MATERIAL'),
      'material usage without capability/fallback is reported');
    assert.ok(data.audit.groups.some(group => group.ruleId === 'DESIGN-MOTION-REDUCED'),
      'custom motion without reduced-motion path is reported');
    assert.ok(data.audit.rules.includes('DESIGN-IMMERSIVE-MATERIAL') && data.audit.rules.includes('DESIGN-MOTION-REDUCED'));
    assert.ok(data.audit.groups.every(group => !group.source.startsWith('harmonyos-')),
      'design review reports productized source IDs instead of external skill paths');
    assert.equal(core.DESIGN_STYLE_BASELINE.version, core.HARMONY_DESIGN_SYSTEM.version);
    assert.ok(data.audit.recommendations.some(item => item.priority === 'P0' || item.priority === 'P1'));
    assert.ok(data.audit.coverage.some(item => item.id === 'DESIGN-CONTRAST' && item.status === 'checked' && item.findingCount > 0));
    assert.ok(data.audit.coverage.some(item => item.status === 'unverified'));
    assert.ok(data.markdown.includes('## 优先整改') && data.markdown.includes('## 问题分组') && data.markdown.includes('## 运行验证清单'));
    assert.ok(data.html.includes('问题分组') && data.html.includes('运行验证清单') && data.html.includes('H7-D02'));
    assert.ok(run.report?.artifacts.some(artifact => artifact.role === 'design'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('design review rejects invalid devices before reading the project', async () => {
  await assert.rejects(() => core.designReview({ projectRoot: '/tmp/not-read', devices: ['watch'] }), /DESIGN_DEVICES/);
});
