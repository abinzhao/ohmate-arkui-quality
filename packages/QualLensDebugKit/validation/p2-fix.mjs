import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, contentHash } from '../../contracts/src/index.ts';
import { scan, verifyFix, fixPlanHash } from '../../core/src/index.ts';
import { resolveFixTarget } from '../../cli/src/fix.ts';

const file = 'entry/src/main/ets/Remediation.ets';
const source = `@ComponentV2\nstruct Remediation {\n  @Local count: number = 0\n  build() {\n    Column() {\n` +
  `      Text('a').width(100).width(100)\n      Text('b').fontSize(12).fontSize(12)\n` +
  `      Button('c').onClick(() => { this.count = this.count })\n    }\n  }\n}\n`;

const snapshots = text => [{ file, text, revision: 'remediation', contentHash: contentHash(text) }];
const scanText = (root, text) => scan({ projectRoot: root, files: snapshots(text), scanScope: 'current-file',
  targetApi: 26, maxDepth: 5, maxBuildComponents: 80, configurationHash: 'remediation' });
const references = run => run.findings.map(finding => ({ id: finding.id, ruleId: finding.ruleId,
  file: finding.file, message: finding.message }));

test('extended duplicate-literal attributes stay deterministic and locally fixable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-fix-'));
  try {
    const first = await scanText(root, source);
    const duplicates = first.findings.filter(finding => finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    assert.equal(duplicates.length, 2, 'width and fontSize duplicates are both reported');
    assert.ok(duplicates.every(finding => finding.fixCapability === 'safe-local' && finding.fixPlan?.edits.length === 1));
    const fontSize = duplicates.find(finding => finding.message.includes('fontSize'));
    const after = applyEdits(source, fontSize.fixPlan.revision, fontSize.fixPlan);
    assert.ok(after.includes("Text('b').fontSize(12)\n"));
    const second = await scanText(root, after);
    assert.equal(second.findings.filter(finding => finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 1,
      'only the untouched duplicate remains');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('non-literal and commented duplicates are excluded from the fixable rule', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-fix-negative-'));
  try {
    const text = `@ComponentV2\nstruct Case {\n  @Local size: number = 10\n  build() {\n    Column() {\n` +
      `      Text('a').width(this.size).width(this.size)\n` +
      `      Text('b').width(10) /* 说明 */.width(10)\n    }\n  }\n}\n`;
    const run = await scanText(root, text);
    assert.equal(run.findings.filter(finding => finding.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('verification binds plan, before/after source and the re-run content hash', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-verify-'));
  try {
    const before = await scanText(root, source);
    const finding = before.findings.find(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    const after = applyEdits(source, finding.fixPlan.revision, finding.fixPlan);
    const afterRun = await scanText(root, after);
    const receipt = verifyFix({ file, ruleId: finding.ruleId, findingId: finding.id, plan: finding.fixPlan,
      beforeText: source, afterText: after, beforeFindings: references(before),
      afterRun: { findings: references(afterRun), contentHash: contentHash(after) } });
    assert.equal(receipt.status, 'verified');
    assert.deepEqual(receipt.disappeared, [{ ruleId: finding.ruleId, message: finding.message, count: 1 }]);
    assert.deepEqual(receipt.appeared, []);
    assert.equal(receipt.beforeHash, contentHash(source));
    assert.equal(receipt.afterHash, contentHash(after));
    assert.equal(receipt.planHash, fixPlanHash(finding.fixPlan));
    assert.ok(receipt.afterRuleCount < receipt.beforeRuleCount);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('verification reports regressions instead of claiming success', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-regressed-'));
  try {
    const before = await scanText(root, source);
    const finding = before.findings.find(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    const applied = applyEdits(source, finding.fixPlan.revision, finding.fixPlan);
    const regressedText = applied.replace("Text('b').fontSize(12)", "Text('b').fontSize(12).opacity(0.5).opacity(0.5)");
    const afterRun = await scanText(root, regressedText);
    const receipt = verifyFix({ file, ruleId: finding.ruleId, findingId: finding.id, plan: finding.fixPlan,
      beforeText: source, afterText: regressedText, beforeFindings: references(before),
      afterRun: { findings: references(afterRun), contentHash: contentHash(regressedText) } });
    assert.equal(receipt.status, 'regressed');
    assert.ok(receipt.appeared.some(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE' && item.count === 1));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('verification reports not-fixed and stale inputs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-notfixed-'));
  try {
    const before = await scanText(root, source);
    const finding = before.findings.find(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    const noop = { ...finding.fixPlan, edits: [{ start: 0, end: 0, expectedText: '', newText: '' }] };
    const afterRun = await scanText(root, source);
    const notFixed = verifyFix({ file, ruleId: finding.ruleId, findingId: finding.id, plan: noop,
      beforeText: source, afterText: source, beforeFindings: references(before),
      afterRun: { findings: references(afterRun), contentHash: contentHash(source) } });
    assert.equal(notFixed.status, 'not-fixed');
    const stale = verifyFix({ file, ruleId: finding.ruleId, findingId: finding.id, plan: finding.fixPlan,
      beforeText: source, afterText: source, beforeFindings: references(before),
      afterRun: { findings: references(afterRun), contentHash: contentHash('other') } });
    assert.equal(stale.status, 'stale');
    const stalePlan = verifyFix({ file, ruleId: finding.ruleId, findingId: finding.id, plan: finding.fixPlan,
      beforeText: `${source}\n`, afterText: source, beforeFindings: references(before),
      afterRun: { findings: references(afterRun), contentHash: contentHash(source) } });
    assert.equal(stalePlan.status, 'stale');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('fix targets reject path escape, symlinks and directories', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-path-'));
  try {
    await fs.mkdir(path.join(root, 'entry/src/main/ets'), { recursive: true });
    await fs.writeFile(path.join(root, file), source);
    await fs.symlink(path.join(root, file), path.join(root, 'entry/src/main/ets/Linked.ets'));
    assert.equal(await resolveFixTarget(root, file), await fs.realpath(path.join(root, file)));
    await assert.rejects(resolveFixTarget(root, '../outside.ets'), /FIX_PATH/);
    await assert.rejects(resolveFixTarget(root, 'entry/src/main/ets/Linked.ets'), /FIX_PATH/);
    await assert.rejects(resolveFixTarget(root, 'entry/src/main/ets'), /FIX_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
