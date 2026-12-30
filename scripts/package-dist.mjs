import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readZipEntries, writeZip } from './zip-archive.mjs';
import { writeMarketIndex } from './dsh-market-index.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const coreFiles = ['LICENSE', 'NOTICE', 'bridge.mjs', 'quallens.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'knowledge.json.gz', 'heavy-tools.json.gz', 'quallens-debug-kit.har', 'restore.mjs'];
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
    manifest.kit.name !== '@quallens/debug-kit' || manifest.kit.minimumApi !== 20 || manifest.kit.byteCodeHar !== true ||
    !equalNames(Object.keys(manifest.files ?? {}), coreFiles)) throw Error('DIST_MANIFEST');
  for (const name of coreFiles)
    if (hash(await fs.readFile(path.join(directory, name))) !== manifest.files[name]) throw Error(`DIST_HASH: ${name}`);
  return manifest;
}
function unzip(file, args) {
  const entries = readZipEntries(fsSync.readFileSync(file));
  if (args[0] === '-tq') return Buffer.alloc(0);
  if (args[0] === '-Z1') return Buffer.from(entries.map(entry => entry.name).join('\n'));
  if (args[0] === '-p') return entries.find(entry => entry.name === args[1])?.data ?? Buffer.alloc(0);
  throw Error('DIST_ZIP_ARGUMENT');
}
function contents(file, name) {
  return unzip(file, ['-p', name]);
}
/** 两种宿主共享意图示例，Code 仅投影有只读 MCP 等价项的操作。 */
export async function codeSkill(root) {
  const source = await fs.readFile(path.join(root, 'packages/dsh-plugin/skills/quallens-harmonyos/SKILL.md'), 'utf8');
  const mapping = { quallens_scan: 'quality_projectScan', quallens_diagnose: 'diagnosis_run',
    quallens_query: 'knowledge_search', quallens_design_review: 'design_review' };
  const rows = source.split('\n').filter(line => line.startsWith('| 「')).flatMap(line => {
    const cells = line.split('|');
    const tool = cells[3]?.trim().replace(/^`|`$/g, '');
    return Object.hasOwn(mapping, tool) ? ['- ' + cells[1].trim() + '：`' + mapping[tool] + '`'] : [];
  });
  if (rows.length !== Object.keys(mapping).length) throw Error('CODE_SKILL_INTENTS');
  return ['---', 'name: quallens-harmonyos', 'description: 对当前鸿蒙工程做离线代码扫描、故障诊断、设计审阅和知识检索。', '---',
    '', '# QualLens 工程检查', '', '先查当前工作区连接的 MCP 服务与 tools/list。以下使用服务端原名。DevEco Code 会在工具名前加服务别名和下划线，例如别名 quallens 对应 quallens_quality_projectScan。',
    '', ...rows, '', '读取具体规则可用 knowledge_rules。按所选工具的 inputSchema 提供参数；缺少工具时报告未连接或未注册。返回工程范围、源码位置、回执及待验证项。', ''].join('\n');
}

export const cliMetadata = version => JSON.stringify({
  name: '@quallens/cli', version, description: 'QualLens local HarmonyOS quality tools',
  license: 'Apache-2.0', type: 'module', engines: { node: '>=22' },
  bin: { quallens: 'runtime/quallens.mjs' }, files: ['runtime/', 'skills/', 'README.md', 'docs/'],
  keywords: ['harmonyos', 'arkui', 'arkts', 'code-quality', 'static-analysis', 'cli'],
  homepage: 'https://atomgit.com/qq_44924880/ohmate-arkui-quality',
  repository: { type: 'git', url: 'https://atomgit.com/qq_44924880/ohmate-arkui-quality.git', directory: 'packages/cli' },
  bugs: { url: 'https://atomgit.com/qq_44924880/ohmate-arkui-quality/issues' },
  publishConfig: { access: 'public' }
}, null, 2) + '\n';

