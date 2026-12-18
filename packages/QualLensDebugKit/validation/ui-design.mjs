import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

// 便携 CI 没有真实 ETS 解析器时跳过依赖解析器的设计复核用例，其余渲染与合同用例继续执行。
const parserAvailable = (() => { try { core.discoverParser(); return true; } catch { return false; } })();

const options = {
  palette: 'teal', theme: 'dark', style: 'spatial', devices: ['phone'], scope: 'single', pageType: 'home', locale: 'zh-CN'
};
const spec = {
  title: '设备管理首页',
  subtitle: '集中查看设备状态与告警',
  eyebrow: 'DEVICE CENTER',
  pageType: 'home',
  hero: { title: '设备管理', description: '在线状态、告警和处理入口都在这里。', actions: [{ label: '添加设备', kind: 'primary', icon: 'plus' }] },
  sections: [
    { type: 'metrics', title: '运行概览', items: [
      { title: '在线设备', value: '128' }, { title: '待处理告警', value: '7' }, { title: '离线设备', value: '3' }
    ] },
    { type: 'list', title: '最近告警', items: [
      { title: '东区网关离线', description: '3 分钟前', status: '告警', badge: '高' },
      { title: '会议室温度偏高', description: '12 分钟前', status: '正常' }
    ] }
  ],
  primaryAction: { label: '处理告警', kind: 'primary', icon: 'arrow' },
  assumptions: ['使用演示设备数据']
};

test('UI design brief assessment supports template and free-form app descriptions', () => {
  const incomplete = core.assessUiDesignBrief('设计一个登录页', { ...options, pageType: 'auto' });
  assert.equal(incomplete.complete, false);
  assert.ok(incomplete.missing.includes('target'));
  assert.ok(incomplete.guidance.includes('还需要补充'));
  assert.equal(incomplete.mode, 'freeform');
  const complete = core.assessUiDesignBrief('为门店店长设计设备管理首页，展示在线状态、告警和处理入口。', options);
  assert.equal(complete.complete, true);
  assert.equal(complete.guidance, '');
  const app = core.assessUiDesignBrief('做一个门店运营应用，店长可以看首页概览、设备列表、告警详情和设置页。', { ...options, scope: 'auto' });
  assert.equal(app.complete, true);
  assert.equal(app.inferredScope, 'suite');
  const template = core.assessUiDesignBrief('【产品/场景】\n【目标用户】\n【支持设备】手机\n【页面描述】\n【风格/主题】\n【约束】', options);
  assert.equal(template.complete, false);
  assert.equal(template.mode, 'template');
  assert.ok(template.missing.includes('product'));
  assert.ok(template.missing.includes('target'));
  assert.ok(template.template.includes('产品/场景'));
  assert.ok(template.template.includes('页面描述'));
  const englishTemplate = core.assessUiDesignBrief('[Product/Scenario]\n[Target users]\n[Supported devices] Phone\n[Page description]\n[Style/Theme]\n[Constraints]',
    { ...options, locale: 'en' });
  assert.equal(englishTemplate.mode, 'template');
  assert.ok(englishTemplate.missing.includes('product'));
  assert.ok(englishTemplate.guidance.includes('Still needed'));
  assert.ok(englishTemplate.template.includes('[Product/Scenario]'));
});

