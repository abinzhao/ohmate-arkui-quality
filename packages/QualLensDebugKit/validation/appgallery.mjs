import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import * as core from '../../core/src/index.ts';
import { readAppGallery } from '../../core/src/appgallery/appgallery-reader.ts';
import { runCli } from '../../cli/src/index.ts';
import { contentHash, validateRuntimeMessage } from '../../contracts/src/index.ts';
import { ApplicationTools, ArtifactStore, ConfigStore, ModelSettingsStore, createTextModel } from '../../agent-runtime/src/index.ts';
import { quallensQuality } from '../../hvigor-plugin/src/index.ts';
import { visionReply } from './appgallery-audit.mjs';

const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });
const json = (file, value) => snapshot(file, JSON.stringify(value));
const files = () => [
  json('AppScope/app.json5', { app: { bundleName: 'com.example.review', label: '$string:app_name', icon: '$media:brand' } }),
  json('AppScope/resources/base/element/string.json', { string: [{ name: 'app_name', value: '山河专业指南' }] }),
  json('entry/src/main/module.json5', { module: { type: 'entry', pages: '$profile:main_pages', deviceTypes: ['phone'], requestPermissions: [] } }),
  json('entry/src/main/resources/base/profile/main_pages.json', { src: ['pages/Index'] }),
  snapshot('entry/src/main/ets/pages/Index.ets', '@Entry @ComponentV2 struct Index { build() { Column() { Text("欢迎") } } }')
];
const analyze = async (extra = {}) => {
  assert.equal(typeof core.analyzeAppGallery, 'function', '审核子检查应实现，而非将目录项当作检测器');
  return core.analyzeAppGallery({ files: files(), targetApi: 26, ...extra });
};

test('blank permission abilities do not pass the local declaration check', async () => {
  const input = files();
  input[2] = json('entry/src/main/module.json5', { module: { requestPermissions: [{
    name: 'ohos.permission.CAMERA', reason: '拍摄用户选择的照片', usedScene: { abilities: [''], when: 'inuse' }
  }] } });
  const r = await analyze({ files: input, permissionDefinitions: { definePermissions: [{
    name: 'ohos.permission.CAMERA', grantMode: 'user_grant', since: 12
  }] } });
  assert.ok(r.results.nonCompliant.some(c => c.checkId === 'AG-PR-02:declaration'));
  assert.equal(r.results.compliant.some(c => c.checkId === 'AG-PR-02:declaration'), false);
});

test('AI receives bounded contextual evidence for the exact requested candidates', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Candidate.ts',
    'export const label = "必须使用邀请码才能登录";')],
    modelPolicy: 'optional', modelTransport: {
      identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' },
      complete: async messages => {
        const bundle = JSON.parse(messages[1].content);
        const evidence = bundle.evidence.find(e => e.source.endsWith('Candidate.ts'));
        assert.ok(evidence?.excerpt?.includes('邀请码'), 'file identity alone cannot support semantic review');
        assert.ok(evidence.excerpt.length <= 1600 && evidence.contentHash);
        return JSON.stringify({ schemaVersion: 'quallens.appgallery-ai/1.0', assessments: [], missing: [] });
      }
    } });
  assert.notEqual(r.ai.status, 'failed');
  assert.ok(r.ai.requested.length > 0);
});

test('AI skips transport when no eligible candidate is present', async () => {
  const r = await analyze({ files: [], modelPolicy: 'optional', modelTransport: {
    identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' },
    complete: async () => { assert.fail('empty candidate set must not call model'); }
  } });
  assert.equal(r.ai.status, 'completed');
  assert.deepEqual(r.ai.requested, []);
});

test('无文本候选时独立核验视觉授权、接收内容和状态', async t => {
  const received = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push(JSON.parse(body));
    const reply = visionReply();
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }] }));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  const transport = createTextModel({ type: 'local', model: 'fixture', endpoint, capabilities: { images: true } }, 'review');
  const identity = { ...transport.identity, images: true };
  const shots = [0, 1].map(i => ({ file: `shots/${i}.png`, format: 'png', bytes: 24, width: 1080 + i, height: 1920,
    base64: fixtureImage(i).toString('base64'), contentHash: createHash('sha256').update(fixtureImage(i)).digest('hex') }));
  const grant = { provider: identity.provider, endpoint, model: identity.model,
    files: [{ file: shots[1].file, contentHash: shots[1].contentHash }] };
  for (const [consent, status, count] of [[grant, 'completed', 1], [undefined, 'skipped', 0],
    [{ ...grant, model: 'different' }, 'unavailable', 0]]) {
    received.length = 0;
    const r = await analyze({ files: [], screenshots: shots, modelPolicy: 'required',
      modelTransport: { ...transport, identity }, imageConsent: consent });
    assert.deepEqual(r.ai.requested, []);
    assert.equal(received.length, count, '无文本候选不发文本请求；仅匹配授权时发送一条图片请求');
    if (count) {
      assert.equal(received[0].model, identity.model);
      assert.deepEqual(received[0].messages.at(-1).content.filter(p => p.type === 'image_url').map(p => p.image_url.url),
        ['data:image/png;base64,' + shots[1].base64]);
      assert.ok(!JSON.stringify(received).includes(shots[0].base64));
    }
    assert.deepEqual(r.ai.vision, { status, reviewed: count, findings: 0 });
    assert.ok(shots.every(s => !JSON.stringify(r).includes(s.base64)));
  }
});

