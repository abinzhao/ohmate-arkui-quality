import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex } from '../../core/src/index.ts';
import { buildBuiltinSkills } from '../../agent-integrations/src/skills.mjs';

const projectRoot = path.resolve('packages/OHMateDebugKit');
const descriptor = (source = 'builtin:ohmate', body = '# Quality\nRead registered evidence.') => ({
  id: 'quality-scan', version: '0.1.0', name: 'quality-scan', description: '检查指定源码的质量风险',
  source, entry: 'quality-scan/SKILL.md', contentHash: contentHash(body), references: [
    { path: 'quality-scan/references/evidence.md', contentHash: contentHash('Keep the input identity.') }
  ], requiredTools: ['quality.scan'], compatibility: { runtime: '0.1.0' }
});
const files = { 'quality-scan/SKILL.md': '# Quality\nRead registered evidence.',
  'quality-scan/references/evidence.md': 'Keep the input identity.' };
function library(source = 'builtin:ohmate', read = async name => files[name]) {
  assert.equal(typeof runtime.SkillLibrary, 'function', 'Runtime must provide progressive Skill loading');
  const skills = new runtime.SkillLibrary();
  skills.add({ scope: 'builtin', descriptors: [descriptor(source)], read });
  return skills;
}
test('Skill discovery is metadata-only; body and references load explicitly with content identities', async () => {
  const reads = [], skills = library('builtin:ohmate', async name => { reads.push(name); return files[name]; });
  const catalog = skills.catalog();
  assert.equal(catalog.length, 1); assert.deepEqual(reads, []);
  const selected = skills.select(['quality-scan']);
  assert.equal(selected.length, 1); assert.deepEqual(reads, []);
  const body = await skills.read(selected[0].key);
  assert.equal(body.text, files['quality-scan/SKILL.md']);
  assert.deepEqual(reads, ['quality-scan/SKILL.md']);
  assert.equal((await skills.read(selected[0].key, 'quality-scan/references/evidence.md')).text, 'Keep the input identity.');
  await assert.rejects(skills.read(selected[0].key, '../secret'), /SKILL_REFERENCE/);
});
test('Skill conflicts require source-qualified selection; disabled sources never enter the catalog', () => {
  const skills = library();
  skills.add({ scope: 'project', enabled: false, descriptors: [descriptor('project:off')], read: async () => '' });
  assert.equal(skills.catalog().length, 1);
  skills.add({ scope: 'project', enabled: true, descriptors: [descriptor('project:custom')], read: async () => '' });
  assert.throws(() => skills.select(['quality-scan']), /SKILL_AMBIGUOUS/);
  assert.equal(skills.select([skills.catalog()[0].key])[0].source, 'builtin:ohmate');
  assert.equal(skills.suggest('quality-scan')[0].source, 'builtin:ohmate');
  assert.throws(() => skills.add({ scope: 'user', enabled: true, descriptors: [descriptor()], read: async () => '' }), /SKILL_DUPLICATE/);
});
test('Skill readers reject changed content, unknown runtime versions, traversal and oversized bodies', async () => {
  await assert.rejects(library('builtin:ohmate', async () => 'changed').read(library().catalog()[0].key), /SKILL_STALE/);
  const skills = library();
  for (const patch of [{ entry: '../SKILL.md' }, { compatibility: { runtime: '999.0.0' } }]) {
    assert.throws(() => skills.add({ scope: 'project', enabled: true,
      descriptors: [{ ...descriptor('project:invalid'), ...patch }], read: async () => '' }), /SKILL_(PATH|VERSION)/);
  }
  await assert.rejects(library('builtin:ohmate', async () => 'x'.repeat(32769)).read(skills.catalog()[0].key), /SKILL_SIZE/);
});
test('file-backed Skill sources never follow links or read outside the registered directory', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-skill-reader-'));
  try {
    await fs.mkdir(path.join(temp, 'quality-scan'));
    await fs.writeFile(path.join(temp, 'quality-scan/SKILL.md'), files['quality-scan/SKILL.md']);
    const skills = library('builtin:ohmate', runtime.skillFileReader(temp));
    assert.ok((await skills.read(skills.catalog()[0].key)).text);
    await fs.rename(path.join(temp, 'quality-scan'), path.join(temp, 'original'));
    await fs.symlink(path.join(temp, 'original'), path.join(temp, 'quality-scan'));
    await assert.rejects(skills.read(skills.catalog()[0].key), /SYMLINK/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('explicit Skills enter only their accepted Turn, use the registered reader and bind the report identity', async () => {
  const skills = library(), key = skills.catalog()[0].key;
  const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [] });
  const run = async selectedSkills => {
    let count = 0;
    return runtime.runAgent({ projectRoot, prompt: '检查质量', selectedSkills }, { knowledge, skills,
      model: { async complete(messages) {
        if (!count++) {
          assert.match(messages[0].content, /Skill目录/);
          if (selectedSkills.length) assert.match(messages.at(-1).content, /Read registered evidence/);
          else assert.doesNotMatch(messages.at(-1).content, /Read registered evidence/);
          return { type: 'tool', text: '', tool: 'skills.read',
            arguments: { key, path: 'quality-scan/references/evidence.md' }, citations: [] };
        }
        return { type: 'final', text: '已读原文', tool: '', arguments: {},
          citations: [/工具观察 (\S+)/.exec(messages.at(-1).content)[1]] };
      } }
    });
  };
  const chosen = await run([key]), plain = await run([]);
  assert.equal(chosen.status, 'completed');
  assert.equal(plain.status, 'incomplete', 'unselected references must not load');
  assert.notEqual(chosen.inputHash, plain.inputHash);
  assert.equal(chosen.data.skills.selected[0].contentHash, descriptor().contentHash);
});
test('all seven authored workflows pack offline with valid frontmatter and readable, hashed references', async () => {
  const bundle = await buildBuiltinSkills('packages/agent-integrations/resources/skills', '0.1.0');
  assert.equal(bundle.skills.length, 7);
  const skills = new runtime.SkillLibrary();
  skills.add({ scope: 'builtin', descriptors: bundle.skills, read: async name => bundle.files[name] });
  for (const entry of skills.catalog()) {
    const body = await skills.read(entry.key);
    assert.match(body.text, new RegExp(`name: ${entry.id}`));
    for (const reference of entry.references) {
      assert.match(body.text, /references\/evidence.md/);
      assert.ok((await skills.read(entry.key, reference.path)).text.length);
    }
  }
});
