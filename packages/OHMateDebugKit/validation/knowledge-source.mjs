import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const { buildKnowledge } = await import(pathToFileURL(path.resolve('scripts/build-knowledge.mjs')).href);
test('knowledge builds from repository sources without a sibling workspace or environment override', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-knowledge-source-'));
  const previous = process.env.OHMATE_SKILLS_ROOT;
  try {
    // This is only a source corpus plus pure TypeScript, never a HarmonyOS project.
    for (const relative of ['packages/core/resources', 'packages/core/src', 'packages/contracts/src'])
      await fs.cp(path.resolve(relative), path.join(temp, relative), { recursive: true });
    process.env.OHMATE_SKILLS_ROOT = path.join(temp, 'nonexistent-external-skills');
    await buildKnowledge(temp, temp);
    const data = JSON.parse(gunzipSync(await fs.readFile(path.join(temp, 'knowledge.json.gz'))));
    assert.equal(data.inventory.skills.length, 200);
    assert.ok(data.sources.length > 5000);
    for (const source of data.sources)
      assert.equal(createHash('sha256').update(source.text).digest('hex'), source.hash);
    const original = JSON.parse(gunzipSync(await fs.readFile('build/node/knowledge.json.gz')));
    assert.deepEqual(data.sources.map(({ hash, paths }) => ({ hash, paths })),
      original.sources.map(({ hash, paths }) => ({ hash, paths })), 'source identity and coverage must survive relocation');
    const snapshot = path.join(temp, 'packages/core/resources/knowledge/skills.json.gz');
    await fs.appendFile(snapshot, 'corrupt');
    await assert.rejects(buildKnowledge(temp, temp), /KNOWLEDGE_SOURCE_HASH/);
  } finally {
    if (previous === undefined) delete process.env.OHMATE_SKILLS_ROOT;
    else process.env.OHMATE_SKILLS_ROOT = previous;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
