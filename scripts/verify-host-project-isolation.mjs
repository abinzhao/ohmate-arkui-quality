import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendHost } from './host-command.mjs';

const folder = process.env.OHMATE_HOST_OUTPUT;
const first = process.env.OHMATE_ISOLATION_FIRST;
const second = process.env.OHMATE_ISOLATION_SECOND;
assert.ok(folder && first && second && first !== second);
for (const name of [first, second]) assert.match(name, /^project-[a-z0-9-]+$/);
const prefix = `project-isolation-${Date.now()}`;
const hash = value => createHash('sha256').update(value).digest('hex');
const result = { status: 'incomplete', cases: [], observations: [] };
async function host(op, project, values = {}) {
  const response = await sendHost({ op, project, ...values }, folder);
  assert.equal(response.status, 'completed', response.error);
  result.observations.push({
    op, project, context: response.data?.projectContext,
    tasks: response.data?.taskDetails, hash: hash(JSON.stringify(response))
  });
  return response.data;
}
async function ready(project) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const state = await host('state', project);
    if (state.controls?.includes('New Window enabled=true showing=true')) {
      await host('click', project, { text: 'New Window' }); continue;
    }
    if (state.controls?.includes('Trust Project enabled=true showing=true')) {
      await host('click', project, { text: 'Trust Project' }); continue;
    }
    if (state.taskDetails && !state.taskDetails.some(t => ['queued', 'running'].includes(t.status))) return state;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('ISOLATION_IDLE_TIMEOUT');
}
async function context(project) {
  await host('context', project);
  const state = await ready(project);
  assert.equal(state.projectContext?.status, 'ready', 'Establish a current context before the edit');
  return state;
}
const sources = new Map();
try {
  result.pluginZipHash = hash(await fs.readFile(new URL('../adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip', import.meta.url)));
  for (const project of [first, second]) {
    await host('open-project', project); await ready(project);
    await host('preferences', project, { automatic: false });
    await host('open', project, { file: 'hvigorfile.ts' });
    const state = await host('state', project, { file: 'hvigorfile.ts' });
    const saved = await fs.readFile(path.join(folder, project, 'hvigorfile.ts'), 'utf8');
    assert.equal(state.document, saved.replace(/\r\n?/g, '\n'),
      'Use saved, disposable fixtures; do not overwrite pre-existing unsaved edits');
    sources.set(project, state.document);
  }
  for (const [owner, observer] of [[first, second], [second, first]]) {
    const before = await context(observer);
    await context(owner);
    await host('edit', owner, { file: 'hvigorfile.ts', text: sources.get(owner) + '\n// project isolation acceptance\n' });
    const after = await host('state', observer);
    assert.deepEqual(after.projectContext, before.projectContext, 'Editing another project invalidated this project context');
    assert.deepEqual(after.taskDetails, before.taskDetails, 'Editing another project changed this project tasks');
    assert.ok((await host('state', owner)).projectContext == null,
      'Editing the owning project must still invalidate its context');
    result.cases.push(`configuration-document-isolated-${owner}`);
    await host('edit', owner, { file: 'hvigorfile.ts', text: sources.get(owner) });
  }
  await host('scan-project', first);
  const scanned = await ready(first);
  assert.equal(scanned.taskDetails.at(-1)?.inputEligible, true, 'Require a current project report');
  const marker = `.hvigor/ohmate-isolation-${Date.now()}/marker.txt`;
  await fs.mkdir(path.dirname(path.join(folder, first, marker)), { recursive: true });
  await fs.writeFile(path.join(folder, first, marker), 'acceptance marker\n');
  await host('open', first, { file: marker });
  const refreshed = await host('state', first);
  assert.equal(refreshed.taskDetails.at(-1)?.inputEligible, true, 'Hvigor cache refresh invalidated the source report');
  result.cases.push('hvigor-cache-vfs-refresh-preserves-current-project-report');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = String(error); process.exitCode = 1;
} finally {
  for (const [project, text] of sources) await host('edit', project, { file: 'hvigorfile.ts', text });
  const file = path.join(folder, `${prefix}-result.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ status: result.status, cases: result.cases, error: result.error, file }));
}
