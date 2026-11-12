import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

/** Core先构建出本地Hvigor消费者，再由官方CLI产出HAR，避免干净检出依赖旧二进制。 */
export function ensureKit(root) {
  const env = { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' };
  const project = path.join(root, 'packages/QualLensDebugKit');
  const har = path.join(root, 'build/kit-distribution.har');
  const stamp = path.join(root, 'build/kit-input.json');
  const omitted = new Set(['build', '.hvigor', 'oh_modules', '.quallens', '.idea', '.git', '.preview', '.test',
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
  const cliVersion = execFileSync('devecocli', ['--version'], { encoding: 'utf8', timeout: 15000, env,
    shell: process.platform === 'win32', windowsHide: true }).trim();
  const plugin = fs.readFileSync(path.join(root, 'build/node/hvigor-plugin.cjs'));
  const identity = hash(JSON.stringify({ files, cliVersion, plugin: hash(plugin),
    builder: hash(fs.readFileSync(import.meta.filename)) }));
  if (fs.existsSync(stamp) && fs.existsSync(har)) {
    const previous = JSON.parse(fs.readFileSync(stamp, 'utf8'));
    if (previous.identity === identity && previous.har === hash(fs.readFileSync(har))) return har;
  }
  // HAR 与消费者共同使用唯一验证工程；构建产物留在被忽略的 build 目录。
  execFileSync('devecocli', ['build', '--modules', 'debugkit', '--build-mode', 'debug'],
    { cwd: project, stdio: 'inherit', timeout: 180000, env, shell: process.platform === 'win32', windowsHide: true });
  const output = path.join(project, 'debugkit/build/default/outputs/default/debugkit.har');
  if (!fs.existsSync(output)) throw Error('KIT_MISSING: 官方构建未输出HAR');
  fs.copyFileSync(output, har);
  fs.writeFileSync(stamp, JSON.stringify({ identity, har: hash(fs.readFileSync(har)) }, null, 2));
  return har;
}
