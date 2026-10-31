import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';
const exec = promisify(execFile);
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const root = process.env.OHMATE_HOST_PROJECT;
assert.ok(root && path.resolve(root).startsWith(path.resolve(folder) + path.sep), 'HOST_PROJECT_REQUIRED');
const project = path.basename(root), prefix = `integration-sync-${Date.now()}`;
const cases = [], observations = [], durations = [];
let sequence = 0;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function host(op, values = {}) {
  const result = await sendHost({ op, project, ...values, id: `${prefix}-${++sequence}` }, folder);
  observations.push({ op, values, result });
  assert.equal(result.status, 'completed', result.error);
  return result.data;
}
async function until(test) {
  const deadline = Date.now() + 210000;
  while (Date.now() < deadline) {
    const state = await host('state');
    if (!state.taskDetails && state.controls?.includes('Trust Project')) {
      await host('click', { text: 'Trust Project' });
      continue;
    }
    if (test(state)) return state;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('INTEGRATION_SYNC_TIMEOUT');
}
const idle = () => until(s => s.taskDetails && !s.taskDetails.some(t => ['queued', 'running'].includes(t.status)));
async function preview(action = 'apply') {
  await host('integration', { action });
  const state = await idle();
  assert.equal(state.taskDetails.at(-1).status, 'completed', state.taskDetails.at(-1).message);
  if (action === 'recover') {
    const recovery = state.lastResult.data.files.find(file => file.path === '.ohmate/recovery.json');
    if (recovery?.expectedText && Buffer.byteLength(recovery.expectedText) > 65536) {
      const digest = hash(recovery.expectedText);
      const rendered = await until(s => s.ui?.readerText?.includes(digest));
      assert.ok(rendered.ui.readerText.length < 16000, 'Recovery journal must render a bounded summary');
      assert.ok(!rendered.ui.readerText.includes(recovery.expectedText), 'Do not render the raw journal as a single JSON string');
      if (!cases.includes('large-recovery-journal-readable-summary-and-responsive-host'))
        cases.push('large-recovery-journal-readable-summary-and-responsive-host');
    }
  }
  return state.lastResult.data;
}
async function apply() {
  await host('apply-integration');
  const state = await idle(), task = state.taskDetails.at(-1);
  assert.equal(task.status, 'completed', task.message);
  durations.push(task.uiMutationMs);
  assert.equal(await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false), false);
  return state;
}
async function context() {
  await host('context'); const state = await idle();
  assert.equal(state.projectContext?.status, 'ready', state.taskDetails.at(-1).message);
}
async function sync() {
  await host('sync'); return (await idle()).taskDetails.at(-1);
}
async function edit(file, text, save = false) {
  // Apply fixture edits through the real Document, then explicitly save. A disk
  // write followed by open returns before DevEco's deferred Document reload.
  await host('open', { file }); await host('edit', { file, text });
  if (save) await host('save');
}
const source = 'entry/src/main/ets/pages/Index.ets';
const packageFile = 'oh-package.json5';
let originalSource, originalPackage, baseline, baselineDisk;
try {
  await idle(); await host('preferences', { automatic: false }); await host('show');
  await host('open', { file: 'hvigorfile.ts' });
  originalSource = (await fs.readFile(path.join(root, source), 'utf8')).replace(/\r\n?/g, '\n');
  originalPackage = (await fs.readFile(path.join(root, packageFile), 'utf8')).replace(/\r\n?/g, '\n');
  if (await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false)) {
    await preview('recover'); await apply(); await host('save');
  }
  if (await fs.stat(path.join(root, '.ohmate/integration.json')).then(() => true, () => false)) {
    await preview('remove'); await apply(); await host('save');
  }
  baseline = (await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).replace(/\r\n?/g, '\n') + '\n// user integration note\n';
  await edit('hvigorfile.ts', baseline, true);
  baselineDisk = await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8');
  const first = await preview(); assert.equal(first.files.length, 3);
  const applied = await apply();
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), baselineDisk);
  assert.ok(applied.document.includes('ohmateQuality'));
  await host('undo');
  assert.equal((await host('state')).document, baseline);
  await assert.rejects(fs.stat(path.join(root, '.ohmate/integration.json')), /ENOENT/);
  await host('redo'); await host('save');
  assert.equal((await preview()).files.length, 0);
  cases.push('initial-background-apply-no-save-undo-redo-repeat-preserves-user-text');
  // Cached lock Documents must reload before a subsequent context request takes
  // its snapshot; both VFS and Document events originate from real ohpm writes.
  for (const file of ['oh-package-lock.json5', 'entry/oh-package-lock.json5']) {
    if (await fs.stat(path.join(root, file)).then(() => true, () => false)) await host('open', { file });
  }
  await context(); assert.equal((await sync()).status, 'completed');
  await context();
  cases.push('real-ohpm-install-then-hvigor-sync-completed');
  await edit(source, originalSource + '\n// unsaved sync verification\n');
  const unsaved = await sync();
  assert.equal(unsaved.status, 'failed'); assert.match(unsaved.message, /未保存/);
  assert.equal((await host('state')).document, originalSource + '\n// unsaved sync verification\n');
  await edit(source, originalSource, true);
  // 有效工程配置中的不存在本地依赖使真正ohpm阶段失败，不能启动后续sync。
  const brokenPackage = originalPackage.replace(/"dependencies"\s*:\s*\{/, '"dependencies": { "@ohmate/missing-verification": "file:./missing-verification",');
  assert.notEqual(brokenPackage, originalPackage);
  await edit(packageFile, brokenPackage, true); await context();
  const failed = await sync();
  assert.equal(failed.status, 'failed'); assert.match(failed.message, /安装依赖 exit [1-9]/);
  assert.ok(!failed.message.includes('同步配置 exit'));
  await edit(packageFile, originalPackage, true); await context();
  cases.push('unsaved-refused-and-real-dependency-failure-stops-next-phase');
  await host('sync');
  const running = await until(s => s.taskDetails.at(-1).childPid);
  const child = running.taskDetails.at(-1).childPid;
  await host('cancel'); assert.equal((await idle()).taskDetails.at(-1).status, 'cancelled');
  await until(() => { try { process.kill(child, 0); return false; } catch (e) { return e.code === 'ESRCH'; } });
  await host('sync'); await until(s => s.taskDetails.at(-1).childPid);
  await edit(source, originalSource + '\n// input changed during sync\n');
  assert.equal((await idle()).taskDetails.at(-1).status, 'incomplete');
  await edit(source, originalSource, true); await context();
  cases.push('real-sync-process-cancel-release-and-source-change-incomplete');
  await host('open', { file: 'hvigorfile.ts' });
  const installedDisk = await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8');
  const installed = installedDisk.replace(/\r\n?/g, '\n');
  await preview('remove');
  await host('apply-integration-cancel');
  assert.equal((await idle()).taskDetails.at(-1).status, 'cancelled');
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), installedDisk);
  await assert.rejects(fs.stat(path.join(root, '.ohmate/recovery.json')), /ENOENT/);
  await preview('remove'); await host('apply-integration-conflict');
  const conflict = (await idle()).taskDetails.at(-1);
  assert.ok(['failed', 'cancelled'].includes(conflict.status));
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), installedDisk);
  assert.equal((await host('state')).document, installed + '\n// changed while integration prepared\n');
  await edit('hvigorfile.ts', installed, true);
  if (await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false)) {
    await preview('recover'); await apply();
  }
  const sidecar = '.ohmate/hvigor-plugin.cjs';
  const sidecarBytes = await fs.readFile(path.join(root, sidecar));
  await preview('remove');
  await host('apply-integration-conflict', { file: sidecar });
  const sidecarConflict = (await idle()).taskDetails.at(-1);
  assert.ok(['failed', 'cancelled'].includes(sidecarConflict.status), sidecarConflict.message);
  const changedSidecar = await fs.readFile(path.join(root, sidecar));
  assert.equal(changedSidecar.length, sidecarBytes.length);
  assert.notEqual(hash(changedSidecar), hash(sidecarBytes));
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), installedDisk);
  await fs.writeFile(path.join(root, sidecar), sidecarBytes); await host('open', { file: sidecar });
  if (await fs.stat(path.join(root, '.ohmate/recovery.json')).then(() => true, () => false)) {
    await preview('recover'); await apply();
  }
  await host('open', { file: 'hvigorfile.ts' });
  cases.push('apply-cancel-and-preview-change-preserve-source-and-recovery');
  cases.push('same-size-managed-vfs-change-refused-without-overwriting-user-content');
  await preview('remove'); await apply(); await host('save');
  assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), baselineDisk);
  // 从之前实际构建的候选包建立升级输入；不伪造不存在的已发行版本。
  const oldZip = path.join(folder, 'quality-bundle-before-current-261.zip');
  const old = await fs.mkdtemp(path.join(folder, 'upgrade-bundle-'));
  await exec('/usr/bin/unzip', ['-q', oldZip, '-d', old]);
  const oldManifest = JSON.parse(await fs.readFile(path.join(old, 'manifest.json'), 'utf8'));
  await exec(process.execPath, [path.join(old, 'restore.mjs'), root, 'apply', 'default', '--apply']);
  await host('open', { file: 'hvigorfile.ts' });
  const upgrade = await preview(); assert.equal(upgrade.files.length, 2);
  const previousPackage = await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'));
  await apply();
  assert.notEqual(hash(await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'))), hash(previousPackage));
  await host('undo');
  assert.equal(hash(await fs.readFile(path.join(root, '.ohmate/hvigor-plugin.cjs'))), hash(previousPackage));
  await host('redo'); await host('save');
  assert.equal((await preview()).files.length, 0);
  assert.ok((await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).includes('// user integration note'));
  cases.push('actual-earlier-candidate-content-upgrade-undo-redo-and-idempotence');
  await context(); assert.equal((await sync()).status, 'completed');
  await host('state', { screenshot: true });
  const report = { status: 'passed', cases, observations, uiMutationMs: durations,
    earlierBundle: { hash: hash(await fs.readFile(oldZip)), manifest: oldManifest },
    limitations: ['升级是两个实际0.1.0候选之间的内容升级；没有已发行跨版本历史',
      '受控工程及不存在的本地依赖仅用于故障验收；物理断电不在此次验证范围'] };
  await fs.writeFile(path.join(folder, 'integration-sync-result.json'), JSON.stringify(report, null, 2));
  console.log(cases.map(c => `${c}: passed`).join('\n'));
} catch (error) {
  await fs.writeFile(path.join(folder, 'integration-sync-result.json'), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
