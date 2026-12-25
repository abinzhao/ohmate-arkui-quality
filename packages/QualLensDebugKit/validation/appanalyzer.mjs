import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });
const json = (file, value) => snapshot(file, JSON.stringify(value));
const files = () => [
  json('AppScope/app.json5', { app: { bundleName: 'com.example.review', label: '$string:app_name', icon: '$media:brand' } }),
  json('AppScope/resources/base/element/string.json', { string: [{ name: 'app_name', value: '山河专业指南' }] }),
  json('entry/src/main/module.json5', { module: { type: 'entry', pages: '$profile:main_pages', deviceTypes: ['phone'],
    requestPermissions: [{ name: 'ohos.permission.CAMERA' }] } }),
  json('entry/src/main/resources/base/profile/main_pages.json', { src: ['pages/Index'] }),
  snapshot('entry/src/main/ets/pages/Index.ets', '@Entry @ComponentV2 struct Index { build() { Column() { Text("欢迎") } } }')
];

function reportChecks() {
  return core.APPANALYZER_CHECK_CATALOG.map((definition, index) => ({
    id: `OFFICIAL-${index + 1}`,
    title: definition.title,
    category: definition.category,
    status: definition.id === 'AA-PR-01' ? 'fail' : definition.id === 'AA-QE-02' ? 'warn' : 'pass',
    severity: definition.severity,
    description: `${definition.title} 官方检查说明`,
    suggestion: '按官方报告整改'
  }));
}

test('AppAnalyzer 检查目录覆盖质量体验/隐私/生态且不少于 20 项', () => {
  const catalog = core.APPANALYZER_CHECK_CATALOG;
  assert.ok(catalog.length >= 20);
  for (const category of ['quality', 'privacy', 'ecosystem'])
    assert.ok(catalog.filter(item => item.category === category).length >= 8, category);
  assert.equal(new Set(catalog.map(item => item.id)).size, catalog.length);
  assert.ok(catalog.every(item => item.officialBasis && item.keyword));
});

test('导入官方报告保留 provenance 和身份 hash，权限映射不冒充同一处问题', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-'));
  try {
    const report = { schemaVersion: 'quallens.appanalyzer-report/1.0', generatedAt: '2026-12-03T10:00:00Z',
      checks: reportChecks() };
    const text = JSON.stringify(report);
    await fs.mkdir(path.join(root, 'reports'), { recursive: true });
    await fs.writeFile(path.join(root, 'reports/appanalyzer.json'), text);
    const imported = await core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'reports/appanalyzer.json' });
    assert.equal(imported.data.schemaVersion, 'quallens.appanalyzer-import/1.0');
    assert.equal(imported.data.report.contentHash, contentHash(text));
    assert.equal(imported.data.summary.total, core.APPANALYZER_CHECK_CATALOG.length);
    assert.ok(imported.data.summary.fail >= 1 && imported.data.summary.warn >= 1);
    assert.ok(imported.data.findings.every(finding => finding.provenance === 'official'));
    assert.equal(imported.evidence[0].contentHash, contentHash(text));
    assert.match(imported.data.evidenceBoundary, /未重新运行/);

    const local = await core.analyzeAppGallery({ files: files(), targetApi: 26, officialAnalyzer: imported.data });
    assert.ok(local.officialAnalyzer && local.officialAnalyzer.summary.total >= 20);
    assert.ok(local.checks.some(check => check.ruleId === 'AG-PR-02'), '本地权限规则应先触发检查');
    const withoutOfficial = await core.analyzeAppGallery({ files: files(), targetApi: 26 });
    assert.deepEqual(local.findings.filter(finding => finding.provenance !== 'official'), withoutOfficial.findings);
    assert.equal(local.officialAnalyzer.summary.deduped, 0);
    const officialFails = local.results.nonCompliant.filter(item => item.ruleId === 'APPANALYZER');
    assert.ok(officialFails.some(item => item.checkId === 'AA-QE-02' && item.verdict === 'candidate'));
    assert.ok(officialFails.some(item => item.checkId === 'AA-PR-01' && item.verdict === 'fail'));
    const ids = local.results.nonCompliant.map(item => item.checkId);
    assert.equal(new Set(ids).size, ids.length, '同一检查不得重复出现');
    assert.ok(local.review && local.review.state !== undefined);

    const crafted = await core.analyzeAppGallery({ files: [] });
    crafted.checks.push({ ruleId: 'AG-PR-02', checkId: 'AG-PR-02:declaration', label: '权限声明',
      detector: 'static', applicability: 'applicable', status: 'missing', risk: false, evidenceRefs: [], missing: [] });
    crafted.findings.push({ id: 'local-permission', ruleId: 'AG-PR-02', category: 'compliance', severity: 'high',
      confidence: 1, file: 'entry/src/main/module.json5', range: { start: 0, end: 0 }, message: '权限用途缺失',
      suggestion: '补充用途', applicableVersions: 'fixture', evidence: [], fixCapability: 'manual', status: 'open',
      provenance: 'local' });
    core.mergeAppAnalyzer(crafted, structuredClone(imported.data));
    const merged = crafted.findings.find(finding => finding.id === 'local-permission');
    assert.equal(merged.provenance, 'local');
    assert.deepEqual(merged.evidence, []);
    assert.ok(crafted.findings.some(finding => finding.ruleId === 'APPANALYZER-AA-PR-01'));
    assert.ok(crafted.officialAnalyzer.findings.some(finding => finding.ruleId === 'APPANALYZER-AA-PR-01'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('同类官方检查覆盖不同场景时保留各自的风险，不凭本地规则 ID 合并', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-scenes-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'report.json'), JSON.stringify({ checks: [
    { id: 'phone', title: '权限用途：手机', status: '警告' },
    { id: 'fold', title: '权限用途：折叠屏', status: '未通过' }
  ] }));
  const imported = await core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'report.json' });
  assert.deepEqual(imported.data.checks.map(row => row.status), ['warn', 'fail']);
  assert.equal(new Set(imported.data.findings.map(row => row.id)).size, 2);
  const local = await core.analyzeAppGallery({ files: [], targetApi: 26 });
  local.findings.push({ id: 'local-permission', ruleId: 'AG-PR-02', category: 'compliance', severity: 'high',
    confidence: 1, file: 'entry/src/main/module.json5', range: { start: 0, end: 0 }, message: '权限用途缺失',
    suggestion: '补充用途', applicableVersions: 'fixture', evidence: [], fixCapability: 'manual', status: 'open',
    provenance: 'local' });
  core.mergeAppAnalyzer(local, imported.data);
  assert.equal(local.findings.filter(row => row.provenance === 'official').length, 2);
  assert.equal(local.findings.find(row => row.id === 'local-permission').provenance, 'local');
  const checks = local.results.nonCompliant.filter(row => row.ruleId === 'APPANALYZER');
  assert.equal(new Set(checks.map(row => row.checkId)).size, 2);
  assert.ok(checks.some(row => row.verdict === 'fail' && row.findingIds.length === 1));
  assert.equal(local.officialAnalyzer.summary.deduped, 0);
});

