import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import * as runtime from '../../agent-runtime/src/index.ts';
import { readArchive, crc32 } from '../../agent-runtime/src/market/zip.ts';
import { contentHash } from '../../contracts/src/index.ts';

const signal = () => AbortSignal.timeout(10000);
const skillMeta = (patch = {}) => ({ id: '1', enName: 'Harmony_Skill', name: '市场技能', description: '市场技能说明',
  version: '1.2.3', repository: 'https://example.com/skill', downloads: 1, favor: 2, views: 3,
  updatedAt: '2026-11-04', categories: ['质量'], tags: ['ArkTS'], digest: 'a'.repeat(64), ...patch });
const mcpMeta = (configuration, patch = {}) => ({ id: 'mcp00001', enName: 'local-demo-mcp', name: 'Local Demo MCP',
  description: '本地服务', deployType: 'Local', repository: 'https://example.com/mcp', categories: [], tags: [],
  configuration, ...patch });
const front = ['---', 'name: 质量检查', 'description: 检查 ArkTS 质量', '---', '# 质量检查', '读取登记证据。'].join('\n');

/** Builds a real ZIP (deflate by default) so the reader is exercised instead of a stand-in map. */
function zip(entries, stored = false) {
  const locals = [], central = []; let offset = 0;
  for (const [name, raw] of entries) {
    const data = Buffer.from(raw), packed = stored ? data : deflateRawSync(data), filename = Buffer.from(name);
    const crc = crc32(data), method = stored ? 0 : 8;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(0x800, 8);
    dir.writeUInt16LE(method, 10); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(filename.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(local, filename, packed); central.push(dir, filename); offset += local.length + filename.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
const centralOffset = buffer => buffer.readUInt32LE(buffer.length - 22 + 16);

test('archive reader returns stored and deflated bytes but rejects corrupt, encrypted and duplicate entries', () => {
  const archive = zip([['SKILL.md', front], ['references/a.md', '# A']]);
  const files = readArchive(archive);
  assert.equal(files.get('SKILL.md').toString('utf8'), front);
  assert.equal(files.get('references/a.md').toString('utf8'), '# A');
  assert.equal(readArchive(zip([['SKILL.md', front]], true)).get('SKILL.md').toString('utf8'), front);

  const stored = zip([['SKILL.md', 'body']], true);
  const corrupt = Buffer.from(stored); corrupt[30 + 'SKILL.md'.length] ^= 0xff;
  assert.throws(() => readArchive(corrupt), /MARKET_ARCHIVE/);

  const encrypted = Buffer.from(zip([['SKILL.md', front]])); encrypted.writeUInt16LE(1, centralOffset(encrypted) + 8);
  assert.throws(() => readArchive(encrypted), /MARKET_ARCHIVE/);

  const oversized = Buffer.from(zip([['SKILL.md', front]]));
  oversized.writeUInt32LE(2 * 1024 * 1024 + 1, centralOffset(oversized) + 24);
  assert.throws(() => readArchive(oversized), /MARKET_ARCHIVE/);

  assert.throws(() => readArchive(zip([['SKILL.md', 'a'], ['SKILL.md', 'b']])), /MARKET_ARCHIVE/);
  assert.throws(() => readArchive(Buffer.alloc(8)), /MARKET_ARCHIVE/);
});

test('archive reader rejects traversal, absolute and non-normalized paths', () => {
  for (const name of ['../escape.md', '/absolute.md', 'a/../b.md', 'a//b.md', './x.md', 'a\\b.md'])
    assert.throws(() => readArchive(zip([[name, 'x']])), /MARKET_ARCHIVE_PATH/, name);
});

test('skill bundles require a root SKILL.md and only keep declared text references', () => {
  const meta = { enName: 'Harmony_Skill', name: '市场技能', version: '1.2.3', description: '说明',
    repository: 'https://example.com/skill', digest: 'a'.repeat(64) };
  const archive = zip([['SKILL.md', front], ['references/b.md', '# B'], ['references/a.md', '# A'],
    ['nested/SKILL.md', '# N'], ['notes/extra.txt', 'text'], ['code/Example.ets', 'build() {}']]);
  const bundle = runtime.buildSkillBundle(meta, archive);
  assert.equal(bundle.manifest.id, 'harmony-skill');
  assert.equal(bundle.manifest.version, '1.2.3');
  assert.equal(bundle.manifest.name, '质量检查');
  assert.equal(bundle.manifest.source, 'https://example.com/skill');
  assert.deepEqual(Object.keys(bundle.files),
    ['SKILL.md', 'nested/SKILL.md', 'references/a.md', 'references/b.md', 'notes/extra.txt']);
  assert.equal(bundle.files['code/Example.ets'], undefined);
  const skill = bundle.manifest.skills[0];
  assert.equal(skill.entry, 'SKILL.md');
  assert.equal(skill.contentHash, contentHash(front));
  assert.deepEqual(skill.references.map(reference => reference.path),
    ['nested/SKILL.md', 'references/a.md', 'references/b.md']);
  assert.equal(skill.references[1].contentHash, contentHash('# A'));

  assert.throws(() => runtime.buildSkillBundle(meta, zip([['nested/SKILL.md', '# N']])), /MARKET_SKILL_ENTRY/);
  assert.equal(runtime.buildSkillBundle({ ...meta, version: '预览' }, zip([['SKILL.md', front]])).manifest.version, '1.0.0');
  assert.throws(() => runtime.buildSkillBundle({ ...meta, enName: '中文技能' }, zip([['SKILL.md', front]])),
    /MARKET_SKILL_ID/);
});

test('mcp configuration parsing and assessment separate local, package, remote, placeholder and reserved entries', () => {
  const parse = runtime.parseMcpConfiguration;
  assert.deepEqual(parse(JSON.stringify({ mcpServers: { harmonyos: { command: 'npx', args: ['-y', 'harmonyos-mcp'] } } })),
    { id: 'harmonyos', command: 'npx', args: ['-y', 'harmonyos-mcp'], remote: false });
  assert.equal(parse(JSON.stringify({ mcp: { service: { type: 'remote', url: 'http://1.2.3.4/mcp' } } })).remote, true);
  assert.throws(() => parse('not json'), /MARKET_MCP_CONFIG/);
  assert.throws(() => parse(JSON.stringify({ mcpServers: { a: { command: 'npx' }, b: { command: 'npx' } } })),
    /MARKET_MCP_MULTIPLE/);
  assert.throws(() => parse(JSON.stringify({ mcpServers: { a: { command: 'npx\nrm' } } })), /MARKET_MCP_CONFIG/);
  assert.throws(() => parse(JSON.stringify({ mcpServers: { a: { command: 'npx', args: ['-y', 1] } } })),
    /MARKET_MCP_CONFIG/);

  const assess = runtime.assessMcp;
  const pkg = assess(mcpMeta(JSON.stringify({ mcpServers: { x: { command: 'npx', args: ['-y', 'harmonyos-mcp'] } } })));
  assert.equal(pkg.status, 'package');
  assert.deepEqual(pkg.package, { name: 'harmonyos-mcp', version: '' });
  assert.equal(pkg.serverId, 'local-demo-mcp');

  const scoped = assess(mcpMeta(JSON.stringify({ mcpServers: { x: {
    command: 'npx', args: ['-y', '@upstash/context7-mcp@latest'] } } })));
  assert.deepEqual(scoped.package, { name: '@upstash/context7-mcp', version: 'latest' });

  assert.equal(assess(mcpMeta('{"mcp":{"x":{"type":"remote"}}}')).status, 'remote');
  assert.equal(assess(mcpMeta('{"mcpServers":{"x":{"command":"npx","args":["-y","x"]}}}',
    { deployType: 'Hosted' })).status, 'remote');
  assert.equal(assess(mcpMeta('{"mcpServers":{"x":{"command":"node","args":["/path/to/server.mjs"]}}}')).status,
    'placeholder');
  assert.equal(assess(mcpMeta(JSON.stringify({ mcpServers: { x: {
    command: process.execPath, args: ['/path/to/server.mjs'] } } }))).status, 'placeholder');
  assert.equal(assess({ ...mcpMeta(JSON.stringify({ mcpServers: { x: { command: process.execPath } } })),
    enName: 'deveco-arkts-lsp' }).status, 'reserved');
  assert.equal(assess(mcpMeta(JSON.stringify({ mcpServers: { x: { command: 'uvx', args: ['server'] } } }))).status,
    'unsupported');
  assert.equal(assess(mcpMeta(JSON.stringify({ mcpServers: { x: { command: 'node', args: ['server.mjs'] } } }))).status,
    'unsupported');
  assert.equal(assess(mcpMeta(JSON.stringify({ mcpServers: { x: { command: '/bin/sh', args: ['-c', 'true'] } } }))).status,
    'unsupported');
  assert.equal(assess(mcpMeta(JSON.stringify({ mcpServers: { x: { command: '/bin/echo', args: ['ok'] } } }))).status,
    'ready');

  assert.deepEqual(runtime.packageSpec('npx', ['-p', 'foo@1.2.3', 'foo']),
    { name: 'foo', version: '1.2.3', index: 1, separate: true });
  assert.deepEqual(runtime.packageSpec('npx', ['--package=foo@1.2.3', 'foo']),
    { name: 'foo', version: '1.2.3', index: 0, separate: true });
  assert.deepEqual(runtime.packageSpec('npx', ['-y', 'foo@1.2.3']),
    { name: 'foo', version: '1.2.3', index: 1, separate: false });
  assert.equal(runtime.packageSpec('node', ['foo']), null);
  assert.equal(runtime.packageSpec('npx', ['-y']), null);
});

test('package metadata is pinned and bundle paths stay inside the managed package folder', async () => {
  const query = await runtime.queryPackage({ name: 'harmonyos-mcp', version: '' },
    async () => ({ status: 'completed', stdout: JSON.stringify({ version: '1.4.0', bin: { server: 'dist/index.js' } }) }),
    signal());
  assert.deepEqual(query, { name: 'harmonyos-mcp', version: '1.4.0', bin: 'dist/index.js', spec: 'harmonyos-mcp@latest' });
  assert.equal((await runtime.queryPackage({ name: 'x', version: '1.0.0' },
    async () => ({ status: 'completed', stdout: JSON.stringify({ version: '1.0.0', bin: './bin.js' }) }), signal())).spec,
    'x@1.0.0');
  await assert.rejects(runtime.queryPackage({ name: 'x', version: '' },
    async () => ({ status: 'failed', stdout: '{}' }), signal()), /MARKET_MCP_REGISTRY/);
  await assert.rejects(runtime.queryPackage({ name: 'x', version: '' },
    async () => ({ status: 'completed', stdout: JSON.stringify({ version: '1.0.0', bin: 'readme.txt' }) }), signal()),
    /MARKET_MCP_REGISTRY/);
  await assert.rejects(runtime.queryPackage({ name: 'x', version: '' },
    async () => ({ status: 'completed', stdout: JSON.stringify({ version: 'next', bin: 'bin.js' }) }), signal()),
    /MARKET_MCP_REGISTRY/);

  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-market-')));
  try {
    const script = runtime.predictedScript(root, 'local-demo-mcp', query);
    assert.equal(script, path.join(root, '.ohmate', 'agent', 'market', 'mcp', 'local-demo-mcp',
      'node_modules', 'harmonyos-mcp', 'dist', 'index.js'));
    assert.equal(runtime.packageFolder(root, 'local-demo-mcp'),
      path.join(root, '.ohmate', 'agent', 'market', 'mcp', 'local-demo-mcp'));
    assert.throws(() => runtime.mcpServerId('a'), /MARKET_(?:MCP|SKILL)_ID/);
    assert.equal(runtime.mcpExtensionId('Harmony_Skill'), 'mcp-harmony-skill');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('previews bind identity without writing, and only local or package entries produce install plans', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-market-')));
  const archive = zip([['SKILL.md', front], ['references/a.md', '# A']]);
  const client = { skillDetail: async () => skillMeta(), skillArchive: async () => archive,
    mcpDetail: async id => id === 'remote' ? mcpMeta('{"mcp":{"x":{"type":"remote"}}}') :
      id === 'local' ? mcpMeta(JSON.stringify({ mcpServers: { x: { command: process.execPath, args: ['/path/to/x.mjs'] } } })) : null };
  const service = new runtime.MarketService(root, client);
  try {
    const skill = await service.previewSkill('Harmony_Skill');
    assert.equal(skill.plan.action, 'install');
    assert.equal(skill.plan.change.extensionId, 'harmony-skill');
    assert.equal(skill.files, 2);
    assert.match(skill.plan.identity, /^[a-f0-9]{64}$/);
    assert.equal(skill.enable.extension, 'harmony-skill');
    await assert.rejects(fs.stat(path.join(root, '.ohmate')), { code: 'ENOENT' });

    const missing = new runtime.MarketService(root, { ...client, skillDetail: async () => skillMeta({ digest: '' }) });
    await assert.rejects(missing.previewSkill('Harmony_Skill'), /MARKET_HASH/);

    const remote = await service.previewMcp('remote');
    assert.equal(remote.assessment.status, 'remote');
    assert.equal(remote.plan, undefined);
    assert.equal(remote.enable, undefined);

    const local = await service.previewMcp('local');
    assert.equal(local.assessment.status, 'placeholder');
    assert.equal(local.plan, undefined);
    await assert.rejects(fs.stat(path.join(root, '.ohmate')), { code: 'ENOENT' });
  } finally {
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a local absolute executable builds a disabled mcp bundle that still needs explicit enablement', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-market-')));
  try {
    const script = path.join(root, 'server.mjs');
    await fs.writeFile(script, 'console.error("fixture");\n');
    const configuration = JSON.stringify({ mcpServers: { local: { command: process.execPath, args: [script] } } });
    const client = { mcpDetail: async () => mcpMeta(configuration) };
    const service = new runtime.MarketService(root, client);
    try {
      const preview = await service.previewMcp('mcp00001');
      assert.equal(preview.assessment.status, 'ready');
      const server = preview.plan.change.bundle.manifest.mcpServers[0];
      assert.equal(server.id, 'local-demo-mcp');
      assert.equal(server.command, await fs.realpath(process.execPath));
      assert.equal(server.args[0], await fs.realpath(script));
      assert.equal(server.enabled, false);
      assert.deepEqual(server.toolPermissions, {});
      assert.equal(preview.enable.authorizedTools, 0);
      assert.equal(preview.plan.change.bundle.manifest.id, 'mcp-local-demo-mcp');
    } finally { await service.close(); }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('market installs stay pending until exact approval and never auto-enable the extension', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-market-')));
  const client = { skillDetail: async () => skillMeta(), skillArchive: async () => zip([['SKILL.md', front]]) };
  const service = new runtime.MarketService(root, client);
  const policy = new runtime.ApprovalPolicy();
  try {
    const preview = await service.previewSkill('Harmony_Skill'), plan = preview.plan;
    const locks = new runtime.ResourceLocks(root), registry = new runtime.ToolRegistry({ policy, locks });
    const id = await service.register(registry, plan);
    assert.equal(id, 'extensions.install');
    const pending = await registry.execute('pending', id, {}, signal());
    assert.equal(pending.result.status, 'requiresApproval');
    assert.equal((await service.control.store.list()).revision, 0);

    const host = new runtime.ToolRegistry({ policy, locks, onApproval: request => policy.respond(request.id, 'approve') });
    await service.register(host, plan);
    const result = await host.execute('approved', id, {}, signal());
    assert.equal(result.result.status, 'completed');
    const catalog = await service.control.catalog();
    assert.equal(catalog.extensions.length, 1);
    assert.equal(catalog.extensions[0].id, 'harmony-skill');
    assert.equal(catalog.extensions[0].enabled, false);
    assert.equal(catalog.revision, 0);
  } finally {
    policy.close();
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
