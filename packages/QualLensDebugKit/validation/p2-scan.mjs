import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { archiveScan, buildCrossFileIndex, executeTask, discoverFiles, planScanBatches, mergeScanRuns, qualityGate, scanBatched, ScanCache } from '../../core/src/index.ts';
import { projectScanCacheDirectory, runProjectScan } from '../../agent-runtime/src/tools/project-scan.ts';
import { mergeOfficialFindings } from '../../core/src/quality-merge.ts';

const json = value => JSON.stringify(value, null, 2);

async function project() {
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
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
  return root;
}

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
      "import { Child } from './Child';\n@ComponentV2\nstruct Parent {\n  build() { Child({}) }\n}");
    const signal = new AbortController().signal;
    const cross = run => run.findings.filter(item => item.ruleId === 'ARKUI-CROSS-FILE-REQUIRED-PARAM')
      .map(item => [item.id, item.file, item.line, item.column]);
    const all = (await runProjectScan(root, {}, signal)).run;
    const split = (await runProjectScan(root, { batch: 1 }, signal)).run;
    assert.equal(cross(all).length, 1);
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