test('单条未绑定场景的官方安全区失败不能覆盖多个本地位置', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-unbound-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'report.json'), JSON.stringify({ checks: [
    { id: 'status-bar', title: '状态栏与安全区', status: 'fail' }
  ] }));
  const local = await core.analyzeAppGallery({ files: [], targetApi: 26 });
  for (const page of ['Index', 'Detail']) local.findings.push({
    id: page, ruleId: 'DESIGN-SAFE-AREA', category: 'attribute', severity: 'medium',
    confidence: 0.55, file: `entry/src/main/ets/pages/${page}.ets`, range: { start: 15, end: 20 },
    message: '静态避让线索', suggestion: '走测', applicableVersions: 'fixture',
    fixCapability: 'manual', status: 'open', provenance: 'local', evidence: []
  });
  const imported = await core.importAppAnalyzerReport({
    projectRoot: root, reportPath: 'report.json', localFindings: local.findings
  });
  assert.equal(imported.data.summary.deduped, 0, '只有规则映射，不证明官方报告覆盖本地位置');
  core.mergeAppAnalyzer(local, imported.data);
  assert.deepEqual(local.findings.map(row => row.provenance), ['local', 'local', 'official']);
  assert.ok(local.findings.slice(0, 2).every(row => row.evidence.length === 0));
  assert.equal(local.results.nonCompliant.filter(row => row.checkId === 'AA-QE-04').length, 1);
  assert.equal(local.officialAnalyzer.summary.deduped, 0);
});

