import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { extractPackage, extractZip } from '../../toolchain/src/archive.ts';
import { EnvironmentInstaller } from '../../toolchain/src/environment.ts';
import { ToolchainResolver, ProcessRunner } from '../../toolchain/src/index.ts';
import { lease } from '../../toolchain/src/environment-files.ts';

const signal = () => new AbortController().signal;
function tar(entries) {
  const parts = [];
  for (const [name, text, type = '0'] of entries) {
    const body = Buffer.from(text), h = Buffer.alloc(512);
    h.write(name); h.write('0000755\0', 100); h.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    h.fill(32, 148, 156); h.write(type, 156); h.write('ustar\0', 257);
    h.write([...h].reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(h, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBytes = Buffer.from(name), data = Buffer.from(text), compressed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, compressed); centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
test('Windows Node ZIP extraction accepts node.exe and rejects traversal', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-zip-'));
  try {
    const archive = zip([['node-v22.22.0-win-x64/node.exe', 'MZ'], ['node-v22.22.0-win-x64/LICENSE', 'MIT']]);
    const files = await extractZip(archive, root, 'node-v22.22.0-win-x64', signal(), undefined, ['node.exe', 'LICENSE']);
    assert.deepEqual(Object.keys(files).sort(), ['LICENSE', 'node.exe']);
    assert.equal(await fs.readFile(path.join(root, 'node.exe'), 'utf8'), 'MZ');
    await assert.rejects(extractZip(zip([['node-v22.22.0-win-x64/../escape', 'x']]), root,
      'node-v22.22.0-win-x64', signal()), /ARCHIVE_ZIP_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('archive extraction rejects traversal, links, duplicate paths and oversized expansion', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-archive-'));
  try {
    for (const entries of [[['package/../outside', 'x']], [['package/link', '', '2']],
      [['package/a', 'x'], ['package/a', 'y']]]) {
      await assert.rejects(extractPackage(tar(entries), root, 'package', signal()), /ARCHIVE/);
      await fs.rm(path.join(root, 'a'), { force: true });
    }
    await assert.rejects(extractPackage(tar([['package/large', '12345']]), root, 'package', signal(), 4), /ARCHIVE/);
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
test('preview is read-only and offline mismatch/cancellation never activates', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-environment-'));
  const installer = new EnvironmentInstaller({ home });
  try {
    const offline = path.join(home, 'offline'); await fs.mkdir(offline);
    const platform = `${process.platform}-${process.arch}`;
    const catalog = { schemaVersion: 1, registry: 'https://registry.npmjs.org', resolvedAt: new Date().toISOString(),
      cliVersion: '9.9.9', knowledgebaseVersion: null, platforms: { [platform]: [{
        path: 'node_modules/@deveco/deveco-cli', version: '9.9.9',
        url: 'https://registry.npmjs.org/@deveco/deveco-cli/-/deveco-cli-9.9.9.tgz',
        integrity: `sha512-${'A'.repeat(86)}==`, file: 'cli.tgz', license: 'MIT'
      }] } };
    await fs.writeFile(path.join(offline, 'dependency-catalog.json'), JSON.stringify(catalog));
    const plan = await installer.preview({ offline });
    assert.match(plan.identity, /^[a-f0-9]{64}$/);
    assert.ok(plan.packages.length >= 1);
    assert.equal(plan.node.version, '22.22.0');
    assert.equal(await fs.stat(path.join(home, '.quallens')).then(() => true, () => false), false);
    await fs.writeFile(path.join(offline, plan.packages[0].file), 'corrupt');
    await assert.rejects(installer.install(plan, signal(), offline), /OFFLINE|INTEGRITY/);
    assert.equal(await installer.active(), null);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(installer.install(plan, cancelled.signal));
    assert.equal(await installer.active(), null);
  } finally { await installer.close(); await fs.rm(home, { recursive: true, force: true }); }
});
test('unsupported CLI install cannot self-approve through noninteractive CLI', async () => {
  const { runCli } = await import('../../cli/src/index.ts');
  const { PassThrough } = await import('node:stream');
  const input = new PassThrough(), output = new PassThrough(), error = new PassThrough();
  let text = ''; output.on('data', chunk => { text += chunk; }); input.end();
  const code = await runCli(['environment', 'install', '--apply', '--project', 'packages/QualLensDebugKit'],
    { input, output, error, signal: signal() });
  assert.equal(code, 2); assert.equal(JSON.parse(text).status, 'requiresApproval');
});
if (process.argv.includes('--live-install')) test('official online download, offline install, shared discovery and rollback preservation', async () => {
  const archives = path.resolve(process.argv[process.argv.indexOf('--live-install') + 1]);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-environment-live-'));
  const installer = new EnvironmentInstaller({ home }), runner = new ProcessRunner();
  try {
    await installer.download(archives, signal(), text => console.error(text));
    const plan = await installer.preview();
    const interrupted = new AbortController();
    await assert.rejects(installer.install(plan, interrupted.signal, archives, text => {
      if (text.includes('准备 2/')) interrupted.abort();
    }));
    assert.equal(await installer.active(), null);
    assert.deepEqual((await fs.readdir(plan.target)).filter(name => name.startsWith('.stage-')), []);
    const release = await lease(plan.target);
    try { await assert.rejects(installer.install(plan, signal(), archives), /ENVIRONMENT_BUSY/); }
    finally { await release(); }
    // A real departed process owns the lock; retry must reclaim it without touching a live owner.
    const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    await fs.writeFile(path.join(plan.target, 'install.lock'), JSON.stringify({ pid: dead.pid, token: randomUUID() }));
    const installed = await installer.install(plan, signal(), archives, text => console.error(text));
    assert.equal((await installer.active()).identity, installed.identity);
    const resolver = new ToolchainResolver(runner, { managedHome: home, studio: '', clt: '', sdk: '' });
    const snapshot = await resolver.discover(signal());
    assert.equal(snapshot.tools.cli.source, 'managed'); assert.equal(snapshot.tools.cli.version, plan.cli.version);
    assert.equal(snapshot.tools.node.realPath, installed.node);
    const state = await fs.readFile(path.join(plan.target, 'active.json'));
    const next = await installer.preview();
    await assert.rejects(installer.install(next, signal(), home), /OFFLINE_MISSING/);
    assert.deepEqual(await fs.readFile(path.join(plan.target, 'active.json')), state);
    await assert.rejects(new ToolchainResolver(runner, { managedHome: home, cli: path.join(home, 'absent') }).discover(signal()), /EXPLICIT_TOOL/);
    const injected = path.join(installed.root, 'node_modules/injected.js');
    await fs.writeFile(injected, 'throw Error("unverified")');
    await assert.rejects(installer.active(), /ENVIRONMENT_CORRUPT/);
    await fs.unlink(injected);
    await fs.appendFile(installed.cli, '\n// corruption\n');
    await assert.rejects(installer.active(), /ENVIRONMENT_CORRUPT/);
  } finally { await runner.close(); await installer.close(); await fs.rm(home, { recursive: true, force: true }); }
});
test('archive contents are hashed and written without lifecycle execution', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-archive-'));
  try {
    const text = '{"scripts":{"postinstall":"exit 99"}}';
    const files = await extractPackage(tar([['package/package.json', text]]), root, 'package', signal());
    assert.equal(files['package.json'], createHash('sha256').update(text).digest('hex'));
    assert.equal(await fs.readFile(path.join(root, 'package.json'), 'utf8'), text);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
