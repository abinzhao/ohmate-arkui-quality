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
      { name: 'brand_primary', value: '#4F7CFF' }, { name: 'page_background', value: '#F6F7FB' }
    ] }),
    'entry/src/main/resources/dark/element/color.json': json({ color: [{ name: 'brand_primary', value: '#7A9BFF' }] }),
    'entry/src/main/resources/base/element/float.json': json({ float: [{ name: 'title_font_size', value: '24fp' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }, { name: 'go', value: '继续' }] }),
    'entry/src/main/ets/pages/Index.ets': `@Entry\n@ComponentV2\nstruct Index {\n  @Local ready: boolean = false\n  build() {\n    Column({ space: 12 }) {\n      Text('继续').fontSize(13).fontColor('#123456')\n      Button('开始').onClick(() => { this.ready = true })\n    }.width(500).padding(7)\n  }\n}\n`,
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
    assert.equal(data.theme.baseColors, 2);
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
    assert.ok(run.report?.artifacts.some(artifact => artifact.role === 'design'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('design review rejects invalid devices before reading the project', async () => {
  await assert.rejects(() => core.designReview({ projectRoot: '/tmp/not-read', devices: ['watch'] }), /DESIGN_DEVICES/);
});