test('本地映射项通过时保留官方失败，并提示核对构建与场景', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-conflict-'));
  try {
    const report = { schemaVersion: 'quallens.appanalyzer-report/1.0', generatedAt: '2026-12-03T10:00:00Z',
      checks: reportChecks() };
    const text = JSON.stringify(report);
    await fs.writeFile(path.join(root, 'report.json'), text);
    const imported = await core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'report.json' });
    const withReason = [
      json('AppScope/app.json5', { app: { bundleName: 'com.example.review', label: '$string:app_name', icon: '$media:brand' } }),
      json('AppScope/resources/base/element/string.json', { string: [
        { name: 'app_name', value: '山河专业指南' }, { name: 'permission_camera_reason', value: '用于拍摄头像' }
      ] }),
      json('entry/src/main/module.json5', { module: { type: 'entry', pages: '$profile:main_pages', deviceTypes: ['phone'],
        requestPermissions: [{ name: 'ohos.permission.CAMERA', reason: '$string:permission_camera_reason' }] } }),
      json('entry/src/main/resources/base/profile/main_pages.json', { src: ['pages/Index'] }),
      snapshot('entry/src/main/ets/pages/Index.ets', '@Entry @ComponentV2 struct Index { build() { Column() { Text("欢迎") } } }')
    ];
    const local = await core.analyzeAppGallery({ files: withReason, targetApi: 26, officialAnalyzer: imported.data });
    assert.ok(local.checks.some(check => check.ruleId === 'AG-PR-02' && check.outcome === 'compliant'),
      '本地权限规则应判定通过');
    const official = local.results.nonCompliant.find(item => item.checkId === 'AA-PR-01');
    assert.ok(official);
    assert.equal(official.verdict, 'fail');
    assert.match(official.reason, /通过的本地映射检查.*核对官检与本地构建及检查场景/);
    assert.equal(official.findingIds.length, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('无法映射或阅读的报告保留本地结果并标记不完整', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-bad-'));
  try {
    await fs.writeFile(path.join(root, 'unknown.json'), JSON.stringify({ schema: 'other', items: [
      { name: '未知检查', result: 'failed' }] }));
    const imported = await core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'unknown.json' });
    assert.equal(imported.data.status, 'incomplete');
    assert.ok(imported.data.missing.some(text => /未映射/.test(text)));
    await fs.writeFile(path.join(root, 'empty.json'), JSON.stringify({ schemaVersion: 'x' }));
    const empty = await core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'empty.json' });
    assert.equal(empty.data.status, 'unsupported');
    await assert.rejects(core.importAppAnalyzerReport({ projectRoot: root, reportPath: '../outside.json' }), /APPANALYZER_PATH/);
    await assert.rejects(core.importAppAnalyzerReport({ projectRoot: root, reportPath: '/tmp/outside.json' }), /APPANALYZER_PATH/);
    await fs.writeFile(path.join(root, 'broken.json'), '{ not json');
    await assert.rejects(core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'broken.json' }), /APPANALYZER_SCHEMA/);
    await fs.symlink(path.join(root, 'unknown.json'), path.join(root, 'link.json'));
    await assert.rejects(core.importAppAnalyzerReport({ projectRoot: root, reportPath: 'link.json' }), /APPANALYZER_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('AppAnalyzer 不可读或损坏时保留本地上架结果并标记可恢复缺口', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-appanalyzer-fallback-'));
  try {
    for (const file of files()) {
      const target = path.join(root, file.file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.text);
    }
    await fs.mkdir(path.join(root, 'reports'), { recursive: true });
    const missing = await core.executeTask('appgallery', { projectRoot: root, appanalyzer: 'reports/missing.json' });
    assert.equal(missing.status, 'incomplete');
    assert.ok(missing.data.checks.some(check => check.ruleId), '本地规则仍应执行');
    assert.ok(missing.missing.some(text => /AppAnalyzer 报告导入失败/.test(text) && /ENOENT|不存在|no such file/i.test(text)));
    assert.equal(missing.data.officialImportError, 'not-found');
    await fs.writeFile(path.join(root, 'reports', 'broken.json'), '{ not json');
    const broken = await core.executeTask('appgallery', { projectRoot: root, appanalyzer: 'reports/broken.json' });
    assert.equal(broken.status, 'incomplete');
    assert.ok(broken.data.checks.length > 0);
    assert.ok(broken.missing.some(text => /AppAnalyzer 报告导入失败/.test(text) && /APPANALYZER_SCHEMA/.test(text)));
    assert.equal(broken.data.officialImportError, 'invalid-format');
    const report = { schemaVersion: 'quallens.appanalyzer-report/1.0', generatedAt: '2026-12-18T00:00:00Z', checks: reportChecks() };
    await fs.writeFile(path.join(root, 'reports', 'appanalyzer.json'), JSON.stringify(report));
    const merged = await core.executeTask('appgallery', { projectRoot: root, appanalyzer: 'reports/appanalyzer.json' });
    assert.ok(merged.data.officialAnalyzer?.summary.total === core.APPANALYZER_CHECK_CATALOG.length);
    assert.equal(merged.data.officialImportError, undefined);
    assert.ok(merged.evidence.some(item => item.id.startsWith('appanalyzer:')));
    assert.ok(merged.findings.some(finding => finding.provenance === 'official' || finding.provenance === 'both'));
    const input = { projectRoot: root, appanalyzer: 'reports/appanalyzer.json' };
    const exported = await core.appGallery(input);
    await core.verifyAppGalleryInputs(exported, input);
    await fs.writeFile(path.join(root, input.appanalyzer), JSON.stringify({ ...report, checks: [] }));
    await assert.rejects(core.verifyAppGalleryInputs(exported, input), /APPGALLERY_INPUT_CHANGED/);
    const incomplete = await core.appGallery(input);
    assert.notEqual(incomplete.inputHash, exported.inputHash);
    assert.equal(incomplete.status, 'incomplete');
    assert.equal(incomplete.data.officialAnalyzer?.status, 'unsupported');
    assert.match(core.appGalleryMarkdown(incomplete), /AppAnalyzer：已导入，当前无法识别/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