test('Runtime exposes bounded review tools, rejects model arguments and preserves full report artifacts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-tool-'));
  const payloads = [];
  const report = await core.executeTask('appgallery', { projectRoot: root });
  // Large findings exercise the distinction between an observation and the full report.
  report.findings = Array.from({ length: 200 }, (_, i) => ({ id: `finding-${i}`, ruleId: 'AG-35-04',
    file: 'entry/src/main/ets/pages/Index.ets', category: 'compliance', severity: 'medium', confidence: 0.6,
    range: { start: 0, end: 0 }, message: '候选'.repeat(3000), messageEn: 'candidate', suggestion: '人工核验',
    suggestionEn: 'Review manually', evidence: [], fixCapability: 'manual', status: 'open' }));
  const app = new ApplicationTools(root, { knowledge: () => { assert.fail('review needs no knowledge load'); },
    analysis: async (task, payload) => { assert.equal(task, 'appgallery'); payloads.push(payload); return structuredClone(report); } });
  try {
    const catalog = await app.catalog(new AbortController().signal);
    assert.ok(catalog.some(t => t.id === 'appgallery.check'));
    const rules = await app.call('appgallery.rules', { id: 'AG-PR-02' }, new AbortController().signal);
    assert.equal(rules.status, 'completed');
    assert.equal(rules.data.rules[0].id, 'AG-PR-02');
    for (const args of [{ provider: {} }, { modelPolicy: 'optional' }, { imageConsent: {} }]) {
      const denied = await app.call('appgallery.check', args, new AbortController().signal);
      assert.equal(denied.status, 'failed');
    }
    const result = await app.call('appgallery.check', {}, new AbortController().signal);
    assert.equal(payloads.length, 1);
    assert.equal(payloads[0].modelPolicy, 'none');
    assert.equal(result.data.taskType, 'appgallery');
    assert.equal(result.truncated, true);
    assert.equal(result.status, 'incomplete');
    const full = JSON.parse(await app.readArtifact(result.data.data.reportArtifact));
    assert.equal(full.findings.length, 200);
    assert.equal(full.findings[199].id, 'finding-199');
    assert.equal(full.runId, report.runId);
  } finally { await app.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('large artifact reads remain hash checked and default observation limit remains one MiB', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-artifact-'));
  try {
    const store = new ArtifactStore(root, 'review');
    const text = 'x'.repeat(1024 * 1024 + 1);
    await assert.rejects(() => store.put(text), /ARTIFACT_SIZE/);
    const ref = await store.put(text, 8 * 1024 * 1024);
    assert.equal(await store.read(ref), text);
    await fs.appendFile(path.join(root, ref.path), 'changed');
    await assert.rejects(() => store.read(ref), /ARTIFACT_HASH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('actual Bridge 2.1 accepts appgallery requests', () => {
  const value = { schemaVersion: '2.1', messageType: 'request', requestId: 'review-1', taskType: 'appgallery',
    identity: { threadId: 't', turnId: 'review-1', generation: 1,
      inputHash: 'a'.repeat(64) }, payload: { projectRoot: '/fixture' } };
  assert.equal(validateRuntimeMessage(JSON.stringify(value)).taskType, 'appgallery');
});
test('49 parent rules have verifiable sources and concrete subchecks', async () => {
  assert.equal(core.APPGALLERY_RULES?.length, 49);
  assert.equal(new Set(core.APPGALLERY_RULES.map(r => r.id)).size, 49);
  for (const r of core.APPGALLERY_RULES) {
    assert.ok(r.title && r.titleEn && r.suggestion && r.suggestionEn && r.evidenceBoundary && r.applicability);
    assert.ok(r.checks.length && r.source.section && r.source.acquiredAt && /^https:/.test(r.source.url));
    const text = await fs.readFile(path.resolve('packages/core/resources/official/appgallery/text', r.source.slug + '.md'), 'utf8');
    assert.equal(contentHash(text), r.source.textHash);
  }
});
test('plain local project does not require unrelated submission materials', async () => {
  const r = await analyze();
  assert.equal(r.features.hasHuaweiAccount, null);
  for (const id of ['AG-UR-01', 'AG-UR-03', 'AG-UR-07', 'AG-FL-03', 'AG-FL-06', 'AG-PR-06', 'AG-36-01'])
    assert.equal(r.checks.some(c => c.ruleId === id), false, `${id} needs actual project evidence`);
  assert.ok(r.results.compliant.some(c => c.checkId === 'AG-PR-02:declaration'));
  assert.ok(r.results.missing.every(c => c.evidenceRefs.length && c.reason && c.suggestion));
  assert.equal(r.dimensions.length, 7);
  assert.equal(r.dimensions.find(d => d.id === 'homogeneity').metrics.total, 0);
  assert.equal(r.dimensions.find(d => d.id === 'homogeneity').status, 'skipped');
});

test('a module without declared permissions has no invented permission behavior gaps', async () => {
  const r = await analyze();
  assert.ok(r.results.compliant.some(c => c.checkId === 'AG-PR-02:declaration'));
  assert.equal(r.results.missing.some(c => c.ruleId === 'AG-PR-02'), false);
});

test('manual validations follow the specific feature or supplied material, not the whole parent checklist', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Health.ts',
    'export const text = "登录 微信登录 心率 仅供参考";')], metadata: { submission: { description: '查看健康记录', category: '健康' } } });
  const manual = r.checks.filter(c => c.detector === 'manual');
  for (const label of ['VIP覆盖', '设备内网录屏', '加速提示', '硬件前提', '元服务账号', '游戏归类',
    '截图视频', '语言分级', '版本特性', '恢复范围', '申诉', '退款'])
    assert.equal(manual.some(c => c.label === label), false, label);
  for (const label of ['注册通道', '医疗提示', '华为账号可用', '能力实现'])
    assert.ok(manual.some(c => c.label === label), label);
});

test('atomic service login triggers its actual account requirement without ordinary third party login', async () => {
  const input = files();
  input[0] = json('AppScope/app.json5', { app: { bundleName: 'com.example.review',
    bundleType: 'atomicService', label: '$string:app_name' } });
  const r = await analyze({ files: [...input, snapshot('entry/src/main/ets/Login.ts', 'export const text = "登录";')] });
  assert.ok(r.results.missing.some(c => c.checkId === 'AG-FL-03:account' && c.evidenceRefs.length));
  assert.ok(r.checks.some(c => c.ruleId === 'AG-FL-03' && c.label === '元服务账号'));
  assert.equal(r.checks.some(c => c.ruleId === 'AG-FL-03' && c.label === '第三方登录'), false);
});

test('three result categories partition triggered checks and keep candidates explicit', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Payment.ts', 'export const text = "购买会员";')] });
  const items = [...r.results.compliant, ...r.results.nonCompliant, ...r.results.missing];
  assert.equal(new Set(items.map(i => i.checkId)).size, r.checks.length);
  assert.equal(items.length, r.checks.length);
  for (const id of ['AG-UR-03:trial-text', 'AG-UR-07:support-text']) {
    const item = r.results.missing.find(i => i.checkId === id);
    assert.ok(item, `${id} is required only after payment evidence`);
    assert.equal(item.certainty, 'unverified');
    assert.ok(item.evidenceRefs.some(ref => ref.includes('Payment.ts')));
    assert.ok(item.reason && item.suggestion && item.sourceUrl);
    assert.equal(r.results.compliant.some(i => i.checkId === id), false);
  }
  const noMatch = r.checks.find(c => c.checkId === 'AG-35-03:prank');
  assert.equal(noMatch, undefined, 'lack of a keyword is not a passed prank review');
});

