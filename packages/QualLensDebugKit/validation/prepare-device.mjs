import fs from 'node:fs';
import path from 'node:path';
import { productIdentity, readLocal } from '../../../scripts/acceptance-status.mjs';
import { DEVICE_CANDIDATE_SCHEMA, deviceHapIdentity, sameFixtureOhpmLock } from '../../../scripts/device-evidence.mjs';
import { runDeveco } from './cli-path.mjs';

// 先记录源码身份，再执行官方构建；不允许凭一个同版本旧 HAP 补写当前回执。
const [name] = process.argv.slice(2);
if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name ?? '') || process.argv.length !== 3)
  throw Error('用法：node packages/QualLensDebugKit/validation/prepare-device.mjs <build 下的新目录名>');
const project = path.resolve(import.meta.dirname, '..'), root = path.resolve(project, '../..');
const dest = path.join(root, 'build', name);
if (fs.existsSync(dest)) throw Error('DEVICE_CANDIDATE_EXISTS');
const output = 'packages/QualLensDebugKit/entry/build/default/outputs/default/';
const names = ['entry-default-signed.hap', 'entry-default-unsigned.hap'];
const collect = () => names.flatMap(name => {
  try {
    const bytes = readLocal(root, output + name);
    return [{ name, bytes, hap: deviceHapIdentity(bytes) }];
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
});
const previous = new Set(collect().map(item => item.hap.buildId)), source = productIdentity(root);
const entryLock = 'packages/QualLensDebugKit/entry/oh-package-lock.json5';
const lockBefore = readLocal(root, entryLock);
try {
  runDeveco(['build', '--modules', 'entry', '--product', 'default', '--build-mode', 'debug'], {
    cwd: project, stdio: 'inherit', timeout: 180000,
    env: { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' }
  });
} finally {
  const lockAfter = readLocal(root, entryLock);
  // 保留实质依赖变化供核对，不把它当成已冻结源码。
  if (!lockBefore.equals(lockAfter) && sameFixtureOhpmLock(lockBefore, lockAfter))
    fs.writeFileSync(path.join(root, entryLock), lockBefore);
}
const candidate = collect().find(item => !previous.has(item.hap.buildId));
if (!candidate || candidate.hap.version !== JSON.parse(readLocal(root, 'package.json')).version ||
  productIdentity(root).sha256 !== source.sha256) throw Error('DEVICE_CANDIDATE_BUILD_NOT_CURRENT');
fs.mkdirSync(dest);
fs.writeFileSync(path.join(dest, candidate.name), candidate.bytes, { flag: 'wx' });
fs.writeFileSync(path.join(dest, 'build-receipt.json'), JSON.stringify({ schemaVersion: DEVICE_CANDIDATE_SCHEMA,
  sourceHash: source.sha256, hap: candidate.hap, finishedAt: new Date().toISOString() }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ hap: path.relative(root, path.join(dest, candidate.name)), signed: candidate.name.endsWith('-signed.hap') }));
