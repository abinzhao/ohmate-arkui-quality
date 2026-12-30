import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { devecoCli } from './cli-path.mjs';
import { discoverParser } from '../../core/src/parser.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { qualitySdkRoot, sdkDeclarationFingerprint } from '../../core/src/quality-sdk.ts';
import { sdkEtsRoot } from '../../core/src/quality-deprecated.ts';
import { archiveScan, buildCrossFileIndex, CrossFileBatchCoverage, executeTask, discoverFiles, planScanBatches, mergeScanRuns, qualityGate, readArchivedReport, scan, scanBatched, ScanCache } from '../../core/src/index.ts';
import { projectScanCacheDirectory, runProjectScan } from '../../agent-runtime/src/tools/project-scan.ts';
import { mergeOfficialFindings } from '../../core/src/quality-merge.ts';

const json = value => JSON.stringify(value, null, 2);

test('QL-08 QL-44 reject generation 8 entries before projecting warm findings and actions', async t => {
  const cacheDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-rule-cache-'));
  t.after(() => fs.rm(cacheDirectory, { recursive: true, force: true }));
  const text = `@ComponentV2 struct Page { build() { Column() {
    Text('a').clip(true)
    ForEach([1], (x: number) => { Text(x.toString()) }, (x: number) => JSON.stringify(x))
  } } }`;
  const file = { file: 'View.ets', text, revision: 'same-input', contentHash: contentHash(text) };
  const input = { projectRoot: '.', files: [file], cacheDirectory };
  const cold = await scan(input), cache = new ScanCache(cacheDirectory);
  const { entries } = await cache.load();
  const parser = discoverParser(), root = qualitySdkRoot();
  const { version, apiVersion, platformVersion } = JSON.parse(await fs.readFile(path.join(root, '../oh-uni-package.json'), 'utf8'));
  const prior = stableHash({ schema: 'quallens.scan-cache/1', rules: '0.14.0', astSemantics: 8,
    parser: { version: parser.version, sdkVersion: parser.sdkVersion },
    sdk: { version, api: apiVersion, platformVersion, fingerprint: await sdkDeclarationFingerprint(undefined, sdkEtsRoot()), root },
    options: { maxDepth: 5, maxBuildComponents: 80, targetApi: 20, maxStateConsumers: 8 }, scanScope: 'current-file',
    configurationHash: null, moduleScope: null, selectedModules: null, exclusion: null, sourceMode: 'file',
    parserPath: null, sdkDeclarationsPath: null });
  const entry = entries.get(file.file);
  const legacy = { ...cold.findings[0], id: 'legacy-clip-true', ruleId: 'ARKUI-DEPRECATED-CLIP-MASK' };
  entry.findings.push(legacy);
  await cache.save(prior, entries);
  const fresh = await scan(input);
  assert.equal(fresh.data.incremental.status, 'invalidated');
  assert.equal(fresh.data.incremental.hits, 0);
  assert.ok(!fresh.findings.some(f => f.id === legacy.id));
  const warm = await scan(input);
  assert.equal(warm.data.incremental.status, 'hit');
  assert.deepEqual(warm.findings, cold.findings);
  assert.deepEqual(warm.data.actionSummary, cold.data.actionSummary);
  assert.equal(warm.data.actionSummary.actionCount, warm.findings.length - 1);
});

async function project(overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-scan-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.p2scan', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'],
      pages: '$profile:main_pages' } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [{ name: 'app_name', value: 'P2' }] }),
    'entry/src/main/ets/pages/Index.ets': `@Entry\n@ComponentV2\nstruct Index {\n  @Local count: number = 0\n  build() {\n    Column() {\n      Text('a').width(100).width(100)\n      Button('b').onClick(() => { this.count = this.count })\n    }\n  }\n}\n`,
    'entry/src/main/ets/pages/Second.ets': `@ComponentV2\nstruct Second {\n  @Local name: string = ''\n  build() {\n    Column() {\n      Text(this.name).fontSize(12).fontSize(12)\n    }\n  }\n}\n`,
    'entry/src/main/ets/pages/Third.ets': `@ComponentV2\nstruct Third {\n  build() {\n    Column() {\n      Text('ok')\n    }\n  }\n}\n`
  };
  for (const [file, text] of Object.entries({ ...files, ...overrides })) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
  return root;
}

