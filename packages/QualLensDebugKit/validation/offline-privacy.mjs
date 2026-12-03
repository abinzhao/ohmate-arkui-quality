import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { analyzeSkillReview, preflight } from '../../core/src/index.ts';

const json = value => JSON.stringify(value, null, 2);
const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-offline-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.offline', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'],
      pages: '$profile:main_pages', requestPermissions: [{ name: 'ohos.permission.CAMERA' }] } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'page_background', value: '#FFFFFF' }, { name: 'text_primary', value: '#1A1A1A' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }] }),
    'entry/src/main/ets/pages/Index.ets': `@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Text('内容').fontSize(13).fontColor('#123456')\n    }\n  }\n}\n`,
    'reports/appanalyzer.json': json({ schemaVersion: 'quallens.appanalyzer-report/1.0',
      generatedAt: '2026-12-03T10:00:00Z', secret: 'sk-offline-secret', checks: [
        { id: '1', title: '深色模式呈现', category: 'quality', status: 'pass', severity: 'high', raw: 'sk-offline-secret' }
      ] })
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return root;
}

test('新导入路径在离线环境完成，且不回显报告中的凭据字段', async () => {
  const root = await project();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw Error('NETWORK_DISABLED'); };
  try {
    const run = await preflight({ projectRoot: root, appanalyzer: 'reports/appanalyzer.json' });
    assert.ok(['completed', 'incomplete'].includes(run.status));
    assert.equal(calls, 0, '导入路径不得发起网络请求');
    const serialized = JSON.stringify(run);
    assert.ok(!serialized.includes('sk-offline-secret'), '未知字段中的凭据不得进入报告');
    assert.ok(!serialized.includes('NETWORK_DISABLED'));
    assert.ok(run.evidence.every(item => item.source === undefined || !/^https?:/.test(item.source)));
    assert.ok(run.evidence.some(item => item.id.startsWith('appanalyzer:')));
  } finally {
    globalThis.fetch = originalFetch;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Skill 预检与启动画像不访问网络，也不复制描述中的密钥', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw Error('NETWORK_DISABLED'); };
  try {
    const review = analyzeSkillReview([
      snapshot('SKILL.md', `---\nname: offline-skill\ndescription: 本地只读分析；密钥 sk-skill-secret 仅用于测试。\n---\n`),
      snapshot('skill.json', json({ name: 'offline-skill', description: '本地只读分析；密钥 sk-skill-secret 仅用于测试。',
        intents: ['本地分析'], security: { privacyPolicy: '本地', permissionRationale: '无', dataFlow: '本地' } })),
      snapshot('agent-card.json', json({ name: 'offline-skill', description: '本地只读分析', intents: ['本地分析'] }))
    ]);
    assert.equal(calls, 0);
    assert.ok(!JSON.stringify(review).includes('sk-skill-secret'));
    assert.equal(review.details.skillReview.conclusion, 'not-reviewed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
