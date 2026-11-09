import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { HeavyAnalysis, ProcessRunner } from '../../toolchain/src/index.ts';
import { ToolchainService } from '../../agent-runtime/src/tools/toolchain.ts';
import { parseArguments } from '../../cli/src/arguments.ts';

const hash = data => createHash('sha256').update(data).digest('hex');
const signal = () => new AbortController().signal;
const resources = path.resolve('build/node');
const snapshot = () => ({ snapshot: { meta: {
  node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'],
  node_types: [['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic'], 'string', 'number', 'number', 'number', 'number', 'number'],
  edge_fields: ['type', 'name_or_index', 'to_node'],
  edge_types: [['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'], 'string_or_number', 'node']
}, node_count: 3, edge_count: 2 }, nodes: [9, 0, 1, 0, 1, 0, 0, 3, 1, 3, 128, 1, 0, 0, 2, 2, 5, 4096, 0, 0, 0],
edges: [2, 3, 7, 2, 4, 14], strings: ['(GC roots)', 'FixtureOwner', 'payload', 'owner', 'data'], locations: [] });
test('all recovered upstream scripts are local originals, including seventeen formerly missing LFS scripts', async () => {
  const root = path.resolve('packages/toolchain/resources/heavy');
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json')));
  assert.equal(manifest.files.length, 27);
  // The original pointers also include one .mjs, package.json and pnpm-lock.yaml.
  assert.equal(manifest.files.filter(f => f.lfs && !f.path.includes('rawheap_translator')).length, 17);
  for (const file of manifest.files) {
    const bytes = await fs.readFile(path.join(root, file.path));
    assert.equal(hash(bytes), file.sha256, file.path);
    assert.equal(bytes.length, file.bytes, file.path);
    assert.ok(!bytes.toString().startsWith('version https://git-lfs.github.com/spec/v1'));
  }
});
test('native address association requires matched frames, not merely an upstream JSON file', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-stacks-'));
  const service = new ToolchainService(root, path.join(resources, 'hvigor-plugin.cjs'));
  try {
    // Ark snapshots use eight fields per node; generic V8 fixtures elsewhere use seven.
    const ark = snapshot();
    ark.snapshot.meta.node_fields.push('native_size'); ark.snapshot.meta.node_types.push('number');
    ark.nodes = [9, 0, 1, 0, 1, 0, 0, 0, 3, 1, 3, 128, 1, 0, 0, 0, 2, 2, 5, 4096, 0, 0, 0, 0];
    ark.edges = [2, 3, 8, 2, 4, 16];
    await fs.writeFile(path.join(root, 'sample.heapsnapshot'), JSON.stringify(ark));
    await fs.writeFile(path.join(root, 'js_map.txt'), '0x1000 3\n');
    const db = new DatabaseSync(path.join(root, 'hook.db'));
    db.exec(`CREATE TABLE native_hook (id INTEGER, addr INTEGER, callchain_id INTEGER);
      INSERT INTO native_hook VALUES (1, 4096, 8);
      CREATE TABLE data_dict (id INTEGER, data TEXT);
      INSERT INTO data_dict VALUES (1, 'FixtureCreateReference'), (2, 'libfixture.so');
      CREATE TABLE native_hook_frame (callchain_id INTEGER, symbol_id INTEGER, file_id INTEGER, depth INTEGER);
      INSERT INTO native_hook_frame VALUES (8, 1, 2, 0);`);
    db.close();
    const tool = await service.prepare('heavy.nativeStacks', signal());
    const args = { input: 'sample.heapsnapshot', database: 'hook.db', map: 'js_map.txt', nodeIds: '3' };
    const matched = await tool.handler(args, signal());
    assert.equal(matched.status, 'completed', JSON.stringify(matched));
    assert.match(matched.data.preview, /FixtureCreateReference/);
    const missing = await tool.handler({ ...args, nodeIds: '999' }, signal());
    assert.equal(missing.status, 'incomplete', 'no address match cannot be a completed association');
    const wrong = new DatabaseSync(path.join(root, 'wrong.db'));
    wrong.exec('CREATE TABLE unrelated (id INTEGER)'); wrong.close();
    assert.equal((await tool.handler({ ...args, database: 'wrong.db' }, signal())).status, 'failed');
    await fs.writeFile(path.join(root, 'sample.heapsnapshot'), JSON.stringify(snapshot()));
    await assert.rejects(tool.handler(args, signal()), /HEAVY_NATIVE_HEAP_LAYOUT/);
  } finally { await service.close(); await fs.rm(root, { recursive: true, force: true }); }
});
test('HiLog reports are redacted before persistence; invalid rawheap cannot complete', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-hilog-'));
  const service = new ToolchainService(root, path.join(resources, 'hvigor-plugin.cjs'));
  try {
    const content = 'HiLog:\nAuthorization: Bearer TEST_ONLY_NOT_A_REAL_CREDENTIAL\nfixture@example.invalid\n';
    await fs.writeFile(path.join(root, 'faultlog.txt'), content);
    const tool = await service.prepare('heavy.hilog', signal());
    const result = await tool.handler({ input: 'faultlog.txt' }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result));
    assert.ok(!result.data.preview.includes('TEST_ONLY_NOT_A_REAL_CREDENTIAL'));
    for (const item of [...result.data.outputs, { path: 'receipt.json' }]) {
      const text = await fs.readFile(path.join(root, result.data.outputDirectory, item.path), 'utf8');
      assert.ok(!text.includes('TEST_ONLY_NOT_A_REAL_CREDENTIAL'), item.path);
    }
    assert.equal(await fs.readFile(path.join(root, 'faultlog.txt'), 'utf8'), content);
    await fs.writeFile(path.join(root, 'bad.rawheap'), 'invalid rawheap fixture');
    const raw = await service.prepare('heavy.rawheap', signal());
    assert.equal((await raw.handler({ input: 'bad.rawheap' }, signal())).status, 'failed');
  } finally { await service.close(); await fs.rm(root, { recursive: true, force: true }); }
});
test('LLVM resolves real ELF symbols and BuildID; unknown address remains incomplete', { skip: !process.argv.includes('--live-llvm') }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-llvm-'));
  const service = new ToolchainService(root, path.join(resources, 'hvigor-plugin.cjs'));
  const bin = path.join(process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents', 'sdk/default/openharmony/native/llvm/bin');
  const run = (tool, args) => {
    const result = spawnSync(path.join(bin, tool), args, { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr); return result.stdout;
  };
  try {
    await fs.writeFile(path.join(root, 'fixture.c'), 'int fixture_sum(int a, int b) { return a + b; }\n');
    const so = path.join(root, 'libfixture.so');
    run('clang', ['--target=aarch64-linux-ohos', '-fuse-ld=lld', '-shared', '-nostdlib', '-g',
      '-Wl,--build-id=sha1', path.join(root, 'fixture.c'), '-o', so]);
    const offset = run('llvm-nm', ['--defined-only', so]).match(/([0-9a-f]+)\s+T\s+fixture_sum/)[1];
    const buildId = run('llvm-readelf', ['-n', so]).match(/Build ID:\s+([a-f0-9]+)/)[1];
    const symbolize = await service.prepare('heavy.symbolize', signal());
    const resolved = await symbolize.handler({ input: 'libfixture.so', offset: `0x${offset}` }, signal());
    assert.equal(resolved.status, 'completed', JSON.stringify(resolved));
    assert.match(resolved.data.preview, /fixture_sum/);
    assert.equal((await symbolize.handler({ input: 'libfixture.so', offset: '0xffffffffffff' }, signal())).status, 'incomplete');
    const match = await service.prepare('heavy.matchSo', signal());
    assert.equal((await match.handler({ input: 'libfixture.so', buildId }, signal())).status, 'completed');
    assert.equal((await match.handler({ input: 'libfixture.so', buildId: '12345678' }, signal())).status, 'failed');
  } finally { await service.close(); await fs.rm(root, { recursive: true, force: true }); }
});
test('running cancellation and input changes close owned analyzers without publishing a report', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-lifecycle-'));
  const controller = new AbortController();
  let executionDirectory;
  class CancelOnProgress extends ProcessRunner {
    run(command, signal) {
      executionDirectory = command.cwd;
      return super.run({ ...command, onOutput: () => controller.abort() }, signal);
    }
  }
  class ChangeInputOnExit extends ProcessRunner {
    async run(command, signal) {
      executionDirectory = command.cwd;
      const result = await super.run(command, signal);
      await fs.writeFile(path.join(root, 'sample.heapsnapshot'), '{}'); return result;
    }
  }
  const cancelled = new CancelOnProgress(), changed = new ChangeInputOnExit();
  try {
    await fs.writeFile(path.join(root, 'sample.heapsnapshot'), JSON.stringify(snapshot()));
    await assert.rejects(new HeavyAnalysis(root, resources, cancelled, text => text)
      .execute('heap', { input: 'sample.heapsnapshot' }, controller.signal), /abort/i);
    assert.equal(cancelled.activeCount, 0);
    await assert.rejects(fs.access(executionDirectory), /ENOENT/);
    await assert.rejects(new HeavyAnalysis(root, resources, changed, text => text)
      .execute('heap', { input: 'sample.heapsnapshot' }, signal()), /HEAVY_INPUT_CHANGED/);
    assert.equal(changed.activeCount, 0);
    await assert.rejects(fs.access(executionDirectory), /ENOENT/);
    await assert.rejects(fs.access(path.join(root, '.quallens/analysis')), /ENOENT/);
  } finally { await cancelled.close(); await changed.close(); await fs.rm(root, { recursive: true, force: true }); }
});
test('output growth terminates a real child; a corrupted bundle is rejected before execution', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-bounds-'));
  let executionDirectory;
  class OversizedOutput extends ProcessRunner {
    run(command, signal) {
      executionDirectory = command.cwd;
      // Fault injection into the process boundary: sparse file avoids allocating 257MiB in the test.
      return super.run({ ...command, executable: process.execPath, args: ['-e',
        'const fs=require("fs");fs.writeFileSync("output/oversize.txt","x");fs.truncateSync("output/oversize.txt",257*1024*1024);setInterval(()=>{},1000)'] }, signal);
    }
  }
  const runner = new OversizedOutput();
  try {
    await fs.writeFile(path.join(root, 'sample.heapsnapshot'), JSON.stringify(snapshot()));
    await assert.rejects(new HeavyAnalysis(root, resources, runner, text => text)
      .execute('heap', { input: 'sample.heapsnapshot' }, signal()), /HEAVY_OUTPUT_LIMIT/);
    assert.equal(runner.activeCount, 0);
    await assert.rejects(fs.access(executionDirectory), /ENOENT/);
    await fs.copyFile(path.join(resources, 'manifest.json'), path.join(root, 'manifest.json'));
    const bytes = await fs.readFile(path.join(resources, 'heavy-tools.json.gz')); bytes[40] ^= 1;
    await fs.writeFile(path.join(root, 'heavy-tools.json.gz'), bytes);
    await assert.rejects(new HeavyAnalysis(root, root, runner, text => text).status(), /HEAVY_BUNDLE_HASH/);
  } finally { await runner.close(); await fs.rm(root, { recursive: true, force: true }); }
});
test('heavy tools use the shared service and CLI rejects raw process options', async () => {
  const service = new ToolchainService(process.cwd(), path.join(resources, 'hvigor-plugin.cjs'));
  try {
    const tool = await service.prepare('heavy.status', signal());
    const result = await tool.handler({}, signal());
    assert.equal(result.data.sourceFiles, 27);
    assert.equal(result.data.upstreamRevision, '6d88e37ccf2c7c546c5baff7c9c54c0aa88b8d20');
    assert.equal(parseArguments(['heavy', 'heap', '--input', 'x.heapsnapshot']).name, 'heavy heap');
    assert.throws(() => parseArguments(['heavy', 'heap', '--command', 'sh']), /CLI_ARGUMENT/);
  } finally { await service.close(); }
});
test('real native and heap analysis preserve input identity; invalid/missing inputs cannot complete', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-heavy-validation-'));
  const service = new ToolchainService(root, path.join(resources, 'hvigor-plugin.cjs'));
  try {
    const native = 'Pid:123\nProcess name:io.quallens.fixture\nReason:Signal:SIGSEGV(SEGV_MAPERR)@0x0000000000000000\nFault thread info:\nTid:123, Name:fixture\n#00 pc 0000000000000010 /data/app/libfixture.so(Fixture+16)\nRegisters:\nx0:0000000000000000\n';
    await fs.writeFile(path.join(root, 'cppcrash.txt'), native);
    const tool = await service.prepare('heavy.native', signal());
    const result = await tool.handler({ input: 'cppcrash.txt' }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result));
    assert.equal(result.data.inputs[0].sha256, hash(native));
    assert.match(result.data.preview, /SIGSEGV/);
    assert.equal(await fs.readFile(path.join(root, 'cppcrash.txt'), 'utf8'), native);

    const heap = await service.prepare('heavy.heap', signal());
    await assert.rejects(heap.handler({ input: '../outside.heapsnapshot' }, signal()), /HEAVY_INPUT/);
    await assert.rejects(heap.handler({ input: 'absent.heapsnapshot' }, signal()));
    await fs.writeFile(path.join(root, 'bad.heapsnapshot'), '{}');
    const invalid = await heap.handler({ input: 'bad.heapsnapshot' }, signal());
    assert.equal(invalid.status, 'failed', 'upstream exit 0 with null cluster must not complete');
    await fs.symlink(path.join(root, 'cppcrash.txt'), path.join(root, 'link.txt'));
    await assert.rejects(tool.handler({ input: 'link.txt' }, signal()), /HEAVY_INPUT/);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(tool.handler({ input: 'cppcrash.txt' }, cancelled.signal));
    // A tiny valid V8-format graph: root -> retained application object -> payload.
    const snapshot = { snapshot: { meta: {
      node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'],
      node_types: [['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic'], 'string', 'number', 'number', 'number', 'number', 'number'],
      edge_fields: ['type', 'name_or_index', 'to_node'],
      edge_types: [['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'], 'string_or_number', 'node']
    }, node_count: 3, edge_count: 2 }, nodes: [9, 0, 1, 0, 1, 0, 0, 3, 1, 3, 128, 1, 0, 0, 2, 2, 5, 4096, 0, 0, 0],
    edges: [2, 3, 7, 2, 4, 14], strings: ['(GC roots)', 'FixtureOwner', 'payload', 'owner', 'data'], locations: [] };
    const original = JSON.stringify(snapshot);
    await fs.writeFile(path.join(root, 'sample.heapsnapshot'), original);
    const analyzed = await heap.handler({ input: 'sample.heapsnapshot' }, signal());
    assert.equal(analyzed.status, 'completed', JSON.stringify(analyzed));
    assert.ok(analyzed.data.outputs.some(o => o.path.endsWith('.clusters.json')));
    assert.equal(analyzed.data.inputs[0].sha256, hash(original));
    assert.equal(await fs.readFile(path.join(root, 'sample.heapsnapshot'), 'utf8'), original);
    const compare = await service.prepare('heavy.compare', signal());
    const compared = await compare.handler({ input: 'sample.heapsnapshot', baseline: 'sample.heapsnapshot' }, signal());
    assert.equal(compared.status, 'completed', JSON.stringify(compared));
  } finally { await service.close(); await fs.rm(root, { recursive: true, force: true }); }
});
