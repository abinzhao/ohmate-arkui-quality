import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const coreFiles = ['LICENSE', 'NOTICE', 'skills.json', 'bridge.mjs', 'ohmate.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'knowledge.json.gz', 'heavy-tools.json.gz', 'ohmate-debug-kit.har', 'restore.mjs'];
const equalNames = (actual, expected) => JSON.stringify(actual.toSorted()) === JSON.stringify(expected.toSorted());
async function ordinaryPath(root, relative) {
  let file = root;
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    try { if ((await fs.lstat(file)).isSymbolicLink()) throw Error(`DIST_PATH: ${relative}`); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
  }
}
export async function validateCore(root, version) {
  await ordinaryPath(root, 'build/node');
  const directory = path.join(root, 'build/node');
  const entries = await fs.readdir(directory, { withFileTypes: true });
  if (entries.some(entry => !entry.isFile()) || !equalNames(entries.map(entry => entry.name), [...coreFiles, 'manifest.json']))
    throw Error('DIST_FILES: Core目录含缺失或多余文件，请重新构建');
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== '1.0' || manifest.version !== version || manifest.kit?.available !== true ||
    manifest.kit.name !== '@ohmate/debug-kit' || manifest.kit.minimumApi !== 20 || manifest.kit.byteCodeHar !== true ||
    !equalNames(Object.keys(manifest.files ?? {}), coreFiles)) throw Error('DIST_MANIFEST');
  for (const name of coreFiles)
    if (hash(await fs.readFile(path.join(directory, name))) !== manifest.files[name]) throw Error(`DIST_HASH: ${name}`);
  return manifest;
}
function unzip(file, args) {
  return execFileSync('/usr/bin/unzip', [...args, file], { maxBuffer: 32 * 1024 * 1024 });
}
function contents(file, name) {
  return execFileSync('/usr/bin/unzip', ['-p', file, name], { maxBuffer: 32 * 1024 * 1024 });
}
const cliMetadata = version => JSON.stringify({
  name: '@ohmate/cli', version, description: 'OHMate local HarmonyOS quality tools',
  private: true, license: 'Apache-2.0', type: 'module', engines: { node: '>=22' },
  bin: { ohmate: 'runtime/ohmate.mjs' }, files: ['runtime/', 'README.md']
}, null, 2) + '\n';

/** npm installs the local artifact without registry dependencies or lifecycle scripts. */
export async function packageCli(root, destination, version) {
  await validateCore(root, version);
  const stage = await fs.mkdtemp(path.join(destination, 'cli-package-'));
  try {
    await fs.mkdir(path.join(stage, 'runtime'));
    for (const file of [...coreFiles, 'manifest.json'])
      await fs.copyFile(path.join(root, 'build/node', file), path.join(stage, 'runtime', file));
    await fs.chmod(path.join(stage, 'runtime/ohmate.mjs'), 0o755);
    await fs.writeFile(path.join(stage, 'package.json'), cliMetadata(version));
    await fs.copyFile(path.join(root, 'packages/agent-integrations/resources/README.md'), path.join(stage, 'README.md'));
    const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--offline',
      '--cache', path.join(stage, 'cache'), '--pack-destination', destination], { cwd: stage, encoding: 'utf8' }));
    const name = `ohmate-cli-${version}.tgz`;
    assert.equal(packed.length, 1);
    assert.equal(packed[0].filename, name);
    assert.ok(equalNames(packed[0].files.map(file => file.path),
      ['package.json', 'README.md', ...[...coreFiles, 'manifest.json'].map(file => `runtime/${file}`)]), 'DIST_NPM_FILES');
    for (const file of [...coreFiles, 'manifest.json'])
      assert.deepEqual(execFileSync('/usr/bin/tar', ['-xOzf', path.join(destination, name), `package/runtime/${file}`],
        { maxBuffer: 32 * 1024 * 1024 }), await fs.readFile(path.join(root, 'build/node', file)), `DIST_NPM_HASH: ${file}`);
    return name;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
