import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_CATALOG } from '../../core/src/index.ts';
import { defaultSkillState, planKnowledge, routeSkills } from '../../agent-runtime/src/index.ts';
import dataset from './ai-cases.json' with { type: 'json' };

const ids = new Set(SKILL_CATALOG.map(skill => skill.id));
test('AI routing and retrieval cases match the expected decisions', () => {
  assert.equal(dataset.schemaVersion, 'quallens.ai-eval/1.0');
  for (const item of dataset.cases) {
    for (const id of item.expectSkills) assert.ok(ids.has(id), `${item.id}: unknown skill ${id}`);
    const selected = routeSkills(item.prompt, {
      ...defaultSkillState(), mode: item.mode ?? 'auto',
      enabled: item.enabled ?? [], disabled: item.disabled ?? []
    }).map(skill => skill.id);
    assert.deepEqual(selected.slice(0, item.expectSkills.length), item.expectSkills, item.id);
    assert.equal(Boolean(planKnowledge(item.prompt)), item.expectKnowledge, `${item.id}: knowledge gate`);
  }
});
test('AI evaluation cases are unique and bounded', () => {
  assert.ok(dataset.cases.length >= 10 && dataset.cases.length <= 200);
  assert.equal(new Set(dataset.cases.map(item => item.id)).size, dataset.cases.length);
  for (const item of dataset.cases) {
    assert.ok(item.prompt.length > 0 && item.prompt.length <= 2000, item.id);
    assert.ok(Array.isArray(item.expectSkills) && item.expectSkills.length <= 2, item.id);
  }
});
