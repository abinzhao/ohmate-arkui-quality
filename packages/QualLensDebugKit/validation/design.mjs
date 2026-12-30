import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/identity.ts';
import * as core from '../../core/src/index.ts';
import { designCommand } from '../../cli/src/design.ts';
import { selectDesignPages } from '../../core/src/design/page-selection.ts';
import { platformDesignDevice } from '../../core/src/design/design-types.ts';
import { prepareDesignVerifyTool } from '../../agent-runtime/src/tools/design.ts';
import { createBuiltinTools } from '../../agent-runtime/src/tools/builtin.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { reviewPages } from '../../dsh-plugin/src/client/dispatch.ts';

const json = (value) => JSON.stringify(value, null, 2);
const kit = path.resolve('packages/QualLensDebugKit');

async function kitPreview(t, options = {}, reviewOptions = {}) {
  let run;
  const host = { root: kit, analysis: { execute: async (task, args) => {
    run = await core.executeTask(task, { ...args, ...reviewOptions });
    const directory = path.join(kit, '.quallens/artifacts/design-review', run.runId);
    t.after(async () => {
      for (const name of ['design-review.html', 'design-review.md', 'design-review.json']) await fs.unlink(path.join(directory, name));
      await fs.rmdir(directory);
    });
    return run;
  } } };
  const cli = await designCommand({ name: 'design preview', options }, host, { signal: new AbortController().signal }, {});
  return { cli, run };
}

test('目的地按名称定位组件，声明的卡片与启动页不要求返回', async t => {
  const {run} = await kitPreview(t, {pages:'FaultLab,WebDemo,WidgetCard,pages/Index'});
  const pages = run.data.profile.pages;
  assert.equal(pages.find(p => p.route === 'FaultLab')?.file, 'entry/src/main/ets/pages/FaultLab.ets');
  assert.equal(pages.find(p => p.route === 'WebDemo')?.component, 'DemoWeb');
  assert.equal(pages.find(p => p.route === 'WidgetCard')?.container, 'form');
  assert.equal(pages.find(p => p.route === 'pages/Index')?.container, 'root');
  assert.ok(!run.findings.some(f => f.ruleId === 'DESIGN-NAVIGATION-BACK'));
});

