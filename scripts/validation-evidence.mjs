import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const items = ['stream-refresh', 'approval-during-stream', 'cancel-stops-delta', 'result-replaces-delta', 'protocol-2.1-rejects-old', 'presentation-matrix'];
/** Development tests write private run evidence. Publishing is an explicit separate invocation. */
export async function validationEvidence(root, name, args = process.argv.slice(2)) {
  root = await fs.realpath(root);
  const at = args.indexOf('--evidence-output');
  const dir = path.resolve(root, at >= 0 ? args[at + 1] : `build/validation-evidence/${name}-${randomUUID()}`);
  const formal = path.join(root, 'packages/QualLensDebugKit/validation/evidence');
  if ((dir === formal || dir.startsWith(formal + path.sep)) && !args.includes('--publish-evidence')) throw Error('FORMAL_EVIDENCE_REQUIRES_PUBLISH');
  let current = path.parse(dir).root;
  for (const part of dir.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch(e => { if (e.code === 'ENOENT') return undefined; throw e; });
    if (stat?.isSymbolicLink() || stat && !stat.isDirectory()) throw Error('EVIDENCE_OUTPUT_PATH');
  }
  await fs.mkdir(path.join(dir, 'host-ui'), { recursive: true });
  const acceptance = path.join(dir, 'host-acceptance.json');
  try {
    await fs.writeFile(acceptance, JSON.stringify({ schemaVersion: 'quallens.host-evidence/2', generatedAt: new Date().toISOString(),
      package: {}, host: {}, items: items.map(id => ({ id, status: 'unverified', evidence: [], reason: 'No current run in this evidence directory' })) }, null, 2) + '\n', { flag: 'wx' });
  } catch (e) { if (e.code !== 'EEXIST') throw e; }
  return dir;
}
/** The single validation project has shared temporary config; isolated IDEs must still run serially. */
export async function validationHostLease(root) {
  const folder = path.join(root, 'build/validation-evidence'); await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'host.lock'), owner = { pid: process.pid, id: randomUUID() };
  let handle;
  try { handle = await fs.open(file, 'wx'); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const previousText = await fs.readFile(file, 'utf8'); const previous = JSON.parse(previousText);
    if (!Number.isSafeInteger(previous.pid) || previous.pid < 1 || typeof previous.id !== 'string') throw Error('HOST_VALIDATION_LOCK_CORRUPT');
    try { process.kill(previous.pid, 0); throw Error('HOST_VALIDATION_BUSY: another host validation owns the shared project'); }
    catch (status) { if (status.code !== 'ESRCH') throw status; }
    if (await fs.readFile(file, 'utf8') !== previousText) throw Error('HOST_VALIDATION_LOCK_CHANGED');
    await fs.unlink(file); handle = await fs.open(file, 'wx');
  }
  await handle.writeFile(JSON.stringify(owner)); await handle.close();
  const releaseOnExit = () => {
    try { const value = JSON.parse(fsSync.readFileSync(file, 'utf8')); if (value.pid === owner.pid && value.id === owner.id) fsSync.unlinkSync(file); }
    catch { /* Preserve damaged or changed locks; only an absent own file is routine. */ }
  };
  process.once('exit', releaseOnExit);
  return async () => {
    process.removeListener('exit', releaseOnExit);
    const current = JSON.parse(await fs.readFile(file, 'utf8'));
    if (current.id !== owner.id || current.pid !== owner.pid) throw Error('HOST_VALIDATION_OWNERSHIP');
    await fs.unlink(file);
  };
}
