import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { decodeCrashBytes } from '../../core/src/crash-import.ts';
import { crash } from '../../core/src/crash.ts';
import { projectExternalCrash } from './external-crash-projection.mjs';

const projectRoot = 'packages/QualLensDebugKit';
const upstreamCommit = 'bdaa857d0c2313309759a40a542356f474f76eea';
const sampleDirectory = 'samples/metrics/v1/crash';
const samples = {
  '01-injected.json': '16cbb551d6c241db81c7ca4dba50e6e7d08ed533de73e8abace002505a43c946',
  '02-null.json': '23bd96ef3f2b45694868e8ae2f3b4e0716afb730bec2ea196e27241fee67cdfd',
  '03-callback.json': 'ee21c60e0a84e9849d3b1f8d48097950a2d45d6dd9d2c2a341bebb4fc190cc3a',
  '04-truncated-json.json': '6cb37789f1fcea38add3cedcdaa17026af2d54b7cf983743ffe78245305920b7',
  '05-recursion.json': '119489603ef0e072202eea48499cf2a242f76e83586f6283ab51c0cf578879fa',
  '06-segv.json': 'bb9ad6523ecd45b48a587602c598c576d9d110ed17e5714e9723d52a92680e29',
  '07-abort.json': 'f82cbeac76ff20b48e0bf4abd289a6593b3a53c57adfa0bda501a00343dde50d',
  '08-thread-block.json': 'd0bbe6ba0a85ef575b99666fea0c94488c1a9323101091efeae57e6e3086bf0f',
  '09-no-stack.json': '94e1bc603e1c0c9ee4c96aa92f3907b80c04a12012f5ded3626b55c9a3d26517',
  '10-unknown.json': 'e437602193b18bfc7773151447d86c541f4f51f2cd3b1c56049d0c959254748f',
  '11-invalid-stack.json': 'eedfd29a96e00cbc1dba3d9beeb72835f75ecd6d7355cf525f5e6426ae00e621',
  '12-empty-exception.json': '67b6253df6dcbe1631dffb6706dbee4b33235006cc0ca576d4755361f54348af'
};
const sha = data => createHash('sha256').update(data).digest('hex');
const encode = (faultType, exception, frames, extra) => Buffer.from(JSON.stringify({
  origin: 'synthetic-alpha-metrics', faultType, evidence: { exception, frames }, ...extra
}));
const options = (bytes, name = 'fixture.json') => ({ expectedHash: sha(bytes), upstreamCommit, file: `${sampleDirectory}/${name}` });

test('projection is deterministic and does not add a build, device, package or fault thread', () => {
  const input = encode('jscrash', 'TypeError: demo', ['at f (Fixture.ets:2:9)'],
    { metadata: { bundleName: 'com.example.ignored', tid: 2, buildId: 'ignored' } });
  const result = projectExternalCrash(input, options(input));
  assert.ok(result, 'public synthetic data should have a replay projection');
  assert.deepEqual(projectExternalCrash(input, options(input)), result);
  assert.equal(result.record.projectionHash, sha(result.text));
  assert.equal(result.record.inputHash, sha(input));
  assert.equal(result.record.upstreamCommit, upstreamCommit);
  assert.equal(result.record.synthetic, true);
  assert.match(result.text, /TypeError[\s\S]*at f/);
  assert.doesNotMatch(result.text, /com\.example\.ignored|ignored|Fault thread info|BuildId|Tid:/i);
  assert.throws(() => decodeCrashBytes(input, 'fixture.json'), /CRASH_CASE.*faultlog/i);
});

test('projection rejects tampering, extra lines and a non-synthetic origin', () => {
  const input = encode('native', 'Signal: SIGSEGV', ['#00 pc 00012abc libsample.so']);
  const native = projectExternalCrash(input, options(input));
  assert.ok(native);
  assert.doesNotMatch(native.text, /Fault thread info|Tid:/);
  const invalid = [Buffer.from('{"origin":"real"}'),
    encode('native', 'Signal: SIGSEGV', ['a\nTid:1']), encode('unknown', '', [], { origin: 'real' })];
  for (const bytes of invalid) assert.throws(() => projectExternalCrash(bytes, options(bytes)), /REPLAY_/);
  assert.throws(() => projectExternalCrash(Buffer.concat([input, Buffer.from(' ')]), options(input)), /REPLAY_HASH/);
});

const index = process.argv.indexOf('--upstream');
if (process.argv.length > 2 && (index !== 2 || process.argv.length !== 4)) throw Error('REPLAY_USAGE: --upstream <pinned checkout>');
if (index !== -1) test('pinned public corpus: reject its 12 originals, then analyze the 12 evidence projections offline', async () => {
  const root = await fs.realpath(process.argv[index + 1]);
  const folder = await fs.realpath(path.join(root, sampleDirectory));
  assert.ok(folder.startsWith(root + path.sep));
  const rows = [];
  for (const [name, expectedHash] of Object.entries(samples)) {
    const file = path.join(folder, name), stat = await fs.lstat(file);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 16384, name);
    const bytes = await fs.readFile(file);
    const meta = { upstreamCommit, file: `${sampleDirectory}/${name}`, expectedHash };
    assert.equal(sha(bytes), expectedHash, name);
    assert.throws(() => decodeCrashBytes(bytes, name), /CRASH_CASE/);
    const { text, record } = projectExternalCrash(bytes, meta);
    assert.equal(sha(text), record.projectionHash);
    const run = await crash({ projectRoot, text, modelPolicy: 'none' });
    const { facts, top1, assurance } = run.data;
    assert.notEqual(assurance, 'trigger-located', name);
    if (/^(?:0[6-9]|1[0-2])-/.test(name)) assert.equal(top1, undefined, name);
    rows.push({ ...record, original: 'CRASH_CASE', result: run.status, family: facts.family,
      frames: facts.frames.length, candidate: top1?.pattern.id ?? null, assurance });
  }
  assert.equal(rows.length, 12);
  console.log(JSON.stringify({ corpus: 'public-synthetic', independentAccuracy: false, upstreamCommit, rows }));
});
