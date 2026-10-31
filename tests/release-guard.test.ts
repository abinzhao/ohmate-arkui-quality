import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReleaseEvidence, inspectReleaseEntries } from '../packages/hvigor-plugin/src/release-guard.js';
import { buildPolicy } from '../packages/core/src/build-policy.js';

const policy = buildPolicy('{debugKit:{enabled:true},qualityChecks:{enabled:false}}', 'default', 'release');
test('Release五层证据缺失或身份不符必须失败，不能以编译成功和字符串检查替代', () => {
  const facts = { contentHash: 'a'.repeat(64), uncompressedBytes: 100, policyIdentity: policy.identity };
  assert.deepEqual(validateReleaseEvidence(facts, undefined), ['behavior', 'size']);
  assert.throws(() => validateReleaseEvidence(facts, { schemaVersion: '1.0', contentHash: 'b'.repeat(64) }), /IDENTITY/);
  const evidence = { schemaVersion: '1.0', contentHash: facts.contentHash, policyIdentity: policy.identity,
    behavior: { status: 'passed', checks: ['no-entry', 'no-listener', 'no-preferences', 'no-collection', 'business-smoke'],
      evidenceFiles: ['device.log'], measuredAt: new Date().toISOString() },
    size: { status: 'passed', baselineContentHash: 'c'.repeat(64), baselineBytes: 100, candidateBytes: 100,
      maximumIncreaseBytes: 0, evidenceFiles: ['baseline.json'] } };
  assert.deepEqual(validateReleaseEvidence(facts, evidence), []);
  assert.throws(() => validateReleaseEvidence(facts, { ...evidence, size: { ...evidence.size, candidateBytes: 99 } }), /SIZE/);
  assert.throws(() => validateReleaseEvidence(facts, { ...evidence, behavior: { ...evidence.behavior, checks: [] } }), /BEHAVIOR/);
});
test('生产资源、Kit字节码和debuggable字段均检查；普通业务动态加载不被一概禁止', () => {
  const base = [{ name: 'module.json', data: Buffer.from('{"app":{"debug":false},"module":{"name":"entry"}}') },
    { name: 'ets/modules.abc', data: Buffer.from('business') }];
  assert.deepEqual(inspectReleaseEntries(base), []);
  assert.ok(inspectReleaseEntries([...base, { name: 'resources/rawfile/ohmate-runtime-marker.txt', data: Buffer.from('x') }]).length);
  assert.ok(inspectReleaseEntries([base[0], { name: 'ets/modules.abc', data: Buffer.from('@ohmate/debug-kit') }]).length);
  assert.ok(inspectReleaseEntries([{ name: 'module.json', data: Buffer.from('{"app":{"debug":true}}') }]).length);
});