test('动态入栈名称保留已知页面并将整项目审阅标为覆盖不完整', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const index = 'entry/src/main/ets/pages/Index.ets';
  const source = await fs.readFile(path.join(kit, index), 'utf8');
  const dynamic = source.replace(/ForEach\(\['DetailDemo'.*?\]/, 'ForEach(this.routes');
  assert.notEqual(dynamic, source);
  await fs.writeFile(path.join(root, index), dynamic.replace(/(@Entry[\s\S]*?struct \w+ \{)/,
    "$1\n  @Local routes: string[] = ['FaultLab', 'WebDemo'];"));
  const run = await core.designReview({ projectRoot: root });
  assert.ok(run.data.profile.pages.some(p => p.route === 'pages/Index'));
  assert.equal(run.status, 'incomplete');
  assert.ok(run.missing.some(s => s.includes(index) && /动态.*路由/.test(s)));
  assert.equal(run.data.comparisonEligible, false);
});

test('卡片、Canvas 配色、装饰热区和小字号保留各自的适用依据与行动数', async t => {
  const card = (await kitPreview(t, { pages: 'WidgetCard' })).run;
  assert.equal(card.data.profile.pages[0].container, 'form');
  assert.ok(!card.findings.some(f => f.ruleId === 'DESIGN-NAVIGATION-BACK'));
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = 'entry/src/main/ets/pages/Index.ets';
  await fs.writeFile(path.join(root, file), `@Entry @ComponentV2 struct Index {
    private ctx: CanvasRenderingContext2D = new CanvasRenderingContext2D();
    build() { Column() {
      Canvas(this.ctx).onReady(() => { this.ctx.fillStyle = '#345678'; })
      Image('decoration').width(8).height(8).accessibilityLevel('no')
      Text('first').fontSize(6)
      Text('second').fontSize(6)
    } }
  }`);
  const run = await core.designReview({ projectRoot: root, devices: ['phone'], pages: ['pages/Index'] });
  const audit = run.data.audit, group = id => audit.groups.find(g => g.ruleId === id);
  assert.ok(!group('DESIGN-TOUCH-TARGET'));
  assert.match(group('DESIGN-HARDCODED-COLOR').basis.reference, /项目策略.*DESIGN-HARDCODED-COLOR/);
  const font = group('DESIGN-FONT-MINIMUM');
  assert.match(font.basis.reference, /developer\.huawei\.com.*ux-guidelines/);
  assert.deepEqual(font.basis.containers, ['root']);
  assert.equal(font.count, 2); assert.equal(font.actionCount, 1);
  assert.equal(audit.summary.rawFindingCount, run.findings.length);
  assert.ok(audit.summary.actionCount < audit.summary.rawFindingCount);
  assert.match(run.data.markdown, /整改行动/);
});

test('QL-12: platform device declarations reach the review and CLI without overriding explicit devices', async t => {
  assert.deepEqual(['2in1'].map(platformDesignDevice), ['pc']);
  const { cli, run } = await kitPreview(t);
  assert.deepEqual(cli.data.profile.devices, ['phone', 'tablet', 'pc']);
  const report = JSON.parse(run.data.json);
  assert.deepEqual(report.profile.devices, cli.data.profile.devices);
  assert.deepEqual(report.profile.declaredDeviceTypes, ['phone', 'tablet', '2in1']);
  const explicit = await kitPreview(t, { devices: 'phone' });
  assert.deepEqual(explicit.cli.data.profile.devices, ['phone']);
  assert.deepEqual(explicit.run.data.profile.declaredDeviceTypes, report.profile.declaredDeviceTypes);
});

test('QL-20: CLI --pages matches DSH page splitting and never expands an all-missing list', async t => {
  for (const raw of [' pages/Index，WidgetCard,\r\npages/Index ', 'MissingA,MissingB，MissingA\nMissingC',
    Array(65).fill('pages/Index').join(',')]) {
    const { options } = parseArguments(['design', 'preview', '--pages', raw]);
    const { run, cli } = await kitPreview(t, options);
    const wanted = reviewPages(raw);
    assert.deepEqual(run.data.reviewOptions.pages, wanted);
    const selection = cli.data.profile.pageSelection;
    assert.deepEqual(selection.requested, wanted);
    if (raw.startsWith('Missing')) {
      assert.deepEqual(selection.unmatched, wanted);
      assert.deepEqual(run.scope, []);
      assert.equal(cli.code, 'INCOMPLETE');
    } else {
      assert.equal(selection.matched.length, wanted.length);
      assert.deepEqual(selection.unmatched, []);
    }
  }
});

test('QL-20: IDE design.review accepts mixed separators inside structured page arrays', async t => {
  let run;
  const registry = createBuiltinTools({ projectRoot: kit }, {}, {}, {}, { analysis: async (task, args) => {
    assert.equal(task, 'design-review');
    ({ run } = await kitPreview(t, {}, args));
    return run;
  } });
  for (const pages of [['pages/Index，WidgetCard', ' pages/Index\nWidgetCard '], ['TypoA,TypoB', 'TypoB，TypoC'], ['，,\n']]) {
    const { result } = await registry.execute('review-pages', 'design.review', { pages }, new AbortController().signal);
    const wanted = reviewPages(pages.join(','));
    assert.deepEqual(run.data.reviewOptions.pages, wanted);
    assert.deepEqual(run.data.profile.pageSelection.requested, wanted);
    if (!wanted.includes('pages/Index')) {
      assert.equal(result.status, 'incomplete');
      assert.deepEqual(run.data.profile.pageSelection.unmatched, wanted);
      assert.deepEqual(run.scope, []);
    } else assert.equal(run.data.profile.pages.length, 2);
  }
});

test('QL-13: same route in two modules is never collapsed; a full path selects only one', () => {
  const pages = ['entry', 'features/account'].map(module => ({ module, route: 'pages/Index', source: 'route',
    file: module + '/src/main/ets/pages/Index.ets' }));
  const candidates = [...pages, { ...pages[0], source: 'entry', route: 'Index' }];
  for (const selectors of [undefined, ['pages/Index'], ['Index']]) {
    assert.deepEqual(selectDesignPages(candidates, selectors).selected, pages);
  }
  assert.deepEqual(selectDesignPages(candidates, [pages[1].file]).selected, [pages[1]]);
  const many = Array.from({ length: 66 }, (_, i) => ({ ...pages[0], file: i + '.ets' }));
  const { selection } = selectDesignPages(many, ['Index', 'absent']);
  assert.equal(selection.matched.length, 64);
  assert.equal(selection.omitted, 2);
  assert.deepEqual(selection.unmatched, ['absent']);
});

test('QL-13: a missed filter has no audited files, findings or eligible comparison', async t => {
  for (const pages of ['pages/NoSuchAuditPage', 'dex', ',']) {
    const { run, cli } = await kitPreview(t, { pages });
    assert.equal(cli.status, 'incomplete');
    assert.equal(cli.code, 'INCOMPLETE');
    assert.ok(cli.missing.length);
    assert.equal(run.data.comparisonEligible, false);
    assert.deepEqual(run.data.profile.pages, []);
    assert.equal(run.data.audit.checkedFiles, 0);
    assert.deepEqual(run.scope, []);
    assert.deepEqual(run.findings, []);
    assert.equal(run.data.audit.summary.verifiedChecks, 0);
  }
});

test('QL-13: partial selections report requested, actual and missing pages through every projection', async t => {
  const absent = 'pages/NoSuchAuditPage', present = 'entry/src/main/ets/pages/Index.ets';
  const selection = { requested: ['Index', absent], matched: [present], unmatched: [absent] };
  const { run, cli } = await kitPreview(t, { pages: 'Index,' + absent });
  assert.deepEqual(run.data.profile.pages.map(page => page.file), [present], 'Index must not select ReleaseIndex');
  assert.deepEqual(run.scope, [present]);
  assert.ok(run.findings.length && run.findings.every(item => item.file === present));
  assert.equal(run.data.audit.checkedFiles, 1);
  assert.equal(cli.code, 'INCOMPLETE');
  assert.ok(cli.missing.some(item => item.includes(absent)));
  assert.deepEqual(cli.data.profile.pageSelection, selection);
  const report = JSON.parse(run.data.json);
  assert.deepEqual(report.profile.pageSelection, selection);
  assert.ok(report.audit.missing.some(item => item.includes(absent)));
  for (const rendered of [run.data.markdown, run.data.html]) {
    for (const term of [present, absent, '未匹配']) assert.ok(rendered.includes(term), term);
  }
});

test('QL-13: an empty selection cannot verify a check even when supplied with matching fingerprints', async t => {
  const opts = { pages: 'NoProductPage', devices: 'phone' };
  const { run } = await kitPreview(t, opts);
  const folder = await fs.mkdtemp(path.join(kit, '.quallens/ql-design-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const evidence = path.join(folder, 'observations.json');
  await fs.writeFile(evidence, json({ schema: 'quallens.design-evidence/1.0', entries: [
    { ...touchEvidence, conclusion: 'passed', sourceHash: run.data.audit.sourceHash, contractHash: undefined }] }));
  const next = await kitPreview(t, { ...opts, evidence: path.relative(kit, evidence) });
  assert.equal(next.cli.data.audit.summary.verifiedChecks, 0);
  assert.equal(next.cli.data.audit.verification.find(item => item.id === touchEvidence.id).status, 'unverified');
});

test('QL-13/46: selecting one page narrows findings, not the fingerprint of the running build', async t => {
  const all = await kitPreview(t);
  const one = await kitPreview(t, { pages: 'pages/Index' });
  assert.ok(all.run.scope.length > one.run.scope.length);
  assert.equal(one.run.data.audit.sourceHash, all.run.data.audit.sourceHash);
  assert.notEqual(one.run.inputHash, all.run.inputHash);
});

test('QL-14: product sources exclude instrument tests from pages, findings, evidence and scope', async t => {
  const { run } = await kitPreview(t);
  const pages = run.data.profile.pages.map(item => item.file);
  assert.ok(pages.some(file => file.endsWith('/pages/Index.ets')) && pages.some(file => file.endsWith('/WidgetCard.ets')));
  assert.ok(!pages.some(core.isTestPath), 'instrument page is not a product page');
  assert.ok(!run.findings.some(item => core.isTestPath(item.file)));
  assert.ok(!run.scope.some(core.isTestPath));
  assert.ok(!run.data.qualityInputs.files.some(item => core.isTestPath(item.file)));
  assert.ok(!run.evidence.some(item => core.isTestPath(item.source)));
  assert.ok(!run.data.json.includes('WindowDesignFixture'));
});

test('QL-14: only an explicit test-source review can inspect the instrument fixture', async t => {
  const testPage = 'debugkit/src/ohosTest/ets/testability/pages/WindowDesignFixture.ets';
  const excluded = await kitPreview(t, { pages: testPage });
  assert.equal(excluded.cli.status, 'incomplete');
  assert.equal(excluded.run.findings.length, 0);
  const { options } = parseArguments(['design','preview','--pages',testPage,'--include-tests']);
  const { run, cli } = await kitPreview(t, options);
  assert.deepEqual(run.scope, [testPage]);
  assert.deepEqual(run.data.profile.pages.map(item => item.file), [testPage]);
  assert.ok(run.findings.length > 0 && run.findings.every(item => item.file === testPage));
  assert.equal(run.data.reviewOptions.includeTests, true);
  assert.equal(cli.data.profile.includeTests, true);
  assert.match(run.data.markdown, /包含测试源/);
});

const touchEvidence = { id: 'VERIFY-TOUCH', level: 'device', conclusion: 'failed', device: 'test-device-a',
  deviceType: 'phone', sourceHash: 'a'.repeat(64), contractHash: 'b'.repeat(64), state: 'open', theme: 'light',
  recordedAt: '2026-01-01T00:01:00Z' };

test('QL-46: identity, timestamp and conservative tie-breaking apply to one observation only', () => {
  const base = touchEvidence;
  const variations = [{ deviceType: 'tablet' }, { device: 'test-device-b' }, { sourceHash: 'c'.repeat(64) },
    { contractHash: undefined }, { state: 'folded' }, { theme: 'dark' }, { id: 'VERIFY-WINDOW' }]
    .map(fields => ({ ...base, ...fields, conclusion: 'passed' }));
  const legacy = { id: base.id, level: 'device', conclusion: 'passed' };
  const history = [legacy, base, ...variations];
  const older = { ...base, conclusion: 'passed', recordedAt: '2026-01-01T01:00:00+01:00' };
  const equal = { ...base, conclusion: 'passed' };
  const later = { ...base, conclusion: 'passed', recordedAt: '2026-01-01T00:02:00Z' };
  const merged = core.mergeDesignEvidence(history, [older, equal]);
  assert.equal(merged.length, history.length);
  assert.ok(merged.some(entry => entry.conclusion === 'failed'));
  const updated = core.mergeDesignEvidence(merged, [later]);
  assert.equal(updated.length, history.length);
  assert.ok(updated.every(entry => entry.conclusion === 'passed'));
  assert.ok(updated.some(entry => entry.recordedAt === later.recordedAt));
  assert.ok(updated.some(entry => !entry.device && !entry.sourceHash), 'legacy observations remain readable, not promoted');
});

test('QL-46: capacity is enforced before a write and does not discard older conditions', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-evidence-limit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const full = Array.from({ length: 200 }, (_, i) => ({ ...touchEvidence, state: 's' + i }));
  const relative = await core.writeDesignEvidence(root, full);
  const before = await fs.readFile(path.join(root, relative));
  assert.throws(() => core.mergeDesignEvidence(full, [touchEvidence]), /DESIGN_EVIDENCE/);
  await assert.rejects(core.writeDesignEvidence(root, [...full, touchEvidence]), /DESIGN_EVIDENCE/);
  const large = full.map((entry, i) => ({ ...entry, command: '验'.repeat(240), note: '测'.repeat(400),
    device: '端'.repeat(120), state: i + '态'.repeat(76) }));
  await assert.rejects(core.writeDesignEvidence(root, large), /512 KiB/);
  assert.deepEqual(await fs.readFile(path.join(root, relative)), before);
  assert.equal(core.mergeDesignEvidence(full, [full[0]]).length, 200);
});

test('QL-46 a later first-screen capture cannot remove the failed detail or an unsampled check', () => {
  const row = conclusion => ({id:'VERIFY-TOUCH',level:'device',device:'unit-phone',conclusion});
  const home = {label:'首屏',evidence:[row('passed')]}, detail={label:'详情',evidence:[row('failed')]};
  const first = core.mergeScreenEvidence([home,detail],'2026-12-27T00:00:00Z');
  const next = core.mergeScreenEvidence([home],'2026-12-28T00:00:00Z');
  assert.deepEqual(core.mergeDesignEvidence(first,next).map(x=>x.conclusion).sort(),['failed','passed']);
  assert.equal(core.mergeScreenEvidence([home,{label:'未采集',evidence:[]}])[0].conclusion,'unverified');
});

test('QL-46: valid v1 receipts keep their project binding when refreshed and malformed history is not overwritten', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-bound-history-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, core.DESIGN_EVIDENCE_RELATIVE_PATH);
  const projectId = contentHash(await fs.realpath(root));
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, json({ schema: 'quallens.design-evidence/1.0', projectId, entries: [touchEvidence] }));
  await core.writeDesignEvidence(root, await core.readDesignEvidence(root));
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).projectId, projectId);
  await fs.writeFile(file, 'not-json');
  await assert.rejects(core.writeDesignEvidence(root, [touchEvidence]), /DESIGN_EVIDENCE/);
  assert.equal(await fs.readFile(file, 'utf8'), 'not-json');
});

