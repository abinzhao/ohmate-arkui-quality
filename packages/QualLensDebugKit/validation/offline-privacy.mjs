import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { analyzeSkillReview, buildCrossFileIndex, crash, docs, preflight } from '../../core/src/index.ts';
import { KnowledgeIndex } from '../../core/src/knowledge.ts';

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

test('B1 新增链路断网可用：跨文件、知识增强、文档增量与故障样例报告凭据脱敏', async () => {
  const root = await project();
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-offline-audit-cache-'));
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw Error('NETWORK_DISABLED'); };
  try {
    const cardText = '@ComponentV2\nexport struct AuditCard {\n  @Require @Param title: string;\n  build() { Text(this.title) }\n}\n';
    const parentText = "import { AuditCard } from '../components/AuditCard';\n@ComponentV2\nexport struct AuditPage {\n  build() { Column() { AuditCard({}) } }\n}\n";
    const snapshot = (file, text) => ({ file, text, revision: 'offline-audit', contentHash: contentHash(text) });
    const cardFile = 'entry/src/main/ets/components/AuditCard.ets';
    const parentFile = 'entry/src/main/ets/pages/AuditPage.ets';
    const index = buildCrossFileIndex([snapshot(cardFile, cardText), snapshot(parentFile, parentText)]);
    assert.equal(index.findings.filter(item => item.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM').length, 1);
    const cold = await docs({ projectRoot: root, files: [snapshot(cardFile, cardText)], cacheDirectory: cache });
    const warm = await docs({ projectRoot: root, files: [snapshot(cardFile, cardText)], cacheDirectory: cache });
    assert.equal(warm.data.incremental.status, 'hit');
    assert.equal(warm.data.symbols.length, cold.data.symbols.length);

    const newText = '# 新材质 API 26 systemMaterial\n支持沉浸光感';
    const oldText = '# 旧材质 API 20 systemMaterial\n降级处理';
    const sources = [
      { paths: ['reference/api.md'], hash: contentHash(newText), text: newText, kind: 'bundled-reference' },
      { paths: ['reference/old.md'], hash: contentHash(oldText), text: oldText, kind: 'bundled-reference' }
    ];
    const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources });
    const hit = knowledge.search('API 26 systemMaterial')[0];
    assert.equal(hit.source, sources[0].paths[0]);
    assert.equal(knowledge.read(hit.id, hit.sourceHash, undefined, undefined, 'systemMaterial').focusLine, 1);
    assert.equal(knowledge.search('no-such-symbol-xyz').length, 0);

    // 运行时拼接，避免仓库凭据扫描把测试夹具误判为真实密钥。
    const secret = ['sk', 'offline', 'audit', 'secret'].join('-');
    const log = `Pid: 9\nTid: 9\nReason: TypeError\nFault time: 2026-01-01 00:00:00\nAuthorization: Bearer ${secret}\n` +
      `Error message: Cannot read property 'x' of undefined (api_key=${secret})\n    at Page (Index.ets:3:1)\n`;
    const fault = await crash({ projectRoot: root, text: log, sampleClass: 'synthetic' });
    const serialized = JSON.stringify(fault) + fault.data.markdown + fault.data.html + fault.data.redactedLog;
    assert.equal(serialized.includes(secret), false, '凭据不得进入故障报告或日志');
    assert.equal(fault.data.reproduction.sampleClass, 'synthetic');
    assert.equal(calls, 0, '全部新增链路不得访问网络');
  } finally {
    globalThis.fetch = originalFetch;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(cache, { recursive: true, force: true });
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
