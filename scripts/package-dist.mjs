import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const coreFiles = ['LICENSE', 'bridge.mjs', 'hvigor-plugin.cjs', 'knowledge.json.gz', 'ohmate-debug-kit.har', 'restore.mjs'];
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
export async function packageDistribution(root) {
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
    !equalNames(files, ['ohmate/LICENSE', jarName, ...[...coreFiles, 'manifest.json'].map(name => `ohmate/core/${name}`)]))
    throw Error('DIST_PLUGIN_FILES');
  for (const name of [...coreFiles, 'manifest.json'])
    assert.deepEqual(contents(plugin, `ohmate/core/${name}`), await fs.readFile(path.join(root, 'build/node', name)), `DIST_PLUGIN_HASH: ${name}`);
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
    for (const name of [...coreFiles, 'manifest.json'])
      assert.deepEqual(contents(jar, `core/${name}`), contents(plugin, `ohmate/core/${name}`), `DIST_JAR_HASH: ${name}`);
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
    await fs.rm(bundle, { recursive: true });
    const checksums = {};
    for (const name of [pluginName, harName, bundleName]) {
      const bytes = await fs.readFile(path.join(stage, name));
      checksums[name] = { sha256: hash(bytes), bytes: bytes.length };
    }
    await fs.writeFile(path.join(stage, 'checksums.json'), JSON.stringify({ schemaVersion: '1.0', version, manifest, files: checksums }, null, 2) + '\n');
    await fs.writeFile(path.join(stage, 'SHA256SUMS'), Object.entries(checksums).map(([name, data]) => `${data.sha256}  ${name}\n`).join(''));
    const destination = path.join(root, 'dist', `ohmate-${version}`);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.rm(destination, { recursive: true, force: true });
    await fs.rename(stage, destination);
    return { directory: path.relative(root, destination), files: checksums };
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 2) throw Error('用法：pnpm package:dist');
  console.log(JSON.stringify(await packageDistribution(path.resolve(import.meta.dirname, '..')), null, 2));
}
