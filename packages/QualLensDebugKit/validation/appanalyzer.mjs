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

test('导入官方报告保留 provenance、身份 hash，并与本地权限规则去重', async () => {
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
    const permission = local.findings.find(finding => finding.ruleId === 'AG-PR-02');
    if (permission) {
      assert.equal(permission.provenance, 'both');
      assert.ok(permission.evidence.some(id => id.startsWith('appanalyzer:')));
    }
    assert.ok(local.officialAnalyzer.summary.deduped >= 1);
    const officialFails = local.results.nonCompliant.filter(item => item.ruleId === 'APPANALYZER');
    assert.ok(officialFails.some(item => item.checkId === 'AA-QE-02' && item.verdict === 'candidate'));
    assert.ok(!officialFails.some(item => item.checkId === 'AA-PR-01'), '已被本地规则覆盖的检查不得重复生成');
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
    assert.equal(merged.provenance, 'both');
    assert.ok(merged.evidence.some(id => id.startsWith('appanalyzer:')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('官方 fail 与本地 pass 冲突时单列候选项，不覆盖官方事实', async () => {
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
    const conflict = local.results.nonCompliant.find(item => item.checkId === 'AA-PR-01:conflict');
    assert.ok(conflict, '官方 fail 与本地 pass 应生成冲突候选项');
    assert.equal(conflict.verdict, 'candidate');
    assert.match(conflict.title, /本地未发现/);
    assert.match(conflict.reason, /官方报告为未通过/);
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
    await fs.writeFile(path.join(root, 'reports', 'broken.json'), '{ not json');
    const broken = await core.executeTask('appgallery', { projectRoot: root, appanalyzer: 'reports/broken.json' });
    assert.equal(broken.status, 'incomplete');
    assert.ok(broken.data.checks.length > 0);
    assert.ok(broken.missing.some(text => /AppAnalyzer 报告导入失败/.test(text) && /APPANALYZER_SCHEMA/.test(text)));
    const report = { schemaVersion: 'quallens.appanalyzer-report/1.0', generatedAt: '2026-12-18T00:00:00Z', checks: reportChecks() };
    await fs.writeFile(path.join(root, 'reports', 'appanalyzer.json'), JSON.stringify(report));
    const merged = await core.executeTask('appgallery', { projectRoot: root, appanalyzer: 'reports/appanalyzer.json' });
    assert.ok(merged.data.officialAnalyzer?.summary.total === core.APPANALYZER_CHECK_CATALOG.length);
    assert.ok(merged.evidence.some(item => item.id.startsWith('appanalyzer:')));
    assert.ok(merged.findings.some(finding => finding.provenance === 'official' || finding.provenance === 'both'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
