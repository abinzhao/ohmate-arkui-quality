import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILL_CATALOG } from '../../core/src/index.ts';
import { defaultSkillState, planKnowledge, routeSkills } from '../../agent-runtime/src/index.ts';
import dataset from './ai-cases.json' with { type: 'json' };
import { matchContext } from '../../agent-runtime/src/memory/relevance.ts';

const ids = new Set(SKILL_CATALOG.map(skill => skill.id));
test('明确的错误码、API 区间和否定语境约束自动选择', () => {
  const score = (prompt, rule) => matchContext({prompt, files:['example.ets']}, rule, ['example.ets'], true).score;
  assert.equal(score('错误码 2300006 的网络失败', 'Error code: 2300007 网络失败'), 0);
  for (const rule of ['API 20–26', 'API20至26', 'API 20+', 'API20-API26']) {
    assert.ok(score('API26 折叠屏', rule) > 0, rule);
    assert.equal(score('API19 折叠屏', rule), 0, rule);
  }
  for (const prompt of ['不要分析 JSCRASH，只讲按钮配色', '解释 /skill:hmos-jscrash-analysis 的写法',
    'Do not analyze JSCRASH; discuss color', '示例：“/skill:hmos-jscrash-analysis”']) {
    assert.ok(!routeSkills(prompt, defaultSkillState()).some(s => s.id === 'hmos-jscrash-analysis'), prompt);
  }
  assert.equal(routeSkills('/skill:hmos-jscrash-analysis', defaultSkillState())[0]?.id, 'hmos-jscrash-analysis');
  for (const stop of ['. ', '? ', '？']) {
    const selected = routeSkills('Do not analyze JSCRASH' + stop + 'Diagnose APPFREEZE.', defaultSkillState());
    assert.equal(selected[0]?.id, 'hmos-appfreeze-analysis');
    assert.ok(!selected.some(s => s.id === 'hmos-jscrash-analysis'));
  }
});
const checkSkills = (selected, item) => {
  assert.deepEqual(item.expectSkills.length && item.match === 'first' ? selected.slice(0,item.expectSkills.length) : selected,
    item.expectSkills, item.id);
  for (const id of item.forbidden ?? []) assert.ok(!selected.includes(id), item.id + ': forbidden ' + id);
};
test('AI routing and retrieval cases match the expected decisions', () => {
  assert.equal(dataset.schemaVersion, 'quallens.ai-eval/1.0');
  for (const item of dataset.cases) {
    for (const id of item.expectSkills) assert.ok(ids.has(id), `${item.id}: unknown skill ${id}`);
    const selected = routeSkills(item.prompt, {
      ...defaultSkillState(), mode: item.mode ?? 'auto',
      enabled: item.enabled ?? [], disabled: item.disabled ?? []
    }).map(skill => skill.id);
    checkSkills(selected, item);
    assert.equal(Boolean(planKnowledge(item.prompt)), item.expectKnowledge, `${item.id}: knowledge gate`);
  }
});
test('每条无路由负例都会拒绝多选一个技能的变异', () => {
  const negatives = dataset.cases.filter(c => !c.expectSkills.length);
  assert.ok(negatives.length >= 6);
  for (const item of negatives) assert.throws(() => checkSkills(['arkts-grammar-standards'],item), {name:'AssertionError'});
});
test('记忆匹配区分 API 版本、系统与错误码，并优先显式文件', () => {
  for (const [query, match, miss] of [['API 20','兼容 API20','兼容 API26'],['HarmonyOS 6.0','HarmonyOS 6.0','OpenHarmony 6.0'],
    ['2300006','错误码 2300006','错误码 2300007']]) {
    assert.ok(matchContext({prompt:query},match).score > 0);
    assert.equal(matchContext({prompt:query},miss).score,0);
    assert.ok(matchContext({prompt:query,files:['entry/A.ets']},miss,['entry/A.ets']).score > 0);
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
