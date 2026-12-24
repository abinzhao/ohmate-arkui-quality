import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { constants } from 'node:fs';
import { ModelSettingsStore } from '../../agent-runtime/src/storage/model-settings.ts';

/** 测试凭据只进入隔离主目录，或由调用方显式提供为内存字节。 */
export async function isolatedModelSettings(t, provider, value, id = 'fixture') {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-model-test-'));
  const previous = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  const dispose = async () => {
    if (previous === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = previous;
    await fs.rm(home, { recursive: true, force: true });
  };
  t?.after(dispose);
  const secret = Buffer.from(value);
  try {
    const project = path.join(home, 'project');
    await fs.mkdir(project);
    const store = new ModelSettingsStore(home);
    await store.update(project, 0, [{ id, name: id, provider }], id,
      { modelId: id, action: 'replace', apiKey: secret.toString('utf8') });
    return { home, dispose, store };
  } catch (error) { await dispose(); throw error; }
  finally { secret.fill(0); }
}

export const modelEntries = settings => settings.models.map(({ hasKey: _key, ...model }) => model);

export async function verificationModelKey(file = path.resolve('.local-model-key')) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > 4096 || (stat.mode & 0o077)) throw Error('MODEL_CREDENTIAL_FILE_PERMISSIONS');
    const bytes = await handle.readFile();
    try {
      const start = bytes.findIndex(byte => byte > 32);
      let end = bytes.length;
      while (end > 0 && bytes[end - 1] <= 32) end--;
      if (start < 0 || !bytes.subarray(start, end).every(byte => byte >= 33 && byte <= 126)) throw Error('MODEL_CREDENTIAL_FILE_FORMAT');
      return Buffer.from(bytes.subarray(start, end));
    } finally { bytes.fill(0); }
  } finally { await handle.close(); }
}
