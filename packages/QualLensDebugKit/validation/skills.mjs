import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_CATALOG } from '../../core/src/index.ts';
import manifest from '../../core/resources/skill-packs/manifest.json' with { type: 'json' };

test('runtime skill catalog matches the packaged skill manifest', () => {
  assert.deepEqual(SKILL_CATALOG.map(skill => skill.id).sort(), Object.keys(manifest.skills).sort());
  for (const skill of SKILL_CATALOG) {
    assert.deepEqual(skill.files, manifest.skills[skill.id], `${skill.id} file list drift`);
    assert.ok(skill.triggers.length > 0 && skill.triggers.length <= 24, `${skill.id} triggers`);
    assert.ok(skill.description.length > 0 && skill.description.length <= 300, `${skill.id} description`);
    assert.ok(manifest.files[`${skill.id}/${skill.entry}`], `${skill.id} entry hash missing`);
  }
});
