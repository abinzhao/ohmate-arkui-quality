import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, contentHash } from '../../contracts/src/index.ts';
import { scan } from '../../core/src/index.ts';
import { fixCommand } from '../../cli/src/fix.ts';
import { renderText } from '../../cli/src/render.ts';
import { inverseEdits, renderFixDiff } from '../../cli/src/fix-diff.ts';
import { PassThrough } from 'node:stream';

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

async function cliFixture(run, text = "header 😀\r\nold\r\nkeep\r\nold\r\nlast") {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-fix-review-')));
  const target = path.join(root, 'Example.ets');
  const backupDir = path.join(root, '.quallens/fix-backups');
  const edits = [...text.matchAll(/old/g)].map(match => ({
    start: match.index, end: match.index + 3, expectedText: 'old', newText: 'new'
  }));
  const finding = { id: 'example', file: 'Example.ets', ruleId: 'RULE', message: 'example',
    fixCapability: 'safe-local', fixPlan: { file: 'Example.ets', revision: '1', contentHash: contentHash(text), edits } };
  const after = text.replaceAll('old', 'new');
  await fs.writeFile(target, text);
  const io = { input: new PassThrough(), output: new PassThrough(), error: new PassThrough(),
    signal: new AbortController().signal };
  let approvalOutput = '';
  io.error.on('data', chunk => { approvalOutput += chunk.toString(); });
  const host = { root, async call() {
    const current = await fs.readFile(target, 'utf8');
    return { status: 'completed', data: { contentHash: contentHash(current), findings: current === text ? [finding] : [] } };
  } };
  const invoke = (action, approve, hook = () => 'approve') => fixCommand({
    name: `fix ${action}`, options: { file: 'Example.ets', apply: approve }, args: []
  }, host, { interactive: true, approve(request, respond) { respond(hook(request)); } }, io);
  try { await run({ root, target, backupDir, text, after, invoke, host, approvalOutput: () => approvalOutput }); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('CLI text and approval show both line changes; machine preview keeps its fields', async () => {
  await cliFixture(async ({ target, after, text, invoke, approvalOutput }) => {
    const result = await invoke('preview', false);
    const output = renderText('fix preview', result, 'test');
    assert.match(output, /--- a\/Example\.ets\n\+\+\+ b\/Example\.ets/);
    assert.equal([...output.matchAll(/^-old.*\n\+new/gm)].length, 2);
    assert.equal(await fs.readFile(target, 'utf8'), text);
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(result))).sort(), ['code', 'data', 'missing', 'schemaVersion', 'status']);
    assert.equal((await invoke('apply', true)).status, 'completed');
    assert.ok(approvalOutput().includes(output.slice(output.indexOf('--- a/')).trimEnd()));
    assert.equal(await fs.readFile(target, 'utf8'), after);
    assert.equal((await invoke('revert', true)).status, 'completed');
    assert.match(approvalOutput(), /^-new.*\n\+old/m);
    assert.equal(await fs.readFile(target, 'utf8'), text);
  });
});

test('CLI apply and revert preserve edits made while waiting for approval', async () => {
  const { writeFileSync } = await import('node:fs');
  await cliFixture(async ({ target, text, after, invoke }) => {
    const whileWaiting = value => () => { writeFileSync(target, value); return 'approve'; };
    await assert.rejects(invoke('apply', true, whileWaiting(text + '!')), /FIX_SOURCE_CHANGED/);
    assert.equal(await fs.readFile(target, 'utf8'), text + '!');
    await fs.writeFile(target, text);
    await invoke('apply', true);
    await assert.rejects(invoke('revert', true, whileWaiting(after + '!')), /FIX_SOURCE_CHANGED/);
    assert.equal(await fs.readFile(target, 'utf8'), after + '!');
  });
});

test('CLI never writes source if the undo record cannot be prepared or approval is denied', async () => {
  await cliFixture(async ({ target, text, backupDir, invoke }) => {
    await fs.mkdir(path.dirname(backupDir), { recursive: true });
    await fs.writeFile(backupDir, 'not a directory');
    await assert.rejects(invoke('apply', true), /FIX_BACKUP/);
    assert.equal(await fs.readFile(target, 'utf8'), text);
    await assert.rejects(invoke('apply', true, () => 'reject'), /APPROVAL_REJECTED/);
    assert.equal(await fs.readFile(target, 'utf8'), text);
  });
});

