import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { listCleanTargets, cleanRepository } from '../scripts/clean.mjs';
import { readEvidence, verifyEvidenceArchives } from '../scripts/evidence.mjs';
import { archiveEvidence } from '../scripts/archive-evidence.mjs';
import { validateCore } from '../scripts/package-dist.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-maintenance-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function put(root, relative, bytes = 'keep') {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
}

test('清理只删除生成目录，保留源码、证据、依赖、发行包和接入恢复日志', async t => {
  const root = await fixture(t);
  const removed = ['build/repro-verification/source-old/file', 'adapters/deveco/.gradle/state',
    'packages/OHMateDebugKit/debugkit/build/output', 'tests/fixtures/OHMateIdeFixture/.hvigor/cache',
    'packages/OHMateDebugKit/.ohmate/reports/result.json', 'packages/OHMateDebugKit/debugkit/BuildProfile.ets'];
  const kept = ['packages/core/src/main.ts', 'docs/acceptance/result.json', 'node_modules/library/index.js',
    'packages/OHMateDebugKit/oh_modules/library/index.ets', 'dist/release.zip',
    'packages/OHMateDebugKit/.ohmate/recovery.json', 'tests/fixtures/OHMateIdeFixture/entry/src/main/Index.ets'];
  for (const file of [...removed, ...kept]) await put(root, file);
  const targets = await listCleanTargets(root);
  assert.ok(targets.includes('build'));
  await cleanRepository(root, { dryRun: true });
  for (const file of removed) assert.ok(await fs.stat(path.join(root, file)));
  await cleanRepository(root);
  for (const file of removed) await assert.rejects(fs.stat(path.join(root, file)), { code: 'ENOENT' });
  for (const file of kept) assert.equal(await fs.readFile(path.join(root, file), 'utf8'), 'keep');
  await cleanRepository(root, { dependencies: true, dist: true });
  await assert.rejects(fs.stat(path.join(root, 'node_modules')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(root, 'packages/OHMateDebugKit/oh_modules')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(root, 'dist')), { code: 'ENOENT' });
  assert.deepEqual(await listCleanTargets(root), []);
});

test('清理不穿越目录符号链接，不删除外部内容', async t => {
  const root = await fixture(t), outside = await fixture(t);
  await put(outside, 'build/important');
  await fs.mkdir(path.join(root, 'packages'));
  await fs.symlink(outside, path.join(root, 'packages/OHMateDebugKit'));
  await fs.symlink(outside, path.join(root, 'build'));
  assert.deepEqual(await listCleanTargets(root), []);
  await cleanRepository(root);
  assert.equal(await fs.readFile(path.join(outside, 'build/important'), 'utf8'), 'keep');
  assert.ok((await fs.lstat(path.join(root, 'build'))).isSymbolicLink());
});

test('归档原文逐字节校验、去重，Markdown链接可打开，官方输入与独立样本保持原样', async t => {
  const root = await fixture(t);
  const bytes = Buffer.from(JSON.stringify({ text: '原始证据\n'.repeat(60000), status: 'passed' }, null, 2));
  for (const relative of ['docs/acceptance/a/result.json', 'docs/acceptance/b/result.json',
    'docs/acceptance/a/official/input.json', 'docs/acceptance/independent/samples.json'])
    await put(root, relative, bytes);
  await put(root, 'docs/acceptance/a/small.json', '{}');
  await put(root, 'docs/acceptance/a/README.md', '证据：[原文](./result.json)；代码：`./result.json`。\n');
  const report = await archiveEvidence(root);
  assert.equal(report.archivedFiles, 2);
  assert.equal(report.uniqueArchives, 1);
  assert.deepEqual(await readEvidence(root, 'docs/acceptance/a/result.json'), bytes);
  assert.deepEqual(await readEvidence(root, 'docs/acceptance/b/result.json'), bytes);
  const index = JSON.parse(await fs.readFile(path.join(root, 'docs/evidence-archives.json')));
  const entry = index.files['docs/acceptance/a/result.json'];
  assert.equal(entry.sha256, sha256(bytes));
  assert.equal(entry.bytes, bytes.length);
  const markdown = await fs.readFile(path.join(root, 'docs/acceptance/a/README.md'), 'utf8');
  assert.ok(markdown.includes(path.relative(path.join(root, 'docs/acceptance/a'), path.join(root, entry.archive))));
  assert.ok(markdown.includes('`./result.json`'));
  for (const relative of ['docs/acceptance/a/official/input.json', 'docs/acceptance/independent/samples.json'])
    assert.deepEqual(await fs.readFile(path.join(root, relative)), bytes);
  assert.equal((await verifyEvidenceArchives(root)).files, 2);
  assert.equal((await archiveEvidence(root)).archivedFiles, 0);
  await fs.writeFile(path.join(root, entry.archive), gzipSync('corrupted evidence'));
  await assert.rejects(readEvidence(root, 'docs/acceptance/a/result.json'), /EVIDENCE_HASH/);
  await assert.rejects(verifyEvidenceArchives(root), /EVIDENCE_HASH/);
});

