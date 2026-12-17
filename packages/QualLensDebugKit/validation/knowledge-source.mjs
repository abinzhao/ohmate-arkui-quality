import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { decodeIndexedKnowledge } from '../../core/src/knowledge-pack.ts';

const { buildKnowledge } = await import(pathToFileURL(path.resolve('scripts/build-knowledge.mjs')).href);
test('knowledge builds from repository sources without a sibling workspace', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-knowledge-source-'));
  try {
    // This is only a source corpus plus pure TypeScript, never a HarmonyOS project.
    for (const relative of ['packages/core/resources', 'packages/core/src', 'packages/contracts/src'])
      await fs.cp(path.resolve(relative), path.join(temp, relative), { recursive: true });
    await buildKnowledge(temp, temp);
    const data = decodeIndexedKnowledge(await fs.readFile(path.join(temp, 'knowledge.json.gz')));
    assert.ok(data, '发行构建必须生成索引包');
    const catalog = JSON.parse(await fs.readFile(path.join(temp, 'packages/core/resources/skills/catalog.json'), 'utf8'));
    assert.equal(data.inventory.skills.length, catalog.skills.length,
      'the runtime corpus must cover exactly the fused skills');
    assert.ok(data.sources.length >= 500, 'official snapshots and skill text must both be present');
    assert.equal(data.issues.encoding, 'brotli-groups-v1');
    assert.ok(data.issues.groups.length > 1 && data.issues.codes['14800014']?.length > 0,
      'the built corpus must ship compressed issue groups and routes for actual error codes');
    for (const source of data.sources) {
      const text = source.text ?? gunzipSync(Buffer.from(source.body, 'base64')).toString('utf8');
      assert.equal(createHash('sha256').update(text).digest('hex'), source.hash);
      assert.ok(source.body || source.text, `${source.paths[0]}: text must ship compressed`);
    }
    const bytes = await fs.readFile('build/node/knowledge.json.gz');
    const original = decodeIndexedKnowledge(bytes) ?? JSON.parse(gunzipSync(bytes));
    assert.deepEqual(data.sources.map(({ hash, paths }) => ({ hash, paths })),
      original.sources.map(({ hash, paths }) => ({ hash, paths })), 'source identity and coverage must survive relocation');
    const snapshot = path.join(temp, 'packages/core/resources/knowledge/skills.json.gz');
    await fs.appendFile(snapshot, 'corrupt');
    await assert.rejects(buildKnowledge(temp, temp), /KNOWLEDGE_SOURCE_HASH/);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
