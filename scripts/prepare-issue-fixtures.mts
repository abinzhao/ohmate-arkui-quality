import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { readZipEntries } from '../packages/core/src/crash-import.js';

const repo = path.resolve(import.meta.dirname, '..');
const source = await fs.readFile(path.join(repo,
  'docs/acceptance/IDE-expansion-20261030/runtime-device/crash-issue.zip'));
const target = path.join(repo, 'packages/OHMateDebugKit/debugkit/src/ohosTest/resources/rawfile/issues');
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
type File = { name: string; data: Buffer };
// Independent ZIP32 writer: changed JSON keeps valid deflate and CRC so tests
// reach the semantic validator, rather than passing on an earlier ZIP failure.
function pack(files: File[]): Buffer {
  const local: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    let crc = 0xffffffff;
    for (const byte of file.data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const name = Buffer.from(file.name), compressed = deflateRawSync(file.data);
    const head = Buffer.alloc(30), dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6);
    head.writeUInt16LE(8, 8); head.writeUInt32LE(crc, 14); head.writeUInt32LE(compressed.length, 18);
    head.writeUInt32LE(file.data.length, 22); head.writeUInt16LE(name.length, 26);
    dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x800, 8); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(compressed.length, 20); dir.writeUInt32LE(file.data.length, 24);
    dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    local.push(head, name, compressed); directory.push(dir, name);
    offset += head.length + name.length + compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.reduce((sum, bytes) => sum + bytes.length, 0), 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, end]);
}
const fixtures = new Map<string, Buffer>([['device-crash.zip', source]]);
for (const name of ['version', 'identity', 'hash', 'missing', 'unknown']) {
  const files = readZipEntries(source);
  const manifestFile = files.find(file => file.name === 'manifest.json')!;
  const manifest = JSON.parse(manifestFile.data.toString());
  if (name === 'version') manifest.schemaVersion = 2;
  if (name === 'identity') manifest.session = 'other-session';
  if (name === 'hash') manifest.attachments[0].sha256 = '0'.repeat(64);
  if (name === 'missing') delete manifest.scope;
  if (name === 'unknown') manifest.command = 'not executable';
  manifestFile.data = Buffer.from(JSON.stringify(manifest));
  fixtures.set(`${name}.zip`, pack(files));
}
fixtures.set('truncated.zip', source.subarray(0, source.length - 1));
const identity = JSON.parse(readZipEntries(source).find(file => file.name === 'manifest.json')!.data.toString());
fixtures.set('index.json', Buffer.from(JSON.stringify({
  source: 'docs/acceptance/IDE-expansion-20261030/runtime-device/crash-issue.zip',
  sourceHash: digest(source), session: identity.session, bundle: identity.bundle, build: identity.build,
  files: Object.fromEntries([...fixtures].map(([name, data]) => [name, digest(data)]))
}, null, 2) + '\n'));
if (!process.argv.includes('--check')) await fs.mkdir(target, { recursive: true });
for (const [name, data] of fixtures) {
  const file = path.join(target, name);
  if (process.argv.includes('--check')) assert.deepEqual(await fs.readFile(file), data, `过期原生fixture: ${name}`);
  else await fs.writeFile(file, data);
}
console.log(`${process.argv.includes('--check') ? 'Verified' : 'Prepared'} ${fixtures.size} native issue fixtures`);
