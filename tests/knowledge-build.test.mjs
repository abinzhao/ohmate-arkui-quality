import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { buildKnowledge } from '../scripts/build-knowledge.mjs';

test('SUB_SKILL指导不冒充API原文，核对过的官方预览和实时检查资料进入包', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-knowledge-'));
  try {
    await buildKnowledge(root, out);
    const corpus = JSON.parse(gunzipSync(await fs.readFile(path.join(out, 'knowledge.json.gz'))));
    const guidance = corpus.sources.filter(s => s.paths.some(p => p.endsWith('/SUB_SKILL.md')));
    assert.ok(guidance.length > 0);
    assert.ok(guidance.every(s => s.kind === 'skill-guidance'));
    for (const slug of ['ide-realtime-check', 'ide-previewer-previewchecker', 'ide-previewer-arkts-js', 'ide-previewer-mock']) {
      const source = corpus.sources.find(s => s.paths.includes(`official/deveco/${slug}.md`));
      assert.ok(source, slug);
      const text = gunzipSync(Buffer.from(source.body, 'base64')).toString('utf8');
      assert.equal(source.kind, 'official-reference');
      assert.equal(createHash('sha256').update(text).digest('hex'), source.hash);
      assert.match(source.url, /^https:\/\/developer\.huawei\.com\//);
    }
  } finally { await fs.rm(out, { recursive: true, force: true }); }
});
