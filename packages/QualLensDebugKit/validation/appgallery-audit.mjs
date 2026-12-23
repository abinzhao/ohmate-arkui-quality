import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import { analyzeAppGallery, appGallery, verifyAppGalleryInputs } from '../../core/src/appgallery/appgallery.ts';
import { AppGalleryAnalysis } from '../../core/src/appgallery/appgallery-analysis.ts';
import { reviewAppGalleryAi } from '../../core/src/appgallery/appgallery-ai.ts';
import { primaryLocator, queryAppGalleryRules } from '../../core/src/appgallery/appgallery-rules.ts';
import { appGalleryMarkdown } from '../../core/src/appgallery/appgallery-reports.ts';
import { appgalleryCommand } from '../../cli/src/appgallery.ts';
import { zipBuffer } from '../../../scripts/zip-archive.mjs';

const ids = ['AG-INFO-08:vision-pii', 'AG-INFO-02:image-content', 'AG-INFO-01:vision-claims'];
export const visionReply = () => ({ schemaVersion: 'quallens.appgallery-vision/1.0', missing: [],
  assessments: ids.map(checkId => ({ checkId, verdict: 'pass', confidence: 0.8, reason: 'fixture region' })) });
const sha = value => createHash('sha256').update(value).digest('hex');
function vision(complete, count = 1, signal) {
  const identity = { provider: 'fixture', model: 'local', endpoint: 'local-fixture', images: true };
  const screenshots = Array.from({ length: count }, (_, i) => ({ file: i + '.png', format: 'png',
    contentHash: sha(Buffer.from([i])), bytes: 1, base64: Buffer.from([i]).toString('base64') }));
  return new AppGalleryAnalysis({ files: [], screenshots, signal, modelPolicy: 'required',
    modelTransport: { identity, complete }, imageConsent: { ...identity, files: screenshots } });
}

for (const [label, mutate] of [
  ['empty object', () => ({})], ['array envelope', r => [r]], ['wrong version', r => ({ ...r, schemaVersion: 'unverified' })],
  ['empty list', r => ({ ...r, assessments: [] })], ['duplicate', r => ({ ...r, assessments: [...r.assessments.slice(0, 2), r.assessments[0]] })],
  ['foreign id', r => { r.assessments[0].checkId = 'AG-FL-08:artifact'; return r; }],
  ['confidence', r => { r.assessments[0].confidence = 2; return r; }],
  ['unbounded reason', r => { r.assessments[0].reason = 'a'.repeat(301); return r; }],
  ['invalid missing', r => ({ ...r, missing: [23] })]
]) test('P1-10 rejects ' + label + ' without publishing a reviewed image', async () => {
  let calls = 0;
  const a = vision(async () => { calls++; return JSON.stringify(mutate(visionReply())); });
  await reviewAppGalleryAi(a);
  assert.equal(a.data.ai.vision.reviewed, 0);
  assert.notEqual(a.data.ai.vision.status, 'completed');
  assert.notEqual(a.data.ai.status, 'completed');
  assert.equal(calls, 2);
  for (const id of ids) assert.ok(a.data.missing.some(s => s.includes('0.png') && s.includes(id)), id);
});

test('P1-10 incomplete image cannot become a pass through a second good image', async () => {
  const a = vision(async messages => {
    const r = visionReply();
    if (messages[1].images[0].name === '0.png') {
      r.assessments.pop(); r.assessments[1].verdict = 'insufficient'; r.missing = ['未提供介绍'];
    }
    return JSON.stringify(r);
  }, 2);
  await reviewAppGalleryAi(a);
  assert.equal(a.data.ai.vision.status, 'partial'); assert.equal(a.data.ai.vision.reviewed, 1);
  assert.ok(a.data.missing.some(s => s.includes('0.png') && s.includes(ids[2])));
  assert.ok(a.data.missing.some(s => s.includes('0.png') && s.includes('未提供介绍')));
  assert.ok(!a.finish().review.groups.pass.some(c => [ids[1], ids[2]].includes(c.checkId)));
});
test('P1-10 required but invalid review keeps local results and does not complete the task', async () => {
  const a = vision(async () => '{}');
  const data = await analyzeAppGallery(a.input);
  assert.equal(data.status, 'incomplete');
  assert.ok(data.scanGaps.some(s => s.includes('AI')));
});
test('P1-10 CLI cancellation outranks truncated output and has the cancellation code', async () => {
  const run = { runId: 'receipt', inputHash: 'input', taskType: 'appgallery', status: 'cancelled',
    missing: [], data: { padding: 'a'.repeat(2 * 1024 * 1024) } };
  const host = { call: async () => ({ status: 'incomplete', data: { ...run, data: { reportArtifact: {} } } }),
    app: { readArtifact: async () => JSON.stringify(run) } };
  const result = await appgalleryCommand({ name: 'appgallery check', args: [], options: {} }, host, { signal: new AbortController().signal }, {});
  assert.equal(result.status, 'cancelled'); assert.equal(result.code, 'CANCELLED');
});

