import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

/** Core先构建出本地Hvigor消费者，再由官方CLI产出HAR，避免干净检出依赖旧二进制。 */
export function ensureKit(root) {
  const project = path.join(root, 'packages/OHMateDebugKit');
  const har = path.join(root, 'build/kit-distribution.har');
  const stamp = path.join(root, 'build/kit-input.json');
  const omitted = new Set(['build', '.hvigor', 'oh_modules', '.ohmate', '.idea', '.git', '.preview', '.test',
    'entry', 'ohosTest', 'BuildProfile.ets', '.DS_Store']);
  const files = [];
  function collect(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (omitted.has(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) collect(file);
      else if (entry.isFile()) files.push([path.relative(project, file), hash(fs.readFileSync(file))]);
      else throw Error('KIT_SOURCE: 发行源码只允许普通文件和目录');
    }
  }
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  collect(project);
  const cliVersion = execFileSync('devecocli', ['--version'], { encoding: 'utf8', timeout: 15000 }).trim();
  const plugin = fs.readFileSync(path.join(root, 'build/node/hvigor-plugin.cjs'));
  const identity = hash(JSON.stringify({ files, cliVersion, plugin: hash(plugin),
    builder: hash(fs.readFileSync(import.meta.filename)) }));
  if (fs.existsSync(stamp) && fs.existsSync(har)) {
    const previous = JSON.parse(fs.readFileSync(stamp, 'utf8'));
    if (previous.identity === identity && previous.har === hash(fs.readFileSync(har))) return har;
  }
  // 临时编译工程只包含产品源码，并在成功与失败时回收。
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ohmate-kit-compile-'));
  try {
    const isolatedProject = path.join(workspace, 'packages/OHMateDebugKit');
    fs.cpSync(project, isolatedProject, { recursive: true, filter: candidate =>
      !path.relative(project, candidate).split(path.sep).some(part => omitted.has(part)) });
    fs.mkdirSync(path.join(workspace, 'build/node'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'build/node/hvigor-plugin.cjs'), plugin);
    execFileSync('devecocli', ['build', '--modules', 'debugkit', '--build-mode', 'debug'],
      { cwd: isolatedProject, stdio: 'inherit', timeout: 180000 });
    const output = path.join(isolatedProject, 'debugkit/build/default/outputs/default/debugkit.har');
    if (!fs.existsSync(output)) throw Error('KIT_MISSING: 官方构建未输出HAR');
    fs.copyFileSync(output, har);
    fs.writeFileSync(stamp, JSON.stringify({ identity, har: hash(fs.readFileSync(har)) }, null, 2));
    return har;
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}
