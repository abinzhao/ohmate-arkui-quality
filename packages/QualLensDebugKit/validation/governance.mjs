import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as core from '../../core/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import * as contracts from '../../contracts/src/index.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { ToolchainService } from '../../agent-runtime/src/tools/toolchain.ts';
import { deflateRawSync } from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';

const snapshot = (file, text) => ({ file, text, revision: 'test', contentHash: contentHash(text) });
const json = (file, value) => snapshot(file, JSON.stringify(value));
const analyze = async (operation, files = [], extra = {}) => {
  assert.equal(typeof core.analyzeGovernance, 'function', 'Core must implement the governance contract');
  return core.analyzeGovernance({ operation, files, ...extra });
};
const rules = result => result.findings.map(f => f.ruleId);
const main = 'entry/src/main/ets/';
test('安装占用核对锁身份、保留引用，并按物理文件去重', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-dependency-metadata-'));
  const manifest = JSON.stringify({ name: 'example', version: '1.0.0' });
  const lock = version => ({ lockfileVersion: 3, specifiers: { ['example@' + version]: 'entry' },
    packages: { entry: { name: 'example', version, registryType: 'ohpm', integrity: 'fixture' } } });
  try {
    const store = path.join(root, 'oh_modules/.ohpm/example/oh_modules/example');
    await fs.mkdir(store, { recursive: true });
    await fs.writeFile(path.join(store, 'oh-package.json5'), manifest);
    await fs.writeFile(path.join(store, 'file.ets'), 'abc');
    await fs.link(path.join(store, 'file.ets'), path.join(store, 'hard-copy.ets'));
    await fs.symlink('.ohpm/example/oh_modules/example', path.join(root, 'oh_modules/example'), 'junction');
    for (const name of ['a', 'b', 'wrong', 'broken', 'unlocked', 'missing']) await fs.mkdir(path.join(root, name, 'oh_modules'), { recursive: true });
    for (const name of ['a', 'b', 'wrong']) await fs.symlink(store, path.join(root, name, 'oh_modules/example'), 'junction');
    await fs.symlink(root + '-outside', path.join(root, 'broken/oh_modules/example'), 'junction');
    const files = ['a', 'b', 'wrong', 'broken', 'unlocked', 'not-installed', 'missing'].flatMap(name => {
      const version = name === 'wrong' ? '2.0.0' : '1.0.0';
      return [json(name + '/oh-package.json5', { dependencies: { example: version } }),
        ...(name === 'unlocked' ? [] : [json(name + '/oh-package-lock.json5', lock(version))])];
    });
    const run = await analyze('dependencies', files, { projectRoot: root });
    const inventory = run.details.installation;
    assert.equal(inventory.uniqueMeasuredBytes, Buffer.byteLength(manifest) + 3);
    assert.deepEqual(inventory.references.map(row => row.state),
      ['measured', 'measured', 'identity-mismatch', 'outside-project', 'identity-unknown', 'not-installed', 'missing-directory']);
    assert.equal(inventory.references[0].installId, inventory.references[1].installId);
    assert.equal(inventory.references[2].bytes, null);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('工件比较要求当前回执中的模块、目标、模式、哈希，gzip HAR 仅计归档字节', async () => {
  const projectRoot = path.resolve('packages/QualLensDebugKit');
  const filename = 'entry/build/default/outputs/default/current.hap';
  const baselineName = 'entry/build/default/outputs/default/prior.hap';
  const archive = zip([['module.json', '{}'], ['resources/value.json', 'new']]);
  const baselineArchive = zip([['module.json', '{}']]);
  const receipt = (file, bytes, mode = 'debug', state = 'current') => ({
    schema: 'quallens.build-artifacts/1', projectId: contentHash(projectRoot), product: 'default', mode,
    planIdentity: 'a'.repeat(64), toolchainIdentity: 'b'.repeat(64),
    artifacts: [{ path: file, directory: 'entry', module: 'entry', kind: 'hap', target: 'default',
      hash: contentHash(bytes), bytes: bytes.length, state }]
  });
  const input = { projectRoot, archive, baselineArchive, archivePath: filename, baselineArchivePath: baselineName,
    artifactProduct: 'default', report: receipt(filename, archive) };
  const matched = await analyze('size', [], { ...input, baseline: receipt(baselineName, baselineArchive) });
  assert.equal(matched.details.comparison.comparable, true);
  assert.equal(matched.details.comparison.expandedDeltaBytes, 3);
  for (const baseline of [receipt(baselineName, baselineArchive, 'release'),
    receipt(baselineName, baselineArchive, 'debug', 'historical'), receipt(baselineName, archive)]) {
    const invalid = await analyze('size', [], { ...input, baseline });
    assert.deepEqual(invalid.details.comparison, { comparable: false });
  }
  const compressed = Buffer.from([0x1f, 0x8b, 0x08, 0]);
  const har = await analyze('size', [], { archive: compressed, archivePath: 'sample.har' });
  assert.deepEqual([har.details.archive.archiveBytes, har.details.archive.expandedBytes], [4, null]);
  assert.ok(har.missing.some(message => message.includes('未解析包内')));
});

test('只在指定产品和 target 下登记实际工件，未变动与失败构建输出不能标记本次生产', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-output-metadata-'));
  try {
    const entries = [
      { module: 'entry', directory: 'entry', target: 'handset', kind: 'hap' },
      { module: 'common', directory: 'features/common', target: 'default', kind: 'har' }
    ];
    const put = async (relative, text) => {
      const file = path.join(root, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    };
    const hap = 'entry/build/prod/outputs/handset/a.hap', har = 'features/common/build/prod/outputs/default/b.har';
    await put(hap, 'old'); await put(har, 'old'); await put('entry/build/prod/outputs/unselected/x.hap', 'other');
    const before = await contracts.collectBuildArtifacts(root, 'prod', entries);
    await put(hap, 'new'); await put('entry/build/prod/outputs/handset/next.hap', 'new2');
    const after = await contracts.collectBuildArtifacts(root, 'prod', entries);
    const run = contracts.bindBuildArtifacts({ projectId: contentHash(await fs.realpath(root)), planIdentity: 'a'.repeat(64),
      product: 'prod', mode: 'debug', toolchainIdentity: 'b'.repeat(64) }, before, after, true);
    assert.deepEqual(run.artifacts.map(row => [row.path, row.state]), [[hap, 'current'],
      ['entry/build/prod/outputs/handset/next.hap', 'current'], [har, 'historical']]);
    assert.equal(run.artifacts[0].hash, contentHash('new'));
    assert.ok(contracts.bindBuildArtifacts(run, before, after, false).artifacts.every(row => row.state === 'historical'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('依赖治理保留工程外路径缺口、根模块自引用和可核验条目', async () => {
  const result = await analyze('dependencies', [
    json('oh-package.json5', { dependencies: { self: 'file:.' } }),
    json('entry/oh-package.json5', { parameterFile: '../../outside.json5',
      dependencies: { outside: 'file:../../outside', sibling: 'file:../shared' } }),
    json('shared/oh-package.json5', { dependencies: { demo: '2.0.0' } })
  ]);
  assert.ok(result.missing.some(x => x.includes('参数')));
  assert.ok(result.missing.some(x => x.includes('outside')));
  assert.ok(rules(result).includes('DEPENDENCY-CYCLE'));
  assert.ok(result.details.edges.some(e => e.from === 'entry' && e.to.includes('shared')));
  assert.ok(result.details.declarations.some(e => e.name === 'demo'));
});

test('锁定版本来自声明所属模块或明确维护的统一锁文件', async () => {
  const manifest = name => json(name + '/oh-package.json5', { dependencies: { demo: '2.0.0' } });
  const lock = (name, version, extra = {}) => json((name ? name + '/' : '') + 'oh-package-lock.json5',
    { lockfileVersion: 3, specifiers: { 'demo@2.0.0': 'demo@' + version },
      packages: { ['demo@' + version]: { name: 'demo', version } }, ...extra });
  const a = manifest('a'), b = manifest('b');
  const result = await analyze('dependencies', [a, b, lock('a', '1.0.0'), lock('b', '2.0.0')]);
  assert.deepEqual(result.findings.filter(f => f.ruleId === 'DEPENDENCY-DRIFT').map(f => f.file), [a.file]);
  const unified = await analyze('dependencies', [a, b, lock('', '2.0.0', { meta: { enableUnifiedLockfile: true } })]);
  assert.ok(!unified.missing.some(x => x.includes('没有已读锁定版本')));
});

test('架构治理仅把渲染时 IO 和运行时导入计入对应告警', async () => {
  const model = snapshot(main + 'models/User.ts', 'export interface User { name: string }');
  const page = code => snapshot(main + 'pages/Page.ets', `import { http } from '@kit.NetworkKit';
    import type { User } from '../models/User';
    @Component struct Page { build() { ${code} } }`);
  const result = await analyze('architecture', [page("Button('x').onClick(() => { http.createHttp(); })"), model]);
  assert.ok(!rules(result).includes('ARCH-VIEW-IO'));
  assert.ok(!rules(result).includes('ARCH-LAZY-IMPORT-CANDIDATE'));
  const direct = await analyze('architecture', [page("Column() { Text(http.createHttp() ? 'x' : 'y') }"), model]);
  assert.ok(rules(direct).includes('ARCH-VIEW-IO'));
});

const permissions = { definePermissions: [
  { name: 'ohos.permission.CAMERA', grantMode: 'user_grant', since: 9 },
  { name: 'ohos.permission.INTERNET', grantMode: 'system_grant', since: 9 }
] };
test('impact follows static imports transitively and keeps removed targets', async () => {
  const result = await analyze('impact', [
    snapshot(main + 'View.ets', "import { a } from './Model'; export const b = a;"),
    snapshot(main + 'Model.ts', "export { a } from './Removed';"),
    snapshot(main + 'Unrelated.ts', 'export const c = 1;')
  ], { changedFiles: [main + 'Removed.ts'] });
  assert.deepEqual(result.details.affected.map(f => f.file).sort(), [main + 'Model.ts', main + 'Removed.ts', main + 'View.ets'].sort());
  assert.ok(result.details.affected.find(f => f.file.endsWith('View.ets')).via.includes('Model.ts'));
});
test('cross-file AppStorage writes are reported as one spread candidate', async () => {
  const result = await analyze('architecture', [
    snapshot(main + 'PageA.ets', "AppStorage.set('token', 'a');"),
    snapshot(main + 'PageB.ets', "AppStorage.setOrCreate('token', 'b');"),
    snapshot(main + 'PageC.ets', "const value = AppStorage.get('token');")
  ]);
  const finding = result.findings.find(f => f.ruleId === 'ARCH-APPSTORAGE-SPREAD');
  assert.ok(finding, JSON.stringify(rules(result)));
  assert.match(finding.message, /token/);
  assert.match(finding.message, /2 个文件写入/);
  assert.equal(finding.confidence, 0.6);
});
test('impact marks dynamic resolution incomplete and rejects escaping changes', async () => {
  const result = await analyze('impact', [snapshot(main + 'A.ts', "const name = './B'; import(name);")], { changedFiles: [main + 'A.ts'] });
  assert.ok(result.missing.some(m => /动态/.test(m)));
  await assert.rejects(() => analyze('impact', [], { changedFiles: ['../outside.ts'] }), /PATH/);
});
test('impact resolves declared local package imports through the module entry', async () => {
  const result = await analyze('impact', [
    json('entry/oh-package.json5', { dependencies: { '@local/lib': 'file:../library' } }),
    json('library/oh-package.json5', { name: '@local/lib', main: 'Index.ets' }),
    snapshot('library/Index.ets', 'export const value = 1;'),
    snapshot(main + 'Page.ts', "import { value } from '@local/lib'; console.info(value);")
  ], { changedFiles: ['library/Index.ets'] });
  assert.ok(result.details.affected.some(f => f.file === main + 'Page.ts'));
});
test('test quality ignores comments and unrelated assert-like functions', async () => {
  const result = await analyze('tests', [snapshot('entry/src/test/Example.test.ts', `
    import { it, expect } from '@ohos/hypium';
    it('empty', 0, () => { /* expect(true).assertTrue(); */ });
    it('real', 0, () => { expect(1).assertEqual(1); });
    it('fake', 0, () => { const assertTrue = () => {}; assertTrue(); });
  `)]);
  assert.equal(result.details.cases.length, 3);
  assert.equal(result.findings.filter(f => f.ruleId === 'TEST-NO-ASSERTION').length, 2);
  assert.ok(result.missing.some(m => /执行/.test(m)));
});
test('test evidence binds source hashes and retains skipped and failed cases', async () => {
  const file = snapshot('entry/src/test/Example.test.ts', "import { it, expect } from '@ohos/hypium'; it('real', 0, () => { expect(1).assertEqual(1); });");
  const report = { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash }, cases: [
    { file: file.file, name: 'real', status: 'failed' }, { file: file.file, name: 'later', status: 'skipped' }
  ] };
  const result = await analyze('tests', [file], { report });
  assert.equal(result.details.execution.failed, 1);
  assert.equal(result.details.execution.skipped, 1);
  const stale = await analyze('tests', [file], { report: { ...report, sourceHashes: { [file.file]: '0'.repeat(64) } } });
  assert.ok(stale.missing.some(m => /过期/.test(m)));
  assert.equal(stale.details.execution, undefined);
});
test('Istanbul coverage exposes uncovered statement and branch locations', async () => {
  const file = snapshot(main + 'Model.ts', 'export const a = 1;');
  const report = { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash }, cases: [], coverage: {
    [file.file]: { statementMap: { 0: { start: { line: 1, column: 0 }, end: { line: 1, column: 19 } } },
      s: { 0: 0 }, branchMap: { 0: { line: 1, locations: [{ start: { line: 1, column: 0 }, end: { line: 1, column: 5 } }] } }, b: { 0: [0] } }
  } };
  const result = await analyze('tests', [file], { report });
  assert.equal(result.details.uncovered.length, 2);
});
test('unused nested assertion callbacks do not hide an empty test', async () => {
  const result = await analyze('tests', [snapshot('entry/src/test/Unused.test.ts', `
    import { it, expect } from '@ohos/hypium';
    it('not called', 0, () => { const check = () => expect(true).assertTrue(); });
  `)]);
  assert.equal(result.details.cases[0].assertions, 0);
});
test('test reports carry skill-backed next steps instead of new static rules', async () => {
  const file = snapshot('entry/src/test/Guide.test.ts',
    "import { it, expect } from '@ohos/hypium'; it('guide', 0, () => { expect(1).assertEqual(1); });");
  const base = { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash } };
  const empty = await analyze('tests', [file], { report: { ...base, cases: [], coverage: {} } });
  const emptyIds = (empty.details.guidance ?? []).map(item => item.id);
  assert.deepEqual(emptyIds, ['TEST-GUIDE-NO-CASES']);
  assert.equal(empty.details.guidance[0].skill, 'hmos-local-test');
  assert.equal(empty.details.guidance[0].priority, 'action');
  assert.equal(empty.details.guidance[0].hash.length, 64);
  const failed = await analyze('tests', [file], { report: { ...base, cases: [{ file: file.file, name: 'guide', status: 'failed' }] } });
  const failedIds = (failed.details.guidance ?? []).map(item => item.id);
  assert.ok(failedIds.includes('TEST-GUIDE-FAILED'));
  assert.ok(!failedIds.includes('TEST-GUIDE-NO-CASES'));
  const coverage = await analyze('tests', [file], { report: { ...base, cases: [{ file: file.file, name: 'guide', status: 'passed' }],
    execution: { type: 'instrument', coverage: true } } });
  const coverageIds = (coverage.details.guidance ?? []).map(item => item.id);
  assert.deepEqual(coverageIds.sort(), ['TEST-GUIDE-COVERAGE', 'TEST-GUIDE-INSTRUMENT']);
  assert.ok(coverage.details.guidance.every(item => item.skill === 'hmos-instrument-test'));
  assert.equal(coverage.findings.filter(item => /^TEST-GUIDE/.test(item.ruleId)).length, 0,
    'guidance must not become findings');
});
test('test results cannot be current when the tested application source is unbound', async () => {
  const file = snapshot('entry/src/test/Sample.test.ts', "import { it, expect } from '@ohos/hypium'; it('test', 0, () => { expect(1).assertEqual(1); });");
  const result = await analyze('tests', [file, snapshot(main + 'Model.ts', 'export const value = 2;')], {
    report: { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash }, cases: [{ file: file.file, name: 'test', status: 'passed' }] }
  });
  assert.equal(result.details.execution, undefined);
  assert.ok(result.missing.some(m => m.includes('Model.ts')));
});
test('test quality links changes through real imports and reports untested changes', async () => {
  const model = snapshot(main + 'Model.ts', 'export const value = 1;');
  const testFile = snapshot('entry/src/test/Model.test.ts', `import { value } from '../main/ets/Model';
    import { it, expect } from '@ohos/hypium'; it('value', 0, () => { expect(value).assertEqual(1); });`);
  const other = snapshot(main + 'Other.ts', 'export const other = 1;');
  const result = await analyze('tests', [model, testFile, other], { changedFiles: [model.file, other.file] });
  assert.deepEqual(result.details.changeCoverage.map(c => [c.file, c.tests]), [
    [model.file, [testFile.file]], [other.file, []]
  ]);
  assert.ok(result.sections.some(s => s.title === '变更与测试关联'));
  assert.ok(result.findings.some(f => f.ruleId === 'TEST-CHANGE-UNCOVERED' && f.file === other.file));
});
test('JUnit import preserves native failure skip and missing cases with bound source identities', async () => {
  const file = snapshot('entry/src/test/Native.test.ts', "import { it } from '@ohos/hypium'; it('unreported', 0, () => {});");
  const text = `<?xml version="1.0"?><testsuites tests="4"><testsuite name="native" tests="4">
    <testcase name="pass" classname="native" status="run" result="true"/>
    <testcase name="fail" classname="native"><failure message="assertion"/></testcase>
    <testcase name="skip" classname="native"><skipped/></testcase>
    <testcase name="disabled" classname="native" status="notrun"/>
  </testsuite></testsuites>`;
  const result = await analyze('tests', [file], { report: { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash },
    native: { format: 'junit', text, contentHash: contentHash(text), suiteFiles: { native: file.file } } } });
  assert.deepEqual(result.details.execution, { passed: 1, failed: 1, skipped: 1, 'not-run': 1 });
  assert.ok(result.missing.some(m => m.includes('unreported')));
  assert.equal(result.details.reportOrigin.format, 'junit');
});
test('native test evidence rejects entity expansion, truncated counts and unbound suite files', async () => {
  const file = snapshot('entry/src/test/Native.test.ts', 'export {};');
  const run = text => analyze('tests', [file], { report: { schema: 'quallens.tests/1', sourceHashes: { [file.file]: file.contentHash },
    native: { format: 'junit', text, contentHash: contentHash(text), suiteFiles: { native: file.file } } } });
  await assert.rejects(() => run('<!DOCTYPE testsuite [<!ENTITY x SYSTEM "file:///etc/passwd">]><testsuite/>'), /JUNIT_XML/);
  await assert.rejects(() => run('<testsuite tests="2" name="native"><testcase name="only"/></testsuite>'), /JUNIT_COUNT/);
  await assert.rejects(() => run('<testsuite name="unknown"><testcase name="unbound"/></testsuite>'), /JUNIT_SOURCE/);
});
test('duplicate execution rows cannot inflate passed counts', async () => {
  const file = snapshot('entry/src/test/A.test.ts', 'export {};');
  const item = { file: file.file, name: 'duplicate', status: 'passed' };
  await assert.rejects(() => analyze('tests', [file], { report: { schema: 'quallens.tests/1',
    sourceHashes: { [file.file]: file.contentHash }, cases: [item, item] } }), /TEST_DUPLICATE/);
});
test('privacy links actual import aliases to declarations and SDK grant mode', async () => {
  const result = await analyze('privacy', [
    json('entry/src/main/module.json5', { module: { type: 'entry', requestPermissions: [{ name: 'ohos.permission.CAMERA' }, { name: 'ohos.permission.MADE_UP' }] } }),
    snapshot(main + 'Camera.ts', "import { camera as cam } from '@kit.CameraKit'; cam.getCameraManager(ctx);")
  ], { permissionDefinitions: permissions, targetApi: 20 });
  assert.ok(rules(result).includes('PRIVACY-UNKNOWN-PERMISSION'));
  assert.ok(rules(result).includes('PRIVACY-REASON-MISSING'));
  assert.ok(rules(result).includes('PRIVACY-GRANT-UNVERIFIED'));
  assert.equal(result.details.calls[0].permission, 'ohos.permission.CAMERA');
});
test('privacy does not treat an unrelated or locally shadowed receiver as a system API', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Camera.ts', `
    import { camera } from '@kit.CameraKit';
    function local(camera: Camera) { camera.getCameraManager(ctx); }
    const http = { createHttp() {} }; http.createHttp();
  `)], { permissionDefinitions: permissions });
  assert.equal(result.details.calls.length, 0);
});
test('privacy traces a local location value into a bound HTTP request and file write', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Flow.ts', `
    import { geoLocationManager as geo } from '@kit.LocationKit';
    import { http } from '@kit.NetworkKit';
    import { fileIo } from '@kit.CoreFileKit';
    async function share() {
      const location = await geo.getCurrentLocation();
      const payload = JSON.stringify({ position: location });
      const request = http.createHttp();
      request.request('https://example.invalid', { extraData: payload });
      fileIo.write(1, payload);
    }
  `)], { permissionDefinitions: permissions });
  assert.deepEqual(result.details.dataFlows.map(f => f.sink).sort(), ['file-write', 'http-request']);
  assert.ok(result.details.dataFlows.every(f => f.sourceLine > 0 && f.sinkLine > f.sourceLine));
  assert.ok(rules(result).includes('PRIVACY-DATA-FLOW-REVIEW'));
});
test('privacy rejects flow assumptions across parameter shadowing and mutable bindings', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Flow.ts', `
    import { geoLocationManager as geo } from '@kit.LocationKit';
    import { fileIo } from '@kit.CoreFileKit';
    async function save() {
      let location = await geo.getCurrentLocation();
      location = null;
      fileIo.write(1, JSON.stringify(location));
    }
    async function collect() {
      const location = await geo.getCurrentLocation();
      function inner(location: string) { fileIo.write(1, location); }
    }
  `)], { permissionDefinitions: permissions });
  assert.deepEqual(result.details.dataFlows, []);
});
test('privacy follows imported helper parameters and returned location values', async () => {
  const source = snapshot(main + 'Collect.ts', `import { geoLocationManager as geo } from '@kit.LocationKit';
    export async function collect() { return await geo.getCurrentLocation(); }`);
  const sink = snapshot(main + 'Save.ts', `import { fileIo as fs } from '@kit.CoreFileKit';
    export function save(value: string) { fs.write(1, value); }`);
  const caller = snapshot(main + 'Use.ts', `import { collect as read } from './Collect';
    import { save } from './Save';
    async function run() { const position = await read(); save(JSON.stringify(position)); }`);
  const result = await analyze('privacy', [source, sink, caller]);
  assert.equal(result.details.dataFlows.length, 1);
  const flow = result.details.dataFlows[0];
  assert.equal(flow.sourceFile, source.file);
  assert.equal(flow.file, sink.file);
  assert.ok(flow.path.some(site => site.file === caller.file));
});
test('privacy follows local return helpers without tainting unrelated invocations', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Flow.ts', `
    import { geoLocationManager as geo } from '@kit.LocationKit';
    import { fileIo as fs } from '@kit.CoreFileKit';
    function wrap(value: string) { return JSON.stringify({ value }); }
    function save(value: string) { fs.write(1, value); }
    async function run() { const point = await geo.getCurrentLocation(); save(wrap(point)); save(wrap('public')); }
  `)]);
  assert.equal(result.details.dataFlows.length, 1);
  assert.ok(result.details.dataFlows[0].path.length >= 2);
});
test('privacy does not trust reassigned parameters, shadowed helpers or unresolved imports', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Flow.ts', `
    import { geoLocationManager as geo } from '@kit.LocationKit';
    import { fileIo as fs } from '@kit.CoreFileKit';
    import { external } from './Missing';
    function reset(value: string) { value = 'public'; fs.write(1, value); }
    function save(value: string) { fs.write(1, value); }
    async function run(save: Function) { const point = await geo.getCurrentLocation(); reset(point); save(point); external(point); }
  `)]);
  assert.deepEqual(result.details.dataFlows, []);
  assert.ok(result.missing.some(m => /Missing|重赋值/.test(m)));
});
test('recursive source helpers stop at the analysis bound', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Recursive.ts', `
    import { fileIo as fs } from '@kit.CoreFileKit';
    function recurse(value: string): string { return recurse(value); }
    function run() { fs.write(1, recurse('public')); }
  `)]);
  assert.deepEqual(result.details.dataFlows, []);
  assert.ok(result.missing.some(m => /递归|上限/.test(m)));
});
test('privacy excludes reassigned function declarations and modified object aliases', async () => {
  const result = await analyze('privacy', [snapshot(main + 'Mutations.ts', `
    import { geoLocationManager as geo } from '@kit.LocationKit';
    import { fileIo as fs } from '@kit.CoreFileKit';
    function save(value: string) { fs.write(1, value); }
    save = () => {};
    async function run() {
      const point = await geo.getCurrentLocation(); save(point);
      const box = { value: point }; const alias = box; alias.value = 'public';
      fs.write(1, box.value);
    }
  `)]);
  assert.deepEqual(result.details.dataFlows, []);
  assert.ok(result.missing.some(m => /重赋值|修改/.test(m)));
});
test('dependencies preserve exact locks and detect duplicate versions and local cycles', async () => {
  const files = [
    json('entry/oh-package.json5', { dependencies: { library: 'file:../library', remote: '^1.0.0' } }),
    json('library/oh-package.json5', { dependencies: { entry: 'file:../entry' } }),
    json('oh-package-lock.json5', { lockfileVersion: 3, packages: {
      a: { name: 'remote', version: '1.0.0', registryType: 'ohpm', integrity: 'sha512-a' },
      b: { name: 'remote', version: '2.0.0', registryType: 'ohpm' }
    } })
  ];
  const result = await analyze('dependencies', files);
  assert.equal(result.details.sbom.components.length, 2);
  assert.ok(rules(result).includes('DEPENDENCY-CYCLE'));
  assert.ok(rules(result).includes('DEPENDENCY-DUPLICATE'));
  assert.ok(rules(result).includes('DEPENDENCY-INTEGRITY'));
  assert.ok(result.missing.some(m => /漏洞/.test(m)));
});
test('dependencies resolve version parameters only from their declared local file', async () => {
  const result = await analyze('dependencies', [
    json('oh-package.json5', { parameterFile: './VersionFile.json5', dependencies: { remote: '@param:dependencies.remote-version' } }),
    json('VersionFile.json5', { dependencies: { 'remote-version': '1.0.0' } })
  ]);
  assert.equal(result.details.declarations[0].version, '1.0.0');
});
test('API governance reads real SDK declarations through aliases and Kit exports', async () => {
  const result = await analyze('dependencies', [snapshot(main + 'Api.ts', `
    import legacy from '@ohos.fileio';
    import { hidebug as debug } from '@kit.PerformanceAnalysisKit';
    legacy.openSync('sample');
    debug.dumpJsHeapData('sample', true);
  `)], { targetApi: 26, compatibleApi: 20 });
  assert.ok(rules(result).includes('API-DEPRECATED'));
  assert.ok(rules(result).includes('API-COMPATIBILITY-REVIEW'));
  const dump = result.details.apis.find(c => c.api.includes('dumpJsHeapData'));
  assert.equal(dump.since, 24);
  assert.ok(dump.declarations.every(d => d.line > 0 && /^[a-f0-9]{64}$/.test(d.contentHash)));
  assert.ok(result.details.sdk.hash);
});
test('API governance distinguishes overload arity and excludes locally shadowed names', async () => {
  const result = await analyze('dependencies', [snapshot(main + 'Api.ts', `
    import legacy from '@ohos.fileio';
    import { hidebug } from '@kit.PerformanceAnalysisKit';
    function local(legacy: Local) { legacy.openSync('sample'); }
    hidebug.dumpJsHeapData('sample');
  `)], { targetApi: 26, compatibleApi: 20 });
  assert.ok(!rules(result).includes('API-DEPRECATED'));
  assert.ok(!rules(result).includes('API-COMPATIBILITY-REVIEW'));
  assert.equal(result.details.apis.length, 1);
});
test('missing SDK members stay unresolved instead of fabricated compatibility findings', async () => {
  const result = await analyze('dependencies', [snapshot(main + 'Api.ts', `
    import { hidebug } from '@kit.PerformanceAnalysisKit'; hidebug.notARealApi();
  `)], { targetApi: 26, compatibleApi: 20 });
  assert.equal(result.details.apis.length, 0);
  assert.ok(result.missing.some(m => /notARealApi/.test(m)));
});
test('accessibility detects unlabeled interactive images without flagging text buttons', async () => {
  const result = await analyze('accessibility', [snapshot(main + 'View.ets', `
    @ComponentV2 struct View {
      build() { Column() {
        Image($r('app.media.icon')).onClick(() => {})
        Button('保存').onClick(() => {})
        Image($r('app.media.icon')).accessibilityText('关闭').onClick(() => {})
      } }
    }`)]);
  assert.equal(result.findings.filter(f => f.ruleId === 'A11Y-NAME-MISSING').length, 1);
  assert.ok(result.details.matrix.length > 0);
  assert.ok(result.details.matrix.every(cell => cell.status === 'unverified'));
});
test('accessibility only follows attributes used as the callee of a component chain', async () => {
  const result = await analyze('accessibility', [snapshot(main + 'View.ets', `
    function consume(value: Object): void {}
    function inspect(): void { consume(Button('保存').width); }
    @ComponentV2 struct View {
      build() { Image($r('app.media.icon')).width(24).onClick(() => {}) }
    }`)]);
  assert.equal(result.findings.filter(f => f.ruleId === 'A11Y-TOUCH-REVIEW').length, 1);
  assert.equal(result.findings.filter(f => f.ruleId === 'A11Y-NAME-MISSING').length, 1);
});
test('large accessibility matrix keeps the same bounded rows in details and presentation', async () => {
  const files = Array.from({ length: 100 }, (_, index) =>
    snapshot(`${main}Page${index}.ets`, `@ComponentV2 struct Page${index} { build() { Button('保存') } }`));
  const result = await analyze('accessibility', files, { requiredLocales: ['en_US'] });
  assert.equal(result.details.matrixTotal, 2400);
  assert.equal(result.details.matrix.length, 500);
  assert.equal(result.sections.find(section => section.title === '体验核对矩阵').rows.length, result.details.matrix.length);
  assert.equal(result.status, 'incomplete');
  assert.ok(result.missing.some(message => /1900/.test(message)));
});
test('localization compares positional types without losing unnumbered placeholder order', async () => {
  const files = [
    json('entry/src/main/resources/base/element/string.json', { string: [{ name: 'status', value: '%s %d' }] }),
    json('entry/src/main/resources/en_US/element/string.json', { string: [{ name: 'status', value: '%d %s' }] })
  ];
  const result = await analyze('accessibility', files);
  assert.ok(rules(result).includes('LOCALE-PLACEHOLDERS'));
});
test('focus traversal reports self references and two-node cycles', async () => {
  const result = await analyze('accessibility', [snapshot(main + 'Focus.ets', `
    @ComponentV2 struct Focus {
      build() { Column() {
        Button('A').id('a').accessibilityNextFocusId('a')
        Button('B').id('b').accessibilityNextFocusId('c')
        Button('C').id('c').accessibilityNextFocusId('b')
        Button('D').id('d').accessibilityNextFocusId('e')
      } }
    }`)]);
  const self = result.findings.find(item => item.ruleId === 'A11Y-FOCUS-SELF-LOOP');
  const cycle = result.findings.find(item => item.ruleId === 'A11Y-FOCUS-CYCLE');
  assert.ok(self, 'id=a pointing to itself must be reported');
  assert.match(self.message, /id=a/);
  assert.equal(self.ruleSource?.skill, 'harmonyos-accessibility-aging');
  assert.ok(cycle, 'b→c→b must be reported');
  assert.equal(result.findings.filter(item => item.ruleId === 'A11Y-FOCUS-CYCLE').length, 1,
    'a single cycle is reported once, not once per node');
});
test('lifecycle pairs the same resource owner and handle, not a release in another class', async () => {
  const result = await analyze('lifecycle', [snapshot(main + 'Owner.ts', `
    class Owner { timer: number = 0; start() { this.timer = setInterval(() => this.work(), 20); } work() {} }
    class Other { timer: number = 0; stop() { clearInterval(this.timer); } }
  `)]);
  assert.ok(rules(result).includes('RESOURCE-UNPAIRED'));
  assert.equal(result.details.resources[0].releaseSites.length, 0);
});
test('lifecycle paired calls remain candidates pending control-flow and runtime verification', async () => {
  const result = await analyze('lifecycle', [snapshot(main + 'Owner.ts', `
    class Owner { timer: number = 0; start() { this.timer = setInterval(() => {}, 20); } stop() { clearInterval(this.timer); } }
  `)]);
  assert.ok(!rules(result).includes('RESOURCE-UNPAIRED'));
  assert.equal(result.details.resources[0].releaseSites.length, 1);
  assert.ok(result.missing.some(m => /分支/.test(m)));
});
test('local resource variables in different methods cannot be paired by name', async () => {
  const result = await analyze('lifecycle', [snapshot(main + 'Owner.ts', `
    class Owner { start() { const timer = setInterval(() => {}, 20); } stop() { const timer = 1; clearInterval(timer); } }
  `)]);
  assert.equal(result.details.resources[0].releaseSites.length, 0);
});
test('lifecycle follows a resource alias passed to an imported release helper', async () => {
  const owner = snapshot(main + 'Owner.ts', `import { http } from '@kit.NetworkKit';
    import { close } from './Dispose';
    function run() { const client = http.createHttp(); const alias = client; close(alias); }`);
  const dispose = snapshot(main + 'Dispose.ts', `export function close(client: Object) { client.destroy(); }`);
  const result = await analyze('lifecycle', [owner, dispose]);
  assert.equal(result.details.resources.length, 1);
  assert.ok(result.details.resources[0].releaseLocations.some(site => site.file === dispose.file));
  assert.ok(!rules(result).includes('RESOURCE-UNPAIRED'));
});
test('lifecycle does not pair another resource or a reassigned helper parameter', async () => {
  const result = await analyze('lifecycle', [snapshot(main + 'Owner.ts', `import { http } from '@kit.NetworkKit';
    function close(client: Object) { client = other; client.destroy(); }
    function run() { const first = http.createHttp(); const second = http.createHttp(); second.destroy(); close(first); }`)]);
  assert.equal(result.details.resources.filter(r => r.releaseSites.length === 0).length, 1);
});
function resourceRecording(events, source, capturePatch = {}) {
  const capture = { sessionId: 'validation-session', bundle: 'io.quallens.quality.validation', pid: 123,
    scenario: 'open-close', startedAt: '2026-11-03T12:00:00Z', endedAt: '2026-11-03T12:01:00Z',
    iterations: 2, waitMs: 1000, gc: 'not-forced', ...capturePatch };
  const text = JSON.stringify({ schema: 'quallens.resource-events/1', captureHash: stableHash(capture), events });
  return { schema: 'quallens.resources/2', capture, sourceHashes: { [source.file]: source.contentHash },
    native: { format: 'resource-events', text, contentHash: contentHash(text) } };
}
const allocationSource = () => snapshot(main + 'Resource.ts',
  "import { http } from '@kit.NetworkKit';\nconst client = http.createHttp();\nclient.destroy();");
const allocationEvent = (source, patch = {}) => ({ sequence: 1, at: '2026-11-03T12:00:01Z',
  action: 'allocate', allocationId: 'request-1', resourceId: 'http-7', kind: 'HTTP请求',
  site: { file: source.file, line: 2, column: 16 }, ...patch });
test('dynamic resources associate source sites and keep reused handles in separate generations', async () => {
  const source = allocationSource();
  const events = [allocationEvent(source),
    allocationEvent(source, { sequence: 2, at: '2026-11-03T12:00:02Z', action: 'release', site: { file: source.file, line: 3, column: 1 } }),
    allocationEvent(source, { sequence: 3, at: '2026-11-03T12:00:03Z', allocationId: 'request-2' }),
    allocationEvent(source, { sequence: 9, at: '2026-11-03T12:00:04Z', allocationId: 'request-2', action: 'observe' })];
  const result = await analyze('lifecycle', [source], { report: resourceRecording(events, source) });
  assert.deepEqual(result.details.dynamicResources.map(r => r.state), ['released', 'observed-live']);
  assert.equal(result.details.dynamicResources[1].allocationId, 'request-2');
  assert.equal(result.details.dynamicResources[1].allocationPointer, '/events/2');
  assert.equal(result.details.resourceOrigin.events, 4, 'sequence gaps must not inflate event counts');
  assert.ok(result.missing.some(m => /泄漏|GC/.test(m)));
});
test('dynamic resource records reject tampered bytes, capture changes and stale source identities', async () => {
  const source = allocationSource(), report = resourceRecording([allocationEvent(source)], source);
  await assert.rejects(() => analyze('lifecycle', [source], { report: { ...report, native: { ...report.native, text: report.native.text + ' ' } } }), /RESOURCE_ORIGIN/);
  await assert.rejects(() => analyze('lifecycle', [source], { report: { ...report, capture: { ...report.capture, pid: 456 } } }), /RESOURCE_CAPTURE/);
  await assert.rejects(() => analyze('lifecycle', [source], { report: { ...report, sourceHashes: { [source.file]: '0'.repeat(64) } } }), /RESOURCE_STALE/);
});
test('dynamic records reject out-of-order releases and simultaneous handle reuse', async () => {
  const source = allocationSource();
  const release = allocationEvent(source, { action: 'release' });
  await assert.rejects(() => analyze('lifecycle', [source], { report: resourceRecording([release], source) }), /RESOURCE_SEQUENCE/);
  const reused = allocationEvent(source, { sequence: 2, allocationId: 'request-2' });
  await assert.rejects(() => analyze('lifecycle', [source], { report: resourceRecording([allocationEvent(source), reused], source) }), /RESOURCE_REUSE/);
  const early = allocationEvent(source, { sequence: 2, action: 'observe', at: '2026-11-03T11:59:59Z' });
  await assert.rejects(() => analyze('lifecycle', [source], { report: resourceRecording([allocationEvent(source), early], source) }), /RESOURCE_TIME/);
});
test('dynamic association never upgrades an unmatched source site or missing release to a leak', async () => {
  const source = allocationSource();
  const result = await analyze('lifecycle', [source], { report: resourceRecording([allocationEvent(source)], source) });
  assert.equal(result.details.dynamicResources[0].state, 'release-not-observed');
  const unknown = await analyze('lifecycle', [source], { report: resourceRecording([allocationEvent(source, {
    site: { file: source.file, line: 1, column: 1 }
  })], source) });
  assert.equal(unknown.details.dynamicResources[0].sourceMatched, false);
  assert.ok(unknown.missing.some(m => /申请位置/.test(m)));
});
test('Native lifecycle pairs NAPI handles only within the same block and environment', async () => {
  const result = await analyze('lifecycle', [snapshot('entry/src/main/cpp/bridge.cpp', `
    #include <napi/native_api.h>
    void balanced(napi_env env, napi_value value) {
      napi_ref ref; napi_create_reference(env, value, 1, &ref); napi_delete_reference(env, ref);
    }
    void leaked(napi_env env, napi_value value) {
      napi_ref ref; napi_create_reference(env, value, 1, &ref);
    }
    void unrelated(napi_env env, napi_ref ref) { napi_delete_reference(env, ref); }
    void wrongEnvironment(napi_env env, napi_env other, napi_value value) {
      napi_ref ref; napi_create_reference(env, value, 1, &ref); napi_delete_reference(other, ref);
    }
  `)]);
  assert.equal(result.details.nativeResources.length, 3);
  assert.deepEqual(result.details.nativeResources.map(r => r.releaseSites.length), [1, 0, 0]);
  assert.equal(result.findings.filter(f => f.ruleId === 'NATIVE-RESOURCE-UNPAIRED').length, 2);
  assert.equal(result.status, 'incomplete');
});
test('Native lifecycle ignores comments and raw strings and does not reuse one delete for two creates', async () => {
  const result = await analyze('lifecycle', [snapshot('entry/src/main/cpp/bridge.cpp', `
    // napi_create_reference(env, value, 1, &ignored);
    const char* text = R"raw(napi_create_reference(env, value, 1, &ignored);)raw";
    void repeated(napi_env env, napi_value value) {
      napi_ref ref;
      napi_create_reference(env, value, 1, &ref);
      napi_create_reference(env, value, 1, &ref);
      napi_delete_reference(env, ref);
    }
  `)]);
  assert.equal(result.details.nativeResources.length, 2);
  assert.equal(result.details.nativeResources.reduce((n, r) => n + r.releaseSites.length, 0), 1);
  assert.ok(rules(result).includes('NATIVE-RESOURCE-OVERWRITE'));
});
const conditions = { device: 'test-device', os: '6.0.0', scenario: 'idle', durationSeconds: 60,
  foreground: false, temperatureC: 25, batteryPercent: 70, emulator: false, bundle: 'io.example.app' };
test('power comparison requires matching conditions and never estimates energy from CPU', async () => {
  const report = { schema: 'quallens.power/1', conditions, events: [{ bundle: 'io.example.app', at: '2026-11-03T12:00:00Z', name: 'HIGH_CPU', value: 90, unit: 'percent' }] };
  const result = await analyze('power', [], { report, baseline: { ...report, conditions: { ...conditions, temperatureC: 40 } } });
  assert.equal(result.details.comparison.comparable, false);
  assert.equal(result.details.energyMwh, undefined);
  assert.ok(result.missing.some(m => /条件/.test(m)));
});
test('power filters other applications and keeps simulator evidence unverified', async () => {
  const result = await analyze('power', [], { report: { schema: 'quallens.power/1',
    conditions: { ...conditions, emulator: true }, events: [{ bundle: 'io.other.app', at: '2026-11-03T12:00:00Z', name: 'HIGH_CPU' }] } });
  assert.equal(result.details.events.length, 0);
  assert.ok(result.missing.some(m => /模拟器/.test(m)));
});
test('background tasks without a stop call are reported as unpaired', async () => {
  const start = "import { backgroundTaskManager } from '@kit.BackgroundTasksKit';\n" +
    'export function begin(ctx: Object, want: Object) { backgroundTaskManager.startBackgroundRunning(ctx, 1, want); }';
  const stop = "import { backgroundTaskManager } from '@kit.BackgroundTasksKit';\n" +
    'export function end(ctx: Object) { backgroundTaskManager.stopBackgroundRunning(ctx); }';
  const unpaired = await analyze('power', [snapshot(main + 'Task.ets', start)]);
  const finding = unpaired.findings.find(item => item.ruleId === 'POWER-BACKGROUND-TASK-UNPAIRED');
  assert.ok(finding, 'a start without any stop must be reported');
  assert.equal(finding.ruleSource?.skill, 'harmonyos-background-tasks');
  const paired = await analyze('power', [snapshot(main + 'Task.ets', start), snapshot(main + 'Stop.ets', stop)]);
  assert.ok(!rules(paired).includes('POWER-BACKGROUND-TASK-UNPAIRED'), 'a stop elsewhere in the project clears the gap');
  assert.ok(rules(paired).includes('POWER-ACTIVITY-REVIEW'));
});
test('power correlates only bound app frames within the declared wall-clock window', async () => {
  const text = [
    ' app-100 [001] .... 10.000000: tracing_mark_write: B|100|H:ReceiveVsync name:WM_100',
    ' app-100 [001] .... 10.024000: tracing_mark_write: E|100',
    ' other-200 [001] .... 10.000000: tracing_mark_write: B|200|H:ReceiveVsync name:WM_200',
    ' other-200 [001] .... 10.100000: tracing_mark_write: E|200'
  ].join('\n');
  const report = { schema: 'quallens.power/1', conditions: { ...conditions, startedAt: '2026-11-03T12:00:00Z' },
    events: [{ bundle: conditions.bundle, at: '2026-11-03T12:00:00.010Z', name: 'HIGH_CPU' }],
    trace: { text, contentHash: contentHash(text), pid: 100, bundle: conditions.bundle,
      anchor: { bootSeconds: 10, wallTime: '2026-11-03T12:00:00Z' } } };
  const result = await analyze('power', [], { report });
  assert.equal(result.details.trace.frames.length, 1);
  assert.equal(result.details.trace.correlations[0].frameLines[0], 1);
  assert.equal(result.details.energyMwh, undefined);
  const missingClock = await analyze('power', [], { report: { ...report, trace: { ...report.trace, anchor: undefined } } });
  assert.equal(missingClock.details.trace, undefined);
  assert.ok(missingClock.missing.some(m => /时钟/.test(m)));
  await assert.rejects(() => analyze('power', [], { report: { ...report, trace: { ...report.trace, contentHash: '0'.repeat(64) } } }), /TRACE_IDENTITY/);
});
function zip(entries) {
  const locals = [], central = []; let offset = 0;
  for (const [name, raw] of entries) {
    const data = Buffer.from(raw), packed = deflateRawSync(data), filename = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(0x800, 8);
    dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(filename.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(local, filename, packed); central.push(dir, filename); offset += local.length + filename.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
test('package attribution reads real archive bytes and hashes duplicates, not filenames', async () => {
  const archive = zip([['module.json', '{}'], ['resources/a.png', 'same'], ['resources/b.png', 'same'], ['libs/arm64-v8a/libx.so', 'ELF-example']]);
  const result = await analyze('size', [], { archive });
  assert.equal(result.details.archive.archiveBytes, archive.length);
  assert.equal(result.details.archive.expandedBytes, 21);
  assert.equal(result.details.archive.duplicates.length, 1);
  assert.deepEqual(result.details.archive.duplicates[0].files, ['resources/a.png', 'resources/b.png']);
  assert.ok(result.missing.some(m => /签名/.test(m)));
});
test('package reader rejects traversal and checksum corruption', async () => {
  await assert.rejects(() => analyze('size', [], { archive: zip([['../outside', 'bad']]) }), /ZIP/);
  const archive = zip([['module.json', '{}']]); archive[14] ^= 1;
  await assert.rejects(() => analyze('size', [], { archive }), /ZIP/);
});
test('build comparison requires matching product mode API and tool versions', async () => {
  const archive = zip([['module.json', '{}']]);
  const report = { schema: 'quallens.build/1', archiveHash: contentHash(archive), product: 'default', mode: 'debug', targetApi: 20,
    tools: { hvigor: '6.0.0' }, phases: [{ name: 'compile', durationMs: 200, status: 'failed' }] };
  const result = await analyze('size', [], { archive, report, baselineArchive: archive,
    baseline: { ...report, mode: 'release' } });
  assert.equal(result.details.comparison.comparable, false);
  assert.equal(result.details.phases[0].status, 'failed');
});
test('native Hvigor report keeps nanosecond durations, failures and unfinished events distinct', async () => {
  const text = JSON.stringify({ version: '2.0', events: [
    { head: { id: 'a', type: 'duration', name: 'compile' }, body: { startTime: 1000000, endTime: 3000000 }, additional: { state: 'success' } },
    { head: { id: 'b', type: 'duration', name: 'guard' }, body: { startTime: 3000000, endTime: 4000000 }, additional: { state: 'failed' } },
    { head: { id: 'c', type: 'duration', name: 'unfinished' }, body: { startTime: 4000000 }, additional: { state: 'running' } }
  ] });
  const report = { schema: 'quallens.build/1', product: 'default', mode: 'debug', targetApi: 26, tools: { hvigor: '6.0.0' },
    native: { format: 'hvigor', text, contentHash: contentHash(text) } };
  const result = await analyze('size', [], { report });
  assert.equal(result.details.phases[0].durationMs, 2);
  assert.equal(result.details.phases[1].status, 'failed');
  assert.equal(result.details.phases[2].status, 'incomplete');
  assert.equal(result.details.phases[2].durationMs, null);
  assert.ok(result.missing.some(m => /失败/.test(m)));
});
test('governance commands share strict registered tool schemas', async () => {
  assert.equal(parseArguments(['govern', 'impact', '--changed', main + 'Model.ts']).name, 'govern impact');
  const service = new ToolchainService('/unused');
  try {
    const tool = await service.prepare('govern.tests', new AbortController().signal);
    assert.equal(tool.descriptor.effect, 'read');
    assert.equal(tool.descriptor.inputSchema.additionalProperties, false);
    assert.ok(tool.descriptor.inputSchema.properties.report);
  } finally { await service.close(); }
});
test('governance task reads the real module graph and source evidence without writing source', async () => {
  assert.equal(typeof core.govern, 'function', 'govern task must be exported');
  const root = path.resolve('packages/QualLensDebugKit');
  const before = await fs.readFile(path.join(root, 'entry/src/main/ets/pages/Index.ets'));
  const run = await core.govern({ projectRoot: root, operation: 'impact', changedFiles: ['entry/src/main/ets/pages/Index.ets'] });
  assert.equal(run.taskType, 'governance');
  assert.ok(run.scope.includes('entry/src/main/ets/pages/Index.ets'));
  assert.ok(run.data.sections.length);
  assert.ok(run.evidence.every(e => /^[a-f0-9]{64}$/.test(e.contentHash)));
  assert.deepEqual(await fs.readFile(path.join(root, 'entry/src/main/ets/pages/Index.ets')), before);
});
test('governance can collect every accessibility finding from bounded pages and rejects a changed input', async () => {
  const sourceRoot = path.resolve('packages/QualLensDebugKit');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-governance-pages-'));
  const service = new ToolchainService(root);
  const signal = new AbortController().signal;
  try {
    for (const file of ['AppScope/app.json5', 'build-profile.json5', 'entry/src/main/module.json5']) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.copyFile(path.join(sourceRoot, file), path.join(root, file));
    }
    const dir = path.join(root, main);
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'Accessibility.ets');
    const labels = Array.from({ length: 91 }, (_, i) => `Text('第 ${i} 项').fontSize('12vp')`).join('\n');
    const component = `@ComponentV2 struct Accessibility { build() { Column() { ${labels} } } }`;
    await fs.writeFile(file, component);
    const full = await core.govern({ projectRoot: root, operation: 'accessibility' });
    assert.ok(full.findings.length >= 91);
    const tool = await service.prepare('govern.accessibility', signal);
    const first = (await tool.handler({ limit: 50 }, signal)).data;
    assert.equal(first.findings.length, 50);
    assert.equal(first.findingPage.total, full.findings.length);
    assert.equal(first.findingPage.nextOffset, 50);
    const seen = new Set(first.findings.map(item => item.id));
    let next = first.findingPage.nextOffset;
    while (next !== null) {
      const page = (await tool.handler({ offset: next, limit: 50, pageKey: first.findingPage.key }, signal)).data;
      assert.equal(page.findingPage.offset, next);
      for (const item of page.findings) {
        assert.ok(!seen.has(item.id));
        seen.add(item.id);
      }
      next = page.findingPage.nextOffset;
    }
    assert.deepEqual(seen, new Set(full.findings.map(item => item.id)));
    const matrixSource = main + 'Accessibility.ets';
    const selectors = { matrixDevice: 'phone', matrixSource, limit: 5 };
    const matrix = (await tool.handler(selectors, signal)).data;
    assert.equal(matrix.matrixPage.total, 12);
    assert.equal(matrix.matrixPage.nextOffset, 5);
    assert.equal(matrix.matrixPage.device, 'phone');
    assert.ok(matrix.matrixPage.rows.every(row => row.page === matrixSource && row.status === 'unverified'));
    const rowKeys = new Set(matrix.matrixPage.rows.map(row => JSON.stringify(row)));
    for (let offset = matrix.matrixPage.nextOffset; offset !== null;) {
      const page = (await tool.handler({ ...selectors, offset, pageKey: matrix.matrixPage.key }, signal)).data.matrixPage;
      assert.equal(page.offset, offset);
      for (const row of page.rows) rowKeys.add(JSON.stringify(row));
      offset = page.nextOffset;
    }
    assert.equal(rowKeys.size, matrix.matrixPage.total);
    await assert.rejects(tool.handler({ ...selectors, matrixDevice: 'tablet', offset: 5, pageKey: matrix.matrixPage.key },
      signal), /GOVERNANCE_PAGE_STALE/);
    assert.equal(parseArguments(['govern', 'accessibility', '--matrix-device', 'phone', '--matrix-source', matrixSource])
      .options['matrix-device'], 'phone');
    await fs.writeFile(file, component.replace('12vp', '14vp'));
    await assert.rejects(tool.handler({ offset: 50, limit: 50, pageKey: first.findingPage.key }, signal), /GOVERNANCE_PAGE_STALE/);
    await assert.rejects(tool.handler({ offset: 50 }, signal), /GOVERNANCE_PAGE_KEY_REQUIRED/);
    await assert.rejects(tool.handler({ ...selectors, offset: 5, pageKey: matrix.matrixPage.key }, signal), /GOVERNANCE_PAGE_STALE/);
    assert.equal(parseArguments(['govern', 'accessibility', '--limit', '10', '--offset', '50', '--page-key', first.findingPage.key]).name,
      'govern accessibility');
  } finally {
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
test('packaged governance CLI reads the actual project input identity', { skip: !process.argv.includes('--bundle'), timeout: 60000 }, async () => {
  const root = path.resolve('packages/QualLensDebugKit'), cli = path.resolve('build/node/quallens.mjs');
  const threads = path.join(root, '.quallens/agent/threads'), before = new Set(await fs.readdir(threads).catch(() => [])), ids = new Set();
  try {
    const direct = spawnSync(process.execPath, [cli, 'govern', 'impact', '--project', root, '--changed', 'entry/src/main/ets/pages/Index.ets'],
      { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
    const value = JSON.parse(direct.stdout);
    if (value.data?.callId) ids.add(value.data.callId);
    assert.ok([0, 2].includes(direct.status), JSON.stringify(value).slice(0, 2000));
    assert.equal(value.data.data.taskType, 'governance');
  } finally {
    for (const name of await fs.readdir(threads).catch(() => [])) if (!before.has(name)) {
      const rows = (await fs.readFile(path.join(threads, name, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      if (rows.length && rows.every(row => ids.has(`tool-${row.identity.turnId}`))) await fs.rm(path.join(threads, name), { recursive: true, force: true });
    }
  }
});
test('all governance operations produce bounded navigable results on the actual project', { skip: !process.argv.includes('--live-project'), timeout: 180000 }, async () => {
  const root = path.resolve('packages/QualLensDebugKit');
  const summaries = [];
  for (const operation of core.governanceOperations) {
    const input = { projectRoot: root, operation, changedFiles: ['entry/src/main/ets/pages/Index.ets'] };
    if (operation === 'size') input.archive = 'entry/build/default/outputs/default/entry-default-unsigned.hap';
    const result = await core.govern(input);
    assert.equal(result.taskType, 'governance');
    assert.ok(result.data.sections.length, operation);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024 * 1024, `${operation}: result exceeds runtime output budget`);
    if (operation === 'privacy') assert.ok(result.environment.permissionHash);
    if (operation === 'size') assert.ok(result.data.details.archive.archiveBytes > 1000);
    if (operation === 'dependencies') {
      const inventory = result.data.details.installation;
      const measured = inventory.references.filter(row => row.state === 'measured');
      const actual = new Map();
      async function sizeOf(directory) {
        for (const item of await fs.readdir(directory, { withFileTypes: true })) {
          const file = path.join(directory, item.name);
          const stat = await fs.lstat(file, { bigint: true });
          if (stat.isDirectory()) await sizeOf(file);
          else if (stat.isFile()) actual.set(stat.ino > 0n ? stat.dev + ':' + stat.ino : file, Number(stat.size));
        }
      }
      assert.ok(measured.some(row => row.name === '@ohos/hypium'));
      for (const directory of new Set(measured.map(row => row.directory))) await sizeOf(path.join(root, directory));
      assert.equal(inventory.uniqueMeasuredBytes, [...actual.values()].reduce((sum, size) => sum + size, 0));
      console.log(JSON.stringify({ installedReferences: measured.map(row => [row.name, row.scope, row.lockedVersion, row.bytes]),
        uniqueMeasuredBytes: inventory.uniqueMeasuredBytes, measuredFiles: inventory.measuredFiles }));
    }
    summaries.push({ operation, findings: result.findings.length, inputs: result.scope.length, missing: result.missing.length, status: result.status });
  }
  console.log(JSON.stringify({ actualProjectGovernance: summaries }));
});
const artifactAt = process.argv.indexOf('--artifact-receipt');
if (artifactAt >= 0) test('用宿主回执复读实际的两份 HAP，核对同模式可比与 HAR 历史身份', async () => {
  const projectRoot = await fs.realpath('packages/QualLensDebugKit');
  const report = JSON.parse(await fs.readFile(process.argv[artifactAt + 1], 'utf8'));
  const inputs = new Set((await contracts.collectBuildArtifacts(projectRoot, 'default', [
    { directory: 'entry', module: 'entry', target: 'default', kind: 'hap' },
    { directory: 'debugkit', module: 'debugkit', target: 'default', kind: 'har' }
  ])).files.map(row => row.path));
  const haps = report.artifacts.filter(row => row.kind === 'hap' && row.state === 'current' && inputs.has(row.path));
  assert.equal(haps.length, 2);
  const [current, prior] = haps;
  const archive = await fs.readFile(path.join(projectRoot, current.path));
  const baselineArchive = await fs.readFile(path.join(projectRoot, prior.path));
  const result = await analyze('size', [], { projectRoot, artifactProduct: 'default', archive, baselineArchive,
    report, baseline: report, archivePath: current.path, baselineArchivePath: prior.path });
  assert.equal(result.details.comparison.comparable, true);
  assert.equal(result.details.comparison.archiveDeltaBytes, archive.length - baselineArchive.length);
  assert.equal(result.details.artifactBinding.hash, current.hash);
  assert.ok(report.artifacts.some(row => row.kind === 'har' && row.state === 'historical' && inputs.has(row.path)));
  console.log(JSON.stringify({ actualArchivePair: { product: report.product, mode: report.mode,
    current: current.path, baseline: prior.path, ...result.details.comparison } }));
});
test('native report file entry verifies original bytes on the actual project', { skip: !process.argv.includes('--live-project'), timeout: 60000 }, async () => {
  const root = path.resolve('packages/QualLensDebugKit'), temp = await fs.mkdtemp(path.join(root, 'entry/build/govern-report-'));
  const relative = file => path.relative(root, path.join(temp, file)).split(path.sep).join('/');
  try {
    const initial = await core.govern({ projectRoot: root, operation: 'tests' });
    const sourceFiles = initial.scope.filter(f => /\.(ets|ts)$/.test(f) && !/\.d\.ts$/.test(f));
    const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file =>
      [file, contentHash(await fs.readFile(path.join(root, file), 'utf8'))])));
    const xml = '<testsuite name="fixture" tests="1"><testcase name="native-file-input"/></testsuite>';
    await fs.writeFile(path.join(temp, 'result.xml'), xml);
    await fs.writeFile(path.join(temp, 'manifest.json'), JSON.stringify({ schema: 'quallens.tests/1', sourceHashes,
      native: { format: 'junit', file: relative('result.xml'), contentHash: contentHash(xml), suiteFiles: { fixture: sourceFiles[0] } } }));
    const result = await core.govern({ projectRoot: root, operation: 'tests', report: relative('manifest.json') });
    assert.equal(result.data.details.execution.passed, 1);
    assert.ok(result.evidence.some(e => e.source === relative('result.xml') && e.contentHash === contentHash(xml)));
    await fs.appendFile(path.join(temp, 'result.xml'), 'changed');
    await assert.rejects(() => core.govern({ projectRoot: root, operation: 'tests', report: relative('manifest.json') }), /NATIVE_IDENTITY/);
    const sourceFile = 'entry/src/main/ets/pages/Index.ets';
    const sourceText = await fs.readFile(path.join(root, sourceFile), 'utf8');
    const resourceSource = snapshot(sourceFile, sourceText);
    const recording = resourceRecording([allocationEvent(resourceSource, {
      site: { file: sourceFile, line: 1, column: 1 }
    })], resourceSource);
    await fs.writeFile(path.join(temp, 'resources.json'), recording.native.text);
    const manifest = { ...recording, native: { format: 'resource-events',
      file: relative('resources.json'), contentHash: recording.native.contentHash } };
    await fs.writeFile(path.join(temp, 'resource-manifest.json'), JSON.stringify(manifest));
    const dynamic = await core.govern({ projectRoot: root, operation: 'lifecycle', report: relative('resource-manifest.json') });
    assert.equal(dynamic.data.details.resourceOrigin.events, 1);
    assert.equal(dynamic.data.details.dynamicResources[0].sourceMatched, false);
    assert.ok(dynamic.evidence.some(e => e.source === relative('resources.json') && e.contentHash === recording.native.contentHash));
    await fs.appendFile(path.join(temp, 'resources.json'), 'changed');
    await assert.rejects(() => core.govern({ projectRoot: root, operation: 'lifecycle', report: relative('resource-manifest.json') }), /NATIVE_IDENTITY/);
    const folder = path.join(root, '.hvigor/report');
    const name = (await fs.readdir(folder)).filter(f => /^report-.*\.json$/.test(f)).sort().at(-1);
    assert.ok(name, 'run the actual project build before this check');
    const text = await fs.readFile(path.join(folder, name), 'utf8');
    const source = JSON.parse(text);
    const hvigor = await analyze('size', [], { report: { schema: 'quallens.build/1', product: 'default', mode: 'debug',
      targetApi: 26, tools: { report: '2.0' }, native: { format: 'hvigor', text, contentHash: contentHash(text) } } });
    assert.equal(hvigor.details.phases.length, source.events.filter(e => e.head.type === 'duration').length);
    assert.ok(hvigor.details.phases.length > 0);
    assert.ok(hvigor.missing.some(m => /对应归档/.test(m)), 'report format alone must not authenticate a build artifact');
    console.log(JSON.stringify({ nativeHvigor: { version: source.version, stages: hvigor.details.phases.length,
      boundToArchive: false } }));
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('release-config reports missing keep rules and consumer rules without treating disabled obfuscation as a defect', async () => {
  const files = [
    json('build-profile.json5', { app: { products: [{ name: 'default' }] }, modules: [{ name: 'entry', srcPath: './entry' }] }),
    json('entry/build-profile.json5', { buildOptionSet: [{ name: 'release', arkOptions: { obfuscation: {
      ruleOptions: { enable: true, files: ['./obfuscation-rules.txt'] } } } }] }),
    snapshot('entry/obfuscation-rules.txt', '-enable-property-obfuscation\n-enable-filename-obfuscation\n'),
    snapshot('entry/Index.ets', 'export { Page } from "./src/main/ets/pages/Index";'),
    snapshot('entry/src/main/ets/pages/Index.ets',
      "import router from '@ohos.router';\nexport function f() { JSON.stringify({ a: 1 }); router.pushUrl({ url: 'pages/Index' }); }"),
    json('entry/src/main/module.json5', { module: { type: 'har' } })
  ];
  const result = await analyze('release-config', files, { targetApi: 20 });
  assert.ok(rules(result).includes('RELEASE-KEEP-FILE-NAME-MISSING'));
  assert.ok(rules(result).includes('RELEASE-KEEP-PROPERTY-MISSING'));
  assert.ok(rules(result).includes('RELEASE-CONSUMER-RULES-MISSING'));
  const disabled = await analyze('release-config', [
    json('entry/build-profile.json5', { buildOptionSet: [{ name: 'release', arkOptions: { obfuscation: {
      ruleOptions: { enable: false, files: ['./obfuscation-rules.txt'] } } } }] }),
    snapshot('entry/obfuscation-rules.txt', '-enable-property-obfuscation\n')
  ], { targetApi: 20 });
  assert.deepEqual(rules(disabled), []);
  assert.ok(disabled.notes.some(note => /未发现需要整改|未配置/.test(note)) || disabled.sections.length > 0);
});

test('multidevice review covers hardcoded breakpoints, avoid areas, orientation locks and phone-only declarations', async () => {
  const files = [
    json('entry/src/main/module.json5', { module: { name: 'entry', type: 'entry', deviceTypes: ['phone'], mainElement: 'EntryAbility' } }),
    snapshot('entry/src/main/ets/pages/Index.ets', `import { window } from '@kit.ArkUI';
      @Entry @ComponentV2 struct Page {
        build() { Column() { if (windowWidth > 600) { Text('wide') } } }
        full() { Text('x').expandSafeArea([], []); window.getLastWindow(this.getUIContext()).then(w => w.setPreferredOrientation(window.Orientation.PORTRAIT)); }
      }`),
    snapshot('entry/src/main/ets/pages/Wide.ets', `@Entry @ComponentV2 struct Wide { build() { GridRow({ columns: 12 }) { Text('wide') } } }`)
  ];
  const result = await analyze('multidevice', files);
  assert.ok(rules(result).includes('MULTIDEVICE-HARDCODED-BREAKPOINT'));
  assert.ok(rules(result).includes('MULTIDEVICE-AVOID-AREA-MISSING'));
  assert.ok(rules(result).includes('MULTIDEVICE-ORIENTATION-LOCK'));
  assert.ok(rules(result).includes('MULTIDEVICE-DEVICE-TYPES'));
  assert.ok(result.sections.some(section => section.title === '设备声明'));
});

test('app-config review catches missing identity, module type and entry declarations', async () => {
  const result = await analyze('app-config', [
    json('AppScope/app.json5', { app: { versionCode: 1 } }),
    json('entry/src/main/module.json5', { module: { name: 'entry', type: 'entry', deviceTypes: [], mainElement: 'Missing', abilities: [{ name: 'EntryAbility' }] } })
  ]);
  assert.ok(rules(result).includes('CONFIG-BUNDLE-NAME'));
  assert.ok(rules(result).includes('CONFIG-VERSION'));
  assert.ok(rules(result).includes('CONFIG-ICON-LABEL'));
  assert.ok(rules(result).includes('CONFIG-DEVICE-TYPES'));
  assert.ok(rules(result).includes('CONFIG-MAIN-ELEMENT'));
  assert.ok(rules(result).includes('CONFIG-ABILITY-SRC'));
  const safe = await analyze('app-config', [
    json('AppScope/app.json5', { app: { bundleName: 'com.example.demo', versionCode: 1, versionName: '1.0.0', icon: '$media:icon', label: '$string:app_name' } }),
    json('entry/src/main/module.json5', { module: { name: 'entry', type: 'entry', deviceTypes: ['phone'], mainElement: 'EntryAbility',
      abilities: [{ name: 'EntryAbility', srcEntry: './ets/entryability/EntryAbility.ets' }] } }),
    snapshot('entry/src/main/ets/entryability/EntryAbility.ets', 'export default class EntryAbility {}'),
    json('entry/src/main/resources/base/element/string.json', { string: [{ name: 'app_name', value: 'Demo' }] })
  ]);
  assert.deepEqual(rules(safe), []);
});

test('lifecycle review pairs RDB ResultSet close within the same function', async () => {
  const open = `import { relationalStore } from '@kit.ArkData';
    export async function load() { const store = await relationalStore.getRdbStore({} as relationalStore.StoreConfig); const rs = await store.query({} as relationalStore.RdbPredicates, 'SELECT 1'); }`;
  const result = await analyze('lifecycle', [snapshot('entry/src/main/ets/Model.ets', open)]);
  assert.ok(rules(result).includes('RESOURCE-RESULTSET-UNPAIRED'));
  const safe = await analyze('lifecycle', [snapshot('entry/src/main/ets/Model.ets', open.replace(
    "const rs = await store.query({} as relationalStore.RdbPredicates, 'SELECT 1');",
    "const rs = await store.query({} as relationalStore.RdbPredicates, 'SELECT 1'); rs.close();"))]);
  assert.ok(!rules(safe).includes('RESOURCE-RESULTSET-UNPAIRED'));
});

test('migration review inventories V1 decorators, app state, render APIs and mixed usage', async () => {
  const result = await analyze('migration', [
    snapshot('entry/src/main/ets/pages/Legacy.ets', `@Entry @Component struct Legacy {
      @State count: number = 0; @Prop title: string = '';
      build() { Column() { LazyForEach(this.source, (i: number) => { Text(String(i)) }) } }
      load() { AppStorage.setOrCreate('count', this.count); }
    }`),
    snapshot('entry/src/main/ets/pages/Mixed.ets', `@Entry @ComponentV2 struct Mixed {
      @Local n: number = 0; @State legacy: number = 0;
      build() { Column() { Text(String(this.n)) } }
    }`)
  ]);
  assert.ok(rules(result).includes('MIGRATION-V1-DECORATOR'));
  assert.ok(rules(result).includes('MIGRATION-V1-APP-STATE'));
  assert.ok(rules(result).includes('MIGRATION-V1-RENDER'));
  assert.ok(rules(result).includes('MIGRATION-MIXED-V1-V2'));
  assert.ok(result.sections.some(section => section.title === '映射建议'));
});

test('architecture review detects render-time IO, cross-layer imports and cycles', async () => {
  const files = [
    snapshot('entry/src/main/ets/pages/Io.ets', `import http from '@ohos.net.http';
      @Entry @ComponentV2 struct Io { build() { Column() { Text(String(http.createHttp())) } } }`),
    snapshot('entry/src/main/ets/pages/A.ets', `import { b } from '../model/B'; export const a = b;`),
    snapshot('entry/src/main/ets/model/B.ets', `import { a } from '../pages/A'; export const b = a;`),
    snapshot('entry/src/main/ets/pages/View.ets', `import { load } from '../model/Repo'; @Entry @ComponentV2 struct View { build() { Text(String(load())) } }`),
    snapshot('entry/src/main/ets/model/Repo.ets', `export function load() { return 1; }`)
  ];
  const result = await analyze('architecture', files);
  assert.ok(rules(result).includes('ARCH-VIEW-IO'));
  assert.ok(rules(result).includes('ARCH-CIRCULAR-IMPORT'));
  assert.ok(result.sections.some(section => section.title === '分层清单'));
  const flat = await analyze('architecture', [snapshot('entry/src/main/ets/pages/Io.ets', `import http from '@ohos.net.http';
    @Entry @ComponentV2 struct Io { build() { Column() { Text(String(http.createHttp())) } } }`)]);
  assert.ok(rules(flat).includes('ARCH-LAYER-MISSING'));
});

test('web security review detects cleartext, mixed content, JSBridge and debugging switches', async () => {
  const files = [
    snapshot('entry/src/main/ets/pages/Web.ets', `import { webview } from '@kit.ArkWeb'; @Entry @ComponentV2 struct Page {
      controller: webview.WebviewController = new webview.WebviewController();
      build() { Column() { Web({ src: 'http://example.com', controller: this.controller })
        .mixedMode(MixedMode.All).fileAccess(true)
        .javaScriptProxy({ object: {}, name: 'bridge', methodList: [], controller: this.controller })
        .onPageEnd(() => { webview.WebviewController.setWebDebuggingAccess(true); }) } }
    }`),
    snapshot('entry/src/main/ets/pages/Bridge.ets', `import { webview } from '@kit.ArkWeb'; @Entry @ComponentV2 struct Bridge {
      controller: webview.WebviewController = new webview.WebviewController();
      aboutToAppear() { this.controller.registerJavaScriptProxy({}, 'bridge', []); }
      build() { Column() { Web({ src: 'https://example.com', controller: this.controller }) } }
    }`)
  ];
  const result = await analyze('web-security', files);
  assert.ok(rules(result).includes('WEB-CLEARTEXT-URL'));
  assert.ok(rules(result).includes('WEB-MIXED-MODE'));
  assert.ok(rules(result).includes('WEB-JS-BRIDGE-PERMISSION'));
  assert.ok(rules(result).includes('WEB-JS-BRIDGE-DELETE-MISSING'));
  assert.ok(rules(result).includes('WEB-DEBUGGING'));
  assert.ok(result.sections.some(section => section.title === 'Web 配置'));
});
