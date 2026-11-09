import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { WorkbenchQueries } from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { quallensQuality } from '../../hvigor-plugin/src/index.ts';

const projectRoot = 'packages/QualLensDebugKit';
async function inspect(text) {
  const run = await core.scan({ projectRoot, targetApi: 26, files: [
    { file: 'validation/Rules.ets', text, revision: 'development', contentHash: contentHash(text) }
  ] });
  assert.deepEqual(run.errors, []);
  return run;
}
const page = (body, fields = '', methods = '') =>
  `@Entry @ComponentV2 struct Page { ${fields} ${methods} build() { Column() { ${body} } } }`;
async function has(text, id, expected = true) {
  const run = await inspect(text);
  assert.equal(run.findings.some(f => f.ruleId === id), expected, id);
  for (const f of run.findings) assert.ok(f.range.start >= 0 && f.range.end <= text.length);
}
test('image decode review honors explicit downsampling, vector sources and shadowed components', async () => {
  const id = 'ARKUI-IMAGE-DECODE-SIZE';
  await has(page('Image("large.jpg").width(80).height(80)'), id);
  for (const body of ['Image("large.jpg").sourceSize({width:80,height:80})', 'Image("large.jpg").autoResize(true)',
    'Image("icon.svg").width(80)', 'Image(this.pixelMap)', 'Text("Image(\\"large.jpg\\")")'])
    await has(page(body), id, false);
  await has('function Image(value: string): Object { return {}; }' + page('Image("large.jpg")'), id, false);
});
test('animated layout state requires the same local reactive field and actual UIContext', async () => {
  const id = 'ARKUI-ANIMATION-LAYOUT';
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { this.getUIContext().animateTo({duration:200}, () => { this.w = 160; }); }'), id);
  await has(page('Text("x").scale({x:this.w,y:this.w})', '@Local w: number = 1;',
    'play() { this.getUIContext().animateTo({duration:200}, () => { this.w = 2; }); }'), id, false);
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { other.animateTo({}, () => { this.w = 160; }); }'), id, false);
  await has(page('Text("x").width(this.w)', '@Local w: number = 80;',
    'play() { this.getUIContext().animateTo({}, () => { setTimeout(() => { this.w = 160; }, 100); }); }'), id, false);
});
test('disappear state writes and lifecycle animations are detected; nonreactive cleanup is allowed', async () => {
  await has(page('Text("x")', '@Local count: number = 0;', 'aboutToDisappear() { this.count++; }'),
    'ARKUI-DISAPPEAR-STATE-WRITE');
  await has(page('Text("x")', 'private live: boolean = true;', 'aboutToDisappear() { this.live = false; }'),
    'ARKUI-DISAPPEAR-STATE-WRITE', false);
  await has(page('Text("x")', '', 'aboutToAppear() { this.getUIContext().animateTo({}, () => {}); }'),
    'ARKUI-LIFECYCLE-ANIMATION');
  await has(page('Text("x")', '', 'async aboutToDisappear() { await Promise.resolve(); }'),
    'ARKUI-DISAPPEAR-ASYNC');
});
test('interval ownership checks matching handles through local cleanup methods', async () => {
  const id = 'ARKUI-INTERVAL-NOT-CLEARED', field = 'private timer: number = -1; @Local n: number = 0;';
  const start = 'aboutToAppear() { this.timer = setInterval(() => { this.n++; }, 100); }';
  await has(page('Text(String(this.n))', field, start), id);
  await has(page('Text(String(this.n))', field, start +
    'aboutToDisappear() { this.stop(); } stop() { clearInterval(this.timer); }'), id, false);
  await has(page('Text(String(this.n))', field, start +
    'aboutToDisappear() { clearInterval(this.other); }'), id);
  await has(page('Text("x")', field,
    'aboutToAppear() { this.timer = setInterval(() => console.info("x"), 100); }'), id, false);
});
test('emitter cleanup matches event and callback identity', async () => {
  const prefix = "import { emitter as bus } from '@kit.BasicServicesKit';";
  const fields = '@Local n: number = 0; callback = () => { this.n++; };';
  const start = 'aboutToAppear() { bus.on({eventId:77}, this.callback); }';
  const id = 'ARKUI-EMITTER-NOT-RELEASED';
  await has(prefix + page('Text(String(this.n))', fields, start), id);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(77, this.callback); }'), id, false);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(78, this.callback); }'), id);
  await has(prefix + page('Text(String(this.n))', fields, start +
    'aboutToDisappear() { bus.off(77, () => {}); }'), id);
});
test('persistent demo covers all seven new rules without flagging the lifecycle control', async () => {
  const files = await Promise.all(['ResourceLabExamples.ets', 'LifecycleLabExamples.ets'].map(async name => {
    const file = `entry/src/main/ets/components/${name}`;
    const text = await fs.readFile(path.join(projectRoot, file), 'utf8');
    return { file, text, revision: 'development', contentHash: contentHash(text) };
  }));
  const run = await core.scan({ projectRoot, targetApi: 26, files });
  assert.deepEqual(run.errors, []);
  for (const suffix of ['IMAGE-DECODE-SIZE', 'ANIMATION-LAYOUT', 'DISAPPEAR-ASYNC', 'DISAPPEAR-STATE-WRITE',
    'LIFECYCLE-ANIMATION', 'INTERVAL-NOT-CLEARED', 'EMITTER-NOT-RELEASED'])
    assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-' + suffix), suffix);
  const controlEnd = files[1].text.indexOf('// These are deliberately');
  assert.equal(run.findings.filter(f => f.file === files[1].file && f.range.start < controlEnd &&
    ['ARKUI-INTERVAL-NOT-CLEARED', 'ARKUI-EMITTER-NOT-RELEASED'].includes(f.ruleId)).length, 0);
});
test('rule library has 50+ distinct mechanisms, complete fields and reproducible JSON/Markdown identity', () => {
  assert.equal(typeof core.faultRuleLibrary, 'function');
  const library = core.faultRuleLibrary();
  assert.equal(library.schema, 'quallens.fault-rules/1.0');
  assert.ok(library.counts.mechanisms >= 50);
  assert.equal(new Set(library.rules.map(r => r.id)).size, library.rules.length);
  for (const r of library.rules) {
    for (const key of ['id', 'title', 'phenomenon', 'rootCause', 'osVersions']) assert.ok(r[key]?.trim(), `${r.id}.${key}`);
    for (const key of ['triggerConditions', 'locate', 'fix', 'codeFeatures', 'references']) assert.ok(r[key]?.length, `${r.id}.${key}`);
    assert.ok(['high', 'medium', 'low'].includes(r.severity));
  }
  assert.equal(library.contentHash, core.faultRuleLibrary().contentHash);
  const md = core.renderFaultRulesMarkdown(library);
  assert.ok(md.includes(library.contentHash));
  for (const r of library.rules) assert.ok(md.includes(`## ${r.id} ·`), r.id);
  assert.ok(library.rules.some(r => r.examples.some(e => e.kind === 'observed-log')));
  assert.ok(library.rules.some(r => r.tags.includes('ohpm')));
  assert.ok(library.rules.some(r => r.tags.includes('lifecycle')));
  assert.ok(library.rules.filter(r => r.examples.some(e => e.kind === 'official-case')).length >= 7,
    'published official log excerpts must retain source identity separately from synthetic examples');
});
test('official procedure references bind to current official snapshot hashes', async () => {
  const library = core.faultRuleLibrary();
  const catalogs = [];
  for (const directory of ['best-practices', 'deveco', 'capabilities', 'openharmony']) {
    const catalog = JSON.parse(await fs.readFile(`packages/core/resources/official/${directory}/sources.json`, 'utf8'));
    for (const item of catalog) catalogs.push(item);
  }
  const byUrl = new Map(catalogs.map(item => [item.url, item.textHash]));
  const officialRules = library.rules.filter(rule => rule.tags.includes('official'));
  assert.ok(officialRules.length >= 10);
  for (const rule of officialRules) {
    assert.ok(Array.isArray(rule.reproduce), rule.id);
    assert.ok(Array.isArray(rule.impactScope), rule.id);
    assert.ok(rule.references.length, rule.id);
    for (const reference of rule.references) {
      if (!reference.source.startsWith('https://developer.huawei.com/consumer/cn/doc/')) continue;
      assert.ok(byUrl.has(reference.source), `${rule.id}: ${reference.source}`);
      assert.equal(reference.contentHash, byUrl.get(reference.source), `${rule.id}: ${reference.source}`);
    }
  }
  const markdown = core.renderFaultRulesMarkdown(library);
  assert.match(markdown, /复现步骤：/);
  assert.match(markdown, /影响范围：/);
  assert.match(markdown, /官方来源未提供复现步骤/);
});
test('team rules are validated and cannot replace built-ins or claim an automatic detector', () => {
  assert.equal(typeof core.faultRuleLibrary, 'function');
  const base = core.faultRuleLibrary();
  const custom = { ...structuredClone(base.rules[0]), id: 'TEAM-ORDER-CACHE', detector: null, classification: 'procedure' };
  const extended = core.faultRuleLibrary([custom]);
  assert.equal(extended.rules.length, base.rules.length + 1);
  assert.notEqual(extended.contentHash, base.contentHash);
  for (const rule of [base.rules[0], { ...custom, detector: 'made-up' }, { ...custom, rootCause: '' },
    { ...custom, extra: true }, { ...custom, references: [] }])
    assert.throws(() => core.faultRuleLibrary([rule]), /FAULT_RULE/);
  assert.throws(() => core.faultRuleLibrary([custom, custom]), /FAULT_RULE/);
});
test('per-rule metrics preserve missing and incorrect outcomes in the denominator', () => {
  const cases = [{ id: 's', task: 'scan', input: 's.ets', inputHash: contentHash('s'),
    expectedFindings: [{ ruleId: 'A', file: 's.ets', start: 0, end: 10 }] },
  { id: 'c', task: 'crash', input: 'c.log', inputHash: contentHash('c'), expectedPattern: 'B' }];
  const metrics = core.evaluateOutcomes(cases, [{ id: 's', status: 'completed',
    findings: [{ ruleId: 'Z', file: 's.ets', range: { start: 0, end: 10 } }] }]);
  assert.ok(Array.isArray(metrics.byRule));
  assert.deepEqual(metrics.byRule.find(r => r.ruleId === 'A'), { task: 'scan', ruleId: 'A', expected: 1, matched: 0, falsePositives: 0, rate: 0 });
  assert.equal(metrics.byRule.find(r => r.ruleId === 'Z').falsePositives, 1);
  assert.equal(metrics.byRule.find(r => r.ruleId === 'B').expected, 1);
});
test('Hvigor exposes a separate offline fault-rule export task', () => {
  const tasks = [];
  quallensQuality({ required: false }).apply({ getNodeDir: () => ({ filePath: projectRoot }),
    registerTask: task => tasks.push(task), afterNodeEvaluate: () => {} });
  assert.ok(tasks.some(t => t.name === 'quallensFaultRules'));
});
test('native workbench reads rules without loading the full corpus and binds each read to its catalog hash', async () => {
  const queries = new WorkbenchQueries(projectRoot, async () => { throw Error('corpus not needed'); });
  const catalog = await queries.read({ operation: 'knowledge.rules', offset: 0, limit: 10 });
  assert.equal(catalog.items.length, 10);
  assert.ok(catalog.ruleCatalog);
  const item = catalog.items[0];
  const read = await queries.read({ operation: 'knowledge.rules', id: item.id, sourceHash: item.sourceHash });
  assert.equal(read.rule.id, item.id);
  assert.match(read.text, /根因：/);
  await assert.rejects(queries.read({ operation: 'knowledge.rules', id: item.id, sourceHash: '0'.repeat(64) }), /STALE/);
  await assert.rejects(queries.read({ operation: 'knowledge.rules', offset: -1 }), /ARGUMENT/);
});
test('team library file rejects malformed data and symlinks without partial application', async () => {
  // Ordinary filesystem fixture, not another HarmonyOS project.
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-rule-data-'));
  const file = path.join(root, 'quallens.fault-rules.json');
  try {
    const builtin = await core.loadFaultRuleLibrary(root);
    await fs.writeFile(file, '{"schema":"wrong","rules":[]}');
    await assert.rejects(core.loadFaultRuleLibrary(root), /FAULT_RULE/);
    await fs.unlink(file);
    await fs.symlink(path.join(root, 'other.json'), file);
    await assert.rejects(core.loadFaultRuleLibrary(root), /FAULT_RULE_READ/);
    await fs.unlink(file);
    const rule = { ...builtin.rules[0], id: 'TEAM-LOCAL-RULE', detector: null, classification: 'procedure' };
    await fs.writeFile(file, JSON.stringify({ schema: builtin.schema, rules: [rule] }));
    assert.equal((await core.loadFaultRuleLibrary(root)).counts.team, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('project scan covers service cards and atomic service identity without inventing card behavior', async () => {
  const context = await core.projectContext(projectRoot, {
    'AppScope/app.json5': '{ app: { bundleType: "atomicService" } }'
  });
  assert.equal(context.status, 'ready');
  assert.equal(context.bundleType, 'atomicService');
  const run = await core.scan({ projectRoot, targetApi: 26, files: [], scanScope: 'project' });
  const dimension = run.data.qualityDimensions.find(d => d.id === 'component-spec');
  const config = 'entry/src/main/resources/base/profile/form_config.json';
  assert.ok(dimension.checkedFiles.includes(config));
  assert.ok(dimension.missing.some(message => /服务卡片/.test(message)));
  assert.equal(run.findings.some(f => f.ruleId.startsWith('CARD-FORM')), false);
  const app = JSON.stringify({ app: { bundleType: 'atomicService' } });
  const invalid = JSON.stringify({ forms: [{ name: 'card', description: 'd', src: 'ets/widget/pages/WidgetCard.ets',
    uiSyntax: 'arkts', defaultDimension: '4*4', supportDimensions: ['2*4'] }] });
  const run2 = await core.scan({ projectRoot, targetApi: 26, files: [], scanScope: 'project', qualityFiles: [
    { file: 'AppScope/app.json5', text: app, revision: 'test', contentHash: contentHash(app) },
    { file: config, text: invalid, revision: 'test', contentHash: contentHash(invalid) }] });
  const dimension2 = run2.data.qualityDimensions.find(d => d.id === 'component-spec');
  assert.ok(dimension2.missing.some(message => /元服务/.test(message)));
  assert.ok(run2.findings.some(f => f.ruleId === 'CARD-FORM-DIMENSION'));
});
const exportAt = process.argv.indexOf('--export');
if (exportAt >= 0) {
  const output = process.argv[exportAt + 1];
  if (!output || !(await fs.stat(output)).isDirectory()) throw Error('FAULT_RULE_EXPORT_DIRECTORY');
  const library = await core.loadFaultRuleLibrary(projectRoot);
  const json = JSON.stringify(library, null, 2) + '\n', markdown = core.renderFaultRulesMarkdown(library);
  await fs.writeFile(path.join(output, 'fault-rules.json'), json);
  await fs.writeFile(path.join(output, 'fault-rules.md'), markdown);
  console.log(JSON.stringify({ export: path.resolve(output), counts: library.counts, contentHash: library.contentHash,
    artifacts: { 'fault-rules.json': contentHash(json), 'fault-rules.md': contentHash(markdown) } }));
}
