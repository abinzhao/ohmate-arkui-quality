import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT, root = process.env.OHMATE_HOST_PROJECT;
assert.ok(folder && root && path.resolve(root).startsWith(path.resolve(folder) + path.sep));
const prefix = `build-options-${Date.now()}`, observations = [], cases = [];
let sequence = 0;
async function host(op, values = {}) {
  const result = await sendHost({ op, project: path.basename(root), ...values, id: `${prefix}-${++sequence}` }, folder);
  assert.equal(result.status, 'completed', result.error);
  observations.push({ op, preferences: result.data.preferences, ui: result.data.ui?.page });
  return result.data;
}
try {
  await host('show');
  await host('ui', { page: 'settings', settingsSection: 'tools' });
  for (const [modeIndex, mode] of ['debug', 'release'].entries()) {
    for (const [requestIndex, request] of ['auto', 'on', 'off'].entries()) {
      await host('combo', { name: 'ohmate.settings-build-mode', index: modeIndex });
      await host('combo', { name: 'ohmate.settings-kit-request', index: requestIndex });
      let state = await host('state');
      assert.ok(state.preferences.includes(`buildMode=${mode}`));
      assert.ok(state.preferences.includes(`debugKitRequest=${request}`));
      await host('ui', { page: 'home' });
      state = await host('ui', { page: 'settings', settingsSection: 'tools' });
      assert.ok(state.preferences.includes(`buildMode=${mode}`));
      assert.ok(state.preferences.includes(`debugKitRequest=${request}`));
      cases.push(`${mode}-${request}-saved-on-selection-and-reloaded`);
    }
  }
  await host('combo', { name: 'ohmate.settings-build-mode', index: 0 });
  await host('combo', { name: 'ohmate.settings-kit-request', index: 0 });
  await host('state', { screenshot: true });
  const result = path.join(folder, `${prefix}-result.json`);
  await fs.writeFile(result, JSON.stringify({ status: 'passed', cases, observations,
    limitations: ['原生设置验收；debug/release的实际构建策略另见verify:kit-build与ReleaseGuard结果。'] }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases, result }));
} catch (error) {
  await fs.writeFile(path.join(folder, `${prefix}-result.json`), JSON.stringify({ status: 'failed', cases, observations, error: String(error) }, null, 2));
  throw error;
}
