import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { preflight } from '../../core/src/index.ts';
import { mergeFindings } from '../../core/src/preflight.ts';
import { renderText } from '../../cli/src/render.ts';

const json = (value) => JSON.stringify(value, null, 2);

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-preflight-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.preflight', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'],
      pages: '$profile:main_pages', requestPermissions: [{ name: 'ohos.permission.CAMERA' }] } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'page_background', value: '#FFFFFF' }, { name: 'text_primary', value: '#1A1A1A' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }] }),
    'entry/src/main/ets/pages/Index.ets': `@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Text('内容').fontSize(13).fontColor('#123456')\n    }\n  }\n}\n`,
    'reports/appanalyzer.json': json({ schemaVersion: 'quallens.appanalyzer-report/1.0',
      generatedAt: '2026-12-03T10:00:00Z', checks: [
        { id: '1', title: '深色模式呈现', category: 'quality', status: 'pass', severity: 'high' },
        { id: '2', title: '权限用途 reason', category: 'privacy', status: 'fail', severity: 'high' },
        { id: '3', title: 'HarmonyOS 系统介绍与选项', category: 'ecosystem', status: 'pass', severity: 'medium' }
      ] })
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return root;
}

test('发布前体检单入口汇总代码/设计/上架/故障证据并输出三段式结果', async () => {
  const root = await project();
  try {
    const run = await preflight({ projectRoot: root });
    assert.equal(run.taskType, 'preflight');
    assert.ok(['completed', 'incomplete'].includes(run.status));
    const data = run.data;
    assert.equal(data.schemaVersion, 'quallens.preflight/1.0');
    for (const key of ['code', 'design', 'appgallery', 'crash']) assert.ok(data.sections[key], key);
    assert.equal(data.sections.crash.status, 'no-evidence');
    assert.ok(data.sections.crash.gaps.some(text => /崩溃日志/.test(text)));
    assert.ok(data.report.official.length >= 1 && data.report.local.length >= 3 && data.report.pending.length >= 1);
    assert.equal(data.triage.unique, run.findings.length);
    assert.equal(data.triage.raw, data.triage.unique + data.triage.duplicates);
    assert.equal(Object.values(data.triage.byPriority).reduce((sum, count) => sum + count, 0), run.findings.length);
    assert.equal(data.triage.officialAnalyzer, 'not-imported');
    assert.deepEqual(Object.values(data.triage.priorityFindingIds).flat().sort(), run.findings.map(item => item.id).sort());
    const rendered = renderText('preflight', { status: run.status, data: run, report: run.report,
      findings: run.findings, missing: run.missing }, '0.8.6');
    assert.match(rendered, /任务状态不代表审核结论/);
    assert.match(rendered, /未导入官方 AppAnalyzer/);
    assert.match(rendered, /阻断候选.*可行动.*人工复核/);
    assert.match(data.summary, /代码 .*设计 .*上架 .*故障证据待补/);
    assert.equal(run.report?.kind, 'preflight');
    assert.ok(run.report?.coverage.some(item => item.id === 'code'));
    assert.ok(run.report?.coverage.some(item => item.id === 'design'));
    assert.ok(run.report?.coverage.some(item => item.id === 'appgallery'));
    const keys = run.findings.map(finding => `${finding.ruleId}|${finding.file}|${finding.range.start}|${finding.range.end}|${finding.message}`);
    assert.equal(new Set(keys).size, keys.length, '跨任务发现必须去重');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('导入 AppAnalyzer 报告后官方体检进入三段式与上架区块', async () => {
  const root = await project();
  try {
    const run = await preflight({ projectRoot: root, appanalyzer: 'reports/appanalyzer.json' });
    const data = run.data;
    assert.equal(data.sections.appgallery.officialImported, 3);
    assert.equal(data.triage.officialAnalyzer, 'imported');
    assert.ok(data.triage.byPriority.blocking > 0, '官方高风险失败应计入阻断候选');
    assert.ok(data.report.official.some(text => /官方 AppAnalyzer/.test(text)));
    assert.ok(data.sections.appgallery.gaps.length >= 0);
    assert.ok(run.evidence.some(item => item.id.startsWith('appanalyzer:')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('只归并同一源码快照的静态风险，保留不同版本、控件和未证实设备场景', () => {
  const file = 'entry/src/main/ets/pages/Index.ets';
  const contentHash = 'a'.repeat(64);
  const prefix = 'source:' + file + ':' + contentHash.slice(0, 12);
  const common = { ruleId: 'DESIGN-TOUCH-TARGET', file, range: { start: 20, end: 40 },
    message: '控件触控区域待核验', severity: 'medium', confidence: 0.75, evidence: [prefix] };
  const snapshot = { source: file, contentHash, id: prefix };
  const merged = mergeFindings([
    { source: 'design', run: { evidence: [snapshot], findings: [{ ...common, id: 'design' }] } },
    { source: 'code', run: { evidence: [snapshot], findings: [
      { ...common, id: 'code', severity: 'high' },
      { ...common, id: 'another-control', range: { start: 60, end: 80 } }
    ] } },
    { source: 'design', run: { evidence: [
      { ...snapshot, contentHash: 'a'.repeat(12) + 'b'.repeat(52) }
    ], findings: [
      { ...common, id: 'changed' }
    ] } },
    { source: 'appgallery', run: { evidence: [
      { ...snapshot, id: prefix },
      { id: 'device:window-two', source: 'report.json', contentHash: 'c'.repeat(64) }
    ], findings: [
      { ...common, id: 'actual-window', evidence: [prefix, 'device:window-two'] },
      { ...common, id: 'official', provenance: 'official', evidence: [prefix] },
      { ...common, id: 'incomplete', evidence: [] }
    ] } }
  ]);
  assert.deepEqual(merged.findings.map(item => item.id), ['code', 'another-control', 'changed',
    'actual-window', 'official', 'incomplete']);
  assert.deepEqual(merged.duplicates, [{ findingId: 'code', merged: [
    { id: 'design', source: 'design' }, { id: 'code', source: 'code' }
  ] }]);
});
