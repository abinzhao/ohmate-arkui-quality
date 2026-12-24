import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildMarketIndex, validateMarketIndex, DSH_PLUGIN_NAME } from '../../../scripts/dsh-market-index.mjs';
import { cliMetadata } from '../../../scripts/package-dist.mjs';
import { applyStableDshIndex, marketplaceVersionState, verifiedNpmIntegrity } from '../../../scripts/publish-channel-state.mjs';

const test = nodeTest;
// The validation runner bundles this entry into a temporary directory and runs
// it with the repository root as the working directory.
const root = process.cwd();
const meta = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const dsh = JSON.parse(fs.readFileSync(path.join(root, 'packages/dsh-plugin/package.json'), 'utf8'));

test('DSH market index advertises the current npm package and DSH engine range', () => {
  const index = validateMarketIndex(buildMarketIndex({ version: meta.version, packageJson: dsh, root }));
  assert.equal(index.format, 1);
  assert.equal(index.title.en, 'QualLens');
  assert.equal(index.title.zh, 'QualLens 质镜');
  const plugin = index.plugins[0];
  assert.equal(plugin.name, DSH_PLUGIN_NAME);
  assert.equal(plugin.versions[0].version, meta.version);
  assert.equal(plugin.versions[0].source.type, 'npm');
  assert.equal(plugin.versions[0].engines.dsh, '>=0.2.2-rc.1');
  const sdkPeers = Object.entries(dsh.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'));
  assert.ok(sdkPeers.length > 0);
  for (const [name, range] of sdkPeers) assert.equal(range, '>=0.2.2-rc.1', name);
  assert.ok(plugin.metadata.keywords.includes('dsh-plugin'));
  assert.deepEqual(plugin.metadata.labels, ['harmonyos']);
  assert.equal(index.metadata.categories.quality.title.en, 'Code quality');
  assert.equal(index.metadata.labels.harmonyos.title.zh, '鸿蒙');
  assert.match(plugin.repository.url, /^https:\/\//u);
  assert.equal(plugin.repository.directory, 'packages/dsh-plugin');
});

test('DSH market index rejects a plugin without a DSH engine range', () => {
  const broken = { ...dsh, engines: { node: '>=22' } };
  assert.throws(() => buildMarketIndex({ version: meta.version, packageJson: broken, root }), /DSH_INDEX_ENGINE/u);
});

test('DSH market index validation rejects a non-npm source', () => {
  const index = buildMarketIndex({ version: meta.version, packageJson: dsh, root });
  index.plugins[0].versions[0].source = { type: 'git' };
  assert.throws(() => validateMarketIndex(index), /DSH_INDEX_SOURCE/u);
});

test('CLI npm metadata is public and keeps the quallens bin entry', () => {
  const metadata = JSON.parse(cliMetadata('9.9.9'));
  assert.equal(metadata.name, '@quallens/cli');
  assert.equal(metadata.version, '9.9.9');
  assert.equal(metadata.private, undefined);
  assert.equal(metadata.publishConfig.access, 'public');
  assert.equal(metadata.bin.quallens, 'runtime/quallens.mjs');
  assert.ok(metadata.files.includes('runtime/'));
  assert.ok(metadata.keywords.includes('harmonyos'));
});

test('DSH source package keeps the discovery metadata used by npm and the market index', () => {
  assert.equal(dsh.name, DSH_PLUGIN_NAME);
  assert.equal(dsh.version, meta.version);
  assert.equal(typeof dsh.engines.dsh, 'string');
  assert.ok(dsh.keywords.includes('dsh-plugin'));
  assert.equal(dsh.dsh.bundle.patch, './cordis.patch.yml');
});

test('DSH 稳定索引只在公开 npm 版本及完整性一致后写入；候选只保留随包索引', async () => {
  const name = DSH_PLUGIN_NAME, version = '9.9.9', integrity = 'sha512-fixture';
  const calls = [];
  const frozen = Buffer.from('候选已校验的索引字节');
  const apply = (metadata, changes = {}) => applyStableDshIndex({ name, version, integrity, frozen, update: true,
    readPublic: async (id, requested) => { calls.push([id, requested]); return metadata; },
    write: async bytes => { calls.push(bytes); }, ...changes });
  assert.equal((await apply(null)).status, 'pending-public');
  assert.equal((await apply({ name, version: '9.9.8' })).status, 'pending-public');
  await assert.rejects(apply({ name, version, dist: { integrity: 'sha512-different' } }), /PUBLISH_NPM_INTEGRITY/);
  assert.deepEqual(calls, [[name, version], [name, version], [name, version]]);
  calls.length = 0;
  assert.equal((await apply(null, { version: '9.9.9-rc.1' })).status, 'candidate-only');
  assert.equal((await apply(null, { update: false })).status, 'candidate-only');
  assert.deepEqual(calls, []);
  assert.equal((await apply({ name, version, dist: { integrity } })).status, 'written');
  assert.deepEqual(calls, [[name, version], frozen]);
});

test('已存在的 npm 版本仍需校验完整性', () => {
  assert.equal(verifiedNpmIntegrity('@quallens/cli', 'sha512-fixture', 'sha512-fixture'), 'sha512-fixture');
  assert.throws(() => verifiedNpmIntegrity('@quallens/cli', null, 'sha512-fixture'), /PUBLISH_NPM_INTEGRITY/);
  assert.throws(() => verifiedNpmIntegrity('@quallens/cli', 'sha512-other', 'sha512-fixture'), /PUBLISH_NPM_INTEGRITY/);
});

test('IDE 市场可见状态以公开列表为准，后台已有记录只防止重复提交', async () => {
  const version = '9.9.9';
  let authReads = 0;
  const check = xml => marketplaceVersionState({ version, readPublic: async () => xml,
    readSubmitted: async () => { authReads++; return [{ version }]; } });
  assert.equal(await check('<version>9.9.9</version>'), 'public');
  assert.equal(authReads, 0);
  assert.equal(await check('<version>9x9x9</version><version>9.9.90</version>'), 'submitted');
  assert.equal(authReads, 1);
  assert.equal(await marketplaceVersionState({ version, readPublic: async () => null,
    readSubmitted: async () => [{ version: '9.9.8' }] }), 'missing');
});
