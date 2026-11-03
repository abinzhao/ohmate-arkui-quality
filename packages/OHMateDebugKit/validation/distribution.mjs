import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { inspectRuntime } from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

// Import the real build script without bundling its command-line main guard.
const packaging = await import(pathToFileURL(path.resolve('scripts/package-dist.mjs')).href);
test('CLI release installs offline through npm and exposes the ohmate command', async () => {
  assert.equal(typeof packaging.packageCli, 'function', 'CLI needs an installable release package');
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-npm-dist-')));
  try {
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    const archive = await packaging.packageCli(process.cwd(), temp, version);
    const prefix = path.join(temp, 'relocated installation');
    const install = spawnSync('npm', ['install', '--global', '--prefix', prefix, '--cache', path.join(temp, 'cache'),
      '--offline', '--ignore-scripts', '--no-audit', '--no-fund', path.join(temp, archive)],
      { encoding: 'utf8', timeout: 30000 });
    assert.equal(install.status, 0, install.stderr);
    const source = path.join(prefix, 'lib/node_modules/@ohmate/cli/runtime');
    const manifestHash = contentHash(await fs.readFile(path.join(source, 'manifest.json')));
    await inspectRuntime({ source, version, manifestHash });
    const command = path.join(prefix, 'bin/ohmate');
    const invoke = args => spawnSync(command, args, {
      cwd: temp, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, HOME: temp }
    });
    const result = invoke(['--version']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).data.version, version);
    const docs = invoke(['docs', 'search', 'ArkUI 状态管理']);
    assert.equal(docs.status, 0, docs.stderr);
    assert.ok(JSON.parse(docs.stdout).data.data.length > 0);
    const plan = invoke(['init', '--mcp', '--agent', 'codex']);
    assert.equal(plan.status, 2, plan.stderr);
    assert.match(plan.stdout, /relocated installation/);
    await assert.rejects(fs.access(path.join(temp, '.codex')), { code: 'ENOENT' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('IDE release carries one Core copy inside its JAR', async () => {
  const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
  const zip = path.resolve(`dist/ohmate-${version}/ohmate-deveco-plugin-${version}.zip`);
  const entries = execFileSync('/usr/bin/unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
  assert.ok(!entries.some(name => name.startsWith('ohmate/core/')), 'adjacent Core duplicates embedded resources');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-jar-dist-'));
  try {
    const jar = path.join(temp, 'plugin.jar');
    await fs.writeFile(jar, execFileSync('/usr/bin/unzip', ['-p', zip, `ohmate/lib/ohmate-deveco-plugin-${version}.jar`],
      { maxBuffer: 48 * 1024 * 1024 }));
    const manifest = JSON.parse(await fs.readFile('build/node/manifest.json'));
    for (const name of ['manifest.json', ...Object.keys(manifest.files)])
      assert.deepEqual(execFileSync('/usr/bin/unzip', ['-p', jar, `core/${name}`], { maxBuffer: 32 * 1024 * 1024 }),
        await fs.readFile(path.join('build/node', name)), name);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('IDE installer consumes the final release after build caches are removed', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-ide-install-'));
  try {
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    const release = `dist/ohmate-${version}`;
    const home = path.join(temp, 'isolated home');
    const host = path.join(temp, 'host');
    const parent = path.join(home, 'Library/Application Support/Huawei/FixtureIDE/plugins');
    for (const directory of ['scripts', release, 'host/Resources',
      'isolated home/Library/Application Support/Huawei/FixtureIDE/plugins/ohmate'])
      await fs.mkdir(path.join(temp, directory), { recursive: true });
    await fs.writeFile(path.join(temp, 'package.json'), JSON.stringify({ version }));
    await fs.writeFile(path.join(host, 'Resources/product-info.json'),
      JSON.stringify({ name: 'Fixture IDE', version: '261', dataDirectoryName: 'FixtureIDE' }));
    await fs.copyFile('scripts/install-ide.mjs', path.join(temp, 'scripts/install-ide.mjs'));
    const archive = `ohmate-deveco-plugin-${version}.zip`;
    await fs.copyFile(path.join(release, archive), path.join(temp, release, archive));
    await fs.writeFile(path.join(parent, 'ohmate/previous.txt'), 'old plugin');
    const result = spawnSync(process.execPath, [path.join(temp, 'scripts/install-ide.mjs')], {
      env: { ...process.env, HOME: home, DEVECO_HOME: host }, encoding: 'utf8', timeout: 15000
    });
    assert.equal(result.status, 0, result.stderr);
    const jarName = `ohmate-deveco-plugin-${version}.jar`;
    assert.deepEqual(await fs.readFile(path.join(parent, 'ohmate/lib', jarName)),
      execFileSync('/usr/bin/unzip', ['-p', path.join(release, archive), `ohmate/lib/${jarName}`],
        { maxBuffer: 48 * 1024 * 1024 }));
    const backups = path.join(parent, '../ohmate-backups');
    const names = await fs.readdir(backups);
    assert.equal(names.length, 1);
    assert.equal(await fs.readFile(path.join(backups, names[0], 'ohmate/previous.txt'), 'utf8'), 'old plugin');
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('offline distribution exposes a Node-independent packaging entry', () => {
  assert.equal(typeof packaging.packageEnvironment, 'function');
});
if (process.argv.includes('--offline-archives')) test('full offline package launches with no Node on PATH after relocation', async () => {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-offline-dist-')));
  try {
    const archives = path.resolve(process.argv[process.argv.indexOf('--offline-archives') + 1]);
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    const archive = await packaging.packageEnvironment(process.cwd(), temp, version, archives);
    const extracted = path.join(temp, '离线 package'); await fs.mkdir(extracted);
    execFileSync('/usr/bin/unzip', ['-q', path.join(temp, archive), '-d', extracted]);
    const home = path.join(temp, 'home'); await fs.mkdir(home);
    const filesystem = path.join(temp, 'filesystem'); await fs.mkdir(filesystem);
    const invoke = (entry, args) => spawnSync(path.join(extracted, entry), args, {
      cwd: filesystem, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
      env: { HOME: home, PATH: '/usr/bin:/bin' }
    });
    const result = invoke('ohmate', ['--version']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).data.version, version);
    const setup = invoke('setup.command', []);
    assert.equal(setup.status, 2, setup.stderr);
    const plan = JSON.parse(setup.stdout);
    assert.equal(plan.status, 'requiresApproval');
    assert.equal(plan.data.plan.packages.length, 191);
    assert.equal(plan.data.offlineDirectory, path.join(extracted, 'archives'));
    assert.equal(await fs.stat(path.join(home, '.ohmate/toolchains')).then(() => true, () => false), false);
    const terminal = `import os,pty,subprocess,sys,select,re,time
master,slave=pty.openpty()
env={"HOME":sys.argv[2],"PATH":"/usr/bin:/bin"}
p=subprocess.Popen([sys.argv[1],"--project",sys.argv[3]],env=env,cwd=sys.argv[3],stdin=slave,stderr=slave,stdout=subprocess.PIPE)
os.close(slave)
data=b""; approved=False; deadline=time.monotonic()+100
try:
 while p.poll() is None and time.monotonic()<deadline:
  ready,_,_=select.select([master],[],[],0.2)
  if ready:
   try: data+=os.read(master,65536)
   except OSError: break
   match=re.search(rb"approve ([a-f0-9-]{36})",data)
   if match and not approved:
    os.write(master,b"approve "+match.group(1)+b"\\n"); approved=True; data=b""
 if p.poll() is None: p.wait(timeout=5)
 if not approved: raise RuntimeError("approval prompt not shown")
 sys.stdout.buffer.write(p.stdout.read()); sys.exit(p.returncode)
finally:
 if p.poll() is None: p.terminate();p.wait(timeout=5)
 os.close(master)
`;
    const approved = spawnSync('python3', ['-c', terminal, path.join(extracted, 'setup.command'), home, filesystem],
      { encoding: 'utf8', timeout: 110000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(approved.status, 0, approved.stderr + approved.stdout);
    assert.equal(JSON.parse(approved.stdout).status, 'completed');
    const checked = invoke('ohmate', ['environment', 'check']);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(JSON.parse(checked.stdout).data.ready, true);
    assert.equal(JSON.parse(checked.stdout).data.tools.cli.source, 'managed');
    const manifest = JSON.parse(await fs.readFile(path.join(extracted, 'offline-manifest.json')));
    for (const [name, expected] of Object.entries(manifest.files))
      assert.equal(contentHash(await fs.readFile(path.join(extracted, name))), expected, name);
    await fs.appendFile(path.join(extracted, 'runtime/ohmate.mjs'), '\n// corrupted');
    const corrupt = invoke('ohmate', ['--version']);
    assert.notEqual(corrupt.status, 0, 'modified runtime must not execute');
    assert.match(corrupt.stderr, /OFFLINE_HASH/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('portable Agent package binds Skill and MCP paths only after extraction', async () => {
  assert.equal(typeof packaging.packageAgentIntegration, 'function', 'Agent distribution must be packaged separately');
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-agent-dist-')));
  try {
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    const archive = await packaging.packageAgentIntegration(process.cwd(), temp, version);
    const extracted = path.join(temp, 'relocated package');
    await fs.mkdir(extracted);
    execFileSync('/usr/bin/unzip', ['-q', path.join(temp, archive), '-d', extracted]);
    assert.deepEqual((await fs.readdir(extracted)).sort(), ['README.md', 'package.json', 'runtime']);
    const metadata = JSON.parse(await fs.readFile(path.join(extracted, 'package.json'), 'utf8'));
    assert.equal(metadata.bin.ohmate, 'runtime/ohmate.mjs');
    assert.equal(metadata.version, version);
    assert.equal(metadata.scripts, undefined, 'installation does not run hooks');
    const source = path.join(extracted, 'runtime');
    const manifestHash = contentHash(await fs.readFile(path.join(source, 'manifest.json')));
    await inspectRuntime({ source, version, manifestHash });
    const cli = path.join(source, 'ohmate.mjs');
    const invoke = args => {
      const result = spawnSync(process.execPath, [cli, ...args, '--project', extracted],
        { encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
      return { status: result.status, data: JSON.parse(result.stdout), stderr: result.stderr };
    };
    assert.equal(invoke(['--version']).data.data.version, version);
    const skill = invoke(['init', '--skill', '--agent', 'codex']);
    assert.equal(skill.status, 2, skill.stderr);
    assert.equal(skill.data.data.loaded, false);
    assert.match(JSON.stringify(skill.data.data.plan), /ohmate-quality-scan/);
    const mcp = invoke(['init', '--mcp', '--agent', 'codex']);
    assert.equal(mcp.status, 2, mcp.stderr);
    assert.ok(JSON.stringify(mcp.data.data.plan).includes('relocated package'));
    const native = invoke(['init', '--plugin', '--agent', 'qoder', '--path', path.join(temp, 'qoder-output')]);
    assert.equal(native.status, 2, native.stderr);
    assert.match(JSON.stringify(native.data.data.plan), /\.qoder-plugin/);
    await assert.rejects(fs.stat(path.join(extracted, '.agents')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(extracted, '.codex')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(temp, 'qoder-output')), { code: 'ENOENT' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