test('QL-11 真实 CI 只在显式模式采集同范围 ArkTS 签名证据', async t => {
  let official;
  try {
    official = devecoCli();
    await fs.access(path.join(sdkEtsRoot(), 'api/@ohos.application.BackupExtensionAbility.d.ts'));
  } catch { return t.skip('未安装 DevEco CLI 或 SDK；真实官检正反例未验证'); }
  const dir = 'entry/src/main/ets/pages/', file = dir + 'Second.ets', excluded = dir + 'Third.ets';
  const source = await fs.readFile('packages/QualLensDebugKit/entry/src/main/ets/entrybackupability/EntryBackupAbility.ets', 'utf8');
  const incompatible = source.replace('bundleVersion: BundleVersion', 'bundleVersion: string');
  assert.notEqual(incompatible, source);
  const root = await fs.realpath(await project({
    [dir + 'Index.ets']: "@Entry\n@ComponentV2\nstruct Index { build() { Text('ok') } }",
    [file]: source, [excluded]: incompatible,
    '.quallens/quality-exclude.json': json({ schemaVersion: 'quallens.quality-exclude/1.0', paths: [excluded] })
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ci-arkts-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const cli = path.join(temp, 'quallens.mjs');
  await createRequire(path.resolve('package.json'))('esbuild').build({ entryPoints: ['packages/cli/src/main.ts'], outfile: cli,
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  const ci = (flags, env = {}) => {
    const result = spawnSync(process.execPath, [cli, 'ci', '--product', 'default', '--gate', 'high', '--report-format', 'json', '--output', '-', ...flags],
      { cwd: root, timeout: 50000, maxBuffer: 8 << 20, encoding: 'utf8', env: { ...process.env, HOME: temp,
        QUALLENS_HOME: temp, QUALLENS_MEMORY_EXTRACTION: 'off', QUALLENS_NODE: process.execPath, QUALLENS_DEVECO_CLI: official, ...env } });
    assert.ifError(result.error);
    const raw = result.stdout.trim() || result.stderr.trim();
    return { code: result.status, report: JSON.parse(raw) };
  };
  const good = ci(['--official']);
  assert.equal(good.code, 0, JSON.stringify(good.report.missing));
  assert.equal(good.report.data.officialSources.arkts.status, 'completed');
  assert.equal(good.report.environment.officialArkts.files, 2);
  assert.ok(good.report.report.evidence.some(e => e.source === 'devecocli check arkts'));
  assert.equal(good.report.report.execution.finishedAt, good.report.finishedAt);
  assert.ok(!good.report.findings.some(f => f.provenance === 'official' && f.severity === 'high'));
  await fs.writeFile(path.join(root, file), incompatible);
  const unavailable = { QUALLENS_DEVECO_CLI: path.join(temp, 'not-installed') };
  const local = ci([], unavailable);
  assert.equal(local.code, 0, JSON.stringify(local.report.missing));
  assert.equal(local.report.data.officialSources, undefined);
  const bad = ci(['--official']);
  assert.equal(bad.code, 1, JSON.stringify(bad.report.missing));
  const errors = bad.report.findings.filter(f => f.provenance === 'official' && f.severity === 'high');
  assert.ok(errors.length > 0 && errors.every(f => f.file === file), JSON.stringify(errors));
  const signature = errors.find(f => f.message.includes('onRestore'));
  const signatureLine = incompatible.split(/\r?\n/).findIndex(line => line.includes('async onRestore(')) + 1;
  assert.ok(signature && signature.line === signatureLine && signature.column > 0 && signature.range.end > signature.range.start && signature.evidence.some(id =>
    bad.report.evidence.some(e => e.id === id && e.source === file && e.contentHash === contentHash(incompatible))));
  const missing = ci(['--official'], { DEVECO_SDK_HOME: path.join(temp, 'missing-sdk') });
  assert.equal(missing.code, 2);
  assert.match(missing.report.missing.join(' '), /官方.*未验证/);
  assert.equal(missing.report.environment.officialArkts.status, 'unverified');
  const noCli = ci(['--official'], unavailable);
  assert.equal(noCli.code, 2);
  assert.match(noCli.report.missing.join(' '), /官方.*未验证/);
  t.diagnostic(`devecocli ${bad.report.evidence.find(e => e.source === 'devecocli check arkts').sourceVersion}: ` +
    `合法=${good.code}，不兼容=${bad.code}（${signature.ruleId}，${file}:${signature.line}:${signature.column}），` +
    `默认=${local.code}，缺 SDK=${missing.code}；同范围 ${good.report.environment.officialArkts.files}/2，已排除 1`);
});

async function snapshots(root) {
  const found = await discoverFiles(root, { roots: ['entry/src/main/ets'], maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
  assert.deepEqual(found.missing, []);
  return found.files;
}

const scanOptions = (root, cacheDirectory) => ({ projectRoot: root, files: undefined, scanScope: 'project',
  cacheDirectory, qualityFiles: [] });

async function scanProject(root, cacheDirectory, overrides = {}) {
  return executeTask('scan', { ...scanOptions(root, cacheDirectory), files: await snapshots(root), ...overrides });
}

const ids = run => run.findings.map(finding => finding.id).sort();
const dimensions = run => (run.data.qualityDimensions ?? []).map(dimension =>
  [dimension.id, dimension.status, dimension.findingIds.length, dimension.checkedFiles.length]);

test('无效产品不读取源码，也不把错误产品的发现投影成扫描结果', async () => {
  const root = await project();
  try {
    const options = { product: 'does-not-exist' };
    const message = /产品.*does-not-exist.*default/;
    await assert.rejects(runProjectScan(root, options, new AbortController().signal,
      async () => { assert.fail('无效产品不应执行扫描'); }), message);
    await assert.rejects(executeTask('scan', { ...scanOptions(root), ...options, files: await snapshots(root) }), message);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('测试与配置排除的发现不会挤掉业务结果，且仍可对账', async () => {
  const root = await fs.realpath(await project());
  try {
    await fs.mkdir(path.join(root, '.quallens'));
    await fs.writeFile(path.join(root, '.quallens/quality-exclude.json'),
      json({ schemaVersion: 'quallens.quality-exclude/1.0', globs: ['entry/src/main/ets/ignored/**'] }));
    const business = await snapshots(root);
    const text = "@ComponentV2 struct Fixture { build() { Text('sample').height(40).height(40) } }";
    const excludedRoots = ['entry/src/ohosTest/ets/', 'entry/src/main/ets/mocks/',
      'entry/src/main/ets/fixtures/generated/', 'entry/src/main/ets/ignored/'];
    const ignored = Array.from({ length: 2100 }, (_, i) => ({
      file: excludedRoots[i % excludedRoots.length] + `Sample${i}.ets`,
      text, revision: 'fixture', contentHash: contentHash(text)
    }));
    const input = { ...scanOptions(root), targetApi: 26 };
    const reference = await scanBatched({ ...input, files: business });
    assert.ok(reference.findings.length > 0);
    assert.equal(reference.findings.filter(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 2);
    const findingOrder = run => run.findings.map(item => [item.id, item.file, item.range.start]);
    const cache = path.join(root, 'case-cache');
    for (const scenario of [
      { files: [...ignored, ...business] },
      { files: [...business, ...ignored].reverse(), limits: { maxFiles: 400 } },
      { files: [...ignored, ...business], cache, expectedHit: false },
      { files: [...ignored, ...business], cache, expectedHit: true }
    ]) {
      const request = { ...input, files: scenario.files, cacheDirectory: scenario.cache };
      const run = await (scenario.limits ? scanBatched(request, scenario.limits) : scan(request));
      assert.deepEqual(ids(run), ids(reference));
      assert.ok(!run.missing.some(item => item.includes('达到 2000')));
      assert.ok(run.data.excluded.test >= 1575);
      assert.ok(run.data.excluded.configured >= 525);
      assert.equal((run.environment.scanCache?.hits ?? 0) > 0, scenario.expectedHit ?? false);
      if (scenario.expectedHit) {
        await assert.rejects(archiveScan(root, run), /REPORT_ARCHIVE_CACHE/);
        await assert.rejects(fs.stat(path.join(root, '.quallens/runs', `${run.runId}.json`)), { code: 'ENOENT' });
      } else {
        await archiveScan(root, run);
        const archived = await readArchivedReport(root, run.runId);
        assert.equal(archived.runId, run.runId);
        assert.equal(archived.inputHash, run.inputHash);
        assert.deepEqual(findingOrder(archived), findingOrder(run));
      }
    }

    const overflowing = ignored.slice(0, 2001).map((snapshot, i) => ({
      ...snapshot, file: `entry/src/main/ets/business/Rule${String(i).padStart(4, '0')}.ets`
    }));
    const truncated = await scan({ ...input, files: overflowing });
    const samplesWithFinding = new Set(truncated.findings.filter(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE')
      .map(item => item.file));
    assert.equal(truncated.status, 'incomplete');
    assert.equal(truncated.findings.length, 2000);
    assert.equal(new Set(ids(truncated)).size, 2000);
    assert.match(truncated.missing.join('\n'), /风险数量达到 2000 上限/);
    const scope = new Set(truncated.scope);
    assert.ok(overflowing.every(snapshot => scope.has(snapshot.file)), '保留全部业务文件的扫描范围');
    const omitted = overflowing.find(snapshot => !samplesWithFinding.has(snapshot.file));
    assert.ok(omitted, '业务文件被截断时仍应在已扫描范围内');
    const isolated = await scan({ ...input, files: [omitted] });
    assert.ok(isolated.findings.some(item => item.file === omitted.file && item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE'));
    await archiveScan(root, truncated);
    const archived = await readArchivedReport(root, truncated.runId);
    assert.equal(archived.runId, truncated.runId);
    assert.equal(archived.inputHash, truncated.inputHash);
    assert.equal(archived.status, truncated.status);
    assert.deepEqual(archived.missing, truncated.missing);
    assert.deepEqual(findingOrder(archived), findingOrder(truncated));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('excluded test findings stay informational and do not make the gate incomplete', async () => {
  const root = await project();
  try {
    const testText = `@ComponentV2\nstruct TestPage {\n  build() {\n    Column() {\n      Text('t').width(100).width(100)\n    }\n  }\n}\n`;
    const files = [...await snapshots(root), {
      file: 'entry/src/ohosTest/ets/TestPage.ets', text: testText, revision: 'fixture', contentHash: contentHash(testText)
    }];
    const run = await executeTask('scan', { ...scanOptions(root, undefined), files });
    assert.ok(run.data.excluded.test > 0, 'test-path findings are counted');
    assert.ok(!run.missing.some(item => /已排除/.test(item)), 'exclusion counts are not gaps');
    const gate = qualityGate(run);
    assert.ok(!gate.missing.some(item => /已排除/.test(item)), 'gate keeps exclusion counts out of missing');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('跨文件索引识别导出状态消费者与必填参数契约，只报告可静态确定的缺失', async () => {
  const root = await project();
  try {
    const files = {
      'entry/src/main/ets/state/UserState.ets': `@ObservedV2
export class UserState {
  @Trace name: string = '';
  @Trace count: number = 0;
}
`,
      'entry/src/main/ets/pages/Child.ets': `@ComponentV2
export struct Child {
  @Require @Param state: UserState = new UserState();
  build() {
    Text(this.state.name)
  }
}
`,
      'entry/src/main/ets/pages/Parent.ets': `import { Child } from './Child';
import { UserState } from '../state/UserState';
@ComponentV2
export struct Parent {
  @Local user: UserState = new UserState();
  build() {
    Column() {
      Child({ state: this.user })
      Child({})
      Child(dynamicArgs)
      Text(this.user.name)
    }
  }
}
`
    };
    for (const [file, content] of Object.entries(files)) {
      const target = path.join(root, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content);
    }
    const sourceFiles = await snapshots(root);
    const index = buildCrossFileIndex(sourceFiles);
    assert.deepEqual(index.exports.get('entry/src/main/ets/pages/Child.ets:Child')?.requiredParams, ['state']);
    assert.ok(index.stateConsumers.some(item => item.typeName === 'UserState' &&
      item.declaredIn === 'entry/src/main/ets/state/UserState.ets' &&
      item.consumer === 'entry/src/main/ets/pages/Parent.ets' && item.fields.includes('name')),
      JSON.stringify(index.stateConsumers));
    const run = await scanProject(root, undefined);
    const findings = run.findings.filter(finding => finding.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM');
    assert.equal(findings.length, 1, findings.map(item => item.message).join('\n'));
    assert.equal(findings[0].file, 'entry/src/main/ets/pages/Parent.ets');
    assert.equal(findings[0].severity, 'medium');
    assert.ok(findings[0].confidence > 0.8 && findings[0].confidence < 1, '契约缺失必须是可解释的静态概率，不伪装成运行实测');
    assert.match(findings[0].message, /state/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('跨批必填参数发现与未分批一致，拒读一个批次后仍扫描后续源码', async () => {
  const root = await fs.realpath(await project());
  try {
    const pages = path.join(root, 'entry/src/main/ets/pages');
    await fs.writeFile(path.join(pages, 'Child.ets'),
      "@ComponentV2\nexport struct Child {\n  @Require @Param label: string = '';\n  build() { Text(this.label) }\n}");
    await fs.writeFile(path.join(pages, 'Parent.ets'),
      "import { Child } from './Child';\n@ComponentV2\nstruct Parent {\n  build() {\n    Child({})\n    Child({ other: 'value' })\n  }\n}");
    const signal = new AbortController().signal;
    const cross = run => run.findings.filter(item => item.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM')
      .map(item => [item.id, item.file, item.line, item.column]);
    const all = (await runProjectScan(root, {}, signal)).run;
    const workerBoundary = async (task, input) => structuredClone(await executeTask(task, structuredClone(input)));
    const split = (await runProjectScan(root, { batch: 1 }, signal, workerBoundary)).run;
    assert.ok(!Object.hasOwn(split.data, 'batchCrossFileFacts'));
    assert.deepEqual(cross(all).map(item => item.slice(2)), [[5, 5], [6, 5]]);
    assert.deepEqual(cross(split), cross(all));
    const supplied = await scanBatched({ ...scanOptions(root, undefined), files: await snapshots(root) }, { maxFiles: 1 });
    assert.deepEqual(cross(supplied), cross(all));

    const skipped = 'entry/src/main/ets/pages/AUnreadable.ets';
    await fs.writeFile(path.join(root, skipped), ' '.repeat(513 * 1024));
    const partial = (await runProjectScan(root, { batch: 1 }, signal)).run;
    assert.equal(partial.status, 'incomplete');
    assert.ok(partial.missing.some(item => item.includes(skipped)));
    assert.deepEqual(cross(partial), cross(all));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('跨文件 AST 仅报告绑定到组件的确定缺项，单批、跨批、冷热结果一致', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const snapshot = (file, text) => ({ file, text, revision: 'bindings', contentHash: contentHash(text) });
  const parent = [
    "import { Child as Card } from './Child';",
    "import type { Child as TypeCard } from './Child';",
    "// import { Child as Fake } from './Child';",
    'function shadow(Card: Function) { Card({}); }',
    'function local() { const Card = factory(); Card({}); }',
    'function other(obj: Obj) { obj.Card({}); TypeCard({}); Fake({}); }',
    '// Card({})', "const description = 'Card({})';",
    '@ComponentV2 struct Parent {', '  build() {', '    Column() {',
    '      Card({ other: make({ title: 1 }, [2, 3]) })',
    '      Card({ title: this.value })',
    "      Card({ 'title': value, count })",
    '      Card({ ...fromElsewhere })',
    '      Card({ [key]: value })',
    '      Card(args)',
    "      Card({ title: '... not a spread', count: 2 })",
    '      Card({})', '    }', '  }', '}'
  ].join('\n');
  const files = [
    snapshot('schema/Child.ets', [
      '@ComponentV2 export struct Child {',
      "  @Require @Param title: string = '';",
      '  @Param @Require count: number = 0;',
      '  // @Require @Param invented: number;',
      '  build() { Text(this.title) }', '}'
    ].join('\n')),
    snapshot('schema/Parent.ets', parent)
  ];
  const cache = path.join(root, '.quallens/scan-cache');
  const input = { ...scanOptions(root), files };
  const expected = [[12, 7, 'title、count'], [13, 7, 'count'], [19, 7, 'title、count']];
  const check = run => {
    assert.deepEqual(run.errors, []);
    const found = run.findings.filter(item => item.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM');
    assert.deepEqual(found.map(f => [f.line, f.column, f.message.split('：').pop()]), expected);
    assert.ok(found.every(f => f.file === files[1].file && parent.slice(f.range.start, f.range.end) === 'Card'));
    return [...run.findings].sort((a, b) => a.id.localeCompare(b.id));
  };
  const single = check(await scanBatched(input));
  for (const [maxFiles, hits] of [[1, 0], [2, 2], [1, 2]]) {
    const run = await scanBatched({ ...input, cacheDirectory: cache }, { maxFiles });
    assert.deepEqual(check(run), single);
    assert.equal(run.data.incremental.hits, hits);
  }
  const changed = snapshot(files[0].file, files[0].text.replace('@Param @Require count', '@Param count'));
  const partial = await scanBatched({ ...input, files: [changed, files[1]], cacheDirectory: cache }, { maxFiles: 1 });
  assert.equal(partial.data.incremental.hits, 1);
  assert.deepEqual(partial.findings.filter(f => f.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM')
    .map(f => [f.line, f.message.split('：').pop()]), [[12, 'title'], [19, 'title']]);
});

test('本地组件导出列表按值绑定：同名、别名、默认别名可解析，纯类型和其他绑定不串用契约', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const snap = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'local-exports' });
  const provider = snap('Widgets.ets', [
    'export { Hidden as Public, Hidden as default };',
    '@ComponentV2 struct Child { @Require @Param label: string; build() { Text(this.label) } }',
    '@ComponentV2 struct Hidden { @Require @Param count: number; build() { Text(this.count) } }',
    '@ComponentV2 struct Decoy { @Require @Param wrong: number; build() { Text(this.wrong) } }',
    'function helper(args: Object) {}',
    'export { Child, helper as Decoy, type Child as SpecOnly };',
    'export type { Hidden as TypeOnly };',
    "export { Child as Remote } from './Other';"
  ].join('\n'));
  const other = snap('Other.ts', 'export function Child(args: Object) {}');
  const consumer = snap('Caller.ets', [
    "import DefaultCard, { Child, Public as Card, SpecOnly, TypeOnly, Decoy, Remote } from './Widgets';",
    "import * as W from './Widgets';",
    'function call() {',
    '  Child({});', '  Card({});', '  DefaultCard({});', '  W.Public({});',
    '  SpecOnly({}); TypeOnly({}); Decoy({}); Remote({});',
    '  W.Hidden({}); Card({ count: 1 });', '}',
    'function shadow(Card: Function) { Card({}); }'
  ].join('\n'));
  const files = [consumer, other, provider], input = { ...scanOptions(root), files };
  const rows = run => {
    assert.deepEqual(run.errors, []);
    return run.findings.filter(f => f.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM')
      .map(f => [f.line, f.column, consumer.text.slice(f.range.start, f.range.end), f.message.split('：').pop()]);
  };
  const expected = [[4, 3, 'Child', 'label'], [5, 3, 'Card', 'count'],
    [6, 3, 'DefaultCard', 'count'], [7, 3, 'W.Public', 'count']];
  const single = await scanBatched(input);
  assert.deepEqual(rows(single), expected);
  const index = buildCrossFileIndex(files);
  assert.deepEqual(index.findings.map(f => f.evidence.symbol), ['Child', 'Hidden', 'Hidden', 'Hidden']);
  const cached = { ...input, cacheDirectory: path.join(root, 'cache') };
  for (const [maxFiles, hits] of [[1, 0], [3, 3], [1, 3]]) {
    const run = await scanBatched(cached, { maxFiles });
    assert.equal(run.data.incremental.hits, hits);
    assert.deepEqual(rows(run), expected);
    assert.deepEqual(ids(run), ids(single));
  }
  const rebound = snap(provider.file, provider.text.replace('Hidden as Public', 'helper as Public'));
  const partial = await scanBatched({ ...cached, files: [consumer, other, rebound] }, { maxFiles: 1 });
  assert.equal(partial.data.incremental.hits, 2);
  assert.deepEqual(rows(partial), [expected[0], expected[2]]);
});

test('跨批补扫复用 ETS AST；同一快照冷扫只解析一次，热扫不解析', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = ['@ComponentV2 export struct Child { @Require @Param x: number; build() { Text(this.x) } }',
    "import { Child } from './Child'; function use() { Child({}); }"].map((text, i) => ({
    file: 'parse-count/' + ['Child.ets', 'Parent.ets'][i], text, contentHash: contentHash(text), revision: '1'
  }));
  discoverParser();
  const entries = Object.values(createRequire(import.meta.url).cache).filter(entry =>
    entry?.exports?.ScriptKind?.ETS === 8 && typeof entry.exports.createSourceFile === 'function');
  assert.ok(entries.length, 'loaded SDK parser');
  const counts = [0, 0];
  for (const entry of entries) {
    const sdk = entry.exports;
    entry.exports = Object.create(sdk, { createSourceFile: { value(name, ...args) {
      const index = files.findIndex(file => file.file === name);
      if (index >= 0) counts[index]++;
      return sdk.createSourceFile(name, ...args);
    } } });
    t.after(() => { entry.exports = sdk; });
  }
  const input = { ...scanOptions(root, path.join(root, 'cache')), files };
  const run = () => scanBatched(input, { maxFiles: 1 });
  for (const hits of [0, 2]) {
    const result = await run();
    assert.equal(result.findings.filter(f => f.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM').length, 1);
    assert.equal(result.data.incremental.hits, hits);
    assert.deepEqual(counts, [1, 1]);
  }
  const text = files[1].text + '\n';
  const updated = { ...files[1], text, contentHash: contentHash(text) };
  const invalid = await scanBatched({ ...input, configurationHash: 'changed', files: [files[0], updated] });
  assert.equal(invalid.data.incremental.status, 'invalidated');
  assert.deepEqual(counts, [2, 2], 'a changed file already parsed to discover SDK inputs is not parsed again');
  const generation = { ...input, configurationHash: 'another' };
  await scanBatched({ ...generation, files: [files[0]] });
  const later = await scanBatched({ ...generation, files: [updated] });
  assert.equal(later.data.incremental.hits, 0, 'an untouched file cannot inherit the new cache identity');
  assert.deepEqual(counts, [3, 3]);
});

test('后续批次出现同名路径时不能沿用首批的未定绑定；显式路径仍可报告', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const snap = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'unique-binding' });
  const files = [
    snap('Child.ets', '@ComponentV2 export default struct Child { @Require @Param label: string; build() { Text(this.label) } }'),
    snap('Parent.ets', [
      "import Maybe from './Child';", "import * as explicit from './Child.ets';",
      'function render() {', '  Maybe({});', '  explicit.default({});', '}'
    ].join('\n')),
    snap('Child.ts', 'export default function Child() {}')
  ];
  for (const maxFiles of [3, 2, 1]) {
    const run = await scanBatched({ ...scanOptions(root), files }, { maxFiles });
    assert.deepEqual(run.errors, []);
    assert.deepEqual(run.findings.filter(f => f.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM')
      .map(f => [f.file, f.line]), [['Parent.ets', 5]], 'maxFiles=' + maxFiles);
  }
});

test('5001 份快照分 21 批：预算内跨批命中，超限保留缺口并继续扫描', async t => {
  const root = await project();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const snap = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'cross-budget' });
  const child = snap('Child.ets', '@ComponentV2 export struct Child { @Require @Param x: number; build() { Text(this.x) } }');
  const parent = snap('Parent.ets', "import { Child } from './Child'; function use() { Child({ other: 1 }); }");
  const files = Array.from({ length: 5001 }, (_, i) => snap('plain/F' + i + '.ts', ''));
  files[0] = child;
  files[4999] = parent;
  files[5000] = { ...parent, file: 'Beyond.ets' };
  const run = await scanBatched({ ...scanOptions(root), files }, { maxFiles: 250 });
  assert.equal(run.data.batches.length, 21);
  assert.equal(run.environment.batchFiles, 5001);
  assert.equal(run.status, 'incomplete');
  assert.ok(run.missing.some(gap => gap.includes('跨文件补扫达到 5000 文件或 32 MiB')));
  assert.deepEqual(run.findings.filter(f => f.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM').map(f => f.file), ['Parent.ets']);
  assert.ok(run.evidence.some(e => e.source === 'Beyond.ets' && e.result === 'parsed'));
});

test('跨批源码预算按 UTF-8 字节计算，恰好 32 MiB 接受，多一字节开始截断', async () => {
  const coverage = new CrossFileBatchCoverage(), text = '界'.repeat(349525) + 'x';
  const hash = contentHash(text);
  const batch = Array.from({ length: 32 }, (_, i) => ({ file: 'F' + i + '.ts', text, contentHash: hash, revision: '1' }));
  assert.equal(Buffer.byteLength(text), 1024 * 1024);
  const root = path.resolve('packages/QualLensDebugKit');
  const extra = { file: 'next.ts', text: 'x', contentHash: contentHash('x'), revision: '1' };
  const base = await scanBatched({ projectRoot: root, files: [extra] });
  const limited = async (files, bytes) => (await coverage.merge([base], { batchCount: 1, files, bytes }, root))
    .missing.some(gap => gap.includes('跨文件补扫达到'));
  coverage.add(batch);
  assert.equal(await limited(32, 32 * 1024 * 1024), false);
  coverage.add([extra]);
  assert.equal(await limited(33, 32 * 1024 * 1024 + 1), true);
});

test('heuristic scan rules carry lower confidence than deterministic ones', async () => {
  const root = await project();
  try {
    await fs.writeFile(path.join(root, 'quallens.config.json5'), '{ maxBuildComponents: 1 }');
    const run = await scanProject(root, undefined);
    const build = run.findings.find(finding => finding.ruleId === 'ARKUI-BUILD-COMPLEXITY');
    assert.ok(build, 'fixture build complexity is reported');
    assert.ok(build.confidence < 1 && build.confidence > 0, `confidence=${build.confidence}`);
    const deterministic = run.findings.find(finding => finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    if (deterministic) assert.equal(deterministic.confidence, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('project scan cache lives outside the workspace', async () => {
  const root = await project();
  try {
    const cache = await projectScanCacheDirectory(root);
    assert.ok(path.isAbsolute(cache));
    assert.ok(!cache.startsWith(root + path.sep), 'workspace cannot ship the cache');
    assert.ok(cache.includes(path.join('.quallens', 'cache', 'scan')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('cached scan reports cannot be archived', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-archive-'));
  try {
    await assert.rejects(archiveScan(root, { taskType: 'scan', environment: { scanCache: { hits: 1 } } }),
      /REPORT_ARCHIVE_CACHE/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('warm scan reuses every unchanged file and reproduces the cold report', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    const cold = await scanProject(root, cache);
    assert.equal(cold.data.incremental.status, 'miss');
    assert.equal(cold.data.incremental.hits, 0);
    assert.ok(cold.findings.length > 0, 'fixture produces findings');
    const warm = await scanProject(root, cache);
    assert.equal(warm.data.incremental.status, 'hit');
    assert.equal(warm.data.incremental.hits, warm.data.incremental.files);
    assert.equal(warm.data.incremental.misses, 0);
    assert.deepEqual(ids(warm), ids(cold));
    assert.deepEqual(dimensions(warm), dimensions(cold));
    assert.equal(warm.inputHash, cold.inputHash, 'cache reuse must not change input identity');
    assert.deepEqual(warm.missing, cold.missing);
    assert.ok(warm.evidence.some(item => item.environment.analysisCache === 'reused-content-hash-bound'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('large scans preserve findings and syntax diagnostics across the source window', async () => {
  const root = await project();
  try {
    const originals = await snapshots(root);
    const snapshot = (file, text) => ({ file, text, contentHash: contentHash(text), revision: 'window-fixture' });
    const malformed = snapshot('entry/src/main/ets/pages/Invalid.ets',
      "import { fileIo } from '@kit.CoreFileKit';\n@ComponentV2 struct Invalid { build() { Text( } }");
    const padding = Array.from({ length: 513 }, (_, i) => snapshot(
      `entry/src/main/ets/scope/Plain${i}.ts`, `export const marker${i}: number = ${i};`));
    const run = files => executeTask('scan', { ...scanOptions(root), files });
    const reference = await run([originals[0], malformed, ...originals.slice(1)]);
    const large = await run([originals[0], ...padding, malformed, ...originals.slice(1)]);
    assert.equal(large.status, 'incomplete');
    assert.equal(large.environment.sdkDeclarationsHash, reference.environment.sdkDeclarationsHash);
    assert.ok(reference.errors.length > 0 && reference.errors.every(error => error.includes(malformed.file)));
    assert.deepEqual(large.errors, reference.errors);
    assert.ok(reference.findings.length > 0);
    assert.deepEqual(large.findings, reference.findings, 'rule order, ranges and evidence must remain unchanged');
    assert.deepEqual(large.evidence.find(item => item.source === malformed.file)?.result, 'incomplete');
    assert.ok(large.scope.includes(padding.at(-1).file));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('changing one file re-analyzes only that file', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    await scanProject(root, cache);
    const file = path.join(root, 'entry/src/main/ets/pages/Third.ets');
    await fs.writeFile(file, `@ComponentV2\nstruct Third {\n  build() {\n    Column() {\n      Text('ok').height(10).height(10)\n    }\n  }\n}\n`);
    const next = await scanProject(root, cache);
    assert.equal(next.data.incremental.status, 'partial');
    assert.equal(next.data.incremental.misses, 1);
    assert.equal(next.data.incremental.hits, next.data.incremental.files - 1);
    assert.ok(next.findings.some(finding => finding.file.endsWith('Third.ets') && finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('rule-relevant option, configuration or scope changes invalidate every entry', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    await scanProject(root, cache);
    for (const overrides of [{ qualityOptions: { maxStateConsumers: 3 } }, { configurationHash: 'changed' },
      { scanScope: 'current-file' }]) {
      const run = await scanProject(root, cache, overrides);
      assert.equal(run.data.incremental.status, 'invalidated', JSON.stringify(overrides));
      assert.equal(run.data.incremental.hits, 0);
      assert.equal(run.data.incremental.misses, run.data.incremental.files);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('corrupt cache degrades to a cold scan with identical results', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    const cold = await scanProject(root, cache);
    await fs.writeFile(path.join(cache, 'scan-cache.json'), '{not json');
    const run = await scanProject(root, cache);
    assert.equal(run.data.incremental.status, 'corrupt');
    assert.deepEqual(ids(run), ids(cold));
    const repaired = await scanProject(root, cache);
    assert.equal(repaired.data.incremental.status, 'hit', 'corrupt cache is rewritten after a cold scan');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('cache writes are atomic, bounded and leave no temporary files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-cache-'));
  try {
    const cache = new ScanCache(root, { maxBytes: 4096, maxEntries: 3 });
    const entries = new Map();
    for (let index = 0; index < 6; index += 1) entries.set(`entry/src/main/ets/F${index}.ets`, {
      contentHash: contentHash(`text-${index}`), revision: `rev-${index}`, names: ['Text'], imports: [],
      findings: [], checked: [], missing: [], dimensions: [], maxStateConsumers: 0 });
    const saved = await cache.save('identity-a', entries);
    assert.equal(saved.truncated, true);
    assert.ok(saved.bytes <= 4096);
    const loaded = await cache.load();
    assert.equal(loaded.status, 'loaded');
    assert.equal(loaded.identity, 'identity-a');
    assert.ok(loaded.entries.size > 0 && loaded.entries.size <= 3);
    assert.deepEqual((await fs.readdir(root)).filter(name => name.endsWith('.tmp')), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a single oversized cache entry does not evict later UTF-8 entries that fit', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cache-budget-'));
  try {
    const cache = new ScanCache(root, { maxBytes: 600 });
    const entry = { contentHash: 'hash', revision: '1', names: ['文本'], imports: [],
      findings: [], checked: [], missing: [], dimensions: [], maxStateConsumers: 0 };
    const saved = await cache.save('基线', new Map([
      ['entry/A.ets', { ...entry, names: ['长'.repeat(1000)] }],
      ['entry/乙.ets', entry]
    ]));
    const loaded = await cache.load();
    assert.equal(saved.truncated, true);
    assert.ok(saved.bytes <= 600);
    assert.equal(saved.bytes, (await fs.stat(cache.file)).size);
    assert.deepEqual([...loaded.entries], [['entry/乙.ets', entry]]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('concurrent scans sharing one cache directory keep a valid cache file', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    const [left, right] = await Promise.all([scanProject(root, cache), scanProject(root, cache)]);
    assert.deepEqual(ids(left), ids(right));
    const value = JSON.parse(await fs.readFile(path.join(cache, 'scan-cache.json'), 'utf8'));
    assert.equal(value.schemaVersion, 'quallens.scan-cache/1');
    assert.deepEqual((await fs.readdir(cache)).filter(name => name.endsWith('.tmp')), []);
    const third = await scanProject(root, cache);
    assert.equal(third.data.incremental.status, 'hit');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('supplementary batches preserve file counts, findings and explicit gaps', async () => {
  const root = await project();
  try {
    const files = await snapshots(root);
    const { batches, bytes } = planScanBatches(files, { maxFiles: 1, maxBytes: 1024 * 1024 });
    assert.equal(batches.length, files.length);
    const runs = [];
    for (const batch of batches) runs.push(await executeTask('scan', { projectRoot: root, files: batch,
      scanScope: 'current-file', qualityFiles: [] }));
    const merged = mergeScanRuns(runs, { batchCount: batches.length, files: files.length, bytes,
      gaps: ['补扫在批次 2 之后停止'] });
    assert.equal(merged.data.batches.length, files.length);
    assert.equal(new Set(merged.scope).size, merged.scope.length);
    assert.ok(merged.missing.includes('补扫在批次 2 之后停止'));
    assert.equal(merged.findings.length, new Set(merged.findings.map(finding => finding.id)).size);
    const single = await executeTask('scan', { projectRoot: root, files, scanScope: 'current-file', qualityFiles: [] });
    assert.deepEqual(merged.findings.map(finding => finding.id).sort(), single.findings.map(finding => finding.id).sort());
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('scanBatched merges bounded batches without losing scope', async () => {
  const root = await project();
  try {
    const files = await snapshots(root);
    const run = await scanBatched({ projectRoot: root, files, scanScope: 'current-file', qualityFiles: [] }, { maxFiles: 1 });
    assert.equal(run.data.batches.length, files.length);
    assert.deepEqual([...run.scope].sort(), files.map(file => file.file).sort());
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('discoverFiles cursor resumes exactly after the previous batch', async () => {
  const root = await project();
  try {
    const collected = [];
    let cursor, guard = 0;
    do {
      const found = await discoverFiles(root, { roots: ['entry/src/main/ets'], maxFiles: 1, maxBytes: 1024 * 1024,
        ...(cursor ? { startAfter: cursor } : {}) });
      collected.push(...found.files.map(file => file.file));
      cursor = found.next;
      if (!found.truncated) break;
      guard += 1;
    } while (guard < 20);
    assert.equal(guard, 2, 'three files require two resumes');
    assert.equal(new Set(collected).size, collected.length);
    assert.equal(collected.length, 3);
    await assert.rejects(discoverFiles(root, { startAfter: '../escape' }), /LIMIT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('分批发现按同一个路径顺序越过目录、同名前缀文件和无序根', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cursor-order-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const file of ['a/a.ts', 'a-b.ts', 'z.ts']) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), 'export const value = 1;');
  }
  for (const roots of [undefined, ['z.ts', 'a', 'a-b.ts', 'a/a.ts']]) {
    const visited = [];
    let cursor;
    for (let i = 0; i < 4; i++) {
      const batch = await discoverFiles(root, { roots, startAfter: cursor, maxFiles: 1 });
      visited.push(...batch.files.map(file => file.file));
      if (!batch.truncated) break;
      cursor = batch.next;
    }
    assert.deepEqual(visited, ['a-b.ts', 'a/a.ts', 'z.ts']);
  }
});

test('官方与本地发现同位置不影响完整性，实际缺证仍不完整', () => {
  const finding = ruleId => ({ file: 'Fixture.ets', range: { start: 0, end: 1 }, ruleId, evidence: [] });
  const run = () => ({ taskType: 'scan', status: 'completed', findings: [finding('LOCAL')],
    missing: [], errors: [], data: {}, environment: {}, evidence: [] });
  const merged = mergeOfficialFindings(run(), [finding('OFFICIAL')], { status: 'completed' });
  assert.equal(merged.run.status, 'completed');
  assert.equal(merged.summary.conflicts, 1);
  assert.deepEqual(merged.run.findings.map(item => item.provenance), ['local', 'official']);
  assert.deepEqual(merged.run.missing, []);
  assert.equal(mergeOfficialFindings(run(), [], { status: 'unavailable' }).run.status, 'incomplete');
});

test('batched scans share one cache generation without evicting other batches', async () => {
  const root = await project();
  const cache = path.join(root, '.quallens/scan-cache');
  try {
    const files = await snapshots(root);
    const [first, ...rest] = files;
    const run = batch => executeTask('scan', { projectRoot: root, files: batch, scanScope: 'project',
      qualityFiles: [], cacheDirectory: cache });
    const firstRun = await run([first]);
    assert.equal(firstRun.data.incremental.status, 'miss');
    const secondRun = await run(rest);
    assert.equal(secondRun.data.incremental.hits, 0, 'a different file subset is a cold read of that subset');
    const repeat = await run([first]);
    assert.equal(repeat.data.incremental.status, 'hit', 'the earlier batch entry survives the second batch');
    assert.deepEqual(ids(repeat), ids(firstRun));
    const all = await run(files);
    assert.equal(all.data.incremental.status, 'hit');
    assert.equal(all.data.incremental.misses, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('color-mode and localization dimensions compare base, dark and locale resources', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-resources-'));
  const files = {
    'build-profile.json5': json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }),
    'oh-package.json5': json({ name: 'demo', version: '1.0.0' }),
    'hvigorfile.ts': 'export default { plugins: [] };\n',
    'AppScope/app.json5': json({ app: { bundleName: 'com.example.p2resources', label: '$string:app_name', bundleType: 'app' } }),
    'entry/oh-package.json5': json({ name: 'entry', version: '1.0.0' }),
    'entry/src/main/module.json5': json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'],
      pages: '$profile:main_pages' } }),
    'entry/src/main/resources/base/profile/main_pages.json': json({ src: ['pages/Index'] }),
    'entry/src/main/resources/base/element/string.json': json({ string: [
      { name: 'app_name', value: 'P2' }, { name: 'hello', value: 'Hello %s' }] }),
    'entry/src/main/resources/base/element/color.json': json({ color: [
      { name: 'bg', value: '#FFFFFF' }, { name: 'brand', value: '#112233' }] }),
    'entry/src/main/resources/dark/element/color.json': json({ color: [
      { name: 'bg', value: '#000000' }, { name: 'stale', value: '#333333' }] }),
    'entry/src/main/resources/en_US/element/string.json': json({ string: [
      { name: 'app_name', value: 'P2' }, { name: 'hello', value: 'Hello %s' }, { name: 'orphan', value: 'Orphan' }] }),
    'entry/src/main/resources/zh_CN/element/string.json': json({ string: [{ name: 'app_name', value: 'P2' }] }),
    'entry/src/main/ets/pages/Index.ets': '@Entry\n@ComponentV2\nstruct Index {\n  build() {\n    Column() {\n      Text(\'ok\')\n    }\n  }\n}\n'
  };
  try {
    for (const [file, text] of Object.entries(files)) {
      const target = path.join(root, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, text);
    }
    const run = await scanProject(root);
    const rules = new Set(run.findings.map(finding => finding.ruleId));
    assert.ok(rules.has('RESOURCE-DARK-MISSING'), 'brand has no dark override');
    assert.ok(rules.has('RESOURCE-DARK-EXTRA'), 'stale exists only in dark');
    assert.ok(rules.has('RESOURCE-LOCALE-MISSING'), 'zh_CN lacks hello');
    assert.ok(rules.has('RESOURCE-LOCALE-EXTRA'), 'en_US defines orphan');
    for (const finding of run.findings.filter(item => /^RESOURCE-(DARK|LOCALE|PLACEHOLDER)/.test(item.ruleId))) {
      assert.ok(finding.ruleSource, `${finding.ruleId} must carry a skill source`);
      assert.match(finding.messageEn ?? '', /\S/, `${finding.ruleId} needs an English message`);
    }
    const localization = run.data.qualityDimensions.find(dimension => dimension.id === 'localization');
    const colorModes = run.data.qualityDimensions.find(dimension => dimension.id === 'color-modes');
    assert.ok(localization.checkedFiles.length >= 3);
    assert.ok(colorModes.checkedFiles.length >= 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