test('existing support and trial text only establish scoped text compliance', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Payment.ts',
    'export const text = "购买会员 免费预览 客服邮箱";')] });
  for (const id of ['AG-UR-03:trial-text', 'AG-UR-07:support-text']) {
    const item = r.results.compliant.find(i => i.checkId === id);
    assert.ok(item);
    assert.match(item.reason, /文本|字样|线索/);
    assert.ok(r.results.missing.some(i => i.ruleId === item.ruleId && i.detector === 'manual'));
  }
});

test('login, ads and third party login activate only their conditional validations', async () => {
  for (const [text, checkId] of [['登录', 'AG-PR-07:notice-text'], ['广告', 'AG-FL-05:ad-close'],
    ['微信登录', 'AG-FL-03:account']]) {
    const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Feature.ts', `export const text = "${text}";`)] });
    assert.ok(r.results.missing.some(c => c.checkId === checkId), text);
    assert.equal(r.checks.some(c => c.checkId === 'AG-UR-03:trial-text'), false);
  }
});

test('comments and invalid source never fabricate business requirements', async () => {
  const comments = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Comment.ts',
    '// 支付 微信登录 广告\nexport const text = "欢迎";')] });
  assert.equal(comments.checks.some(c => c.checkId === 'AG-UR-03:trial-text'), false);
  const invalid = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Broken.ts', 'export const text = "购买会员') ] });
  assert.ok(invalid.missing.some(m => /语法/.test(m)));
  assert.equal(invalid.results.compliant.some(i => i.evidenceRefs.some(ref => ref.includes('Broken.ts'))), false);
});

test('multi module payment evidence is bound to the actual nested source', async () => {
  const r = await analyze({ files: [...files(), json('features/shop/oh-package.json5', { dependencies: { '@example/shop': '1.0.0' } }),
    snapshot('features/shop/src/main/ets/Shop.ets', 'export const text = "支付";')] });
  assert.ok(r.features.dependencies.includes('@example/shop'));
  assert.ok(r.results.missing.find(i => i.checkId === 'AG-UR-07:support-text').evidenceRefs
    .some(ref => ref.includes('features/shop/src/main/ets/Shop.ets')));
});

test('metadata only checks supplied fields and does not invent other submission requirements', async () => {
  const r = await analyze({ metadata: { submission: { category: '工具' } } });
  assert.ok(r.checks.some(c => c.checkId === 'AG-INFO-04:category'));
  for (const id of ['AG-UR-08:submission-identity', 'AG-FL-01:filing-identity', 'AG-FL-06:qualification-list',
    'AG-INFO-06:atomic-category']) assert.equal(r.checks.some(c => c.checkId === id), false, id);
});

test('portfolio activates only categories actually present in the supplied applications', async () => {
  for (const apps of [[], [{ name: '山河专业指南', developerName: '山河公司' }]]) {
    const r = await analyze({ portfolio: { apps } });
    assert.equal(r.checks.some(c => c.ruleId.startsWith('AG-36-')), false);
  }
  const r = await analyze({ portfolio: { apps: [{ name: '春节倒计时', developerName: '山河公司' },
    { name: '中秋倒计时', developerName: '山河公司' }] } });
  assert.ok(r.results.nonCompliant.some(c => c.checkId === 'AG-36-01:portfolio' && c.reason && c.suggestion));
  assert.equal(r.checks.some(c => ['AG-36-02', 'AG-36-03'].includes(c.ruleId)), false);
});

test('structured exports show only triggered results with reasons, fixes and evidence', async () => {
  const data = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Pay.ts', 'export const text = "支付";')] });
  const run = { taskType: 'appgallery', findings: data.findings, evidence: data.evidence, missing: data.missing,
    data, inputHash: 'a'.repeat(64), status: data.status, scope: [], environment: {}, errors: [] };
  for (const text of [core.appGalleryMarkdown(run), core.appGalleryChecklist(run)]) {
    for (const label of ['符合项', '不符合项', '缺失项', '整改建议', '证据']) assert.ok(text.includes(label), label);
    assert.equal(text.includes('AG-36-01'), false, 'unrelated portfolio checks should not be exported');
    assert.ok(text.includes('AG-UR-07'));
  }
});
test('a Web container is a candidate and never a deterministic blocker', async () => {
  const r = await analyze({ files: [...files().slice(0, -1),
    snapshot('entry/src/main/ets/pages/Index.ets', '@Entry @ComponentV2 struct Index { build() { Web({ src: "https://example.com", controller: this.web }) } }')] });
  const finding = r.findings.find(f => f.ruleId === 'AG-35-04');
  assert.ok(finding);
  assert.equal(finding.compliance.detector, 'heuristic');
  assert.match(finding.message, /人工确认/);
  assert.equal(core.appGalleryBlockers({ findings: [finding] }).length, 0);
});
test('permission requirements follow SDK grantMode and retain unknown registry gaps', async () => {
  const fsnap = [...files(), json('feature/src/main/module.json5', { module: { requestPermissions: [
    { name: 'ohos.permission.INTERNET' }, { name: 'ohos.permission.CAMERA' }, { name: 'ohos.permission.SETTINGS' }
  ] } })];
  const r = await analyze({ files: fsnap, permissionDefinitions: { definePermissions: [
    { name: 'ohos.permission.INTERNET', grantMode: 'system_grant', since: 9 },
    { name: 'ohos.permission.CAMERA', grantMode: 'user_grant', since: 9 },
    { name: 'ohos.permission.SETTINGS', grantMode: 'manual_settings', since: 26 }
  ] } });
  const declarations = r.findings.filter(f => f.compliance.checkId === 'AG-PR-02:declaration');
  assert.equal(declarations.length, 2);
  assert.ok(declarations.every(f => !f.message.includes('INTERNET')));
  const unknown = await analyze({ files: fsnap });
  assert.equal(unknown.findings.filter(f => f.compliance.detector === 'static' && f.ruleId === 'AG-PR-02').length, 0);
  assert.ok(unknown.missing.some(m => /SDK.*权限/.test(m)));
});
test('valid permission reason and scene avoid missing declaration findings', async () => {
  const r = await analyze({ files: [...files().filter(f => f.file !== 'entry/src/main/module.json5'),
    json('entry/src/main/module.json5', { module: { requestPermissions: [{ name: 'ohos.permission.CAMERA',
      reason: '$string:camera_reason', usedScene: { abilities: ['EntryAbility'], when: 'inuse' } }] } }),
    json('entry/src/main/resources/base/element/string.json', { string: [{ name: 'camera_reason', value: '拍摄订单照片' }] })],
    permissionDefinitions: { definePermissions: [{ name: 'ohos.permission.CAMERA', grantMode: 'user_grant', since: 9 }] } });
  assert.equal(r.findings.filter(f => f.compliance.checkId === 'AG-PR-02:declaration').length, 0);
  assert.ok(r.results.compliant.find(i => i.checkId === 'AG-PR-02:declaration').evidenceRefs
    .some(ref => ref.includes('element/string.json')), 'resolved permission reason belongs to the evidence');
});

