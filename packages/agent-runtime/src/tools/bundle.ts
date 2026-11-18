import fs from 'node:fs/promises';
import path from 'node:path';

/** Bundle name comes from the project, never from a device query that could pick another app. */
export async function projectBundleName(root: string): Promise<string | undefined> {
  const file = path.join(root, 'AppScope', 'app.json5');
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return undefined;
    const text = await fs.readFile(file, 'utf8');
    // app.json5 may quote the key (`"bundleName":`) or leave it bare.
    return /["']?bundleName["']?\s*:\s*['"]([A-Za-z][\w.]*)['"]/.exec(text)?.[1];
  } catch { return undefined; }
}