test('归档读取拒绝路径逃逸与指向仓库外的链接', async t => {
  const root = await fixture(t), outside = await fixture(t);
  await put(outside, 'report.json', '{"status":"passed"}');
  await put(root, 'docs/evidence-archives.json', JSON.stringify({ schemaVersion: '1.0', files: {
    'docs/report.json': { archive: '../report.json.gz', sha256: '0'.repeat(64), bytes: 1 }
  } }));
  await assert.rejects(readEvidence(root, 'docs/report.json'), /EVIDENCE_PATH/);
  await assert.rejects(readEvidence(root, '../report.json'), /EVIDENCE_PATH/);
  await fs.symlink(outside, path.join(root, 'external'));
  await assert.rejects(readEvidence(root, 'external/report.json'), /EVIDENCE_PATH/);
});

test('打包要求完整清单，拒绝篡改和无关内容', async t => {
  const root = await fixture(t);
  const names = ['bridge.mjs', 'hvigor-plugin.cjs', 'LICENSE', 'restore.mjs', 'knowledge.json.gz', 'ohmate-debug-kit.har'];
  for (const name of names) await put(root, `build/node/${name}`, name);
  const manifest = { schemaVersion: '1.0', version: '0.1.0',
    kit: { available: true, name: '@ohmate/debug-kit', minimumApi: 26, byteCodeHar: true },
    files: Object.fromEntries(names.map(name => [name, sha256(name)])) };
  await put(root, 'build/node/manifest.json', JSON.stringify(manifest));
  assert.equal((await validateCore(root, '0.1.0')).version, '0.1.0');
  await put(root, 'build/node/obsolete.js');
  await assert.rejects(validateCore(root, '0.1.0'), /DIST_FILES/);
  await fs.unlink(path.join(root, 'build/node/obsolete.js'));
  await put(root, 'build/node/bridge.mjs', 'tampered');
  await assert.rejects(validateCore(root, '0.1.0'), /DIST_HASH/);
  await put(root, 'build/node/bridge.mjs', 'bridge.mjs');
  delete manifest.files['ohmate-debug-kit.har'];
  await put(root, 'build/node/manifest.json', JSON.stringify(manifest));
  await assert.rejects(validateCore(root, '0.1.0'), /DIST_MANIFEST/);
});

test('打包与归档拒绝向外部目录链接写入', async t => {
  const root = await fixture(t), outside = await fixture(t);
  await fs.symlink(outside, path.join(root, 'build'));
  await assert.rejects(validateCore(root, '0.1.0'), /DIST_PATH/);
  await put(root, 'docs/acceptance/result.json', JSON.stringify({ text: 'original'.repeat(60000) }));
  await fs.symlink(outside, path.join(root, 'docs/evidence'));
  await assert.rejects(archiveEvidence(root), /EVIDENCE_PATH/);
  assert.deepEqual(await fs.readdir(outside), []);
});

test('HAR构建临时副本在成功和官方CLI失败时均回收，失败不覆盖有效HAR', async t => {
  const root = await fixture(t);
  await put(root, 'packages/OHMateDebugKit/hvigorfile.ts', 'fixture-v1');
  await put(root, 'build/node/hvigor-plugin.cjs', 'fixture-plugin');
  await put(root, 'tools/devecocli', `#!/usr/bin/env node
import fs from 'node:fs';
if (process.argv.includes('--version')) console.log('fixture-cli');
else if (process.env.FIXTURE_CLI_FAIL) process.exit(2);
else {
  fs.mkdirSync('debugkit/build/default/outputs/default', { recursive: true });
  fs.writeFileSync('debugkit/build/default/outputs/default/debugkit.har', 'verified-har');
}
`);
  await fs.chmod(path.join(root, 'tools/devecocli'), 0o755);
  const module = pathToFileURL(path.resolve(import.meta.dirname, '../scripts/build-kit.mjs')).href;
  const code = `import { ensureKit } from ${JSON.stringify(module)}; ensureKit(process.env.FIXTURE_ROOT);`;
  const env = { ...process.env, FIXTURE_ROOT: root, PATH: `${path.join(root, 'tools')}${path.delimiter}${process.env.PATH}` };
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, stdio: 'pipe' });
  assert.equal(await fs.readFile(path.join(root, 'build/kit-distribution.har'), 'utf8'), 'verified-har');
  assert.ok(!(await fs.readdir(path.join(root, 'build'))).some(name => name.startsWith('kit-compile-')));
  await put(root, 'packages/OHMateDebugKit/hvigorfile.ts', 'fixture-v2');
  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e', code],
    { env: { ...env, FIXTURE_CLI_FAIL: '1' }, stdio: 'pipe' }));
  assert.ok(!(await fs.readdir(path.join(root, 'build'))).some(name => name.startsWith('kit-compile-')));
  assert.equal(await fs.readFile(path.join(root, 'build/kit-distribution.har'), 'utf8'), 'verified-har');
});
