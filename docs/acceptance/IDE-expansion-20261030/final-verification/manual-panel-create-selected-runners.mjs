import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const repo = '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality';
const scratch = '/private/tmp/ohmate-memory-20261031';
const target = '127.0.0.1:5555';
const name = 'OhosmateAudit20261023';
const hash = text => createHash('sha256').update(text).digest('hex');
function replaceOnce(text, before, after) {
  assert.equal(text.split(before).length - 1, 1, 'Expected one original block: ' + before.slice(0, 80));
  return text.replace(before, after);
}
const originals = {};
let web = await fs.readFile(path.join(repo, 'scripts/verify-kit-overhead.mjs'), 'utf8');
originals.web = hash(web);
web = replaceOnce(web, "const repo = path.resolve(import.meta.dirname, '..');", `const repo = ${JSON.stringify(repo)};`);
web = replaceOnce(web, 'const run = async (command, args) => (await exec(command, args, { cwd: project,',
  `const run = async (command, args) => (await exec(command, command === hdc ? ['-t', '${target}', ...args] : args, { cwd: project,`);
web = replaceOnce(web, "const cli = args => run('devecocli', args);",
  `const cli = args => run('devecocli', args[0] === 'ui' ? [...args, '--device', '${target}'] : args);`);
web = replaceOnce(web, "const devices = parse(await cli(['device', 'list', '--format', 'json']));",
  `const available = parse(await cli(['device', 'list', '--format', 'json']));\n  const devices = available.filter(d => d.kind === 'emulator' && d.name === '${name}');\n  result.target = { name: '${name}', explicit: true, availableDeviceKinds: available.map(d => d.kind), selectedCount: devices.length };`);
await fs.writeFile(path.join(scratch, 'selected-overhead.mjs'), web, { flag: 'wx' });
let release = await fs.readFile(path.join(repo, 'scripts/verify-kit-release-device.mts'), 'utf8');
originals.release = hash(release);
release = replaceOnce(release, "const repo = path.resolve(import.meta.dirname, '..');", `const repo = ${JSON.stringify(repo)};`);
release = release.replaceAll("'../packages/", `'${repo}/packages/`);
release = replaceOnce(release, 'const child = spawn(command, args, { cwd, stdio:',
  `const child = spawn(command, command === hdc ? ['-t', '${target}', ...args] : command === 'devecocli' && args[0] === 'ui' ? [...args, '--device', '${target}'] : args, { cwd, stdio:`);
release = replaceOnce(release,
  "const devices = parseArray(await run('devecocli', ['device', 'list', '--format', 'json'], 'devices', 30000, signedSource));",
  `const available = parseArray(await run('devecocli', ['device', 'list', '--format', 'json'], 'devices', 30000, signedSource));\n  const devices = available.filter((d: any) => d.kind === 'emulator' && d.name === '${name}');\n  result.target = { name: '${name}', explicit: true, availableDeviceKinds: available.map((d: any) => d.kind), selectedCount: devices.length };`);
release = replaceOnce(release, "JSON.stringify({ count: 1, kind: 'emulator' })",
  "JSON.stringify({ selectedCount: 1, kind: 'emulator', availableCount: available.length, explicitlySelected: true })");
await fs.writeFile(path.join(scratch, 'selected-release.mts'), release, { flag: 'wx' });
await fs.writeFile(path.join(scratch, 'selected-runners.json'), JSON.stringify({
  status: 'prepared',
  reason: 'A physical device connected during the Web run. Select the already authorized phone emulator explicitly.',
  changes: ['Absolute repository/import paths for isolated copies', 'HDC -t and CLI UI --device selection',
    'Require exactly one named emulator among the actual connected devices, recording available kinds without identifiers'],
  unchanged: ['Frozen budgets', 'Measurement phases and timing', 'CPU and RSS comparisons',
    'Web mounted/unmounted assertions', 'Release five-layer, exact-content, size and device-behavior assertions'],
  originals, derived: { web: hash(web), release: hash(release) }
}, null, 2));