test('old archived reports export their checks without inventing compliant verdicts', async () => {
  const data = await analyze();
  const archived = structuredClone(data); delete archived.results;
  const text = core.appGalleryChecklist({ data: archived, inputHash: 'a'.repeat(64) });
  assert.ok(text.includes('AG-PR-02:declaration'));
  assert.ok(text.includes('历史'));
});
test('privacy identity uses supplied developer identity, never vendor as a legal entity', async () => {
  const r = await analyze({ files: [...files(), snapshot('docs/privacy.md', '山河专业指南隐私政策。开发者：山河公司。信息类型、收集目的、处理方式、处理范围。')],
    privacyPolicy: 'docs/privacy.md', metadata: { schemaVersion: 'quallens.appgallery-metadata/1.0',
      submission: { developerName: '山河公司', appName: '山河专业指南' } } });
  assert.equal(r.findings.filter(f => f.ruleId === 'AG-PR-06').length, 0);
  assert.ok(r.checks.some(c => c.checkId === 'AG-PR-06:identity' && c.status === 'checked'));
  const mismatch = await analyze({ files: [...files(), snapshot('docs/privacy.md', '其他应用。其他主体。')],
    privacyPolicy: 'docs/privacy.md', metadata: { submission: { developerName: '山河公司', appName: '山河专业指南' } } });
  assert.ok(mismatch.findings.some(f => f.ruleId === 'AG-PR-06'));
});
test('customer email is not classified as verified personal data', async () => {
  const r = await analyze({ metadata: { submission: { description: '客服邮箱 support@example.com' } } });
  assert.equal(r.findings.filter(f => f.ruleId === 'AG-INFO-08').length, 0);
});
test('finding cap records truncation and keeps risk separate from coverage', async () => {
  const r = await analyze({ limits: { maxFindings: 1 }, files: [...files(),
    snapshot('entry/src/main/ets/Claims.ts', 'export const name = "天气预报 计算器 敲木鱼 邀请码 自动续费";')] });
  assert.equal(r.findings.length, 1);
  assert.ok(r.missing.some(m => /截断/.test(m)));
  assert.ok(r.dimensions.some(d => d.risk && d.status !== 'checked'));
  for (const check of r.checks.filter(c => c.risk))
    assert.ok(r.results.nonCompliant.some(i => i.checkId === check.checkId), 'truncated findings retain their known classification');
});

