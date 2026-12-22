import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';

/**
 * The official builder writes a tar with per-build mtimes. That makes the HAR
 * hash change whenever a host test rebuilds the fixture, which in turn makes
 * the packaged HAR and the plugin JAR diverge. Normalize the archive so the
 * same sources produce the same bytes and the release evidence stays bindable.
 */
function normalizeHar(source, destination, root) {
  const stage = fs.mkdtempSync(path.join(root, 'build/kit-normalize-'));
  try {
    execFileSync('tar', ['-xzf', source, '-C', stage], { stdio: 'ignore', windowsHide: true });
    const entries = execFileSync('tar', ['-tf', source], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
      .trim().split('\n').filter(Boolean).sort();
    // OHPM 校验包内 changelog.md 必须包含当前版本段落；统一以仓库根 CHANGELOG.md 为来源，
    // 避免 Debug Kit 子目录变更日志落后于产品版本导致中心仓发布被拒绝。
    const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')
      .replace(/^# .*\r?\n/, '# Changelog\n');
    fs.writeFileSync(path.join(stage, 'package/changelog.md'), changelog);
    const fixed = new Date('2000-01-01T00:00:00Z');
    for (const entry of entries) {
      const file = path.join(stage, entry);
      if (fs.existsSync(file)) fs.utimesSync(file, fixed, fixed);
    }
    const list = path.join(stage, '.har-entries');
    fs.writeFileSync(list, entries.join('\n') + '\n');
    const tar = execFileSync('tar', ['-cf', '-', '-n', '-C', stage, '-T', list],
      { maxBuffer: 128 * 1024 * 1024, windowsHide: true });
    fs.writeFileSync(destination, gzipSync(tar, { mtime: 0 }));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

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
    changeLog: hash(fs.readFileSync(path.join(root, 'CHANGELOG.md'))),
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
  normalizeHar(output, har, root);
  fs.writeFileSync(stamp, JSON.stringify({ identity, har: hash(fs.readFileSync(har)) }, null, 2));
  return har;
}
