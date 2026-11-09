import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Reproduce with: npm pack vconsole@3.15.1 --ignore-scripts, then pass that .tgz here.
const archive = path.resolve(process.argv[2] || 'vconsole-3.15.1.tgz');
const expected = 'KH8XLdrq9T5YHJO/ixrjivHfmF2PC2CdVoK6RWZB4yftMykYIaXY1mxZYAic70vADM54kpMQF+dYmvl5NRNy1g==';
const bytes = await readFile(archive);
if (createHash('sha512').update(bytes).digest('base64') !== expected) throw new Error('vConsole archive integrity mismatch');
const directory = path.resolve('packages/QualLensDebugKit/debugkit/src/main/resources/rawfile');
const records = [];
for (const [source, target] of [['package/dist/vconsole.min.js', 'quallens-vconsole.js'],
  ['package/LICENSE', 'quallens-vconsole.LICENSE.txt']]) {
  const content = execFileSync('tar', ['-xOf', archive, source], { maxBuffer: 512 * 1024 });
  await writeFile(path.join(directory, target), content);
  records.push({ file: target, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') });
}
await writeFile(path.join(directory, 'quallens-vconsole-source.json'), JSON.stringify({
  name: 'vconsole', version: '3.15.1', license: 'MIT',
  source: 'https://registry.npmjs.org/vconsole/-/vconsole-3.15.1.tgz',
  integrity: `sha512-${expected}`, files: records
}, null, 2) + '\n');
console.log(JSON.stringify(records, null, 2));
