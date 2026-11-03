import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Import only a verified upstream checkout/recovery; ordinary builds never fetch source.
const root = path.resolve(import.meta.dirname, '..');
const source = await fs.realpath(process.argv[2]);
const manifest = JSON.parse(await fs.readFile(path.join(source, 'manifest.json'), 'utf8'));
if (manifest.repository !== 'https://gitcode.com/HarmonyOS_Skills/harmonyos-agent-skills' ||
    manifest.revision !== '6d88e37ccf2c7c546c5baff7c9c54c0aa88b8d20' || manifest.files.length !== 27)
  throw Error('UPSTREAM_IDENTITY');
const target = path.join(root, 'packages/toolchain/resources/heavy');
for (const file of manifest.files) {
  if (!/^[\w./-]+$/.test(file.path) || file.path.split('/').some(p => !p || p === '..' || p === '.'))
    throw Error('UPSTREAM_PATH');
  const original = path.join(source, file.path);
  if (!(await fs.lstat(original)).isFile()) throw Error('UPSTREAM_FILE');
  const bytes = await fs.readFile(original);
  if (bytes.length !== file.bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256 ||
      bytes.subarray(0, 50).toString().startsWith('version https://git-lfs.github.com/spec/v1'))
    throw Error(`UPSTREAM_HASH: ${file.path}`);
  const output = path.join(target, file.path);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, bytes, { flag: 'wx' });
}
await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(`Imported ${manifest.files.length} hash-verified upstream files`);