function clock(t) {
  const pending = new Map();
  t.mock.method(globalThis, 'setTimeout', (cb, ms) => { const id = {}; pending.set(id, { cb, ms }); return id; });
  t.mock.method(globalThis, 'clearTimeout', id => pending.delete(id));
  return pending;
}
test('P1-10 shared validator preserves the existing text-only prose wrapper compatibility', async () => {
  const text = 'fixture', file = { file: 'entry/Clue.ts', text, contentHash: sha(text), revision: 'fixture' };
  const a = new AppGalleryAnalysis({ files: [file], modelPolicy: 'required', modelTransport: {
    identity: { provider: 'fixture', endpoint: 'local-fixture', model: 'text' }, complete: async messages => {
      const reply = { schemaVersion: 'quallens.appgallery-ai/1.0', missing: [], assessments: JSON.parse(messages[1].content).checks.map(c => ({
        checkId: c.checkId, ruleId: c.ruleId, evidenceRefs: c.evidenceRefs, verdict: 'pass', confidence: 0.8, reason: 'fixture' })) };
      return 'Result: ' + JSON.stringify(reply);
    }
  } });
  a.checked('AG-UR-05:invite-text', [a.ref(file)]);
  await reviewAppGalleryAi(a); assert.equal(a.data.ai.status, 'completed');
});
test('P1-10 timeout on one image does not poison its retry or the next image', async t => {
  const timers = clock(t), calls = [];
  const a = vision((messages, signal) => {
    const name = messages[1].images[0].name;
    calls.push([name, signal.aborted]);
    if (name === '0.png') return new Promise(() => {});
    return Promise.resolve(JSON.stringify(visionReply()));
  }, 2);
  const done = reviewAppGalleryAi(a);
  for (let i = 0; i < 2; i++) {
    await turn(); assert.equal(timers.size, 1); const { cb, ms } = [...timers.values()][0]; assert.equal(ms, 60000); cb();
  }
  await done;
  assert.deepEqual(calls, [['0.png', false], ['0.png', false], ['1.png', false]]);
  assert.equal(a.data.ai.vision.reviewed, 1); assert.equal(a.data.ai.vision.status, 'partial');
  assert.equal(timers.size, 0);
});
test('P1-10 parent cancellation settles a non-cooperative receiver before its timer', async t => {
  const timers = clock(t), parent = new AbortController();
  let calls = 0, ended = false;
  const a = vision(() => { calls++; return new Promise(() => {}); }, 2, parent.signal);
  const done = reviewAppGalleryAi(a).then(() => { ended = true; });
  await turn(); parent.abort(); await turn();
  assert.equal(ended, true); await done;
  assert.equal(calls, 1); assert.equal(timers.size, 0);
  assert.equal(a.data.ai.vision.status, 'cancelled'); assert.equal(a.finish().status, 'cancelled');
});

