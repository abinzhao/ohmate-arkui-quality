import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { readZipEntries } from '../packages/core/src/crash-import.js';

const repo = path.resolve(import.meta.dirname, '..');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-kit-build-'));
const root = path.join(temp, 'project'), output = path.join(repo, 'build/kit-verification');
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(repo, 'packages/OHMateDebugKit'), root, { recursive: true,
  filter: file => !file.split(path.sep).some(part => ['build', '.hvigor', 'oh_modules', '.ohmate', '.idea'].includes(part)) &&
    path.basename(file) !== 'BuildProfile.ets' });
await fs.mkdir(path.join(root, '.ohmate'));
await fs.copyFile(path.join(repo, 'build/node/hvigor-plugin.cjs'), path.join(root, '.ohmate/hvigor-plugin.cjs'));
await fs.writeFile(path.join(root, 'hvigorfile.ts'), `import { appTasks } from '@ohos/hvigor-ohos-plugin';\n` +
  `import { ohmateQuality } from './.ohmate/hvigor-plugin.cjs';\nexport default { system: appTasks, plugins: [ohmateQuality()] };\n`);
const cases: string[] = [];
async function run(name: string, mode: string, expected = 0, request = 'auto', daemon = false, task = 'assembleApp') {
  const args = [path.join(home, 'tools/hvigor/bin/hvigorw.js'), task, '--mode', 'project', '-p', 'product=default',
    '-p', `buildMode=${mode}`, ...(daemon ? [] : ['--no-daemon'])];
  const result = await new Promise<{ code: number; log: string }>((resolve, reject) => {
    const child = spawn(path.join(home, 'tools/node/bin/node'), args, { cwd: root,
      env: { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
        JAVA_HOME: path.join(home, 'jbr/Contents/Home'), OHMATE_DEBUG_KIT: request } });
    let log = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { if (log.length < 4 * 1024 * 1024) log += String(data); });
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, log }); });
  });
  await fs.writeFile(path.join(output, `${name}.log`), result.log);
  console.log(`${name}: exit ${result.code}`);
  expected === 0 ? assert.equal(result.code, 0, result.log.slice(-6000)) : assert.notEqual(result.code, 0);
  cases.push(name);
  await fs.cp(path.join(root, '.ohmate/reports'), path.join(output, name), { recursive: true }).catch(() => {});
  return result.log;
}
async function entries() {
  const dir = path.join(root, 'entry/build/default/outputs/default');
  const hap = (await fs.readdir(dir)).find(n => n.endsWith('-unsigned.hap'))!;
  assert.ok(hap);
  const bytes = await fs.readFile(path.join(dir, hap));
  return readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024, totalBytes: 256 * 1024 * 1024,
    ratio: 1000, dataOnly: false });
}
try {
  await run('debug', 'debug');
  const stableInputs = ['oh-package-lock.json5', 'oh-package.json5', 'entry/oh-package.json5', 'entry/build-profile.json5',
    'debugkit/oh-package.json5', 'debugkit/build-profile.json5', 'build-profile.json5'];
  const initialInputs = await Promise.all(stableInputs.map(async file => [file, await fs.readFile(path.join(root, file), 'utf8')] as const));
  const debugLock = await fs.readFile(path.join(root, 'entry/oh-package-lock.json5'), 'utf8');
  assert.ok((await entries()).some(e => e.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME'))));
  const release = await run('release-missing-evidence', 'release', 1);
  assert.match(release, /RELEASE_GUARD: incomplete.*behavior.*size/);
  const report = JSON.parse(await fs.readFile(path.join(root, '.ohmate/reports/release-entry-default.json'), 'utf8'));
  assert.deepEqual(report.layers, { dependencies: 'passed', sourceResources: 'passed', artifact: 'passed', behavior: 'missing', size: 'missing' });
  assert.ok(!(await entries()).some(e => e.data.includes(Buffer.from('@ohmate/debug-kit'))));
  assert.ok(!release.includes('Finished :entry:default@SignHap'), '缺少证据必须在签名前阻断');
  const releaseLock = await fs.readFile(path.join(root, 'entry/oh-package-lock.json5'), 'utf8');
  await fs.writeFile(path.join(output, 'lock-behavior.json'), JSON.stringify({ generatedBy: 'official ohpm via Hvigor dependencyMap',
    kitLockChanges: debugLock !== releaseLock, debug: JSON.parse(debugLock), release: JSON.parse(releaseLock) }, null, 2));
  for (const [file, original] of initialInputs)
    assert.equal(await fs.readFile(path.join(root, file), 'utf8'), original, `${file}不能被配置变换写回`);
  await run('debug-restored', 'debug');
  assert.ok((await entries()).some(e => e.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME'))));
  assert.match(await run('production-on-conflict', 'release', 1, 'on'), /PRODUCTION/);
  const source = path.join(root, 'entry/src/main/ets/pages/Index.ets'), original = await fs.readFile(source, 'utf8');
  await fs.writeFile(source, `import { debugKitVersion } from '@ohmate/debug-kit';\n${original}`);
  assert.match(await run('static-import-rejected', 'debug', 1), /GUARD_STATIC_IMPORT/);
  await fs.writeFile(source, original);
  await run('daemon-debug', 'debug', 0, 'auto', true);
  assert.match(await run('daemon-release', 'release', 1, 'off', true), /RELEASE_GUARD: incomplete/);
  await run('daemon-debug-restored', 'debug', 0, 'auto', true);
  assert.ok((await entries()).some(e => e.data.includes(Buffer.from('OHMATE_DEBUG_KIT_RUNTIME'))));
  await run('aggregate-debug', 'debug', 0, 'auto', true, 'ohmateGate');
  await fs.appendFile(path.join(root, '.ohmate/hvigor-plugin.cjs'), '\nconsole.log("OHMATE_UPDATED_BUNDLE_LOADED");\n');
  assert.match(await run('daemon-bundle-update', 'debug', 0, 'auto', true, 'ohmateGate'), /OHMATE_UPDATED_BUNDLE_LOADED/);
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed', cases,
    limitations: ['只验证构建图、字节码、资源及缺证据阻断；设备行为和同配置体积基线仍待真实采集',
      '当前工具链API26；最低工具链/API20未验证',
      '官方ohpm通过dependencyMap更新entry锁文件中的Kit条目；插件不手工编辑锁文件，其他配置及根锁文件保持一致'] }, null, 2));
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', cases, temp, error: String(error) }, null, 2));
  throw error;
} finally {
  // 保留当前调试副本及日志，后续设备证据可使用相同未签名产物身份。
  console.log(`Verification fixture: ${root}`);
}
