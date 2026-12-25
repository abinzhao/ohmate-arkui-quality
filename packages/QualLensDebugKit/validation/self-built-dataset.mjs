import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { CORE_VERSION, contentHash } from '../../contracts/src/index.ts';
import { crash, redact } from '../../core/src/crash.ts';
import { scan } from '../../core/src/scan.ts';
import { IssueArchive } from '../debugkit/src/main/ets/IssueArchive.ets';
import { zipBuffer, readZipEntries } from '../../../scripts/zip-archive.mjs';

const args = process.argv.slice(2);
if (args.length !== 4 || args[0] !== '--historical' || args[2] !== '--out')
  throw Error('用法：node packages/QualLensDebugKit/validation/run.mjs self-built-dataset.mjs --historical <已脱敏素材目录> --out <新目录>');
const historical = path.resolve(args[1]), out = path.resolve(args[3]);
const repo = process.cwd(), project = path.join(repo, 'packages/QualLensDebugKit');
const fixtures = path.join(project, 'validation/acceptance/dataset');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const asJson = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const read = async (base, relative, limit) => {
  const file = await fs.realpath(path.join(base, relative));
  if (!file.startsWith(await fs.realpath(base) + path.sep)) throw Error('DATASET_INPUT_PATH');
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > limit) throw Error('DATASET_INPUT_SIZE');
  return fs.readFile(file);
};
const sameHash = (data, expected) => {
  if (sha(data) !== expected) throw Error('DATASET_INPUT_HASH');
  return data;
};
const codec = { encode: text => new Uint8Array(Buffer.from(text)), decode: bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  digest: async bytes => sha(bytes), compress: async bytes => new Uint8Array(deflateRawSync(bytes)),
  decompress: async (bytes, size) => new Uint8Array(inflateRawSync(bytes, { maxOutputLength: size || 1 })) };
const archive = new IssueArchive(codec);
const rows = [];
const write = async (group, name, data) => {
  const relative = group + '/' + name;
  await fs.writeFile(path.join(out, relative), data, { flag: 'wx' });
  return relative;
};
const caseId = /^[a-z][a-z0-9_-]{1,78}$/;
const checkId = id => { if (!caseId.test(id)) throw Error('DATASET_CASE_ID'); };

// 合成包通过正式导入；在 manifest 缺失项里也明确标识来源，避免脱离清单后被当作真机证据。
function faultFiles(id, text, wrongHash = false) {
  checkId(id);
  const data = Buffer.from(redact(text));
  const manifest = { schemaVersion: 1, kitVersion: '', id: 'issue-' + id, session: '', build: '',
    bundle: 'com.example.quallensfixture', scope: 'device-faultlog', redaction: '离线合成回归；没有设备、构建或会话身份',
    attachments: [{ name: 'faultlog.txt', bytes: data.length, sha256: wrongHash ? '0'.repeat(64) : sha(data) }],
    missing: ['合成测试数据：不计本版设备采集或独立验收。'] };
  return [{ name: 'manifest.json', data: asJson(manifest) }, { name: 'faultlog.txt', data }];
}

async function verifyFault(row, bytes) {
  const target = path.join(out, row.file);
  if (row.expected.reject) {
    const outcome = await Promise.allSettled([
      archive.open(new Uint8Array(bytes)),
      crash({ projectRoot: out, importPath: target, modelPolicy: 'none' })
    ]);
    row.observed = { debugKitRejected: outcome[0].status === 'rejected', coreRejected: outcome[1].status === 'rejected' };
    row.passed = Object.values(row.observed).every(Boolean);
    return;
  }
  const [app, core] = await Promise.all([
    archive.open(new Uint8Array(bytes)),
    crash({ projectRoot: out, importPath: target, modelPolicy: 'none' })
  ]);
  const first = core.data.facts.frames.find(frame => frame.file && frame.line);
  row.observed = { family: core.data.facts.family, pattern: core.data.top1?.pattern.id ?? null, status: core.status,
    location: first ? first.file + ':' + first.line : null, session: app.session.events.length || null,
    debugKitImport: Boolean(app.faultText), missing: core.missing };
  row.passed = row.observed.debugKitImport && row.observed.session === null &&
    Object.entries(row.expected).every(([key, value]) => row.observed[key] === value);
}

async function addFault(group, id, bytes, expected, provenance) {
  checkId(id);
  const file = await write(group, id + '.zip', bytes);
  const row = { id, file, sha256: sha(bytes), independent: false, expected, provenance };
  await verifyFault(row, bytes);
  rows.push(row);
}
const manifest = await read(historical, '验证清单.json', 1024 * 1024);
const history = JSON.parse(manifest);
const suiteBytes = await read(fixtures, 'suite.self-review.json', 1024 * 1024);
const suite = JSON.parse(suiteBytes);
if (history.independent !== false || history.device !== 'emulator' || history.version !== '0.8.3' ||
  !Array.isArray(history.results) || history.results.length !== 10 || !suite.datasets)
  throw Error('DATASET_PROVENANCE');
await fs.mkdir(out);
for (const group of ['历史设备回放', '源码问题包', '合成故障包', '负例']) await fs.mkdir(path.join(out, group));