const app = { bundleName: 'com.example.audit', versionName: '1.0', versionCode: 2 };
const release = { app: { ...app, buildMode: 'release', debug: false }, module: { name: 'entry', type: 'entry' } };
const archive = (manifest, body = 'local') => zipBuffer([{ name: 'module.json', data: JSON.stringify(manifest) }, { name: 'fixture', data: body }]);
const checkId = 'AG-FL-08:artifact';
for (const [label, supplied] of [['no app', {}], ['no mode', { app: { ...app, debug: false } }],
  ['no debug', { app: { ...app, buildMode: 'release' } }], ['invalid debug', { app: { ...app, buildMode: 'release', debug: 'false' } }]]) {
  test('P1-11 missing release evidence: ' + label, async () => {
    const r = await analyzeAppGallery({ files: [], artifact: { file: 'candidate.hap', module: supplied,
      bytes: 100, contentHash: sha('local'), entries: ['module.json'] } });
    assert.equal(r.checks.find(c => c.checkId === checkId)?.verdict, 'material-gap');
  });
}
// Reader-only filesystem inputs: no runnable project, toolchain invocation, or shared build directory.
async function artifactInputs(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-hap-inputs-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const write = async (name, value) => { const file = path.join(root, name); await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); };
  const product = 'store', target = 'mobile', modulePath = 'products/mobile';
  const dir = modulePath + '/build/store/outputs/mobile', hap = dir + '/final.hap';
  const metadata = modulePath + '/build/store/intermediates/hap_metadata/mobile/output_metadata.json';
  await write('build-profile.json5', { app: { products: ['default', product].map(name => ({ name, targetSdkVersion: 26, compatibleSdkVersion: 20 })) },
    modules: [{ name: 'entry', srcPath: './' + modulePath, targets: [{ name: target, applyToProducts: [product] },
      { name: 'default', applyToProducts: ['default'] }] }] });
  await write('AppScope/app.json5', { app }); await write('hvigorfile.ts', ''); await write('oh-package.json5', {});
  await write(modulePath + '/src/main/module.json5', { module: { name: 'entry', type: 'entry' } });
  await write(modulePath + '/oh-package.json5', {});
  await write(hap, archive(release)); await write(metadata, [{ hapName: 'final.hap', isSigned: false }]);
  await write('entry/build/default/outputs/default/stale-signed.hap', archive({ app: { ...app, debug: true } }));
  return { run: args => appGallery({ projectRoot: root, product, ...args }), root, dir, hap, write, metadata };
}
test('P1-11 selected product, entry and target consume the real output list, not the default directory', async t => {
  const f = await artifactInputs(t), r = await f.run();
  assert.equal(r.data.scanScope.artifact, f.hap);
  assert.equal(r.data.scanScope.artifactHash, sha(archive(release)));
  assert.ok(r.data.inputs.some(i => i.path === f.metadata));
  assert.equal(r.data.checks.find(c => c.checkId === checkId)?.verdict, 'pass');
  const other = await f.run({ product: 'default' }), unknown = await f.run({ product: undefined });
  for (const x of [other, unknown]) assert.equal(x.data.scanScope.artifact, undefined);
  assert.ok(!unknown.data.results.compliant.some(c => c.checkId === 'AG-FL-08:api-range'));
});
test('P1-11 ambiguous siblings and stale output lists require explicit artifact selection', async t => {
  const f = await artifactInputs(t);
  const files = ['final-signed.hap', 'final-unsigned.hap'];
  for (const file of files) await f.write(f.dir + '/' + file, archive(release));
  let r = await f.run();
  assert.equal(r.data.scanScope.artifact, undefined);
  assert.match(r.data.checks.find(c => c.checkId === checkId).reason, /明确|显式/);
  r = await f.run({ artifact: f.dir + '/' + files[1] }); assert.equal(r.data.scanScope.artifact, f.dir + '/' + files[1]);
  for (const file of files) await fs.unlink(path.join(f.root, f.dir, file));
  await f.write(f.metadata, [{ hapName: 'previous.hap' }]);
  r = await f.run(); assert.equal(r.data.scanScope.artifact, undefined);
  assert.match(r.data.checks.find(c => c.checkId === checkId).reason, /清单/);
});
test('P1-11 stale version code and replacement at the same version do not reuse a release receipt', async t => {
  const f = await artifactInputs(t);
  const input = { projectRoot: f.root, product: 'store', artifact: f.hap };
  await f.write(f.hap, archive({ ...release, app: { ...release.app, versionCode: 1 } }));
  let r = await f.run(input);
  assert.ok(r.data.results.nonCompliant.some(c => c.checkId === checkId && c.reason.includes('versionCode')));
  await f.write(f.hap, archive(release)); r = await f.run(input);
  await f.write(f.hap, archive(release, 'different bytes'));
  await assert.rejects(verifyAppGalleryInputs(r, input), /APPGALLERY_INPUT_CHANGED/);
  const changed = await f.run(input); assert.notEqual(changed.inputHash, r.inputHash);
  assert.notEqual(changed.data.scanScope.artifactHash, r.data.scanScope.artifactHash);
});