test('UI design renders standalone HTML, document HTML and Markdown with a version chain', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-'));
  try {
    const first = await core.uiDesign({ projectRoot: root, spec, options });
    assert.equal(first.version, 1);
    assert.equal(first.options.palette, 'teal');
    assert.equal(first.pages.length, 1);
    assert.ok(first.html.startsWith('<!doctype html>'));
    assert.ok(first.html.includes('设备管理首页'));
    assert.ok(first.html.includes('--accent:light-dark(#187F78'));
    assert.ok(first.html.includes('data-theme="dark"'));
    assert.ok(first.html.includes('data-device="phone"'));
    assert.ok(first.html.includes('device-frame'));
    assert.ok(first.docHtml.includes('HarmonyOS 规范对照'));
    assert.ok(first.markdown.includes('## 5. 逐页说明'));
    assert.ok(first.markdown.includes('## 8. HarmonyOS 规范对照'));
    assert.ok(!/https?:\/\//.test(first.html), 'generated UI must not depend on remote assets');
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design.html'));
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design-doc.html'));
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design-spec.json'));
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design.md'));

    const second = await core.uiDesign({ projectRoot: root, parentDesignId: first.designId,
      spec: { ...spec, title: '设备管理首页 · 第二版', assumptions: ['保留第一版结构'] }, options: { ...options, theme: 'light' } });
    assert.equal(second.version, 2);
    assert.equal(second.parentDesignId, first.designId);
    assert.ok(second.html.includes('第二版'));
    assert.ok(second.html.includes('data-theme="light"'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design renderer follows geometry and interaction tokens', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-geometry-'));
  try {
    const data = await core.uiDesign({ projectRoot: root, spec, options });
    assert.ok(data.html.includes('color-scheme:light dark'));
    assert.ok(data.html.includes('--accent:light-dark(#187F78'));
    assert.ok(data.html.includes('--hairline:0.5px'));
    assert.ok(data.html.includes('--radius-inner:max(0px,calc(var(--radius-card) - 8px))'));
    assert.ok(data.html.includes(':focus-visible{outline:2px solid var(--accent)'));
    assert.ok(data.html.includes('prefers-reduced-motion:reduce'));
    assert.ok(data.html.includes('border-radius:var(--radius-inner)'), '内部元素使用嵌套圆角');
    assert.ok(!data.html.includes('body[data-theme="dark"]{--bg'), '深色不再复制整块 token');
    assert.ok(data.docHtml.includes('color-scheme:light dark') && data.docHtml.includes('light-dark('));
    const style = data.html.slice(data.html.indexOf('<style>') + 7, data.html.indexOf('</style>'));
    const withoutTokens = style.replace(/:root\{[^}]*\}/, '');
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(withoutTokens), '除 token 定义外不得硬编码颜色');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design supports multiple devices and a page suite with a project UI specification', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-suite-'));
  try {
    const document = {
      title: '门店运营',
      summary: '首页、列表、详情和设置组成完整门店运营流程',
      targetUsers: '门店店长',
      coreTasks: ['查看概览', '处理告警', '配置设备'],
      constraints: ['数据仅作示例'],
      pages: [
        { ...spec, id: 'home', title: '门店首页', primaryTask: '查看今日概览', states: ['正常', '加载', '空态'] },
        { id: 'devices', title: '设备列表', pageType: 'list', primaryTask: '筛选与查看设备', sections: [
          { type: 'list', title: '设备', items: [{ title: '收银机 01', description: '在线' }, { title: '冷柜 A', description: '温度异常' }] }
        ], states: ['正常', '筛选无结果', '加载'] },
        { id: 'detail', title: '告警详情', pageType: 'detail', primaryTask: '处理单条告警', navigation: { back: true, title: '告警详情' },
          sections: [{ type: 'notice', title: '处理建议', items: [{ title: '检查电源与网络', description: '重启后重新接入' }] }], states: ['正常', '处理中', '失败'] },
        { id: 'settings', title: '设置', pageType: 'settings', primaryTask: '配置设备与通知', navigation: { back: true },
          sections: [{ type: 'list', title: '偏好', items: [{ title: '告警通知', description: '已开启' }] }], states: ['正常', '保存中'] }
      ],
      flow: [{ from: 'home', to: 'devices', trigger: '点击全部设备' }, { from: 'devices', to: 'detail', trigger: '点击告警' }],
      assumptions: ['示例数据']
    };
    const suiteOptions = { ...options, devices: ['phone', 'tablet'], scope: 'suite', palette: 'harmony' };
    const data = await core.uiDesign({ projectRoot: root, document, options: suiteOptions });
    assert.equal(data.pages.length, 4);
    assert.equal(data.options.devices.length, 2);
    assert.equal(data.options.scope, 'suite');
    assert.ok(data.html.includes('data-scope="suite"'));
    assert.ok(data.html.includes('page-rail'));
    assert.ok(data.html.includes('data-device="phone"'));
    assert.ok(data.html.includes('data-device="tablet"'));
    assert.ok(data.html.includes('--accent:light-dark(#0A59F7'));
    assert.ok(data.html.includes('data-page-id="home"'));
    assert.ok(data.html.includes('data-page-id="devices"'));
    assert.ok(data.markdown.includes('| 手机 | 360×780 |'));
    assert.ok(data.markdown.includes('| 平板 | 800×1280 |'));
    assert.ok(data.markdown.includes('## 4. 页面清单与导航'));
    assert.ok(data.markdown.includes('## 8. HarmonyOS 规范对照'));
    assert.ok(data.markdown.includes('DS-TOUCH'));
    assert.ok(data.docHtml.includes('门店运营'));
    assert.ok(data.docHtml.includes('设备列表'));
    assert.ok(data.compliance.some(item => item.id === 'DS-MULTIDEVICE' && item.status === 'needs-device-verification'));
    assert.ok(data.compliance.some(item => item.id === 'DS-STATES' && item.status === 'covered'));
    assert.ok(data.compliance.some(item => item.id === 'DS-TOUCH' && item.status === 'covered'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('single-page template states and entry navigation are not reported as gaps', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-template-'));
  try {
    const dashboard = { ...spec, title: '门店设备看板', pageType: 'dashboard' };
    const data = await core.uiDesign({ projectRoot: root, spec: dashboard,
      options: { ...options, pageType: 'auto', scope: 'auto' } });
    assert.equal(data.pages.length, 1);
    assert.equal(data.pages[0].states, undefined, 'model did not declare explicit states');
    assert.ok(data.compliance.some(item => item.id === 'DS-STATES' && item.status === 'covered'),
      'page template states count as a state definition');
    assert.ok(data.compliance.some(item => item.id === 'DS-NAVIGATION' && item.status === 'covered'),
      'a single entry page does not need a back target');
    assert.ok(data.markdown.includes('数据过期'), 'template states remain visible in the specification');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('revising one page preserves the rest of the flow and its project palette', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-revision-'));
  try {
    const resource = path.join(root, 'entry/src/main/resources/base/element/color.json');
    await fs.mkdir(path.dirname(resource), { recursive: true });
    await fs.writeFile(resource, JSON.stringify({ color: [{ name: 'brand_primary', value: '#123456' }] }));
    const first = await core.uiDesign({ projectRoot: root, options: { ...options, scope: 'suite', palette: 'project' }, document: {
      title: '设备流程', pages: [{ ...spec, id: 'home' }, { ...spec, id: 'alerts', title: '告警', pageType: 'list' }],
      flow: [{ from: 'home', to: 'alerts', trigger: '查看全部告警' }], constraints: ['只显示当前门店']
    } });
    const originalFile = path.join(root, first.artifactsRoot, 'ui-design-spec.json');
    const original = await fs.readFile(originalFile);
    await fs.unlink(resource);
    const changes = { projectRoot: root, parentDesignId: first.designId, targetPageId: 'alerts',
      options: { ...options, theme: 'light' }, spec: { ...first.pages[1], title: '待处理告警' } };
    const revision = await core.uiDesign(changes);
    assert.equal(revision.version, 2);
    assert.equal(revision.parentDesignId, first.designId);
    assert.deepEqual(revision.options, first.options);
    assert.deepEqual(revision.tokens, first.tokens);
    assert.deepEqual(revision.pages[0], first.pages[0]);
    assert.deepEqual(revision.document.flow, first.document.flow);
    assert.deepEqual(revision.document.constraints, first.document.constraints);
    assert.equal(revision.contract.pages[1].title, '待处理告警');
    assert.ok(revision.html.includes('data-page-id="alerts"'));
    await assert.rejects(() => core.uiDesign({ ...changes, targetPageId: 'unknown' }), /UI_DESIGN_PAGE_TARGET/);
    await assert.rejects(() => core.uiDesign({ ...changes, spec: { ...changes.spec, id: 'home' } }), /UI_DESIGN_PAGE_TARGET/);
    assert.deepEqual(await fs.readFile(originalFile), original);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design escapes model text and rejects invalid options', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-xss-'));
  try {
    const data = await core.uiDesign({ projectRoot: root,
      spec: { ...spec, title: '<script>alert(1)</script>', subtitle: '<img src=x onerror=alert(1)>' }, options });
    assert.ok(!data.html.includes('<script>alert(1)</script>'));
    assert.ok(data.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!data.html.includes('<img src=x'));
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options: { ...options, palette: 'unknown' } }), /UI_DESIGN_PALETTE/);
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options: { ...options, devices: ['phone', 'unknown'] } }), /UI_DESIGN_DEVICES/);
    const normalized = core.validateUiDesignOptions({ ...options, devices: undefined, device: 'desktop', scope: undefined });
    assert.deepEqual(normalized.devices, ['pc']);
    assert.equal(normalized.scope, 'auto');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('productized HarmonyOS design system is the runtime source of truth', () => {
  assert.equal(core.DESIGN_STYLE_BASELINE.version, core.HARMONY_DESIGN_SYSTEM.version);
  assert.equal(core.DESIGN_STYLE_BASELINE.minimumTouchTargetVp, 40);
  assert.equal(core.DESIGN_STYLE_BASELINE.recommendedTouchTargetVp, 48);
  assert.ok(core.HARMONY_DESIGN_SYSTEM.devices.some(device => device.id === 'foldable'));
  assert.ok(core.HARMONY_DESIGN_SYSTEM.checks.some(check => check.id === 'DS-IMMERSIVE'));
  assert.ok(core.HARMONY_DESIGN_SYSTEM.checks.some(check => check.id === 'DS-MULTIDEVICE'));
  assert.ok(core.DESIGN_RULES.every(rule => !rule.source.startsWith('harmonyos-')),
    'runtime rules must use productized source IDs, not external skill paths');
});