/** Bind host-specific paths at init time, never to the machine that built the ZIP. */
export async function packageAgentIntegration(root, destination, version) {
  await validateCore(root, version);
  const name = `ohmate-agent-integration-${version}.zip`;
  const stage = await fs.mkdtemp(path.join(destination, 'agent-package-'));
  try {
    await fs.mkdir(path.join(stage, 'runtime'));
    const inputs = new Map([['README.md', path.join(root, 'packages/agent-integrations/resources/README.md')],
      ...[...coreFiles, 'manifest.json'].map(file => [`runtime/${file}`, path.join(root, 'build/node', file)])]);
    for (const [relative, source] of inputs) {
      await fs.copyFile(source, path.join(stage, relative));
      await fs.utimes(path.join(stage, relative), new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    }
    const metadata = path.join(stage, 'package.json');
    await fs.writeFile(metadata, cliMetadata(version));
    await fs.utimes(metadata, new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    inputs.set('package.json', metadata);
    await fs.chmod(path.join(stage, 'runtime/ohmate.mjs'), 0o755);
    const archive = path.join(stage, name);
    execFileSync('/usr/bin/zip', ['-Xq', archive, ...[...inputs.keys()].toSorted()], { cwd: stage });
    unzip(archive, ['-tq']);
    assert.ok(equalNames(unzip(archive, ['-Z1']).toString().trim().split('\n'), [...inputs.keys()]));
    for (const [relative, source] of inputs)
      assert.deepEqual(contents(archive, relative), await fs.readFile(source), `DIST_AGENT_HASH: ${relative}`);
    await fs.rename(archive, path.join(destination, name));
    return name;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
/** Platform package contains an independent Node bootstrap plus the exact same Core resource set. */
export async function packageEnvironment(root, destination, version, archiveDirectory) {
  await validateCore(root, version);
  const platform = `${process.platform}-${process.arch}`;
  const node = JSON.parse(await fs.readFile(path.join(root, 'packages/toolchain/src/node-release.json')));
  const catalog = JSON.parse(await fs.readFile(path.join(root, 'packages/toolchain/src/deveco-packages.json')));
  if (!node.platforms[platform] || !catalog.platforms.includes(platform)) throw Error('DIST_PLATFORM');
  const name = `ohmate-offline-${version}-${platform}.zip`;
  const stage = await fs.mkdtemp(path.join(destination, 'offline-package-'));
  try {
    for (const folder of ['runtime', 'archives', 'node']) await fs.mkdir(path.join(stage, folder));
    const nodeFile = `node-v${node.version}-${platform}.tar.gz`;
    const archived = new Set();
    for (const spec of [{ file: nodeFile, hash: node.platforms[platform] }, ...catalog.packages]) {
      if (!/^[\w.-]+$/.test(spec.file)) throw Error('DIST_ARCHIVE_PATH');
      const source = path.join(archiveDirectory, spec.file), stat = await fs.lstat(source);
      if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw Error('DIST_ARCHIVE_FILE');
      const bytes = await fs.readFile(source);
      if (spec.hash ? hash(bytes) !== spec.hash :
        `sha512-${createHash('sha512').update(bytes).digest('base64')}` !== spec.integrity)
        throw Error(`DIST_ARCHIVE_HASH: ${spec.file}`);
      if (!archived.has(spec.file)) await fs.writeFile(path.join(stage, 'archives', spec.file), bytes, { flag: 'wx' });
      archived.add(spec.file);
    }
    // The official archive hash is verified above, and only these two exact members are extracted.
    const prefix = nodeFile.slice(0, -7);
    execFileSync('/usr/bin/tar', ['-xzf', path.join(stage, 'archives', nodeFile), '-C', path.join(stage, 'node'),
      '--strip-components=1', `${prefix}/bin/node`, `${prefix}/LICENSE`]);
    await fs.chmod(path.join(stage, 'node/bin/node'), 0o755);
    for (const file of [...coreFiles, 'manifest.json'])
      await fs.copyFile(path.join(root, 'build/node', file), path.join(stage, 'runtime', file));
    await fs.writeFile(path.join(stage, 'dependency-catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
    await fs.writeFile(path.join(stage, 'README.md'), `# OHMate 完整离线包

适用平台：${platform}。包含 Node ${node.version}、DevEco CLI/knowledgebase 1.3.5 及 ${catalog.packages.length} 项固定依赖。
无需预装 Node。将整个目录解压到可写位置，在终端执行：

\`\`\`sh
./ohmate environment check --project /path/to/project
./setup.command --project /path/to/project
\`\`\`

setup.command 展示计划后要求真实终端确认。安装到 ~/.ohmate/toolchains；至少需要 2GiB 可用空间。
IDE 中选择“从离线包安装”并选中本包 archives 目录。安装前后均校验哈希，保留旧版本，不修改全局 PATH/npm。
后续通过 ./ohmate 使用 CLI；Codex/Qoder 接入使用 ./ohmate init 的预览和授权流程。
DevEco Studio/CLT、SDK、模拟器、设备、签名和模型需分别配置。
原始归档保留上游许可，Node 许可位于 node/LICENSE，OHMate 及内嵌依赖许可位于 runtime/LICENSE 和 NOTICE。
分发者应同时提供发行目录的 SHA256SUMS 供接收方校验整个 ZIP。
`);
    const nodeHash = hash(await fs.readFile(path.join(stage, 'node/bin/node')));
    const system = `${process.platform === 'darwin' ? 'Darwin' : 'Linux'} ${process.arch === 'arm64' ?
      (process.platform === 'darwin' ? 'arm64' : 'aarch64') : 'x86_64'}`;
    await fs.writeFile(path.join(stage, 'ohmate'), `#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(uname -sm)" = '${system}' ] || { echo 'OFFLINE_PLATFORM: 本包不适用当前系统' >&2; exit 1; }
if command -v shasum >/dev/null 2>&1; then
  CHECKSUM=$(shasum -a 256 < "$ROOT/node/bin/node")
else
  CHECKSUM=$(sha256sum < "$ROOT/node/bin/node")
fi
[ "\${CHECKSUM%% *}" = '${nodeHash}' ] || { echo 'OFFLINE_HASH: Node已变化' >&2; exit 1; }
exec "$ROOT/node/bin/node" "$ROOT/offline-launcher.mjs" "$@"
`, { mode: 0o755 });
    await fs.writeFile(path.join(stage, 'setup.command'), `#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$ROOT/ohmate" environment install --offline "$ROOT/archives" --apply "$@"
`, { mode: 0o755 });
    await fs.writeFile(path.join(stage, 'offline-launcher.mjs'), `import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const root = import.meta.dirname;
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'offline-manifest.json')));
for (const [name, expected] of Object.entries(manifest.files)) {
  if (!name || name.startsWith('/') || name.includes('\\\\') || name.split('/').some(p => !p || p === '.' || p === '..'))
    throw Error('OFFLINE_PATH');
  let file = root;
  for (const part of name.split('/')) {
    file = path.join(file, part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('OFFLINE_PATH');
  }
  if (!fs.statSync(file).isFile() || createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected)
    throw Error('OFFLINE_HASH: ' + name);
}
await import(pathToFileURL(path.join(root, 'runtime/ohmate.mjs')).href);
`);
    const files = {};
    async function collect(folder = '') {
      for (const entry of await fs.readdir(path.join(stage, folder), { withFileTypes: true })) {
        const relative = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await collect(relative);
        else files[relative] = hash(await fs.readFile(path.join(stage, relative)));
      }
    }
    await collect();
    await fs.writeFile(path.join(stage, 'offline-manifest.json'), JSON.stringify({ schemaVersion: 1, platform, version, files }, null, 2));
    const archive = path.join(stage, name);
    execFileSync('/usr/bin/zip', ['-Xq', archive, ...[...Object.keys(files), 'offline-manifest.json'].toSorted()], { cwd: stage });
    unzip(archive, ['-tq']);
    assert.ok(equalNames(unzip(archive, ['-Z1']).toString().trim().split('\n'), [...Object.keys(files), 'offline-manifest.json']));
    await fs.rename(archive, path.join(destination, name));
    return name;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
export async function packageDistribution(root, offlineArchives) {
  const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw Error('DIST_VERSION');
  const manifest = await validateCore(root, version);
  const pluginName = `ohmate-deveco-plugin-${version}.zip`;
  const plugin = path.join(root, 'adapters/deveco/build/distributions', pluginName);
  await ordinaryPath(root, `adapters/deveco/build/distributions/${pluginName}`);
  await ordinaryPath(root, `dist/ohmate-${version}`);
  const jarName = `ohmate/lib/ohmate-deveco-plugin-${version}.jar`;
  unzip(plugin, ['-tq']);
  const entries = unzip(plugin, ['-Z1']).toString().trim().split('\n');
  const files = entries.filter(entry => !entry.endsWith('/'));
  if (entries.some(entry => entry.startsWith('/') || entry.split('/').includes('..')) ||
    !equalNames(files, ['ohmate/LICENSE', jarName]))
    throw Error('DIST_PLUGIN_FILES');
  assert.deepEqual(contents(plugin, 'ohmate/LICENSE'), await fs.readFile(path.join(root, 'LICENSE')));
  const kit = JSON.parse(execFileSync('tar', ['-xOzf', path.join(root, 'build/node/ohmate-debug-kit.har'), 'package/oh-package.json5'],
    { maxBuffer: 65536 }).toString());
  if (kit.name !== '@ohmate/debug-kit' || kit.version !== version || kit.compatibleSdkVersion !== 20 ||
    kit.metadata?.byteCodeHar !== true || kit.metadata?.debug !== true) throw Error('DIST_KIT_IDENTITY');
  await fs.mkdir(path.join(root, 'build'), { recursive: true });
  const stage = await fs.mkdtemp(path.join(root, 'build/dist-package-'));
  try {
    const jar = path.join(stage, 'plugin.jar');
    await fs.writeFile(jar, contents(plugin, jarName));
    unzip(jar, ['-tq']);
    const descriptor = contents(jar, 'META-INF/plugin.xml').toString();
    assert.match(descriptor, /<id>io\.ohmate\.arkui\.quality<\/id>/);
    assert.ok(descriptor.includes(`<version>${version}</version>`), 'DIST_PLUGIN_VERSION');
    assert.match(descriptor, /since-build="261" until-build="261\.\*"/);
    assert.ok(!unzip(jar, ['-Z1']).toString().includes('io/ohmate/host/'), 'DIST_HOST_HARNESS');
    assert.deepEqual(contents(jar, 'toolchains/node-release.json'),
      await fs.readFile(path.join(root, 'packages/toolchain/src/node-release.json')), 'DIST_NODE_BOOTSTRAP');
    for (const name of [...coreFiles, 'manifest.json'])
      assert.deepEqual(contents(jar, `core/${name}`), await fs.readFile(path.join(root, 'build/node', name)), `DIST_JAR_HASH: ${name}`);
    await fs.unlink(jar);
    await fs.copyFile(plugin, path.join(stage, pluginName));
    const harName = `ohmate-debug-kit-${version}.har`, bundleName = `ohmate-integration-${version}.zip`;
    await fs.copyFile(path.join(root, 'build/node/ohmate-debug-kit.har'), path.join(stage, harName));
    const bundle = path.join(stage, 'integration');
    await fs.mkdir(bundle);
    for (const name of [...coreFiles, 'manifest.json']) {
      await fs.copyFile(path.join(root, 'build/node', name), path.join(bundle, name));
      await fs.utimes(path.join(bundle, name), new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    }
    execFileSync('/usr/bin/zip', ['-Xq', path.join(stage, bundleName), ...[...coreFiles, 'manifest.json'].toSorted()], { cwd: bundle });
    unzip(path.join(stage, bundleName), ['-tq']);
    assert.ok(equalNames(unzip(path.join(stage, bundleName), ['-Z1']).toString().trim().split('\n'), [...coreFiles, 'manifest.json']));
    for (const name of [...coreFiles, 'manifest.json'])
      assert.deepEqual(contents(path.join(stage, bundleName), name), await fs.readFile(path.join(bundle, name)));
    const cliName = await packageCli(root, stage, version);
    await fs.rm(bundle, { recursive: true });
    const agentName = await packageAgentIntegration(root, stage, version);
    const offlineName = offlineArchives ? await packageEnvironment(root, stage, version, offlineArchives) : undefined;
    const checksums = {};
    for (const name of [pluginName, harName, bundleName, cliName, agentName, ...(offlineName ? [offlineName] : [])]) {
      const bytes = await fs.readFile(path.join(stage, name));
      checksums[name] = { sha256: hash(bytes), bytes: bytes.length };
    }
    await fs.writeFile(path.join(stage, 'checksums.json'), JSON.stringify({ schemaVersion: '1.0', version, manifest,
      runtime: { entry: 'ohmate.mjs', manifestHash: hash(await fs.readFile(path.join(root, 'build/node/manifest.json'))) },
      files: checksums }, null, 2) + '\n');
    await fs.writeFile(path.join(stage, 'SHA256SUMS'), Object.entries(checksums).map(([name, data]) => `${data.sha256}  ${name}\n`).join(''));
    const destination = path.join(root, 'dist', `ohmate-${version}`);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(stage, destination);
    return { directory: path.relative(root, destination), files: checksums };
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 2 && !(process.argv.length === 4 && process.argv[2] === '--offline-archives'))
    throw Error('用法：pnpm package:dist [--offline-archives <已下载的完整归档目录>]');
  console.log(JSON.stringify(await packageDistribution(path.resolve(import.meta.dirname, '..'),
    process.argv[3] ? path.resolve(process.argv[3]) : undefined), null, 2));
}