test('QL-46: persisted cross-device evidence reaches the CLI, JSON and human reports without false passes', async t => {
  const folder = await fs.mkdtemp(path.join(kit, '.quallens/ql-design-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const relative = name => path.relative(kit, path.join(folder, name));
  const opts = { contract: relative('contract.json') };
  await fs.writeFile(path.join(folder, 'contract.json'), json({ schema: 'quallens.design-contract/1.0',
    pages: [{ title: 'Index', route: 'pages/Index' }] }));
  const { audit } = (await kitPreview(t, opts)).run.data;
  const phone = { ...touchEvidence, sourceHash: audit.sourceHash, contractHash: audit.contractHash };
  const tablet = { ...phone, device: 'test-device-b', deviceType: 'tablet', conclusion: 'passed' };
  const recheck = async (entries, devices) => {
    await core.writeDesignEvidence(folder, entries);
    return kitPreview(t, { ...opts, evidence: relative(core.DESIGN_EVIDENCE_RELATIVE_PATH), ...(devices ? { devices } : {}) });
  };
  const entries = core.mergeDesignEvidence([phone], [tablet]);
  const check = result => result.cli.data.audit.verification.find(item => item.id === phone.id);
  const result = await recheck(entries);
  assert.equal(check(result).status, 'failed');
  assert.deepEqual(JSON.parse(result.run.data.json).audit.evidence.entries, entries);
  assert.equal(check(result).evidence.device, phone.device);
  assert.match(check(result).evidenceGap, /pc/);
  for (const report of [result.run.data.markdown, result.run.data.html]) assert.ok(report.includes(phone.device));
  const refreshed = core.mergeDesignEvidence(entries, [{ ...phone, conclusion: 'passed', recordedAt: '2026-01-02T00:00:00Z' }]);
  assert.equal(check(await recheck(refreshed)).status, 'unverified', 'pc evidence is still missing');
  assert.equal(check(await recheck(refreshed, 'phone,tablet')).status, 'passed');
  const uncertain = [...refreshed, { ...phone, theme: 'dark', conclusion: 'unverified' }];
  assert.equal(check(await recheck(uncertain, 'phone,tablet')).status, 'unverified', 'another theme cannot fill a known gap');
  assert.equal(check(await recheck([{ ...tablet, contractHash: undefined }, { ...phone, sourceHash: undefined }])).status,
    'unverified', 'legacy or differently bound observations cannot verify this contract');
  const pc = { ...phone, device: 'test-device-c', deviceType: '2in1', conclusion: 'passed' };
  assert.equal(check(await recheck([...refreshed, pc])).status, 'passed', 'platform evidence must match the pc target');
});

test('QL-46: the offline device-tool caller persists both themes and separates devices without inferring build identity', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-layout-history-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let theme = 'light', type = 'phone', serial = 'test-serial-a';
  const resolver = { capability: async () => ({ available: true }), cli: async (_snapshot, args) => {
    let value = [];
    const op = args.slice(0, 2).join(' ');
    if (op === 'device list') value = [{ name: 'test', kind: 'emulator', serial, deviceType: type }];
    if (op === 'device app') value = [{ bundleName: 'test.app' }];
    if (op === 'device viewmode') {
      if (['light', 'dark'].includes(args[2])) theme = args[2];
      value = theme;
    }
    if (op === 'ui layout') value = { type: 'root', bounds: [0, 0, 200, 200], children: [
      { type: 'Button', text: 'Test', clickable: true, bounds: theme === 'dark' ? [10, 10, 20, 20] : [10, 10, 100, 100] }] };
    return { status: 'completed', exitCode: 0, truncated: false, stdout: JSON.stringify(value), stderr: '' };
  } };
  const signal = new AbortController().signal;
  const tool = await prepareDesignVerifyTool(root, resolver, { tools: {}, identity: 'offline-fixture' }, 1, async () => {}, signal);
  const capture = async theme => tool.handler({ launch: false, density: 160, theme }, signal);
  const first = await capture('both');
  const checks = items => items.filter(item => item.id === 'VERIFY-TOUCH');
  assert.deepEqual(checks(first.data.entries).map(item => [item.theme, item.conclusion]).sort(),
    [['dark', 'failed'], ['light', 'passed']]);
  type = '2in1'; serial = 'test-serial-b';
  await capture('light');
  const saved = checks(await core.readDesignEvidence(root));
  assert.deepEqual(saved.map(item => item.deviceType).sort(), ['pc', 'phone', 'phone']);
  assert.equal(new Set(saved.map(item => item.device)).size, 2);
  assert.ok(saved.every(item => item.device && !item.device.includes('test-serial') && !item.sourceHash && !item.contractHash));
});

test('component preview is read-only and stages native source only after confirmation', async () => {
  const root = await project();
  try {
    const args = { projectRoot: root, template: 'empty-state', name: 'DeviceEmptyState' };
    const preview = await core.previewNativeComponent(args);
    assert.equal(preview.compatibleApi, 20);
    assert.equal(preview.template, 'empty-state');
    assert.match(preview.source, /@ComponentV2[\s\S]*@Param[\s\S]*@Event/);
    assert.match(preview.example, /import \{ DeviceEmptyState \} from '\.\/DeviceEmptyState'/);
    await assert.rejects(fs.access(path.join(root, '.quallens')), { code: 'ENOENT' });
    await assert.rejects(core.stageNativeComponent(args, 'obsolete'), /COMPONENT_PREVIEW_STALE/);
    await assert.rejects(fs.access(path.join(root, '.quallens')), { code: 'ENOENT' });
    await fs.writeFile(path.join(root, 'entry/src/main/ets/components/DeviceEmptyState.ets'), 'existing');
    await assert.rejects(core.previewNativeComponent(args), /COMPONENT_NAME_CONFLICT/);
    assert.equal(await fs.readFile(path.join(root, 'entry/src/main/ets/components/DeviceEmptyState.ets'), 'utf8'), 'existing');
    await fs.unlink(path.join(root, 'entry/src/main/ets/components/DeviceEmptyState.ets'));
    const staged = await core.stageNativeComponent(args, preview.previewHash);
    assert.deepEqual(staged.artifacts.map(item => item.name), ['DeviceEmptyState.ets', 'DeviceEmptyStateExample.ets']);
    assert.equal(await fs.readFile(path.join(root, staged.artifacts[0].path), 'utf8'), preview.source);
    assert.equal(staged.status, 'unverified');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('component preview requires compatible ArkUI V2 and a unique contracted component', async () => {
  const root = await project();
  try {
    const contract = 'design-contract.json';
    await fs.writeFile(path.join(root, contract), json({ schema: 'quallens.design-contract/1.0',
      pages: [{ title: '设备', route: 'pages/Index', components: ['DeviceEmptyState', 'DeviceRow'] }] }));
    const args = { projectRoot: root, contract, page: 'pages/Index', name: 'DeviceRow', template: 'list-item' };
    const preview = await core.previewNativeComponent(args);
    assert.equal(preview.contractPage.route, 'pages/Index');
    assert.match(preview.source, /Button\(this\.title/);
    assert.match((await core.previewNativeComponent({ projectRoot: root, template: 'form-field', name: 'DeviceField' })).source, /TextInput/);
    await assert.rejects(core.previewNativeComponent({ ...args, name: 'UnknownField' }), /COMPONENT_CONTRACT_SELECTION/);
    await assert.rejects(core.previewNativeComponent({ ...args, name: '../Target' }), /COMPONENT_NAME/);
    const profilePath = path.join(root, 'build-profile.json5');
    const profile = JSON.parse(await fs.readFile(profilePath, 'utf8'));
    profile.app.products[0].compatibleSdkVersion = 11;
    await fs.writeFile(profilePath, json(profile));
    await assert.rejects(core.previewNativeComponent(args), /COMPONENT_API/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('native components bind a readable text and surface token pair from the target entry module', async () => {
  const root = await project();
  try {
    const args = { projectRoot: root, template: 'empty-state', name: 'DeviceEmptyState' };
    const directory = path.join(root, 'entry/src/main/resources');
    async function colors(mode, text, surface) {
      await fs.writeFile(path.join(directory, `${mode}/element/color.json`), json({ color: [
        { name: 'text_primary', value: text }, { name: 'page_background', value: surface }
      ] }));
    }
    assert.doesNotMatch((await core.previewNativeComponent(args)).source, /app\.color\./,
      'a light-only pair with low contrast must keep system defaults');
    await colors('base', '#181818', '#FAFAFA');
    await colors('dark', '#FFFFFF', '#181818');
    const preview = await core.previewNativeComponent(args);
    assert.match(preview.source, /fontColor\(\$r\('app\.color\.text_primary'\)\)/);
    assert.match(preview.source, /backgroundColor\(\$r\('app\.color\.page_background'\)\)/);
    assert.deepEqual(preview.appearance, { mode: 'project', module: 'entry', text: 'text_primary', surface: 'page_background' });
    await colors('dark', '#EFEFEF', '#181818');
    await assert.rejects(core.stageNativeComponent(args, preview.previewHash), /COMPONENT_PREVIEW_STALE/);
    await colors('dark', '#191919', '#181818');
    const fallback = await core.previewNativeComponent(args);
    assert.equal(fallback.appearance.mode, 'system');
    assert.doesNotMatch(fallback.source, /app\.color\./);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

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

test('同一控件只记一条热区候选，未声明 RTL 不计入缺陷，已知避让仍需实测', async () => {
  const root = await project();
  try {
    const file = 'entry/src/main/ets/pages/Index.ets';
    await fs.writeFile(path.join(root, file), [
      '@Entry @ComponentV2 struct Index {',
      '  build() { Column() {',
      "    Button('Action').width(24).height(24).onClick(() => {}).margin({ left: 8 })",
      '  }.expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP]).safeAreaPadding({ top: 24 }) }',
      '}'
    ].join('\n'));
    const run = await core.executeTask('design-review', { projectRoot: root });
    const inPage = rule => run.findings.filter(item => item.file === file && item.ruleId === rule);
    assert.equal(inPage('DESIGN-TOUCH-TARGET').length, 1);
    assert.equal(inPage('DESIGN-RTL-DIRECTION').length, 0);
    assert.equal(inPage('DESIGN-SAFE-AREA').length, 0);
    assert.ok(run.data.audit.verification.some(item => item.id === 'VERIFY-SAFE-AREA' && item.status === 'unverified'));
    assert.ok(run.data.audit.verification.some(item => item.id === 'VERIFY-RTL'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('design review rejects invalid devices before reading the project', async () => {
  await assert.rejects(() => core.designReview({ projectRoot: '/tmp/not-read', devices: ['watch'] }), /DESIGN_DEVICES/);
});

async function minimal(ets, extra = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-min-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.min', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'],
      pages: '$profile:main_pages' } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'page_background', value: '#FFFFFF' }, { name: 'text_primary', value: '#1A1A1A' }] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'Demo' }] }),
    'entry/src/main/ets/pages/Index.ets': ets,
    ...extra
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, typeof content === 'string' ? content : json(content));
  }
  return root;
}

test('geometry rules carry confidence and honor role exceptions', async () => {
  const positive = `@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Column().borderRadius(10)\n      Column().borderRadius(16).padding(16).borderRadius(16)\n      Divider().strokeWidth(2)\n      Row() { Button('A').width(80); Button('B').width(120) }\n    }\n  }\n}\n`;
  const root = await minimal(positive);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    for (const id of ['DESIGN-RADIUS-SCALE', 'DESIGN-RADIUS-NESTED', 'DESIGN-HAIRLINE', 'DESIGN-ACTION-COLUMN']) {
      const finding = run.findings.find(item => item.ruleId === id);
      assert.ok(finding, `${id} 应对正例报出`);
      assert.ok(finding.confidence > 0 && finding.confidence <= 1, `${id} 需要 0–1 的置信度`);
      assert.notEqual(finding.severity, 'high', `${id} 是静态近似，不得标为高严重度`);
    }
    assert.equal(core.DESIGN_GEOMETRY_EXCEPTIONS.radiusScale.capsuleAtLeast, 50);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
  const negative = `@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column({ space: 4 }) {\n      Column().borderRadius(0)\n      Column().borderRadius(50)\n      Divider().strokeWidth(1)\n      Row() { Button('A').width(80); Button('B').width(82) }\n      Text('说明').fontSize(14)\n      SymbolGlyph($r('sys.symbol.checkmark')).fontSize(16)\n    }.margin({ top: 2 })\n  }\n}\n`;
  const clean = await minimal(negative);
  try {
    const run = await core.executeTask('design-review', { projectRoot: clean, devices: ['phone'] });
    const ids = new Set(run.findings.map(finding => finding.ruleId));
    for (const id of ['DESIGN-RADIUS-SCALE', 'DESIGN-RADIUS-NESTED', 'DESIGN-HAIRLINE', 'DESIGN-ACTION-COLUMN',
      'DESIGN-SPACING-RELATION', 'DESIGN-ICON-OPTICAL'])
      assert.ok(!ids.has(id), `${id} 不应在角色例外样本上报出`);
  } finally { await fs.rm(clean, { recursive: true, force: true }); }
});

test('coverage only counts rules whose trigger construct exists', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('纯文本') }\n  }\n}\n`);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    const coverage = run.data.audit.coverage;
    for (const id of ['DESIGN-TOUCH-TARGET', 'DESIGN-FONT-MINIMUM', 'DESIGN-TABS-DENSITY', 'DESIGN-MATERIAL-SCOPE']) {
      const item = coverage.find(entry => entry.id === id);
      assert.equal(item.status, 'not-applicable', `${id} 不应被标记为已检查`);
      assert.equal(item.checkedFiles, 0, `${id} 未出现适用结构`);
      assert.ok(item.scannedFiles >= 1, `${id} 仍应记录扫描文件数`);
    }
    assert.ok(coverage.some(entry => entry.status === 'checked'), '仍然存在真正求值过的规则');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('unitless fontSize is treated as fp; only explicit vp/px is fixed', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('A').fontSize(14); Text('B').fontSize(14vp) }\n  }\n}\n`);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    const scale = run.findings.filter(finding => finding.ruleId === 'DESIGN-FONT-SCALE');
    assert.equal(scale.length, 1, '只有显式 vp 的字号应命中固定单位规则');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('font minimum is evaluated per target device', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('说明').fontSize(13) }\n  }\n}\n`);
  try {
    const phone = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    assert.ok(!phone.findings.some(finding => finding.ruleId === 'DESIGN-FONT-MINIMUM'), '13fp 满足手机底线');
    const tv = await core.executeTask('design-review', { projectRoot: root, devices: ['tv'] });
    const finding = tv.findings.find(item => item.ruleId === 'DESIGN-FONT-MINIMUM');
    assert.ok(finding, '13fp 低于智慧屏底线 14');
    assert.ok(finding.message.includes('tv'), '结论需指明未达标的设备');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('material rules cover scope, HDS path, nesting and budget', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Row() { Text('A') }.uiMaterial(Material.ADAPTIVE).blur(12)\n      Row() { Text('B') }.hdsMaterial(Material.ADAPTIVE)\n      Column() { Text('C') }.uiMaterial(Material.ADAPTIVE)\n      Column() { Text('D') }.uiMaterial(Material.ADAPTIVE)\n    }\n  }\n}\n`);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    const ids = new Set(run.findings.map(finding => finding.ruleId));
    assert.ok(ids.has('DESIGN-MATERIAL-SCOPE'), 'uiMaterial 用在非支持组件需报出');
    assert.ok(ids.has('DESIGN-MATERIAL-HDS-PATH'), 'hdsMaterial 用在非 Hds 组件需报出');
    assert.ok(ids.has('DESIGN-MATERIAL-NESTED-EFFECT'), '材质与模糊叠加需报出');
    assert.ok(ids.has('DESIGN-MATERIAL-BUDGET'), '同文件多处材质需报出');
    assert.ok(run.data.audit.coverage.some(item => item.id === 'DESIGN-MATERIAL-SCOPE' && item.findingCount > 0));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('tabs density, submit in flight and color-only state are detected', async () => {
  const ets = `@Entry\n@ComponentV2\nstruct Index {\n  @Local ready: boolean = false\n  build() {\n    Column() {\n      Tabs() {\n${[1, 2, 3, 4, 5, 6].map(index => `        TabContent() { Text('${index}') }`).join('\n')}\n      }\n      Text('状态').fontColor(this.ready ? Color.Red : Color.Gray)\n      Button('提交').onClick(async () => { await request() })\n    }\n  }\n}\n`;
  const root = await minimal(ets);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    const ids = new Set(run.findings.map(finding => finding.ruleId));
    assert.ok(ids.has('DESIGN-TABS-DENSITY'), '6 个页签超过官方常见 5 项');
    assert.ok(ids.has('DESIGN-SUBMIT-IN-FLIGHT'), '异步提交未见处理中状态需报出');
    assert.ok(ids.has('DESIGN-COLOR-ONLY-STATE'), '三元颜色表达状态需报出');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('only evidence bound to the reviewed sources and device can mark a runtime check passed', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('纯文本') }\n  }\n}\n`);
  try {
    const args = { projectRoot: root, devices: ['phone'] };
    const initial = await core.executeTask('design-review', args);
    const evidence = { schema: 'quallens.design-evidence/1.0', entries: [
      { id: 'VERIFY-CONTRAST', level: 'device', conclusion: 'passed', device: 'serial-1', deviceType: 'phone',
        sourceHash: initial.data.audit.sourceHash, command: 'manual contrast measurement', recordedAt: new Date().toISOString() }
    ] };
    const file = path.join(root, 'design-evidence.json');
    const review = async () => {
      await fs.writeFile(file, json(evidence));
      return core.executeTask('design-review', { ...args, evidence: 'design-evidence.json' });
    };
    const contrast = run => run.data.audit.verification.find(entry => entry.id === 'VERIFY-CONTRAST');
    const legacy = { ...evidence.entries[0] };
    delete evidence.entries[0].sourceHash;
    assert.equal(contrast(await review()).status, 'unverified', 'old evidence cannot pass the current review');
    evidence.entries[0] = { ...legacy, deviceType: 'tablet' };
    assert.equal(contrast(await review()).status, 'unverified', 'tablet evidence cannot pass a phone-only review');
    evidence.entries[0] = legacy;
    const run = await review();
    const item = contrast(run);
    assert.equal(item.status, 'passed');
    assert.equal(item.evidence.device, 'serial-1');
    assert.equal(run.data.audit.summary.verifiedChecks, 1);
    assert.ok(run.data.markdown.includes('已通过 1'));
    assert.ok(run.data.markdown.includes('serial-1'));
    evidence.entries.push({ ...legacy, id: 'VERIFY-SAFE-AREA', conclusion: 'failed', state: '编辑页 · 横屏',
      note: '键盘遮挡底部按钮', recordedAt: '2026-12-24T02:00:00Z' });
    evidence.entries.push({ ...legacy, id: 'VERIFY-SAFE-AREA', state: '首页 · 竖屏' });
    const safe = (await review()).data.audit.verification.find(entry => entry.id === 'VERIFY-SAFE-AREA');
    assert.equal(safe.status, 'failed');
    assert.equal(safe.evidence.state, '编辑页 · 横屏');
    await fs.appendFile(path.join(root, 'entry/src/main/ets/pages/Index.ets'), '\n// changed after capture\n');
    const stale = contrast(await review());
    assert.equal(stale.status, 'unverified');
    assert.match(stale.evidenceGap, /源码/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('contract comparison reports missing pages and states', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('纯文本') }\n  }\n}\n`);
  try {
    await fs.writeFile(path.join(root, 'contract.json'), json({ schema: 'quallens.design-contract/1.0',
      pages: [{ title: 'Index', states: ['加载'] }, { title: 'Settings' }] }));
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'], contract: 'contract.json' });
    const comparison = run.data.audit.contract;
    assert.deepEqual(comparison.matchedPages, ['Index']);
    assert.deepEqual(comparison.missingPages, ['Settings']);
    assert.deepEqual(comparison.missingStates, [{ page: 'Index', states: ['加载'] }]);
    assert.ok(run.data.markdown.includes('## 设计合同比对'));
    const scoped = await core.executeTask('design-review',{projectRoot:root,pages:['Index'],contract:'contract.json'});
    assert.deepEqual(scoped.data.audit.contract.missingPages,[]);
    assert.deepEqual(scoped.data.audit.contract.uncheckedPages,['Settings']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('design handoff reviews the exact managed contract and retains it for recheck', async () => {
  const root = await project();
  try {
    const designId = 'f38418f3-042a-4d7d-b0ac-3a3a112c83a7';
    const content = json({ schema: 'quallens.design-contract/1.0', devices: ['tablet'],
      pages: [{ title: 'New settings', route: 'pages/NewSettings' }] });
    const saved = await core.writeManagedArtifacts(root, 'ui-design', designId,
      [{ name: 'design-contract.json', role: 'json', contentType: 'application/json', content }]);
    const contractArtifact = saved.artifacts[0];
    const args = { projectRoot: root, contractArtifact };
    const run = await core.executeTask('design-review', args);
    assert.deepEqual(run.data.audit.contract.missingPages, ['New settings']);
    assert.deepEqual(run.data.profile.devices, ['tablet']);
    assert.deepEqual(run.data.reviewOptions.contractArtifact, contractArtifact);
    const next = await core.executeTask('design-review', { ...args, previous: run.runId });
    assert.equal(next.data.audit.comparison.available, true);
    await fs.writeFile(path.join(root, contractArtifact.path), content.replace('New settings', 'Old settings'));
    await assert.rejects(core.executeTask('design-review', args), /ARTIFACT_HASH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('baseline suppresses accepted findings without hiding the count', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('文案').fontColor('#123456') }\n  }\n}\n`);
  try {
    const first = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    assert.ok(first.findings.length > 0);
    const baseline = core.buildBaseline(first);
    await fs.mkdir(path.join(root, '.quallens'), { recursive: true });
    await fs.writeFile(path.join(root, '.quallens/baseline.json'), json(baseline));
    const second = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'], baseline: true });
    assert.equal(second.findings.length, 0);
    assert.equal(second.data.audit.baseline.suppressed, first.findings.length);
    assert.equal(second.data.audit.baseline.fresh, 0);
    assert.ok(second.data.markdown.includes('已接受抑制'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('re-review compares complete matching scopes without claiming unobserved findings were fixed', async () => {
  const source = (color) => `@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('文案')${color ? ".fontColor('#123456')" : ''} }\n  }\n}\n`;
  const root = await minimal(source(true));
  try {
    const args = { projectRoot: root, devices: ['phone'] };
    const first = await core.executeTask('design-review', args);
    assert.ok(first.findings.some(finding => finding.ruleId === 'DESIGN-HARDCODED-COLOR'));
    await fs.writeFile(path.join(root, 'entry/src/main/ets/pages/Index.ets'), source(false));
    const second = await core.executeTask('design-review', { ...args, previous: first.runId });
    assert.equal(second.data.audit.comparison.available, true);
    assert.ok(second.data.audit.comparison.absent > 0);
    assert.ok(second.data.markdown.includes('本次未检出'));
    assert.ok(!('fixed' in second.data.audit.comparison));
    const mismatch = await core.executeTask('design-review', { ...args, devices: ['tablet'], previous: first.runId });
    assert.equal(mismatch.data.audit.comparison.available, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('layout dump analysis only asserts unit-free facts', () => {
  const dump = { type: 'root', bounds: [0, 0, 1080, 2340], children: [
    { type: 'button', text: '确定', clickable: 'true', bounds: [40, 2000, 200, 2090] },
    { type: 'button', clickable: 'true', bounds: [40, 2100, 120, 2150] },
    { type: 'button', text: '越界', clickable: 'true', bounds: [1000, 2300, 1200, 2400] }
  ] };
  const withoutDensity = core.analyzeLayoutDump(dump, { device: 'serial-1' });
  assert.equal(withoutDensity.nodes, 4);
  assert.equal(withoutDensity.clickable, 3);
  const ids = withoutDensity.evidence.map(entry => entry.id).sort();
  assert.deepEqual(ids, ['VERIFY-SCREEN-READER', 'VERIFY-WINDOW']);
  assert.equal(withoutDensity.evidence.find(entry => entry.id === 'VERIFY-WINDOW').conclusion, 'failed');
  assert.equal(withoutDensity.evidence.find(entry => entry.id === 'VERIFY-SCREEN-READER').conclusion, 'failed');
  assert.ok(withoutDensity.missing.some(item => item.includes('密度')));
  const withDensity = core.analyzeLayoutDump(dump, { device: 'serial-1', density: 480 });
  assert.equal(withDensity.evidence.find(entry => entry.id === 'VERIFY-TOUCH').conclusion, 'failed');
  const merged = core.mergeDesignEvidence([{ id: 'VERIFY-TOUCH', level: 'device', conclusion: 'passed', recordedAt: '2026-01-01T00:00:00.000Z' }],
    withDensity.evidence);
  const touch = merged.filter(entry => entry.id === 'VERIFY-TOUCH');
  assert.equal(touch.length, 2);
  assert.equal(touch.find(entry => !entry.device).conclusion, 'passed', 'keep the old, unbound observation');
  assert.equal(touch.find(entry => entry.device === 'serial-1').conclusion, 'failed');
});

test('design review picks up the default evidence file and resolves a design id contract', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text('纯文本') }\n  }\n}\n`);
  try {
    await fs.mkdir(path.join(root, '.quallens'), { recursive: true });
    const designId = '11111111-2222-3333-4444-555555555555';
    const contractDir = path.join(root, '.quallens/artifacts/ui-design', designId);
    await fs.mkdir(contractDir, { recursive: true });
    await fs.writeFile(path.join(contractDir, 'design-contract.json'), json({ schema: 'quallens.design-contract/1.0',
      pages: [{ title: 'Index' }, { title: 'Missing' }] }));
    const args = { projectRoot: root, devices: ['phone'], contract: designId };
    const initial = await core.executeTask('design-review', args);
    await fs.writeFile(path.join(root, '.quallens/design-evidence.json'), json({ schema: 'quallens.design-evidence/1.0',
      entries: [{ id: 'VERIFY-WINDOW', level: 'device', conclusion: 'passed', device: 'serial-2', deviceType: 'phone',
        recordedAt: new Date().toISOString(), sourceHash: initial.data.audit.sourceHash, contractHash: initial.data.audit.contractHash }] }));
    const run = await core.executeTask('design-review', args);
    assert.equal(run.data.audit.verification.find(item => item.id === 'VERIFY-WINDOW').status, 'passed');
    assert.deepEqual(run.data.audit.contract.missingPages, ['Missing']);
    assert.notEqual(run.inputHash, initial.inputHash);
    const withoutContract = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    assert.equal(withoutContract.data.audit.verification.find(item => item.id === 'VERIFY-WINDOW').status, 'unverified');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('color-only state ignores ternaries outside the color value', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() { Text(this.ready ? '已开启' : '已关闭').fontColor('#123456') }\n  }\n}\n`);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    assert.ok(!run.findings.some(finding => finding.ruleId === 'DESIGN-COLOR-ONLY-STATE'),
      '文本三元表达式不等于用颜色表达状态');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('layout JSON parsing tolerates trailing CLI notices', () => {
  const text = '[{"type":"Stack","bounds":[0,0,10,10]}]\n\nNew docs version 1.3.9 available, run `devecocli docs update` to upgrade\n';
  assert.deepEqual(core.parseLayoutJson(text), [{ type: 'Stack', bounds: [0, 0, 10, 10] }]);
  assert.deepEqual(core.parseLayoutJson('{"a":{"b":"]"}} trailing'), { a: { b: ']' } });
  assert.throws(() => core.parseLayoutJson('no json here'), /LAYOUT_JSON/);
});

test('lock screen dumps never produce passing device evidence', () => {
  const dump = [{ type: 'Stack', bounds: [0, 0, 1256, 2760], children: [
    { id: 'ScreenLockRootComponent', type: 'Stack', bounds: [0, 137, 1256, 2760], children: [
      { type: 'Button', text: '解锁', clickable: 'true', bounds: [100, 2000, 400, 2100] }
    ] }
  ] }];
  const analysis = core.analyzeLayoutDump(dump, { device: 'serial-1', density: 480 });
  assert.equal(analysis.locked, true);
  assert.equal(analysis.evidence.length, 0);
  assert.ok(analysis.missing.some(item => item.includes('锁屏')));
});

test('system bar overlap is detected from the window scene insets', () => {
  const dump = [{ type: 'Stack', bounds: [0, 0, 1256, 2760], children: [
    { type: 'WindowScene', bounds: [0, 137, 1256, 2680], children: [
      { type: 'Button', text: '顶部操作', clickable: 'true', bounds: [40, 60, 400, 160] },
      { type: 'Button', text: '底部操作', clickable: 'true', bounds: [40, 2600, 400, 2700] },
      { type: 'Button', text: '正文操作', clickable: 'true', bounds: [40, 600, 400, 700] }
    ] }
  ] }];
  const analysis = core.analyzeLayoutDump(dump, { device: 'serial-1', state: '编辑页 · 键盘展开' });
  assert.deepEqual(analysis.insets, { top: 137, bottom: 80, left: 0, right: 0 });
  const overlaps = analysis.issues.filter(item => item.id === 'system-bar-overlap');
  assert.equal(overlaps.length, 2, '状态栏与导航条内的操作都要报出');
  const safe = analysis.evidence.find(entry => entry.id === 'VERIFY-SAFE-AREA');
  assert.equal(safe.conclusion, 'failed');
  assert.equal(safe.state, '编辑页 · 键盘展开');
  assert.match(safe.note, /1256×2760.*40,60,400,160/);
  const clean = core.analyzeLayoutDump([{ type: 'Stack', bounds: [0, 0, 1256, 2760], children: [
    { type: 'WindowScene', bounds: [0, 137, 1256, 2680], children: [
      { type: 'Button', text: '正文操作', clickable: 'true', bounds: [40, 600, 400, 700] }] }] }], { device: 'serial-1' });
  assert.equal(clean.evidence.find(entry => entry.id === 'VERIFY-SAFE-AREA').conclusion, 'passed');
});

test('device capture is only trusted when an app is foreground and unlocked', () => {
  assert.equal(core.isTrustedDeviceCapture({ locked: false }, ['io.quallens.quality.validation']), true);
  assert.equal(core.isTrustedDeviceCapture({ locked: false }, []), false);
  assert.equal(core.isTrustedDeviceCapture({ locked: true }, ['io.quallens.quality.validation']), false);
});

test('布局快照保留侧边避让、零热区和读屏待测三种独立结论', () => {
  const layout = [{ type: 'Stack', bounds: [100, 50, 1100, 650], children: [
    { type: 'WindowScene', bounds: [165, 50, 1040, 650], children: [
      { type: 'Button', text: '左侧操作', clickable: true, bounds: [120, 100, 186, 160] },
      { type: 'Button', text: '右侧操作', clickable: true, bounds: [1000, 200, 1060, 258] },
      { type: 'Button', text: '不可命中', clickable: true, bounds: [300, 300, 300, 350] },
    ] },
  ] }];
  const result = core.analyzeLayoutDump(layout, { state: '横屏详情', density: 160 });
  assert.equal(result.issues.filter(item => item.id === 'system-bar-overlap').length, 2);
  const checks = new Map(core.mergeScreenEvidence([{ label: '横屏详情', evidence: result.evidence }])
    .map(item => [item.id, item]));
  assert.match(checks.get('VERIFY-SAFE-AREA').note, /横屏详情.*65px.*60px/);
  assert.equal(checks.get('VERIFY-SAFE-AREA').conclusion, 'failed');
  assert.equal(checks.get('VERIFY-TOUCH').conclusion, 'failed');
  assert.equal(checks.get('VERIFY-SCREEN-READER').conclusion, 'unverified');
  assert.match(checks.get('VERIFY-SCREEN-READER').note, /焦点/);
  assert.deepEqual(core.mergeScreenEvidence([{ label: '未取到读屏', evidence: result.evidence },
    { label: '已验证读屏', evidence: [{ ...checks.get('VERIFY-SCREEN-READER'), conclusion: 'passed' }] }])
    .find(item => item.id === 'VERIFY-SCREEN-READER').conclusion, 'unverified');
});

test('multi-screen evidence lets failures win and never invents passes', () => {
  const at = '2026-11-17T00:00:00.000Z';
  const merged = core.mergeScreenEvidence([
    { label: '首屏', evidence: [
      { id: 'VERIFY-WINDOW', level: 'device', conclusion: 'passed', note: '未发现节点超出屏幕', recordedAt: at },
      { id: 'VERIFY-TOUCH', level: 'device', conclusion: 'passed', note: '热区均不小于 40vp', recordedAt: at }] },
    { label: '详情', evidence: [
      { id: 'VERIFY-WINDOW', level: 'device', conclusion: 'failed', note: '1 个可点击节点超出屏幕', recordedAt: at }] }
  ], at);
  const byId = new Map(merged.map(entry => [entry.id, entry]));
  assert.equal(byId.get('VERIFY-WINDOW').conclusion, 'failed');
  assert.ok(byId.get('VERIFY-WINDOW').note.includes('详情'));
  assert.equal(byId.get('VERIFY-TOUCH').conclusion, 'unverified', '详情未提供热区记录，不能签出整组通过');
  assert.equal(merged.length, 2, '没有出现的检查项不会被补成通过');
});

test('design review flags redundant accessibilityText on a standard text button', async () => {
  const root = await minimal(`@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Button('提交').accessibilityText('提交')\n    }\n  }\n}\n`);
  try {
    const run = await core.executeTask('design-review', { projectRoot: root, devices: ['phone'] });
    assert.ok(run.findings.some(finding => finding.ruleId === 'DESIGN-A11Y-REDUNDANT-NAME'));
    assert.ok((run.data.audit?.rules ?? []).includes('DESIGN-A11Y-REDUNDANT-NAME'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('fold-state evidence records the state and keeps a failure across states', () => {
  const base = { type: 'root', bounds: [0, 0, 1080, 2340], children: [
    { type: 'button', text: '确定', clickable: 'true', bounds: [40, 2000, 200, 2090] }
  ] };
  const open = core.analyzeLayoutDump(base, { device: 'serial-1', state: 'open' });
  assert.equal(open.evidence[0].state, 'open');
  assert.equal(open.evidence.find(entry => entry.id === 'VERIFY-WINDOW').conclusion, 'passed');
  const folded = core.analyzeLayoutDump({ type: 'root', bounds: [0, 0, 1080, 2340], children: [
    { type: 'button', text: '确定', clickable: 'true', bounds: [40, 2000, 200, 2090] },
    { type: 'button', text: '越界', clickable: 'true', bounds: [1000, 2300, 1200, 2400] }
  ] }, { device: 'serial-1', state: 'half-open' });
  const merged = core.mergeScreenEvidence([
    { label: 'open/首屏', evidence: open.evidence },
    { label: 'half-open/首屏', evidence: folded.evidence }
  ]);
  const window = merged.find(entry => entry.id === 'VERIFY-WINDOW');
  assert.equal(window.conclusion, 'failed');
  assert.ok(window.note.includes('half-open'), window.note);
  assert.equal(window.state, 'half-open');
});