test('P1-11 same-version bytes must match the supplied submission digest', async t => {
  const f = await artifactInputs(t), metadata = 'submission.json';
  await f.write(metadata, { submission: { release: { artifactSha256: sha(archive(release)) } } });
  let r = await f.run({ artifact: f.hap, metadata });
  assert.equal(r.data.checks.find(c => c.checkId === checkId).verdict, 'pass');
  await f.write(f.hap, archive(release, 'older build with the same version'));
  r = await f.run({ artifact: f.hap, metadata });
  assert.equal(r.data.checks.find(c => c.checkId === checkId).verdict, 'material-gap');
  assert.match(r.data.checks.find(c => c.checkId === checkId).reason, /SHA-256/i);
});
test('P1-11 explicitly selected archive from a different module is not the current product HAP', async t => {
  const f = await artifactInputs(t);
  await f.write('release.hap', archive({ ...release, module: { name: 'elsewhere', type: 'entry' } }));
  const r = await f.run({ artifact: 'release.hap' });
  assert.equal(r.data.checks.find(c => c.checkId === checkId).verdict, 'material-gap');
  assert.match(r.data.checks.find(c => c.checkId === checkId).reason, /模块/);
});
test('P1-11 changing candidate bytes during review invalidates the in-flight receipt', async t => {
  const f = await artifactInputs(t);
  await f.write('AppScope/resources/base/element/string.json', { string: [{ name: 'line', value: '必须使用邀请码才能登录' }] });
  await fs.mkdir(path.join(f.root, 'products/mobile/src/main/ets'), { recursive: true });
  const before = await f.run(); assert.equal(before.status, 'completed', before.data.scanGaps.join('; '));
  let replaced = false;
  const r = await f.run({ modelPolicy: 'optional', modelTransport: {
    identity: { provider: 'fixture', endpoint: 'local-fixture', model: 'text' }, complete: async messages => {
      await f.write(f.hap, archive(release, 'new build')); replaced = true;
      return JSON.stringify({ schemaVersion: 'quallens.appgallery-ai/1.0', missing: [],
        assessments: JSON.parse(messages[1].content).checks.map(c => ({ checkId: c.checkId, ruleId: c.ruleId,
          evidenceRefs: c.evidenceRefs, verdict: 'pass', confidence: 0.8, reason: 'fixture' })) });
    }
  } });
  assert.equal(replaced, true); assert.equal(r.data.scanScope.artifactHash, sha(archive(release)));
  assert.equal(r.status, 'incomplete'); assert.ok(r.data.scanGaps.some(s => /过期/.test(s)));
});

test('P1-13 all rule records separate primary locators from offline forum evidence', () => {
  const directory = queryAppGalleryRules({ limit: 100 });
  assert.equal(directory.total, 49);
  assert.deepEqual(directory.rules.filter(r => !r.policy.verified).map(r => r.id), []);
  assert.equal(directory.policyCoverage.verifiedRuleCount, 49);
  for (const rule of directory.rules) {
    assert.equal(rule.source.kind, 'forum-explanation');
    assert.match(rule.policy.url, /doccenter-submission\//);
    if (rule.policy.verified) {
      if (/faq-01|50128/.test(rule.policy.url)) assert.equal(rule.policy.version, '2026-10-15 16:38');
      else if (/\/50104\b/.test(rule.policy.url)) assert.equal(rule.policy.version, '2026-09-21 17:31');
      assert.equal(rule.policy.basis, 'official-clause');
      assert.ok(rule.policy.scope);
    } else assert.equal(rule.policy.version, null);
    assert.ok(rule.policy.clause === null || typeof rule.policy.clause === 'string');
    assert.ok(rule.applicability && rule.inputs.length && rule.checks.length);
  }
  assert.equal(directory.rules.find(r => r.id === 'AG-INFO-08').policy.clause, '1.19');
  assert.match(directory.rules.find(r => r.id === 'AG-PR-04').policy.url, /faq-01/);
  assert.equal(directory.rules.find(r => r.id === 'AG-36-01').policy.clause, '3.6');
  assert.equal(directory.rules.find(r => r.id === 'AG-FL-06').policy.clause, '12 第17类');
  assert.match(directory.rules.find(r => r.id === 'AG-INFO-06').policy.url, /\/50129\b/);
  const labels = directory.rules.find(r => r.id === 'AG-PR-03');
  assert.match(labels.policy.url, /\/privacy-label\b/);
  assert.equal(labels.policy.version, null);
  assert.match(primaryLocator(labels), /官方条款.*更新时间未公布或未核对/);
  assert.match(primaryLocator(directory.rules.find(r => r.id === 'AG-INFO-08')), /页面更新 2026-09-21 17:31/);
  assert.match(directory.rules.find(r => r.id === 'AG-FL-02').policy.scope, /联网.*不能/);
});
test('P1-13 archived report describes policy gaps independently of triggered checks', async () => {
  const data = await analyzeAppGallery({ files: [] });
  const md = appGalleryMarkdown({ data, missing: data.missing, inputHash: 'fixture' });
  for (const topic of ['资质', '年龄分级', '特殊类型', '知识产权', '实时材料']) assert.ok(md.includes(topic), topic);
  assert.match(md, /官方.*49\/49/); assert.match(md, /同渠道.*同主体/);
  assert.equal(data.checks.length, 0);
});
test('P1-13 planned automatic, material and manual checks partition each rule, not the primary policy', () => {
  const rules = queryAppGalleryRules({ limit: 100 }).rules;
  for (const r of rules) {
    assert.ok(r.evidencePlan, r.id);
    assert.deepEqual([...r.evidencePlan.automatic, ...r.evidencePlan.material, ...r.evidencePlan.manual].sort(), [...r.checks].sort());
  }
  assert.ok(rules.find(r => r.id === 'AG-PR-03').evidencePlan.material.includes('AG-PR-03:labels'));
  assert.ok(rules.find(r => r.id === 'AG-FL-08').evidencePlan.automatic.includes(checkId));
});