test('unknown permission evidence cannot be overwritten by another valid module', async () => {
  const unknown = json('features/unknown/src/main/module.json5', { module: { requestPermissions: [{ name: 'ohos.permission.UNKNOWN' }] } });
  for (const inputs of [[unknown, ...files()], [...files(), unknown]]) {
    const r = await analyze({ files: inputs, permissionDefinitions: { definePermissions: [] } });
    assert.equal(r.results.compliant.some(c => c.checkId === 'AG-PR-02:declaration'), false);
    assert.ok(r.results.missing.some(c => c.checkId === 'AG-PR-02:declaration'));
  }
});
test('none ignores supplied model transport; required model missing retains local analysis', async () => {
  const noAi = await analyze({ modelPolicy: 'none', modelTransport: { identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' },
    complete: () => { assert.fail('none must not call a model'); } } });
  assert.equal(noAi.ai.status, 'disabled');
  const required = await analyze({ modelPolicy: 'required' });
  assert.equal(required.ai.status, 'unavailable');
  assert.ok(required.missing.some(m => m.includes('MODEL_REQUIRED')));
  assert.ok(required.checks.length);
});
test('untrusted AI assessments cannot alter static results or fabricate evidence', async () => {
  for (const response of ['not json', '{"assessments":[{"ruleId":"AG-NOT-REAL","checkId":"fake","risk":true,"evidenceRefs":["fake"]}]}']) {
    const r = await analyze({ modelPolicy: 'optional', modelTransport: {
      identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' }, complete: async () => response } });
    assert.equal(r.ai.status, 'invalid');
    assert.equal(r.ai.assessments.length, 0);
    assert.equal(r.findings.filter(f => f.compliance.detector === 'ai').length, 0);
  }
});
test('cancelled analysis cannot publish a completed result', async () => {
  const controller = new AbortController(); controller.abort();
  const r = await analyze({ signal: controller.signal });
  assert.equal(r.status, 'cancelled');
});
test('AI retries omitted assessments and accepts only versioned evidence bound results', async () => {
  let calls = 0;
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Candidate.ts', 'export const label = "邀请码";')],
    modelPolicy: 'optional', modelTransport: {
    identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' },
    complete: async messages => {
      const bundle = JSON.parse(messages[1].content), selected = calls++ === 0 ? bundle.checks.slice(0, 1) : bundle.checks;
      return JSON.stringify({ schemaVersion: 'quallens.appgallery-ai/1.0', assessments: selected.map(check => ({
        ruleId: check.ruleId, checkId: check.checkId, verdict: 'risk', confidence: 0.7,
        reason: '请核对专业场景差异', suggestion: '补充使用场景', evidenceRefs: check.evidenceRefs
      })), missing: [] });
    } } });
  assert.equal(calls, 2);
  assert.equal(r.ai.status, 'completed');
  assert.equal(r.ai.assessments.length, r.ai.requested.length);
  assert.equal(r.ai.assessments[0].verdict, 'risk');
  assert.ok(r.findings.some(f => f.compliance.detector === 'ai'));
  assert.ok(!r.missing.some(m => /AI 未返回/.test(m)));
});
test('AI tolerates a JSON code fence while retaining strict schema and evidence validation', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Candidate.ts', 'export const label = "邀请码";')],
    modelPolicy: 'optional', modelTransport: {
      identity: { provider: 'test', endpoint: 'http://127.0.0.1', model: 'fixture' },
      complete: async messages => {
        const bundle = JSON.parse(messages[1].content);
        return '```json\n' + JSON.stringify({ schemaVersion: 'quallens.appgallery-ai/1.0', assessments: bundle.checks.map(check => ({
          ruleId: check.ruleId, checkId: check.checkId, verdict: 'insufficient', confidence: 0.4,
          reason: '证据不足', suggestion: '补充场景', evidenceRefs: check.evidenceRefs
        })), missing: [] }) + '\n```';
      }
    } });
  assert.equal(r.ai.status, 'partial');
  assert.equal(r.ai.assessments.length, r.ai.requested.length);
  assert.ok(r.ai.assessments.every(item => item.verdict === 'insufficient'));
});
test('disk task binds actual input hashes and rejects symlink materials', async () => {
  assert.equal(typeof core.appGallery, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appgallery-'));
  try {
    for (const f of [...files(), json('build-profile.json5', { app: { products: [{ name: 'default', targetSdkVersion: 26, compatibleSdkVersion: 20 }] },
      modules: [{ name: 'entry', srcPath: './entry' }] }), json('oh-package.json5', {}), snapshot('hvigorfile.ts', 'export default {};')]) {
      await fs.mkdir(path.dirname(path.join(root, f.file)), { recursive: true }); await fs.writeFile(path.join(root, f.file), f.text);
    }
    const run = await core.executeTask('appgallery', { projectRoot: root });
    const rerun = await core.executeTask('appgallery', { projectRoot: root });
    assert.equal(run.inputHash, rerun.inputHash);
    assert.equal(run.spec.execution.modelPolicy, 'none');
    assert.equal(run.report.coverage.length, 7);
    const triggered = run.report.coverage.filter(d => d.status !== 'skipped');
    assert.ok(triggered.length < 7, 'unrelated dimensions remain untriggered');
    assert.deepEqual(run.report.coverageSummary, {
      checked: triggered.filter(d => d.status === 'checked').length, total: triggered.length,
      missing: triggered.filter(d => d.status !== 'checked').length
    }, 'untriggered dimensions must not inflate the coverage denominator or missing count');
    assert.equal(run.report.verification.status, 'not-run');
    assert.ok(run.spec.inputs.some(i => i.ref === 'AppScope/app.json5' && i.contentHash));
    const source = run.data.qualityInputs?.files.find(i => i.file === 'entry/src/main/ets/pages/Index.ets');
    assert.ok(source && source.kind === 'text' && source.origin === 'disk' && source.revision,
      'IDE navigation needs the full original QualityInputFile identity');
    assert.equal(source.contentHash, contentHash(await fs.readFile(path.join(root, source.file), 'utf8')));
    await fs.symlink('AppScope/app.json5', path.join(root, 'linked.json5'));
    const bad = await core.executeTask('appgallery', { projectRoot: root, metadata: 'linked.json5' });
    assert.ok(bad.missing.some(m => /符号链接/.test(m)));
    await assert.rejects(() => core.appGallery({ projectRoot: root, metadata: '../outside.json5' }), /PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('image evidence exists for pure analysis and icon equality only verifies bytes, not market acceptance', async () => {
  const r = await analyze({ screenshots: [{ file: 'docs/screenshot.png', contentHash: 'a'.repeat(64),
    bytes: 24, format: 'png', width: 1080, height: 1920 }],
    icons: { app: { file: 'AppScope/resources/base/media/brand.png', contentHash: 'a'.repeat(64), format: 'png' },
      submission: { file: 'docs/icon.png', contentHash: 'b'.repeat(64), format: 'png' },
      recent: [{ file: 'entry/src/main/resources/base/media/recent.png', contentHash: 'a'.repeat(64), format: 'png' }] } });
  for (const f of r.findings) for (const id of f.evidence) assert.ok(r.evidence.some(e => e.id === id), id);
  assert.ok(r.evidence.some(e => e.id === 'asset:docs/screenshot.png'));
  assert.ok(r.findings.some(f => f.compliance.checkId === 'AG-FL-07:icon-bytes'));
  assert.ok(r.missing.some(m => /渲染|图标.*人工/.test(m)));
});
test('revalidation detects material and screenshot membership changes without reusing prior AI', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-identity-'));
  try {
    await fs.mkdir(path.join(root, 'docs'));
    const image = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(image);
    image.write('IHDR', 12); image.writeUInt32BE(1080, 16); image.writeUInt32BE(1920, 20);
    await fs.writeFile(path.join(root, 'docs/one.png'), image);
    const run = await core.executeTask('appgallery', { projectRoot: root, screenshots: ['docs'] });
    await core.verifyAppGalleryInputs(run, { projectRoot: root, screenshots: ['docs'] });
    await fs.writeFile(path.join(root, 'docs/two.png'), image);
    await assert.rejects(() => core.verifyAppGalleryInputs(run, { projectRoot: root, screenshots: ['docs'] }), /INPUT_CHANGED/);
    await fs.writeFile(path.join(root, 'metadata.json5'), '{submission:{testAccount:{provided:"yes"}}}');
    const invalid = await core.executeTask('appgallery', { projectRoot: root, metadata: 'metadata.json5' });
    assert.ok(invalid.missing.some(m => /结构无效/.test(m)));
    const linked = path.join(root, 'root-link');
    await fs.symlink(root, linked);
    await assert.rejects(() => core.appGallery({ projectRoot: linked }), /ROOT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('AI bundle is bounded before transport and records unavailable inputs without full source upload', async () => {
  const r = await analyze({ files: [...files(), ...Array.from({ length: 600 }, (_, i) =>
    snapshot(`entry/src/main/ets/Long${i}.ts`, 'export const text = "欢迎";'))],
    modelPolicy: 'optional', modelTransport: { identity: { provider: 'fixture', model: 'fixture', endpoint: 'http://127.0.0.1' },
      complete: async messages => {
        assert.ok(Buffer.byteLength(messages[1].content) < 160 * 1024);
        assert.ok(!messages[1].content.includes('export const'));
        return '{"schemaVersion":"quallens.appgallery-ai/1.0","assessments":[],"missing":[]}';
      } } });
  assert.ok(['partial', 'completed'].includes(r.ai.status), r.ai.status);
});
test('deterministic checks cover name length, screenshot count and debug HAP artifacts', async () => {
  const input = files();
  input[1] = json('AppScope/resources/base/element/string.json', { string: [{ name: 'app_name', value: '这是一个超过十五个汉字的应用名称示例' }] });
  const r = await analyze({ files: input, artifact: { file: 'entry.hap', contentHash: 'a'.repeat(64), bytes: 100,
    module: { app: { buildMode: 'debug', debug: true, bundleName: 'com.example.review', versionName: '0.1.0' } }, entries: ['module.json'] } });
  assert.ok(r.findings.some(f => f.compliance.checkId === 'AG-INFO-03:name-length'));
  assert.ok(r.findings.some(f => f.compliance.checkId === 'AG-FL-08:artifact'));
  assert.ok(r.missing.some(item => item.includes('AG-INFO-02:image-count')));
  assert.ok(r.review.groups.fix.some(item => item.checkId === 'AG-FL-08:artifact'));
});
test('domain install methods are not reported as app self-update capability', async () => {
  const r = await analyze({ files: [...files(),
    snapshot('entry/src/main/ets/common/config/GameConfigRegistry.ets',
      'export class GameConfigRegistry { static install(bundle: string): void { this.current = bundle; } }'),
    snapshot('entry/src/main/ets/services/GameRuntimeService.ets',
      'export class GameRuntimeService { static boot(): void { GameConfigRegistry.install("bundle"); } }')] });
  assert.equal(r.checks.some(c => c.checkId === 'AG-FL-08:auto-update'), false);
  assert.equal(r.results.nonCompliant.some(c => c.checkId === 'AG-FL-08:auto-update'), false);
});
test('bundle installer calls remain an explicit update candidate', async () => {
  const r = await analyze({ files: [...files(), snapshot('entry/src/main/ets/Update.ets',
    'import bundleManager from "@ohos.bundle.bundleManager"; export function update(): void { bundleManager.install("bundle"); }')] });
  const item = r.results.nonCompliant.find(c => c.checkId === 'AG-FL-08:auto-update');
  assert.ok(item);
  assert.equal(item.certainty, 'candidate');
});
test('project scan follows the entry dependency chain and excludes development/fixture modules', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-scope-'));
  try {
    const extra = [
      json('build-profile.json5', { app: { products: [{ name: 'default', targetSdkVersion: 26, compatibleSdkVersion: 20 }] },
        modules: [{ name: 'entry', srcPath: './entry' }, { name: 'debugkit', srcPath: './debugkit' }, { name: 'largefixture', srcPath: './largefixture' }] }),
      json('oh-package.json5', {}), snapshot('hvigorfile.ts', 'export default {};'),
      json('entry/oh-package.json5', { dependencies: { '@example/debug': 'file:../debugkit' } }),
      json('debugkit/src/main/module.json5', { module: { name: 'debugkit', type: 'har' } }),
      snapshot('debugkit/src/main/ets/Debug.ets', 'export const text = "订阅状态 业务计时";'),
      json('largefixture/src/main/module.json5', { module: { name: 'largefixture', type: 'har' } }),
      snapshot('largefixture/src/main/ets/Fixture.ets', 'export const text = "计算器 免费";')
    ];
    for (const f of [...files(), ...extra]) {
      const target = path.join(root, f.file); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, f.text);
    }
    const run = await core.executeTask('appgallery', { projectRoot: root });
    assert.deepEqual(run.data.scanScope.modules, ['entry']);
    assert.ok(run.data.scanScope.excludedModules.some(item => item.path === 'debugkit'));
    assert.ok(run.data.scanScope.excludedModules.some(item => item.path === 'largefixture'));
    assert.equal(run.findings.some(f => f.file.startsWith('debugkit/') || f.file.startsWith('largefixture/')), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('optional Hvigor review is inert by default and enabled task exports local reports without blocking manual gaps', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-hvigor-'));
  const register = () => {
    const tasks = [];
    quallensQuality({ required: false }).apply({ getNodeDir: () => ({ filePath: root }),
      registerTask: t => tasks.push(t) });
    return tasks;
  };
  try {
    let tasks = register();
    assert.ok(tasks.some(t => t.name === 'quallensAppGallery'));
    assert.ok(!tasks.find(t => t.name === 'quallensQuality').dependencies.includes('quallensAppGallery'));
    await tasks.find(t => t.name === 'quallensAppGallery').run();
    await assert.rejects(() => fs.stat(path.join(root, '.quallens/reports/appgallery.json')), /ENOENT/);
    await fs.writeFile(path.join(root, 'quallens.config.json5'), '{appgallery:{enabled:true,failOn:"blocker",ai:"none"}}');
    tasks = register();
    assert.ok(tasks.find(t => t.name === 'quallensQuality').dependencies.includes('quallensAppGallery'));
    await tasks.find(t => t.name === 'quallensAppGallery').run();
    const run = JSON.parse(await fs.readFile(path.join(root, '.quallens/reports/appgallery.json'), 'utf8'));
    assert.equal(run.taskType, 'appgallery'); assert.equal(run.spec.execution.modelPolicy, 'none');
    assert.equal(run.status, 'incomplete');
    assert.ok((await fs.stat(path.join(root, '.quallens/reports/appgallery.md'))).size);
    await fs.writeFile(path.join(root, 'quallens.config.json5'), '{appgallery:{enabled:true,metadata:"../outside"}}');
    assert.throws(register, /PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('screenshot spec checks device class, minimum size, file size and per-device count', async () => {
  const shots = [
    { file: 'docs/a.png', contentHash: 'a'.repeat(64), bytes: 1024, format: 'png', width: 1080, height: 1920 },
    { file: 'docs/b.png', contentHash: 'b'.repeat(64), bytes: 1024, format: 'png', width: 1920, height: 1280 },
    { file: 'docs/c.png', contentHash: 'c'.repeat(64), bytes: 6 * 1024 * 1024, format: 'png', width: 1920, height: 1280 },
    { file: 'docs/d.png', contentHash: 'd'.repeat(64), bytes: 1024, format: 'png', width: 800, height: 1920 },
    { file: 'docs/e.png', contentHash: 'e'.repeat(64), bytes: 1024, format: 'png', width: 1200, height: 1000 }
  ];
  const r = await analyze({ screenshots: shots });
  const spec = r.findings.filter(f => f.compliance.checkId === 'AG-INFO-02:image-spec');
  assert.ok(spec.some(f => /5MB/.test(f.message)), 'oversized screenshot must be reported');
  assert.ok(spec.some(f => /低于 phone 最低/.test(f.message)), 'undersized phone screenshot must be reported');
  assert.ok(spec.some(f => /比例不属于/.test(f.message)), 'unknown aspect ratio must be reported');
  const count = r.findings.filter(f => f.compliance.checkId === 'AG-INFO-02:image-count');
  assert.ok(count.some(f => /手机截图只有 2 张/.test(f.message)));
  assert.ok(count.some(f => /平板截图只有 2 张/.test(f.message)));
  assert.ok(r.results.nonCompliant.some(c => c.checkId === 'AG-INFO-02:image-spec'));
});

test('review notes draft only covers triggered rules and never asks for credentials', async () => {
  const input = files();
  input[4] = snapshot('entry/src/main/ets/pages/Index.ets',
    '@Entry @ComponentV2 struct Index { build() { Column() { Text("登录后使用，支持自动续费") } } }');
  const r = await analyze({ files: input });
  assert.equal(r.features.hasLogin, true);
  const notes = core.appGalleryNotes({ inputHash: 'fixture', data: r });
  assert.ok(notes.includes('提审备注草稿'));
  assert.ok(notes.includes('AG-UR-01'), notes.slice(0, 400));
  assert.ok(!/密码[:：]\s*\S+/.test(notes), 'notes must stay a blank template, not a credential store');
});
test('explicit visual review keeps findings as candidates and does not persist image bytes', async () => {
  const requests = [];
  const identity = { provider: 'fixture', endpoint: 'http://127.0.0.1', model: 'fixture', images: true };
  const file = { file: 'docs/a.png', contentHash: createHash('sha256').update('AAAA', 'base64').digest('hex') };
  const r = await analyze({ imageConsent: { ...identity, files: [file] }, screenshots: [{ ...file, bytes: 3,
    format: 'png', width: 1080, height: 1920, base64: 'AAAA' }],
    modelPolicy: 'optional', modelTransport: {
      identity,
      complete: async messages => {
        requests.push(messages);
        if (messages.some(message => message.images?.length)) {
          const reply = visionReply();
          Object.assign(reply.assessments[0], { verdict: 'risk', reason: '截图顶部状态栏下方出现 138**** 手机号' });
          return JSON.stringify(reply);
        }
        return '{"schemaVersion":"quallens.appgallery-ai/1.0","assessments":[],"missing":[]}';
      } } });
  assert.ok(requests.some(messages => messages.some(message => message.images?.length)), 'image must reach the transport');
  assert.equal(r.ai.vision?.reviewed, 1);
  const finding = r.findings.find(f => f.compliance.checkId === 'AG-INFO-08:vision-pii');
  assert.ok(finding && finding.compliance.detector === 'ai' && finding.confidence < 1);
  assert.ok(r.review.groups.candidate.some(item => item.checkId === 'AG-INFO-08:vision-pii'));
  assert.ok(!JSON.stringify(r).includes('AAAA'), 'screenshot base64 must not be persisted');
});

function fixtureImage(index) {
  const data = Buffer.alloc(24);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(data);
  data.write('IHDR', 12); data.writeUInt32BE(1080 + index, 16); data.writeUInt32BE(1920, 20);
  return data;
}

test('only selected, unchanged image bytes for this recipient are eligible for encoding', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-encoding-'));
  const model = { provider: 'local', endpoint: 'http://127.0.0.1', model: 'fixture', images: true };
  try {
    const selected = { file: 'b.png', contentHash: createHash('sha256').update(fixtureImage(1)).digest('hex') };
    await fs.writeFile(path.join(root, 'a.png'), fixtureImage(0));
    await fs.writeFile(path.join(root, selected.file), fixtureImage(1));
    const input = { projectRoot: root, screenshots: ['a.png', selected.file], modelPolicy: 'required', modelTransport: { identity: model } };
    const grant = { ...model, files: [selected] };
    const encoded = async extra => (await readAppGallery({ ...input, ...extra })).screenshots.filter(s => s.base64).map(s => s.file);
    assert.deepEqual(await encoded({}), [], 'text permission must not even encode images');
    assert.deepEqual(await encoded({ imageConsent: grant }), ['b.png']);
    assert.deepEqual(await encoded({ imageConsent: { ...grant, endpoint: model.endpoint + '/other' } }), []);
    assert.deepEqual(await encoded({ imageConsent: grant, modelTransport: { identity: { ...model, images: false } } }), []);
    assert.deepEqual(await encoded({ imageConsent: grant, modelPolicy: 'none' }), []);
    await fs.writeFile(path.join(root, selected.file), fixtureImage(2));
    assert.deepEqual(await encoded({ imageConsent: grant }), [], 'file changed after confirmation');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('prefilled image data cannot authorize itself or replace one member of a confirmed batch', async () => {
  const identity = { provider: 'local', model: 'fixture', endpoint: 'http://127.0.0.1', images: true };
  const shots = [0, 1].map(i => ({ file: `docs/${i}.png`, format: 'png', bytes: 24, width: 1080 + i, height: 1920,
    base64: fixtureImage(i).toString('base64'), contentHash: createHash('sha256').update(fixtureImage(i)).digest('hex') }));
  const consent = { ...identity, files: shots.map(({ file, contentHash }) => ({ file, contentHash })) };
  for (const imageConsent of [undefined, { ...consent, model: 'another-model' }, consent]) {
    const received = [];
    const r = await analyze({ screenshots: [shots[0], { ...shots[1], base64: fixtureImage(2).toString('base64') }],
      modelPolicy: 'required', imageConsent, modelTransport: { identity, complete: async messages => {
        received.push(...messages.flatMap(m => m.images ?? []));
        return '{"schemaVersion":"quallens.appgallery-ai/1.0","assessments":[],"missing":[]}';
      } } });
    assert.equal(r.ai.vision?.reviewed, 0);
    assert.deepEqual(received, []);
  }
});

test('CLI AppGallery consent: loopback receiver observes the exact wire payload in each path', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-consent-'));
  const requests = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    const content = body.messages.at(-1).content;
    requests.push(body);
    const answer = Array.isArray(content) ? visionReply() :
      !content.startsWith('{') ? { shouldRemember: false, entries: [] } :
      { schemaVersion: 'quallens.appgallery-ai/1.0', assessments: JSON.parse(content).checks.map(c => ({
        ruleId: c.ruleId, checkId: c.checkId, evidenceRefs: c.evidenceRefs, verdict: 'insufficient',
        confidence: 0, reason: 'fixture' })), missing: [] };
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }));
  });
  const home = process.env.QUALLENS_HOME;
  const settingsHome = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-review-user-'));
  process.env.QUALLENS_HOME = settingsHome;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
    const store = new ConfigStore(root), config = await store.read();
    const configured = await new ModelSettingsStore().update(root, 0, [{ id: 'fixture', name: 'fixture',
      provider: { type: 'local', model: 'fixture-vision', endpoint, capabilities: { images: true } } }], 'fixture');
    for (const f of [...files(), json('build-profile.json5', { app: { products: [{ name: 'default' }] },
      modules: [{ name: 'entry', srcPath: './entry' }] }), json('quallens.config.json5', { appgallery: { screenshots: ['shots'] } })]) {
      await fs.mkdir(path.dirname(path.join(root, f.file)), { recursive: true }); await fs.writeFile(path.join(root, f.file), f.text);
    }
    const names = ['a', 'b', 'c', 'd'].map(s => 'shots/' + s + '.png');
    await fs.mkdir(path.join(root, 'shots'));
    for (const [i, name] of names.entries()) await fs.writeFile(path.join(root, name), fixtureImage(i));
    const bundle = (source, outfile) => createRequire(path.resolve('package.json'))('esbuild').build({ entryPoints: [source], outfile,
      bundle: true, platform: 'node', format: 'esm', target: 'node22',
      banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
    const worker = path.join(root, 'worker.mjs'), bridge = path.join(root, 'bridge.mjs');
    await bundle('packages/cli/src/main.ts', worker);
    await bundle('packages/core-bridge/src/main.ts', bridge);
    await t.test('IDE Bridge with saved model: no remote extraction when off; no image grant from payload', async () => {
      const provider = configured.models[0].provider;
      for (const modelPolicy of ['none', 'required']) {
        requests.length = 0;
        const child = spawn(process.execPath, [bridge], { cwd: root, stdio: ['pipe', 'pipe', 'inherit'],
          env: { ...process.env, QUALLENS_MEMORY_EXTRACTION: 'on' }, timeout: 15000 });
        const closed = once(child, 'close');
        try {
          child.stdin.write(JSON.stringify({ schemaVersion: '2.1', messageType: 'request', taskType: 'appgallery',
            requestId: 'ide-review', identity: { threadId: 't', turnId: 'ide-review', generation: 1, inputHash: 'a'.repeat(64) },
            payload: { projectRoot: root, modelPolicy, ...(modelPolicy === 'required'
              ? { provider, activeModelId: 'fixture', configRevision: configured.revision } : {}),
              imageConsent: { provider: provider.type, model: provider.model, endpoint, files: [{ file: names[0],
                contentHash: createHash('sha256').update(fixtureImage(0)).digest('hex') }] } } }) + '\n');
          let result;
          for await (const line of createInterface({ input: child.stdout })) {
            const frame = JSON.parse(line);
            if (frame.messageType === 'result' || frame.messageType === 'error') { result = frame; break; }
          }
          assert.equal(result?.result?.taskType, 'appgallery', result?.error?.code);
          if (modelPolicy === 'none') assert.equal(requests.length, 0, 'IDE local-only must not contact the saved model');
          else assert.ok(requests.length && requests.every(r => r.messages.every(m => typeof m.content === 'string')));
        } finally { child.stdin.end(); await closed; }
      }
    });
    await store.update(config.revision, { ...config, memoryConfig: { ...config.memoryConfig, autoExtract: false } });
    const selected = [3, 1];
    for (const mode of ['off', 'text', 'reject', 'cancel', 'approve', 'pipe']) await t.test(mode, async sub => {
      const choose = !['off', 'text'].includes(mode);
      const args = ['appgallery', 'check', '--project', root, '--format', 'json', ...(mode === 'off' ? [] : ['--ai']),
        ...(choose ? ['--ai-images', selected.map(i => names[i]).join(',')] : [])];
      const controller = new AbortController(), input = new PassThrough(), output = new PassThrough(), error = new PassThrough();
      input.isTTY = error.isTTY = mode !== 'pipe';
      let prompt = '', stdout = '', confirmed = false;
      output.on('data', bytes => { stdout += bytes; });
      error.on('data', bytes => {
        prompt += bytes;
        const id = /approve ([a-f0-9-]{36})/.exec(prompt)?.[1];
        if (!id || confirmed) return;
        confirmed = true;
        if (mode === 'cancel') controller.abort();
        else input.write(`${mode} ${id}\n`);
      });
      requests.length = 0;
      const code = await runCli(args, { input, output, error, signal: controller.signal },
        { resources: root, workerEntry: pathToFileURL(worker) });
      const result = JSON.parse(stdout);
      assert.equal(confirmed, choose && mode !== 'pipe', result.code);
      if (confirmed) {
        for (const token of [endpoint, 'fixture-vision', '视觉复核', '原图', ...selected.map(i => names[i])]) assert.ok(prompt.includes(token), token);
        assert.ok(!prompt.includes(names[0]) && !prompt.includes(names[2]));
      }
      const contents = requests.map(r => r.messages.at(-1).content);
      const images = contents.filter(Array.isArray).flatMap(parts => parts.filter(p => p.type === 'image_url').map(p => p.image_url.url));
      const expected = mode === 'approve' ? selected.map(i => 'data:image/png;base64,' + fixtureImage(i).toString('base64')) : [];
      assert.deepEqual(images.sort(), expected.sort(), 'receiver must get exactly the approved bytes');
      const textRequests = contents.filter(c => typeof c === 'string');
      assert.equal(textRequests.length, ['text', 'reject', 'approve'].includes(mode) ? 1 : 0);
      sub.diagnostic(`receiver: text=${textRequests.length}, images=${images.length}, exit=${code}`);
      for (let i = 0; i < names.length; i++) {
        const encoded = fixtureImage(i).toString('base64');
        assert.ok(!textRequests.some(c => c.includes(encoded)) && !stdout.includes(encoded));
      }
      if (mode === 'cancel') assert.equal(code, 130);
      else if (mode === 'pipe') assert.equal(result.status, 'requiresApproval');
      else assert.equal(result.report?.kind, 'appgallery', result.code);
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (home === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = home;
    await fs.rm(settingsHome, { recursive: true, force: true });
    await fs.rm(root, { recursive: true, force: true });
  }
});
