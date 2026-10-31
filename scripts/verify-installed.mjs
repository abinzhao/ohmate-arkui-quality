import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const repo = path.resolve(import.meta.dirname, '..');
const studio = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const host = process.env.OHMATE_HOST_OUTPUT;
assert.ok(host, 'OHMATE_HOST_OUTPUT must identify the isolated acceptance host');
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json'), 'utf8'));
const version = JSON.parse(await fs.readFile(path.join(repo, 'package.json'), 'utf8')).version;
const zip = path.join(repo, `adapters/deveco/build/distributions/ohmate-deveco-plugin-${version}.zip`);
const parent = path.join(os.homedir(), 'Library/Application Support/Huawei', metadata.dataDirectoryName, 'plugins');
const output = path.join(repo, 'build/install-verification');
await fs.mkdir(output, { recursive: true });
const hash = data => createHash('sha256').update(data).digest('hex');
const result = { status: 'incomplete', cases: [], files: [],
  limitations: ['Installed file identity only; normal user host is not restarted or claimed to have loaded the new package.'] };
try {
  result.zipHash = hash(await fs.readFile(zip));
  const names = execFileSync('/usr/bin/unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n')
    .filter(name => !name.endsWith('/'));
  assert.equal(names.length, 9);
  for (const name of names) {
    assert.ok(name.startsWith('ohmate/') && !name.split('/').includes('..'));
    const expected = hash(execFileSync('/usr/bin/unzip', ['-p', zip, name], { maxBuffer: 64 * 1024 * 1024 }));
    for (const base of [parent, path.join(host, 'plugins')]) {
      assert.ok((await fs.lstat(path.join(base, name))).isFile(), `${name} must be a regular installed file`);
    }
    const userHash = hash(await fs.readFile(path.join(parent, name)));
    const isolatedHostHash = hash(await fs.readFile(path.join(host, 'plugins', name)));
    assert.equal(userHash, expected); assert.equal(isolatedHostHash, expected);
    result.files.push({ file: name, expected, hash: userHash, isolatedHostHash });
  }
  result.cases.push('all-nine-installed-files-match-distribution-in-user-and-isolated-host');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = String(error); process.exitCode = 1;
} finally {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(`${result.status}: ${result.files.length} installed files`);
}