/** npm installs the local artifact without registry dependencies or lifecycle scripts. */
export async function packageCli(root, destination, version) {
  await validateCore(root, version);
  const stage = await fs.mkdtemp(path.join(destination, 'cli-package-'));
  try {
    await fs.mkdir(path.join(stage, 'runtime'));
    for (const file of [...coreFiles, 'manifest.json'])
      await fs.copyFile(path.join(root, 'build/node', file), path.join(stage, 'runtime', file));
    await fs.chmod(path.join(stage, 'runtime/quallens.mjs'), 0o755);
    const skillPath = 'skills/quallens-harmonyos/SKILL.md';
    await fs.mkdir(path.dirname(path.join(stage, skillPath)), { recursive: true });
    await fs.writeFile(path.join(stage, skillPath), await codeSkill(root));
    await fs.writeFile(path.join(stage, 'package.json'), cliMetadata(version));
    await fs.copyFile(path.join(root, 'packages/cli/README.md'), path.join(stage, 'README.md'));
    await fs.mkdir(path.join(stage, 'docs'));
    await fs.copyFile(path.join(root, 'docs/user/cli.md'), path.join(stage, 'docs/cli.md'));
    // `npm pack` may be killed under transient memory pressure (exit 137) and
    // the update notifier can add a network round trip. Keep it offline, quiet
    // and retry the child process; the parent process itself is not restarted.
    const npmEnv = { ...process.env, npm_config_update_notifier: 'false', npm_config_loglevel: 'error',
      npm_config_audit: 'false', npm_config_fund: 'false' };
    let packed;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--offline',
          '--cache', path.join(stage, 'cache'), '--pack-destination', destination],
          { cwd: stage, encoding: 'utf8', env: npmEnv, maxBuffer: 16 * 1024 * 1024 }));
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    if (!packed) throw Error('DIST_NPM_PACK');
    const name = `quallens-cli-${version}.tgz`;
    assert.equal(packed.length, 1);
    assert.equal(packed[0].filename, name);
    assert.ok(equalNames(packed[0].files.map(file => file.path),
      ['package.json', 'README.md', 'docs/cli.md', skillPath, ...[...coreFiles, 'manifest.json'].map(file => `runtime/${file}`)]), 'DIST_NPM_FILES');
    assert.equal(execFileSync('tar', ['-xOzf', path.join(destination, name), 'package/' + skillPath], { encoding: 'utf8' }), await codeSkill(root));
    for (const file of [...coreFiles, 'manifest.json'])
      assert.deepEqual(execFileSync('tar', ['-xOzf', path.join(destination, name), `package/runtime/${file}`],
        { maxBuffer: 32 * 1024 * 1024, windowsHide: true }), await fs.readFile(path.join(root, 'build/node', file)), `DIST_NPM_HASH: ${file}`);
    return name;
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
/** Bind host-specific paths at init time, never to the machine that built the ZIP. */
export async function packageAgentIntegration(root, destination, version) {
  await validateCore(root, version);
  const name = `quallens-agent-integration-${version}.zip`;
  const stage = await fs.mkdtemp(path.join(destination, 'agent-package-'));
  try {
    await fs.mkdir(path.join(stage, 'runtime'));
    const inputs = new Map([['README.md', path.join(root, 'packages/cli/README.md')],
      ...[...coreFiles, 'manifest.json'].map(file => [`runtime/${file}`, path.join(root, 'build/node', file)])]);
    for (const [relative, source] of inputs) {
      await fs.copyFile(source, path.join(stage, relative));
      await fs.utimes(path.join(stage, relative), new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    }
    const metadata = path.join(stage, 'package.json');
    await fs.writeFile(metadata, cliMetadata(version));
    await fs.utimes(metadata, new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    inputs.set('package.json', metadata);
    await fs.chmod(path.join(stage, 'runtime/quallens.mjs'), 0o755);
    const archive = path.join(stage, name);
    await writeZip(archive, [...inputs.keys()].toSorted().map(name => ({ name, data: fsSync.readFileSync(path.join(stage, name)) })));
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
  const cliVersion = catalog.packages.find(item => item.path === 'node_modules/@deveco/deveco-cli')?.version;
  const knowledgebaseVersion = catalog.packages.find(item => item.path === 'node_modules/@deveco/deveco-cli-knowledgebase')?.version ?? null;
  if (!cliVersion) throw Error('DIST_CLI_VERSION');
  if (!node.platforms[platform] || !catalog.platforms.includes(platform)) throw Error('DIST_PLATFORM');
  const name = `quallens-offline-${version}-${platform}.zip`;
  const stage = await fs.mkdtemp(path.join(destination, 'offline-package-'));
  try {
    for (const folder of ['runtime', 'archives', 'node']) await fs.mkdir(path.join(stage, folder));
    const windows = platform.startsWith('win32');
    const nodeFile = windows ? `node-v${node.version}-${platform}.zip` : `node-v${node.version}-${platform}.tar.gz`;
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
    const prefix = nodeFile.slice(0, windows ? -4 : -7);
    if (windows) {
      const entries = readZipEntries(await fs.readFile(path.join(stage, 'archives', nodeFile)));
      for (const name of ['node.exe', 'LICENSE']) {
        const entry = entries.find(item => item.name === `${prefix}/${name}`);
        if (!entry) throw Error(`DIST_NODE_MEMBER: ${name}`);
        await fs.writeFile(path.join(stage, 'node', name), entry.data);
      }
    } else {
      execFileSync('tar', ['-xzf', path.join(stage, 'archives', nodeFile), '-C', path.join(stage, 'node'),
        '--strip-components=1', `${prefix}/bin/node`, `${prefix}/LICENSE`], { windowsHide: true });
      await fs.chmod(path.join(stage, 'node/bin/node'), 0o755);
    }
    for (const file of [...coreFiles, 'manifest.json'])
      await fs.copyFile(path.join(root, 'build/node', file), path.join(stage, 'runtime', file));
    const offlineCatalog = { schemaVersion: 1, registry: 'https://registry.npmjs.org', resolvedAt: new Date().toISOString(),
      cliVersion, knowledgebaseVersion, platforms: { [platform]: catalog.packages } };
    await fs.writeFile(path.join(stage, 'archives', 'dependency-catalog.json'), JSON.stringify(offlineCatalog, null, 2) + '\n');
    await fs.writeFile(path.join(stage, 'README.md'), `# QualLens 完整离线包

适用平台：${platform}。包含 Node ${node.version}、DevEco CLI ${cliVersion}${knowledgebaseVersion ? ` / knowledgebase ${knowledgebaseVersion}` : ''} 及 ${catalog.packages.length} 项固定依赖。
无需预装 Node。将整个目录解压到可写位置，在终端执行：

\`\`\`sh
./quallens environment check --project /path/to/project
./setup.command --project /path/to/project
\`\`\`

setup.command 展示计划后要求真实终端确认。安装到 ~/.quallens/toolchains；至少需要 2GiB 可用空间。
Windows 使用 quallens.cmd 与 setup.cmd（Node 位于 node\\node.exe）。
IDE 中选择“从离线包安装”并选中本包 archives 目录。安装前后均校验哈希，保留旧版本，不修改全局 PATH/npm。
后续通过 ./quallens 使用 CLI。
DevEco Studio/CLT、SDK、模拟器、设备、签名和模型需分别配置。
原始归档保留上游许可，Node 许可位于 node/LICENSE，QualLens 及内嵌依赖许可位于 runtime/LICENSE 和 NOTICE。
分发者应同时提供发行目录的 SHA256SUMS 供接收方校验整个 ZIP。
`);
    const nodeBinary = windows ? path.join(stage, 'node/node.exe') : path.join(stage, 'node/bin/node');
    const nodeHash = hash(await fs.readFile(nodeBinary));
    const system = windows ? `Windows ${process.arch === 'arm64' ? 'arm64' : 'x86_64'}` :
      `${process.platform === 'darwin' ? 'Darwin' : 'Linux'} ${process.arch === 'arm64' ?
        (process.platform === 'darwin' ? 'arm64' : 'aarch64') : 'x86_64'}`;
    await fs.writeFile(path.join(stage, 'quallens'), `#!/bin/sh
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
exec "$ROOT/quallens" environment install --offline "$ROOT/archives" --apply "$@"
`, { mode: 0o755 });
    await fs.writeFile(path.join(stage, 'quallens.cmd'), `@echo off\r\nsetlocal\r\nset "ROOT=%~dp0"\r\n"%ROOT%node\\node.exe" "%ROOT%offline-launcher.mjs" %*\r\n`);
    await fs.writeFile(path.join(stage, 'setup.cmd'), `@echo off\r\nsetlocal\r\nset "ROOT=%~dp0"\r\ncall "%ROOT%quallens.cmd" environment install --offline "%ROOT%archives" --apply %*\r\n`);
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
await import(pathToFileURL(path.join(root, 'runtime/quallens.mjs')).href);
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
    await writeZip(archive, [...Object.keys(files), 'offline-manifest.json'].toSorted()
      .map(name => ({ name, data: fsSync.readFileSync(path.join(stage, name)) })));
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
  const pluginName = `quallens-deveco-plugin-${version}.zip`;
  const plugin = path.join(root, 'adapters/deveco/build/distributions', pluginName);
  await ordinaryPath(root, `adapters/deveco/build/distributions/${pluginName}`);
  await ordinaryPath(root, `dist/quallens-${version}`);
  const jarName = `quallens/lib/quallens-deveco-plugin-${version}.jar`;
  unzip(plugin, ['-tq']);
  const entries = unzip(plugin, ['-Z1']).toString().trim().split('\n');
  const files = entries.filter(entry => !entry.endsWith('/'));
  if (entries.some(entry => entry.startsWith('/') || entry.split('/').includes('..')) ||
    !equalNames(files, ['quallens/LICENSE', 'quallens/README.md', 'quallens/README.en.md', 'quallens/docs/user/ide-plugin.md', jarName]))
    throw Error('DIST_PLUGIN_FILES');
  assert.deepEqual(contents(plugin, 'quallens/LICENSE'), await fs.readFile(path.join(root, 'LICENSE')));
  const kit = JSON.parse(execFileSync('tar', ['-xOzf', path.join(root, 'build/node/quallens-debug-kit.har'), 'package/oh-package.json5'],
    { maxBuffer: 65536 }).toString());
  if (kit.name !== '@quallens/debug-kit' || kit.version !== version || kit.compatibleSdkVersion !== 20 ||
    kit.metadata?.byteCodeHar !== true || kit.metadata?.debug !== true) throw Error('DIST_KIT_IDENTITY');
  await fs.mkdir(path.join(root, 'build'), { recursive: true });
  const stage = await fs.mkdtemp(path.join(root, 'build/dist-package-'));
  try {
    const jar = path.join(stage, 'plugin.jar');
    await fs.writeFile(jar, contents(plugin, jarName));
    // Parse the embedded JAR once. Re-reading and re-inflating a ~15 MB JAR for
    // every resource hits the process memory limit on macOS and gets SIGKILLed.
    const jarEntries = readZipEntries(await fs.readFile(jar));
    const jarFile = name => jarEntries.find(entry => entry.name === name)?.data ?? Buffer.alloc(0);
    const descriptor = jarFile('META-INF/plugin.xml').toString();
    assert.match(descriptor, /<id>io\.quallens\.arkui\.quality<\/id>/);
    assert.ok(descriptor.includes(`<version>${version}</version>`), 'DIST_PLUGIN_VERSION');
    assert.match(descriptor, /since-build="261" until-build="262\.\*"/);
    assert.ok(!jarEntries.some(entry => entry.name.startsWith('io/quallens/host/')), 'DIST_HOST_HARNESS');
    assert.deepEqual(jarFile('toolchains/node-release.json'),
      await fs.readFile(path.join(root, 'packages/toolchain/src/node-release.json')), 'DIST_NODE_BOOTSTRAP');
    for (const name of [...coreFiles, 'manifest.json']) {
      const actual = jarFile(`core/${name}`);
      const expected = await fs.readFile(path.join(root, 'build/node', name));
      // Buffer.deepEqual renders a multi-hundred-KB diff on mismatch and can be
      // killed by the OS; compare identity with a bounded message instead.
      assert.ok(Buffer.isBuffer(actual) && actual.length === expected.length && actual.equals(expected),
        `DIST_JAR_HASH: ${name}`);
    }
    await fs.unlink(jar);
    await fs.copyFile(plugin, path.join(stage, pluginName));
    const harName = `quallens-debug-kit-${version}.har`;
    await fs.copyFile(path.join(root, 'build/node/quallens-debug-kit.har'), path.join(stage, harName));
    const cliName = await packageCli(root, stage, version);
    const dshName = `quallens-dsh-plugin-${version}.tgz`;
    const dshSource = path.join(root, 'dist/dsh', dshName);
    await ordinaryPath(root, `dist/dsh/${dshName}`);
    const dshEntries = execFileSync('tar', ['-tzf', dshSource], { encoding: 'utf8' }).trim().split('\n');
    for (const required of ['package/package.json', 'package/cordis.patch.yml', 'package/lib/index.js',
      'package/lib/client.js', 'package/runtime/quallens.mjs', 'package/runtime/manifest.json',
      'package/skills/quallens-harmonyos/SKILL.md'])
      if (!dshEntries.includes(required)) throw Error(`DIST_DSH_FILES: ${required}`);
    const dshPackage = JSON.parse(execFileSync('tar', ['-xOzf', dshSource, 'package/package.json'],
      { maxBuffer: 65536 }).toString());
    if (dshPackage.name !== '@quallens/dsh-plugin' || dshPackage.version !== version) throw Error('DIST_DSH_IDENTITY');
    await fs.copyFile(dshSource, path.join(stage, dshName));
    // The DSH "发现" tab reads this index; each release ships one so the
    // published npm version is searchable without a hand-written index.
    await writeMarketIndex(path.join(stage, 'dsh-market-index.json'), {
      version, packageJson: JSON.parse(await fs.readFile(path.join(root, 'packages/dsh-plugin/package.json'), 'utf8')), root
    });
    const offlineName = offlineArchives ? await packageEnvironment(root, stage, version, offlineArchives) : undefined;
    const checksums = {};
    for (const name of [pluginName, harName, cliName, dshName, ...(offlineName ? [offlineName] : [])]) {
      const bytes = await fs.readFile(path.join(stage, name));
      checksums[name] = { sha256: hash(bytes), bytes: bytes.length };
    }
    await fs.writeFile(path.join(stage, 'checksums.json'), JSON.stringify({ schemaVersion: '1.0', version, manifest,
      runtime: { entry: 'quallens.mjs', manifestHash: hash(await fs.readFile(path.join(root, 'build/node/manifest.json'))) },
      files: checksums }, null, 2) + '\n');
    await fs.writeFile(path.join(stage, 'SHA256SUMS'), Object.entries(checksums).map(([name, data]) => `${data.sha256}  ${name}\n`).join(''));
    const destination = path.join(root, 'dist', `quallens-${version}`);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(stage, destination);
    return { directory: path.relative(root, destination), files: checksums };
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && path.basename(process.argv[1]) === 'package-dist.mjs' &&
    path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 2 && !(process.argv.length === 4 && process.argv[2] === '--offline-archives'))
    throw Error('用法：pnpm package:dist [--offline-archives <已下载的完整归档目录>]');
  console.log(JSON.stringify(await packageDistribution(path.resolve(import.meta.dirname, '..'),
    process.argv[3] ? path.resolve(process.argv[3]) : undefined), null, 2));
}
