import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPolicy, transformKitModule } from '../packages/core/src/build-policy.js';

test('生产策略优先于质量开关、环境变量和注册值', () => {
  const config = '{schemaVersion:"1.0",qualityChecks:{enabled:false},debugKit:{enabled:true,productionProducts:["prod"]}}';
  assert.equal(buildPolicy(config, 'dev', 'debug', 'auto').kitEnabled, true);
  const release = buildPolicy(config, 'dev', 'release', 'auto');
  assert.equal(release.kitEnabled, false);
  assert.equal(release.qualityEnabled, false);
  assert.equal(release.guardRequired, true);
  assert.throws(() => buildPolicy(config, 'dev', 'release', 'on'), /PRODUCTION/);
  assert.throws(() => buildPolicy(config, 'prod', 'debug', 'off'), /PRODUCTION/);
  assert.throws(() => buildPolicy('{}', 'dev', 'debug', 'on'), /NOT_INTEGRATED/);
  assert.throws(() => buildPolicy(config, 'dev', 'debug', 'true'), /ENVIRONMENT/);
  assert.throws(() => buildPolicy('{schemaVersion:"2.0"}', 'dev', 'debug'), /SCHEMA/);
  assert.throws(() => buildPolicy('{debugKit:{enabled:"false"}}', 'dev', 'debug'), /CONFIG/);
});

test('只移除Kit根依赖，保留共用依赖并覆盖所有目标与模式，输入不可变', () => {
  const policy = buildPolicy('{debugKit:{enabled:true}}', 'default', 'release');
  const profile = { buildOption: { arkOptions: { runtimeOnly: { packages: ['@ohmate/debug-kit', 'shared'] } } },
    buildOptionSet: [{ name: 'release', arkOptions: { branchElimination: false, buildProfileFields: { OHMATE_DEBUG_KIT: true } } }],
    targets: [{ name: 'alternate', config: { buildOption: { arkOptions: { runtimeOnly: { packages: ['@ohmate/debug-kit'] } } } } }] };
  const original = JSON.stringify(profile);
  const result = transformKitModule(policy, profile, { '@ohmate/debug-kit': 'file:../debugkit', shared: '1.0.0' });
  assert.deepEqual(result.dependencies, { shared: '1.0.0' });
  assert.deepEqual(result.profile.buildOption.arkOptions.runtimeOnly.packages, ['shared']);
  assert.equal(result.profile.buildOption.arkOptions.buildProfileFields.OHMATE_DEBUG_KIT, false);
  assert.equal(result.profile.buildOptionSet[0].arkOptions.branchElimination, true);
  assert.equal(result.profile.buildOptionSet[0].arkOptions.buildProfileFields.OHMATE_DEBUG_KIT, false);
  assert.deepEqual(result.profile.targets[0].config.buildOption.arkOptions.runtimeOnly.packages, []);
  assert.equal(JSON.stringify(profile), original);
  const debug = transformKitModule(buildPolicy('{debugKit:{enabled:true}}', 'default', 'debug'),
    profile, { '@ohmate/debug-kit': 'file:../debugkit', shared: '1.0.0' });
  assert.equal(debug.profile.buildOption.arkOptions.buildProfileFields.OHMATE_DEBUG_KIT, true);
  assert.ok(debug.dependencies['@ohmate/debug-kit']);
  assert.notEqual(policy.identity, buildPolicy('{debugKit:{enabled:true}}', 'default', 'debug').identity);
});
