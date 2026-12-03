import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildMarketIndex, validateMarketIndex, DSH_PLUGIN_NAME } from '../../../scripts/dsh-market-index.mjs';
import { cliMetadata } from '../../../scripts/package-dist.mjs';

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
  assert.equal(plugin.versions[0].engines.dsh, dsh.engines.dsh);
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
