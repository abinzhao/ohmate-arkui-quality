import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, contentHash } from '../../contracts/src/index.ts';
import { scan } from '../../core/src/index.ts';

const file = 'entry/src/main/ets/QuickFixCase.ets';
const source = await fs.readFile(path.resolve(process.cwd(),
  'packages/QualLensDebugKit/validation/acceptance/dataset/inputs/arkui-state.ets'), 'utf8');

function snapshots(text) {
  return [{ file, text, revision: 'quickfix', contentHash: contentHash(text) }];
}

function scanText(projectRoot, text) {
  return scan({ projectRoot, files: snapshots(text), scanScope: 'current-file', targetApi: 26,
    maxDepth: 5, maxBuildComponents: 80, configurationHash: 'quickfix' });
}

const selfAssign = run => run.findings.filter(f => f.ruleId === 'ARKUI-STATE-SELF-ASSIGN');

test('safe-local Quick Fix preview, apply, re-scan and undo are closed and reproducible', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-quickfix-'));
  try {
    const first = await scanText(root, source);
    const finding = selfAssign(first)[0];
    assert.ok(finding, 'self assignment finding is available');
    assert.equal(finding.fixCapability, 'safe-local');
    assert.ok(finding.fixPlan?.edits.length, 'fix plan is generated');
    assert.equal(finding.fixPlan.revision, 'quickfix');
    assert.equal(finding.fixPlan.contentHash, contentHash(source));

    const preview = applyEdits(source, finding.fixPlan.revision, finding.fixPlan);
    assert.ok(!preview.split('\n').some(line => line.trim() === 'this.count = this.count;'),
      'preview removes the assignment line');
    const edit = finding.fixPlan.edits[0];
    assert.equal(preview.length, source.length - edit.expectedText.length + edit.newText.length);

    const second = await scanText(root, preview);
    assert.equal(selfAssign(second).length, 0, 're-scan verifies the finding is gone');

    const restored = await scanText(root, source);
    assert.equal(selfAssign(restored).length, 1, 'undo source restores the finding');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('duplicate literal attribute Quick Fix removes only the trailing assignment', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-quickfix-duplicate-'));
  try {
    const text = `@ComponentV2\nstruct DuplicateCase {\n  build() {\n    Column() {\n` +
      `      Text('a').width(100).width(100)\n    }\n  }\n}\n`;
    const first = await scanText(root, text);
    const finding = first.findings.find(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
    assert.ok(finding, 'duplicate attribute finding is available');
    assert.equal(finding.fixCapability, 'safe-local');
    assert.equal(finding.fixPlan?.revision, 'quickfix');
    const preview = applyEdits(text, finding.fixPlan.revision, finding.fixPlan);
    assert.equal(preview, text.replace("Text('a').width(100).width(100)", "Text('a').width(100)"));
    const second = await scanText(root, preview);
    assert.equal(second.findings.filter(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 0);
    const restored = await scanText(root, text);
    assert.equal(restored.findings.filter(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('stale Quick Fix plan is rejected before any partial edit', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-quickfix-stale-'));
  try {
    const first = await scanText(root, source);
    const finding = selfAssign(first)[0];
    assert.ok(finding.fixPlan);
    assert.throws(() => applyEdits(`${source}\n`, finding.fixPlan.revision, finding.fixPlan), /STALE/);
    assert.throws(() => applyEdits(source, 'changed-revision', finding.fixPlan), /STALE/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
