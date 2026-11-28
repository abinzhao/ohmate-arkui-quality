import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { zipBuffer } from '../../../scripts/zip-archive.mjs';
import { crash, redact } from '../../core/src/crash.ts';
import { IssueArchive } from '../debugkit/src/main/ets/IssueArchive.ets';

const value = flag => {
  const index = process.argv.indexOf(flag);
  if (index < 0 || !process.argv[index + 1]) throw Error(`REQUIRED: ${flag}`);
  return path.resolve(process.argv[index + 1]);
};
const live = value('--physical'), historical = value('--historical'), out = value('--out');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const bundle = 'io.quallens.quality.validation';
const cases = { json: 'JS-JSON', uri: 'JS-URI', missing: 'JS-UNDEFINED-READ', native: 'NATIVE-SIGABRT', freeze: 'FREEZE-THREAD-BLOCK' };
const approvedName = new RegExp(`^(?:jscrash|cppcrash|appfreeze)-${bundle.replaceAll('.', '\\.')}-[0-9-]+\\.log$`);
const codec = { encode: text => new Uint8Array(Buffer.from(text)), decode: bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  digest: async bytes => sha(bytes), compress: async bytes => new Uint8Array(deflateRawSync(bytes)),
  decompress: async (bytes, size) => new Uint8Array(inflateRawSync(bytes, { maxOutputLength: size || 1 })) };
const appArchive = new IssueArchive(codec);
const observed = await read(live);
const prior = await read(historical);
if (observed.api !== '26' || observed.device !== 'physical' || prior.device?.kind !== 'emulator' ||
  prior.device?.apiVersion !== '20' || prior.bundle !== bundle) throw Error('CAPTURE_IDENTITY');
const inputs = [];
for (const c of observed.cases) {
  if (!Object.hasOwn(cases, c.case) || !c.captured) throw Error('CAPTURE_CASE');
  const dir = path.join(path.dirname(live), c.case + '-0');
  const capture = await read(path.join(dir, 'capture.json'));
  const log = capture.faultlogs?.[0];
  if (capture.bundleName !== bundle || log?.sha256 !== c.captureHash) throw Error('CAPTURE_IDENTITY');
  inputs.push({ id: c.case, api: 26, kind: 'physical', dir, name: log.name, hash: log.sha256, hapSha256: observed.hapSha256 });
}
for (const c of prior.cases) {
  if (!Object.hasOwn(cases, c.id)) throw Error('CAPTURE_CASE');
  const log = c.logs.find(file => file.file.startsWith(c.expectedFamily));
  if (!log) throw Error('CAPTURE_MISSING');
  inputs.push({ id: c.id, api: 20, kind: 'emulator', dir: path.dirname(historical), name: log.file, hash: log.sha256,
    hapSha256: prior.hapHash });
}

function excerpt(facts) {
  const rows = [];
  const field = (key, value) => { if (value) rows.push(`${key}: ${String(value).replace(/[\r\n\0]/g, ' ')}`); };
  if (facts.family === 'freeze') {
    const f = facts.freeze;
    field('Reason', f.event); field('Pid', f.pid); field('Tid', f.targetTid); field('Fault time', f.at);
    for (const stack of f.stacks.filter(s => s.target)) {
      rows.push(`Tid:${stack.tid}, Name:target`); rows.push(...stack.frames.map(frame => frame.text));
    }
  } else if (facts.family === 'native') {
    field('Reason', facts.signal ? `Signal:${facts.signal}(${facts.signalCode ?? ''})` +
      (facts.faultAddress ? `@${facts.faultAddress}` : '') : undefined);
    field('LastFatalMessage', facts.fatalMessage); field('Timestamp', facts.at);
    rows.push('Fault thread info:', ...facts.frames.map(frame => frame.raw));
  } else if (facts.family === 'js') {
    field('Error name', facts.errorName); field('Error message', facts.message); field('Error code', facts.code); field('Timestamp', facts.at);
    rows.push('Stacktrace:', ...facts.frames.map(frame => frame.raw));
  } else throw Error('UNKNOWN_FAULT_FORMAT');
  return redact(rows.join('\n')).replaceAll('\0', '') + '\n';
}
await fs.mkdir(out, { recursive: true });
const results = [];
for (const input of inputs) {
  if (!approvedName.test(input.name) || !/^[0-9a-f]{64}$/.test(input.hash) || !/^[0-9a-f]{64}$/.test(input.hapSha256))
    throw Error('CAPTURE_IDENTITY');
  const file = path.join(input.dir, input.name);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw Error('CAPTURE_SIZE');
  if (sha(await fs.readFile(file)) !== input.hash) throw Error('CAPTURE_HASH');
  const original = await crash({ projectRoot: process.cwd(), importPath: file });
  const text = excerpt(original.data.facts), data = Buffer.from(text), name = `api${input.api}-${input.id}.zip`;
  const scope = 'device-faultlog';
  const manifest = { schemaVersion: 1, kitVersion: '', id: `issue-api${input.api}-${input.id}`, session: '', bundle,
    build: '', scope, redaction: 'QualLens: only redacted OS fields and fault-thread frames; no complete raw log',
    attachments: [{ name: 'faultlog.txt', bytes: data.length, sha256: sha(data) }],
    missing: ['没有应用会话、原始完整日志或可验证的业务操作轨迹；仅可按现场线索手动复现。'] };
  const zip = zipBuffer([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, { name: 'faultlog.txt', data }]);
  const target = path.join(out, name);
  await fs.writeFile(target, zip, { flag: 'wx' });
  const imported = await crash({ projectRoot: process.cwd(), importPath: target });
  const device = await appArchive.open(new Uint8Array(zip));
  if (!device.faultText || device.session.events.length || imported.data.facts.sessionId ||
    imported.data.facts.family !== original.data.facts.family) throw Error(`ISSUE_ROUND_TRIP:${name}`);
  const location = a => {
    const frame = a.data.facts.frames.find(f => f.file && f.line);
    return frame ? `${path.basename(frame.file)}:${frame.line}` : null;
  };
  const pattern = imported.data.top1?.pattern.id ?? null;
  results.push({ file: name, api: input.api, device: input.kind, originHash: input.hash, sha256: sha(zip),
    hapSha256: input.hapSha256, expectedPattern: cases[input.id], pattern, family: imported.data.facts.family,
    expectedMatch: pattern === cases[input.id], sourceLocation: location(imported),
    matchesRawLocation: location(imported) === location(original), status: imported.status, debugKitParser: true });
}
await fs.writeFile(path.join(out, '验证清单.json'), JSON.stringify({ independent: false, results }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ archives: results.length, patternMatches: results.filter(r => r.expectedMatch).length,
  locationsPreserved: results.filter(r => r.sourceLocation && r.matchesRawLocation).length, debugKitParser: results.length }));
