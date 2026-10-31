import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const repo = path.resolve(import.meta.dirname, '..');
const project = await fs.realpath(process.env.OHMATE_DEVICE_PROJECT ?? path.join(repo, 'packages/OHMateDebugKit'));
const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const output = path.join(repo, 'build/kit-device-verification', String(Date.now()));
await fs.mkdir(output, { recursive: true });
const results = { status: 'incomplete', project, cases: [], limitations: ['原生平台测试，不代表完整设备交互验收'] };

async function run(command, args, logName, timeout = 180000) {
  const log = await fs.open(path.join(output, logName), 'wx');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: project, stdio: ['ignore', log.fd, log.fd],
        env: { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
          JAVA_HOME: path.join(home, 'jbr/Contents/Home') } });
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
      const killTimer = setTimeout(() => child.kill('SIGKILL'), timeout + 5000);
      child.once('error', error => { clearTimeout(timer); clearTimeout(killTimer); reject(error); });
      child.once('close', code => { clearTimeout(timer); clearTimeout(killTimer); resolve(code); });
    });
  } finally { await log.close(); }
}

async function sourceIdentity(root) {
  const hash = createHash('sha256');
  const visit = async relative => {
    const file = path.join(root, relative), stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink(), `不接受符号链接源码：${relative}`);
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) await visit(path.join(relative, name));
    } else { hash.update(relative); hash.update('\0'); hash.update(await fs.readFile(file)); }
  };
  for (const relative of ['debugkit/Index.ets', 'debugkit/src']) await visit(relative);
  return hash.digest('hex');
}

try {
  for (const file of ['AGENTS.md', 'build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5']) {
    assert.ok((await fs.stat(path.join(project, file))).isFile(), `缺少工程标记：${file}`);
  }
  results.sourceHash = await sourceIdentity(project);
  assert.equal(await run('pnpm', ['--dir', repo, 'exec', 'tsx', path.join(repo, 'scripts/prepare-issue-fixtures.mts'), '--check'],
    'issue-fixtures.log'), 0, '原生问题包fixture身份失配');
  const fixtureIndex = 'debugkit/src/ohosTest/resources/rawfile/issues/index.json';
  results.issueFixtures = JSON.parse(await fs.readFile(path.join(project, fixtureIndex), 'utf8'));
  assert.equal(results.sourceHash, await sourceIdentity(path.join(repo, 'packages/OHMateDebugKit')),
    '签名副本必须与当前 HAR 源码和测试逐字节一致');
  assert.equal(await run('devecocli', ['--version'], 'cli-version.log'), 0);
  assert.equal(await run('devecocli', ['device', 'list', '--format', 'json'], 'devices.log'), 0);
  const deviceText = await fs.readFile(path.join(output, 'devices.log'), 'utf8');
  const devices = JSON.parse(deviceText.slice(deviceText.indexOf('['), deviceText.lastIndexOf(']') + 1));
  assert.equal(devices.length, 1, '测试要求恰好一个已连接的模拟器');
  assert.equal(devices[0].kind, 'emulator', '此自动入口不在物理设备上执行');
  // Do not retain device identifiers in distributable acceptance evidence.
  await fs.writeFile(path.join(output, 'devices.log'), JSON.stringify({ count: 1, kind: 'emulator' }));
  const source = await fs.readFile(path.join(project, 'debugkit/src/ohosTest/ets/test/RuntimePlatform.test.ets'), 'utf8');
  const expected = [...source.matchAll(/\bit\('([^']+)'/g)].map(match => match[1]);
  assert.ok(expected.length > 0);
  const started = Date.now();
  const code = await run(path.join(home, 'tools/node/bin/node'), [
    path.join(home, 'tools/hvigor/bin/hvigorw.js'), 'onDeviceTest', '-p', 'product=default',
    '-p', 'buildMode=debug', '-p', 'module=debugkit', '-p', 'scope=RuntimePlatformTest',
    '-p', 'coverage=false', '--no-daemon'
  ], 'instrument.log');
  results.hvigorExitCode = code;
  assert.equal(code, 0, 'Hvigor 执行失败，见 instrument.log');
  const resultPath = path.join(project, 'debugkit/.test/default/intermediates/ohosTest/coverage_data/test_result.txt');
  assert.ok((await fs.stat(resultPath)).mtimeMs >= started, '拒绝复用旧设备测试报告');
  const text = await fs.readFile(resultPath, 'utf8');
  await fs.writeFile(path.join(output, 'test_result.txt'), text);
  const summary = text.match(/Tests run: (\d+), Failure: (\d+), Error: (\d+), Pass: (\d+), Ignore: (\d+)/);
  assert.ok(summary, '设备结果没有完整汇总');
  assert.deepEqual(summary.slice(1).map(Number), [expected.length, 0, 0, expected.length, 0],
    'Hvigor 成功不代表测试成功；拒绝失败、错误、忽略或缺失用例');
  results.cases = [...text.matchAll(/^test=(.+)\r?\nresult=Success$/gm)].map(match => match[1]);
  assert.deepEqual([...results.cases].sort(), [...expected].sort(), '设备用例名称不完整');
  assert.equal(await sourceIdentity(project), results.sourceHash, '运行期间源码发生变化');
  results.status = 'passed';
} catch (error) {
  results.status = 'failed';
  results.error = String(error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(results, null, 2));
  console.log(`${results.status}: ${results.cases.length} native tests; ${output}`);
}
