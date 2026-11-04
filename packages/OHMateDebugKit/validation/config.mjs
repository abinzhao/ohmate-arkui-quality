import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

const local = { id: 'local-1', name: '本地', endpoint: 'http://127.0.0.1:11434/v1', model: 'local' };
test('legacy TRAE selection migrates to no model, retaining all other models and text', () => {
  assert.equal(typeof runtime.migrateLegacyOptions, 'function');
  const legacy = { activeModelId: 'trae-cli', traeEnabled: true, traePath: '/old/cli',
    models: [local], memory: '工程约定\n原样保留', rules: '规则', futureOption: 'preserved in XML' };
  const copy = structuredClone(legacy), migrated = runtime.migrateLegacyOptions(legacy);
  assert.deepEqual(legacy, copy);
  assert.equal(migrated.activeModelId, '');
  assert.equal(migrated.models.length, 1);
  assert.equal(migrated.memory.text, legacy.memory);
  assert.equal(migrated.rules.entries[0].text, legacy.rules);
  assert.equal(migrated.memory.enabled, false);
  assert.equal(migrated.models[0].provider.type, 'local');
  assert.equal(JSON.stringify(migrated).includes('/old/cli'), false);
});
test('default global rules are available to the settings UI', async () => {
  const result = await runtime.configurationRequest(os.tmpdir(), { operation: 'rules.default' });
  assert.equal(result.name, 'harmonyos-default.md');
  assert.ok(result.text.includes('ArkTS'));
  await assert.rejects(runtime.configurationRequest(os.tmpdir(), { operation: 'rules.default', extra: true }), /RUNTIME_ARGUMENT/);
});
test('empty and missing active models are not silently replaced', () => {
  assert.equal(typeof runtime.migrateLegacyOptions, 'function');
  assert.equal(runtime.migrateLegacyOptions({}).activeModelId, '');
  assert.equal(runtime.migrateLegacyOptions({ models: [local], activeModelId: 'gone' }).activeModelId, '');
  assert.equal(runtime.migrateLegacyOptions({ models: [local], activeModelId: '' }).activeModelId, '');
  assert.equal(runtime.migrateLegacyOptions({ endpoint: local.endpoint, model: local.model }).activeModelId, 'legacy');
});
test('ConfigStore writes atomically, detects concurrent revisions and rejects symlinks', async () => {
  assert.equal(typeof runtime.ConfigStore, 'function');
  // This is only filesystem fault injection, not another HarmonyOS project.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-config-'));
  try {
    const store = new runtime.ConfigStore(root);
    const initial = await store.read();
    assert.equal(initial.revision, 0);
    const config = runtime.migrateLegacyOptions({ models: [local], activeModelId: 'local-1' });
    const first = await store.update(0, config);
    assert.equal(first.revision, 1);
    await assert.rejects(store.update(0, config), /CONFIG_CONFLICT/);
    assert.deepEqual(await store.read(), first);
    const responses = await Promise.allSettled([store.update(1, config), store.update(1, config)]);
    assert.equal(responses.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal((await store.read()).revision, 2);
    const file = path.join(root, '.ohmate/agent/config.json');
    const original = await fs.readFile(file, 'utf8');
    await fs.rename(file, file + '.original');
    await fs.symlink(file + '.original', file);
    await assert.rejects(store.read(), /SYMLINK/);
    await assert.rejects(store.update(2, config), /SYMLINK/);
    assert.equal(await fs.readFile(file + '.original', 'utf8'), original);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('failed validation preserves saved bytes, and invalid disk data is never defaulted', async () => {
  assert.equal(typeof runtime.ConfigStore, 'function');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-config-'));
  try {
    const store = new runtime.ConfigStore(root), defaults = await store.read();
    await store.update(0, defaults);
    const file = path.join(root, '.ohmate/agent/config.json'), previous = await fs.readFile(file, 'utf8');
    await assert.rejects(store.update(1, { ...defaults, activeModelId: 'missing' }), /CONFIG/);
    await assert.rejects(store.update(1, { ...defaults, memory: { enabled: true, text: '大'.repeat(16384) } }), /CONFIG/);
    assert.equal(await fs.readFile(file, 'utf8'), previous);
    await fs.writeFile(file, '{"schemaVersion":');
    await assert.rejects(store.read(), /CONFIG_CORRUPT/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

const legacyXml = `<?xml version="1.0" encoding="UTF-8"?>
<project version="4"><component name="OhmatePreferences">
  <option name="activeModelId" value="trae-cli"/>
  <option name="models"><list><ModelOptions>
    <option name="id" value="local-1"/><option name="name" value="本地"/>
    <option name="endpoint" value="http://127.0.0.1:11434/v1"/><option name="model" value="local"/>
  </ModelOptions></list></option>
  <option name="memory" value="工程约定&#10;A &amp; B &lt; C"/>
  <option name="memoryEnabled" value="true"/><option name="rules" value="规则"/>
  <option name="futureOption" value="keep &quot;exact&quot;"/><!-- preserve comment -->
</component><component name="Other"><option name="nodePath" value="/not-selected"/></component></project>`;
test('disk XML migrates exactly once without rewriting unknown fields or another component', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-config-'));
  try {
    await fs.mkdir(path.join(root, '.idea'));
    const xml = path.join(root, '.idea/ohmate.xml');
    await fs.writeFile(xml, legacyXml);
    const store = new runtime.ConfigStore(root), config = await store.read();
    assert.equal(config.revision, 1);
    assert.equal(config.memory.text, '工程约定\nA & B < C');
    assert.equal(config.memory.enabled, true);
    assert.equal(config.activeModelId, '');
    assert.equal(config.models[0].id, local.id);
    assert.equal(config.tools.nodePath, '');
    assert.deepEqual(config.migration, { source: 'idea/ohmate.xml', contentHash: contentHash(legacyXml) });
    assert.equal(await fs.readFile(xml, 'utf8'), legacyXml);
    const changed = await store.update(1, { ...config, memory: { text: 'new', enabled: false } });
    await fs.writeFile(xml, legacyXml.replace('trae-cli', 'local-1'));
    assert.deepEqual(await new runtime.ConfigStore(root).read(), changed);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('invalid/ambiguous legacy XML blocks migration and retains source bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-config-'));
  try {
    await fs.mkdir(path.join(root, '.idea'));
    const xml = path.join(root, '.idea/ohmate.xml');
    for (const invalid of [legacyXml.slice(0, -10), '<!DOCTYPE project [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + legacyXml,
      legacyXml.replace('value="true"', 'value="maybe"'),
      legacyXml.replace('</component><component', '<option name="memory" value="duplicate"/></component><component')]) {
      await fs.writeFile(xml, invalid);
      await assert.rejects(new runtime.ConfigStore(root).read(), /CONFIG_XML/);
      assert.equal(await fs.readFile(xml, 'utf8'), invalid);
      await assert.rejects(fs.stat(path.join(root, '.ohmate/agent/config.json')), { code: 'ENOENT' });
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('migration failure on held lock leaves XML and existing config untouched', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-config-'));
  try {
    await fs.mkdir(path.join(root, '.idea')); await fs.writeFile(path.join(root, '.idea/ohmate.xml'), legacyXml);
    await fs.mkdir(path.join(root, '.ohmate/agent'), { recursive: true });
    await fs.writeFile(path.join(root, '.ohmate/agent/config.lock'), 'held');
    await assert.rejects(new runtime.ConfigStore(root).read(), /CONFIG_BUSY/);
    assert.equal(await fs.readFile(path.join(root, '.idea/ohmate.xml'), 'utf8'), legacyXml);
    await fs.unlink(path.join(root, '.ohmate/agent/config.lock'));
    assert.equal((await new runtime.ConfigStore(root).read()).revision, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