for (const item of history.results) {
  checkId(item.id);
  if (item.archive !== '问题包/' + item.id + '.zip' || ![20, 26].includes(item.api) ||
    !/^[a-f0-9]{64}$/.test(item.originalSha256) || !/^[a-f0-9]{64}$/.test(item.hapSha256))
    throw Error('DATASET_DEVICE_IDENTITY');
  const bytes = sameHash(await read(historical, item.archive, 4 * 1024 * 1024), item.archiveSha256);
  const attachments = readZipEntries(bytes, { entries: 2, bytes: 4 * 1024 * 1024 });
  sameHash(attachments.find(file => file.name === 'faultlog.txt')?.data, item.excerptSha256);
  // 保留历史触发意图；没有栈的样本只验证缺证行为，不作为机制命中。
  const missingStack = item.family === 'freeze' && item.targetStackFrames === 0;
  const expected = missingStack ? { family: item.family, pattern: null, status: 'incomplete' } :
    { family: item.family, pattern: item.expectedPattern };
  await addFault('历史设备回放', item.id, bytes, expected,
    { kind: 'historical-device-redacted-excerpt', api: item.api, device: history.device, intendedMechanism: item.expectedPattern,
      originalSha256: item.originalSha256, excerptSha256: item.excerptSha256, hapSha256: item.hapSha256,
      captureVersion: history.version, historicalLocation: item.location });
}
for (const group of ['arkui', 'harmony']) {
  for (const item of suite.datasets[group].cases) {
    checkId(item.id);
    const raw = sameHash(await read(fixtures, item.input, 1024 * 1024), item.inputHash);
    const text = raw.toString('utf8'), api = item.api ?? item.system?.api ?? 26;
    const truth = item.expectedFindings ?? item.expectedIssues.map(issue => ({
      file: issue.location.identity, ruleId: issue.mechanism, start: issue.location.start, end: issue.location.end
    }));
    const expected = { api, file: item.file, truth };
    const bytes = zipBuffer([{ name: 'source.ets', data: raw },
      { name: 'truth.json', data: asJson({ independent: false, sourceHash: item.inputHash, ...expected }) }]);
    const file = await write('源码问题包', item.id + '.zip', bytes);
    const run = await scan({ projectRoot: out, scanScope: 'current-file', targetApi: api, maxDepth: 5, maxBuildComponents: 80,
      files: [{ file: item.file, text, revision: 'self-built-regression', contentHash: contentHash(text) }] });
    const actual = run.findings.map(f => ({ file: f.file, ruleId: f.ruleId, start: f.range.start, end: f.range.end }));
    const key = f => [f.file, f.ruleId, f.start, f.end].join('|');
    const truthKeys = new Set(truth.map(key)), actualKeys = new Set(actual.map(key));
    const missing = truth.filter(f => !actualKeys.has(key(f)));
    rows.push({ id: item.id, file, sha256: sha(bytes), expected, independent: false,
      provenance: { kind: 'developer-reviewed-source-fixture', input: item.input, sourceHash: item.inputHash },
      observed: { status: run.status, hits: truth.length - missing.length, missing,
        unlabelledFindings: actual.filter(f => !truthKeys.has(key(f))) },
      passed: run.status === 'completed' && missing.length === 0 });
  }
}
for (const item of suite.datasets.crash.cases) {
  checkId(item.id);
  const text = sameHash(await read(fixtures, item.input, 1024 * 1024), item.inputHash).toString('utf8');
  await addFault('合成故障包', item.id, zipBuffer(faultFiles(item.id, text)), { pattern: item.expectedPattern },
    { kind: 'synthetic-developer-fixture', input: item.input, sourceHash: item.inputHash });
}
const freeze = 'Reason:THREAD_BLOCK_6S\nPid:100\nTid:100\nFault time:2026-01-01 12:00:00\nTid:100, Name:main\n#00 pc 00000010 libfixture.so(poll+8)';
await addFault('合成故障包', 'freeze-main-thread', zipBuffer(faultFiles('freeze-main-thread', freeze)),
  { family: 'freeze', pattern: 'FREEZE-THREAD-BLOCK' }, { kind: 'synthetic-main-thread-freeze' });
for (const [id, text, family] of [
  ['native-no-fault-stack', 'Reason:Signal:SIGABRT\nFault time:2026-01-01 12:00:00', 'native'],
  ['freeze-no-target-stack', 'Reason:THREAD_BLOCK_6S\nPid:100\nTid:100\nFault time:2026-01-01 12:00:00', 'freeze']
]) {
  await addFault('负例', id, zipBuffer(faultFiles(id, text)), { family, status: 'incomplete', location: null },
    { kind: 'synthetic-missing-evidence' });
}
const invalid = zipBuffer(faultFiles('invalid-attachment-hash', freeze, true));
await addFault('负例', 'invalid-attachment-hash', invalid, { reject: true }, { kind: 'synthetic-envelope-control' });
await addFault('负例', 'truncated-zip', invalid.subarray(0, invalid.length - 22), { reject: true },
  { kind: 'synthetic-envelope-control' });

const groups = Object.fromEntries(['历史设备回放', '源码问题包', '合成故障包', '负例'].map(group => {
  const records = rows.filter(row => row.file.startsWith(group + '/'));
  return [group, { cases: records.length, passed: records.filter(row => row.passed).length }];
}));
const replay = rows.filter(row => row.provenance.kind === 'historical-device-redacted-excerpt');
const report = { schemaVersion: 'quallens.self-built/1', analyzerVersion: CORE_VERSION, independent: false,
  historicalMechanismMatches: { matched: replay.filter(row => row.observed.pattern === row.provenance.intendedMechanism).length, total: replay.length },
  currentDeviceCaptures: 0, independentCases: 0, inputManifests: { historical: sha(manifest), selfReviewSuite: sha(suiteBytes) },
  status: rows.every(row => row.passed) ? 'completed' : 'incomplete', groups, cases: rows };
await fs.writeFile(path.join(out, '验证清单.json'), asJson(report), { flag: 'wx' });
console.log(JSON.stringify({ status: report.status, groups, independentCases: 0 }));
if (report.status !== 'completed') process.exitCode = 2;
