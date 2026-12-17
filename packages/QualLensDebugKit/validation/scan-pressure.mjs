import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
export const pressureSourceHash = '614399923eb8665ccb5d6d41303a24ea2e54eba4cba910bc2068fe9b565ddf8a';

// 在临时副本中生成原压力快照；分析写出的本地派生经验不会进入注册验证工程。
export async function scanPressure(repo, folder) {
  const kit = path.join(repo, 'packages/QualLensDebugKit'), projectRoot = path.join(await fs.realpath(folder), 'kit');
  await fs.mkdir(projectRoot);
  const tracked = spawnSync('git', ['ls-files', '-z', '--', 'packages/QualLensDebugKit'], { cwd: repo, encoding: 'utf8', timeout: 5000 });
  assert.equal(tracked.status, 0, tracked.stderr);
  const dirs = new Set(['AppScope', 'entry', 'largefixture', 'debugkit', 'hvigor']);
  const config = new Set(['AGENTS.md', 'build-profile.json5', 'oh-package.json5', 'oh-package-lock.json5', 'hvigorfile.ts', 'quallens.config.json5']);
  const created = new Set();
  for (const file of tracked.stdout.split('\0').filter(Boolean)) {
    const relative = path.relative(kit, path.join(repo, file)), [first] = relative.split(path.sep);
    if (!dirs.has(first) && !config.has(relative)) continue;
    if (!await fs.lstat(path.join(kit, relative)).then(stat => stat.isFile(), failure => {
      if (failure.code === 'ENOENT') return false; throw failure;
    })) continue;
    const to = path.join(projectRoot, relative), directory = path.dirname(to);
    if (!created.has(directory)) { await fs.mkdir(directory, { recursive: true }); created.add(directory); }
    await fs.copyFile(path.join(kit, relative), to);
  }
  const generator = path.join(folder, 'generate.mjs');
  await fs.writeFile(generator, (await fs.readFile(path.join(repo, 'scripts/generate-large-fixture.mjs'), 'utf8'))
    .replace("path.resolve(import.meta.dirname, '..')", 'import.meta.dirname'));
  const generated = spawnSync(process.execPath, [generator, '--count', '5000'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(generated.status, 0, generated.stderr);
  const directory = path.join(folder, 'packages/QualLensDebugKit/largefixture/src/main/ets/generated');
  const files = [];
  for (const name of (await fs.readdir(directory)).filter(file => file.endsWith('.ets')).sort()) {
    const text = await fs.readFile(path.join(directory, name), 'utf8');
    files.push({ file: `entry/src/main/ets/perf/${name}`, text, contentHash: hash(text), revision: 'performance-fixture' });
  }
  assert.equal(hash(JSON.stringify(files.map(file => [file.file, file.contentHash]))), pressureSourceHash);
  return { projectRoot, product: 'default', files, scanScope: 'project' };
}
