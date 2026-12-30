import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SKILL_CATALOG, SKILL_SOURCE_REVISION, qualityRuleSources, testGuidanceSources } from '../../core/src/index.ts';
import { defaultSkillState, routeSkills } from '../../agent-runtime/src/index.ts';

const directory = path.resolve('packages/core/resources/skills');
const selection = JSON.parse(await fs.readFile(path.join(directory, 'selection.json'), 'utf8'));
const capabilities = new Set(['scan', 'crash', 'deep', 'govern', 'design', 'appgallery', 'docs', 'agent']);

test('每个已知断链都有绑定来源的可离线复查替代或退役原因', async () => {
  const review = selection.linkReview;
  assert.equal(review.revision, SKILL_SOURCE_REVISION);
  assert.deepEqual(Object.keys(review.dispositions).sort(), [...selection.knownDanglingLinks].sort());
  for (const row of Object.values(review.dispositions)) {
    assert.ok(row.reason.trim());
    if (row.replacement) assert.ok(SKILL_CATALOG.some(s => s.files.some(f => s.id+'/'+f === row.replacement)));
    else assert.equal(row.status, 'retired');
  }
});

test('runtime catalog is generated from the in-repo selection', () => {
  assert.deepEqual(SKILL_CATALOG.map(skill => skill.id).sort(), selection.skills.map(skill => skill.id).sort());
  assert.match(SKILL_SOURCE_REVISION, /^[a-f0-9]{64}$/);
  for (const skill of SKILL_CATALOG) {
    assert.equal(skill.entry, 'SKILL.md', skill.id);
    assert.ok(skill.files.includes('SKILL.md'), skill.id);
    assert.ok(skill.triggers.length > 0 && skill.triggers.length <= 24, skill.id);
    assert.ok(skill.description.length > 20 && skill.description.length <= 320, skill.id);
    assert.ok(capabilities.has(skill.capability), skill.id);
    assert.ok(['A', 'B', 'C'].includes(skill.tier), skill.id);
  }
});

test('every fused skill file exists in the repository and every rule source resolves', async () => {
  for (const skill of SKILL_CATALOG) for (const file of skill.files)
    await fs.access(path.join(directory, skill.id, file));
  const sources = qualityRuleSources();
  assert.ok(Object.keys(sources).length >= 62);
  for (const [ruleId, source] of Object.entries(sources)) {
    const skill = SKILL_CATALOG.find(item => item.id === source.skill);
    assert.ok(skill, `${ruleId} 引用的技能 ${source.skill} 未融合`);
    assert.ok(skill.files.includes(source.path), `${ruleId} 的依据 ${source.path} 未随技能融合`);
  }
});

test('routing reaches the newly fused governance and diagnosis skills', () => {
  const state = defaultSkillState();
  const mvvm = routeSkills('把这个项目的状态管理改成 MVVM 架构', state).map(skill => skill.id);
  assert.ok(mvvm.includes('hmos-arkui-mvvm-pattern'), JSON.stringify(mvvm));
  const device = routeSkills('折叠屏展开后避让区没有适配', state).map(skill => skill.id);
  assert.ok(device.some(id => id.startsWith('hmos-multidevice-')), JSON.stringify(device));
  const deprecated = routeSkills('清理废弃接口并升级 API 版本', state).map(skill => skill.id);
  assert.ok(deprecated.includes('hmos-arkts-deprecated-interface-checker'), JSON.stringify(deprecated));
  const config = routeSkills('module.json5 的权限声明怎么写', state).map(skill => skill.id);
  assert.ok(config.includes('harmonyos-app-config'), JSON.stringify(config));
});

test('test guidance sources resolve to fused skills and files', () => {
  const guidance = testGuidanceSources();
  assert.ok(Object.keys(guidance).length >= 4);
  for (const [id, source] of Object.entries(guidance)) {
    const skill = SKILL_CATALOG.find(item => item.id === source.skill);
    assert.ok(skill, `${id} 引用的技能 ${source.skill} 未融合`);
    assert.ok(skill.files.includes(source.path), `${id} 的文件 ${source.path} 未随技能融合`);
    assert.match(source.hash, /^[a-f0-9]{64}$/, id);
  }
});