test('UI design emits a design contract that design review can re-check', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-contract-'));
  try {
    const data = await core.uiDesign({ projectRoot: root, spec, options });
    assert.ok(data.artifacts.some(artifact => artifact.name === 'design-contract.json'));
    assert.equal(data.contract.schema, 'quallens.design-contract/1.0');
    assert.equal(data.contract.pages.length, 1);
    assert.equal(data.contract.pages[0].title, spec.title);
    assert.ok(Array.isArray(data.contract.selectedRules) && data.contract.selectedRules.length > 0);
    const written = JSON.parse(await fs.readFile(path.join(root, data.artifactsRoot, 'design-contract.json'), 'utf8'));
    assert.equal(written.schema, 'quallens.design-contract/1.0');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('project palette reads the workspace colors instead of a fixed palette', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-palette-'));
  try {
    const colorFile = path.join(root, 'entry/src/main/resources/base/element/color.json');
    await fs.mkdir(path.dirname(colorFile), { recursive: true });
    await fs.writeFile(colorFile, JSON.stringify({ color: [
      { name: 'brand_primary', value: '#123456' }, { name: 'page_background', value: '#FAFAFA' },
      { name: 'text_primary', value: '#101010' }] }));
    const data = await core.uiDesign({ projectRoot: root, spec, options: { ...options, palette: 'project' } });
    assert.equal(data.tokens.accent, '#123456');
    assert.equal(data.tokens.surface, '#FAFAFA');
    assert.equal(data.tokens.text, '#101010');
    assert.ok(data.compliance.some(item => item.id === 'DS-PROJECT-TOKENS' && item.status === 'covered'));
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options: { ...options, palette: 'project', devices: ['phone'] } })
      .then(() => fs.rm(path.join(root, 'entry'), { recursive: true, force: true }))
      .then(() => core.uiDesign({ projectRoot: root, spec, options: { ...options, palette: 'project' } })), /UI_DESIGN_PALETTE/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design links device evidence to the normalized contract hash and keeps manual boundaries',
  { skip: !parserAvailable && 'Requires the real ETS parser' }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-evidence-'));
  const write = async (file, value) => {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  try {
    await write('build-profile.json5', { app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry' }] });
    await write('oh-package.json5', { name: 'ui-evidence', version: '1.0.0' });
    await write('hvigorfile.ts', 'export default {};\n');
    await write('AppScope/app.json5', { app: { bundleName: 'com.example.uievidence', label: '$string:app_name' } });
    await write('entry/oh-package.json5', { name: 'entry', version: '1.0.0' });
    await write('entry/src/main/module.json5', { module: { name: 'entry', type: 'entry', deviceTypes: ['phone'], pages: '$profile:main_pages' } });
    await write('entry/src/main/resources/base/profile/main_pages.json', { src: ['pages/Index'] });
    await write('entry/src/main/ets/pages/Index.ets', "@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('设备管理首页') }\n  }\n}\n");
    const base = await core.uiDesign({ projectRoot: root, spec, options });
    const review = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'], contract: base.designId });
    assert.equal(review.data.audit.contractHash, base.contractHash, 'design review 与 UI 设计使用同一合同指纹');
    assert.equal(base.compliance.find(item => item.id === 'DS-SAFE-AREA').status, 'needs-device-verification');
    const at = '2026-12-18T00:00:00.000Z';
    const writeEvidence = entries => write('evidence.json', { schema: 'quallens.design-evidence/1.0', entries });
    await writeEvidence([
      { id: 'VERIFY-SAFE-AREA', level: 'device', conclusion: 'passed', device: 'serial-1', deviceType: 'phone',
        recordedAt: at, contractHash: base.contractHash },
      { id: 'VERIFY-SCREEN-READER', level: 'device', conclusion: 'passed', device: 'serial-1', deviceType: 'phone',
        recordedAt: at, contractHash: base.contractHash }
    ]);
    const linked = await core.uiDesign({ projectRoot: root, spec, options, evidence: 'evidence.json' });
    const safe = linked.compliance.find(item => item.id === 'DS-SAFE-AREA');
    assert.equal(safe.status, 'covered');
    assert.match(safe.evidence, /serial-1/);
    const a11y = linked.compliance.find(item => item.id === 'DS-ACCESSIBILITY');
    assert.equal(a11y.status, 'needs-device-verification', '布局转储不能替代读屏与焦点验证');
    assert.match(a11y.evidence, /不替代读屏/);
    await writeEvidence([{ id: 'VERIFY-SAFE-AREA', level: 'device', conclusion: 'passed', device: 'serial-1',
      deviceType: 'phone', recordedAt: at, contractHash: '0'.repeat(64) }]);
    const mismatch = await core.uiDesign({ projectRoot: root, spec, options, evidence: 'evidence.json' });
    assert.equal(mismatch.compliance.find(item => item.id === 'DS-SAFE-AREA').status, 'needs-device-verification');
    assert.match(mismatch.compliance.find(item => item.id === 'DS-SAFE-AREA').evidence, /未绑定当前设计合同/);
    await writeEvidence([{ id: 'VERIFY-SAFE-AREA', level: 'device', conclusion: 'failed', device: 'serial-1',
      deviceType: 'phone', recordedAt: at, contractHash: base.contractHash, note: '系统栏覆盖操作' }]);
    const failed = await core.uiDesign({ projectRoot: root, spec, options, evidence: 'evidence.json' });
    assert.equal(failed.compliance.find(item => item.id === 'DS-SAFE-AREA').status, 'gap');
    assert.match(failed.compliance.find(item => item.id === 'DS-SAFE-AREA').evidence, /未通过/);
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options, evidence: '../outside.json' }), /UI_DESIGN_EVIDENCE_PATH/);
    await fs.symlink(path.join(root, 'evidence.json'), path.join(root, 'link.json'));
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options, evidence: 'link.json' }), /UI_DESIGN_EVIDENCE_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
