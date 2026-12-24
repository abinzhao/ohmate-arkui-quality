import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { modelVault } from '../../agent-runtime/src/providers/vault.ts';
import { providerVaultId } from '../../agent-runtime/src/providers/credentials.ts';

/** 测试凭据只进入隔离主目录，或由调用方显式提供为内存字节。 */
export async function isolatedModelVault(t, provider, value) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-model-test-'));
  const previous = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  const dispose = async () => {
    modelVault.lock();
    if (previous === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = previous;
    await fs.rm(home, { recursive: true, force: true });
  };
  t?.after(dispose);
  const passphrase = randomBytes(24).toString('base64');
  const secret = Buffer.from(value);
  try {
    await modelVault.unlock(Buffer.from(passphrase));
    await modelVault.update(providerVaultId(provider), secret);
    return { home, passphrase, dispose };
  } catch (error) { await dispose(); throw error; }
  finally { secret.fill(0); }
}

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