test('CLI rejects an expired approval and replacement of the target even with identical bytes', async () => {
  const { writeFileSync, renameSync } = await import('node:fs');
  await cliFixture(async ({ target, text, invoke }) => {
    await assert.rejects(invoke('apply', true, request => {
      request.expiresAt = Date.now() - 1;
      return 'approve';
    }), /APPROVAL_EXPIRED/);
    assert.equal(await fs.readFile(target, 'utf8'), text);
    await assert.rejects(invoke('apply', true, () => {
      writeFileSync(target + '.replacement', text);
      renameSync(target + '.replacement', target);
      return 'approve';
    }), /FIX_SOURCE_CHANGED/);
    assert.equal(await fs.readFile(target, 'utf8'), text);
  });
});

test('CLI keeps the rollback available when the rescan fails', async () => {
  await cliFixture(async ({ target, text, after, backupDir, invoke, host }) => {
    const scan = host.call;
    host.call = async () => {
      if (await fs.readFile(target, 'utf8') !== text) throw Error('fixture rescan failed');
      return scan();
    };
    const applied = await invoke('apply', true);
    assert.equal(applied.status, 'incomplete');
    assert.equal(applied.data.verification.status, 'unverified');
    assert.equal(await fs.readFile(target, 'utf8'), after);
    assert.equal((await fs.readdir(backupDir)).length, 1);
    await invoke('revert', true);
    assert.equal(await fs.readFile(target, 'utf8'), text);
  });
});

test('CLI will preview a read-only source without offering to apply', { skip: process.platform === 'win32' }, async () => {
  await cliFixture(async ({ target, text, invoke, approvalOutput }) => {
    await fs.chmod(target, 0o444);
    assert.equal((await invoke('preview', false)).status, 'completed');
    await assert.rejects(invoke('apply', true), /FIX_READ_ONLY/);
    assert.equal(approvalOutput(), '');
    assert.equal(await fs.readFile(target, 'utf8'), text);
  });
});

test('line diff identifies inserted, removed and changed EOF lines in both directions', () => {
  const before = '甲😀\nremove\nkeep\nend', after = 'first\n甲😀\nkeep\nfinish\n';
  const edits = [
    { start: 0, end: 0, expectedText: '', newText: 'first\n' },
    { start: before.indexOf('remove'), end: before.indexOf('keep'), expectedText: 'remove\n', newText: '' },
    { start: before.indexOf('end'), end: before.length, expectedText: 'end', newText: 'finish\n' }
  ];
  assert.equal(renderFixDiff('F.ets', before, after, edits), [
    '--- a/F.ets', '+++ b/F.ets', '@@ -0,0 +1,1 @@', '+first', '@@ -2,1 +2,0 @@', '-remove',
    '@@ -4,1 +4,1 @@', '-end', '\\ No newline at end of file', '+finish'
  ].join('\n'));
  assert.match(renderFixDiff('F.ets', after, before, inverseEdits(edits)), /^-finish\n\+end\n\\ No newline at end of file$/m);
});

test('CLI diff masks multiline credential fixtures and terminal controls', () => {
  const marker = 'PRIVATE' + ' KEY';
  const before = `-----BEGIN ${marker}-----\nSYNTHETIC-PLACEHOLDER\n-----END ${marker}-----\n`;
  const start = before.indexOf('SYNTHETIC');
  const edits = [{ start, end: start + 9, expectedText: 'SYNTHETIC', newText: 'REPLACED' }];
  const after = before.replace('SYNTHETIC', 'REPLACED');
  const output = renderFixDiff('fixture.ets', before, after, edits);
  assert.match(output, /脱敏/);
  assert.doesNotMatch(output, /SYNTHETIC|REPLACED|PLACEHOLDER/);
  assert.match(renderFixDiff('fixture.ets', 'old', '\x1b[2J', [
    { start: 0, end: 3, expectedText: 'old', newText: '\x1b[2J' }
  ]), /\+\\u001b\[2J/);
});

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
