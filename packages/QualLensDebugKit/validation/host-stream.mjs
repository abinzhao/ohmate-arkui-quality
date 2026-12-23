import { validationEvidence, validationHostLease } from '../../../scripts/validation-evidence.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// Opt-in isolated host: local SSE model fixture, current plugin ZIP, one HarmonyOS project.
if (!process.argv.includes('--live-host')) throw Error('Use --live-host with a built plugin and validationHostStream JAR');
const root = path.resolve(import.meta.dirname, '../../..'), project = path.join(root, 'packages/QualLensDebugKit');
const releaseHost = await validationHostLease(root);
process.once('beforeExit', () => { void releaseHost().catch(error => { if (error.code !== 'ENOENT') console.error('HOST_LEASE_RELEASE'); }); });
const studio = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json')));
const launch = metadata.launch.find(value => value.os === 'macOS');
const java = path.join(studio, 'jbr/Contents/Home/bin/java');
const jar = path.join(root, 'adapters/deveco/build/libs/quallens-host-stream.jar');
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const plugin = path.join(root, `adapters/deveco/build/distributions/quallens-deveco-plugin-${version}.zip`);
const har = path.join(root, 'build/node/quallens-debug-kit.har');
const cli = path.join(root, `dist/quallens-${version}/quallens-cli-${version}.tgz`);
const development = process.argv.includes('--development');
if (development && process.argv.some(value => ['--evidence-output', '--publish-evidence'].includes(value)))
  throw Error('HOST_STREAM_DEVELOPMENT_EVIDENCE_ONLY');
await fs.access(jar); await fs.access(plugin);
if (!development) { await fs.access(har); await fs.access(cli); }
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const evidence = await validationEvidence(root, development ? 'host-stream-development' : 'host-stream');
const evidenceHost = path.join(evidence, 'host-ui');
await fs.mkdir(evidenceHost, { recursive: true });
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-stream-host-'));
const paths = Object.fromEntries(['config', 'system', 'log', 'plugins', 'home', 'output'].map(name => [name, path.join(stage, name)]));
for (const folder of Object.values(paths)) await fs.mkdir(folder);
// 全新隔离配置会被 DevEco 自动判定为海外区域，首次启动弹出最终用户协议模态框，
// 阻塞工程打开。开发机真实配置的区域是 CN；这里只声明同一区域，不复制个人配置、
// 不接受任何协议，也不写入用户标识。
await fs.mkdir(path.join(paths.config, 'options'), { recursive: true });
await fs.writeFile(path.join(paths.config, 'options/country.region.xml'),
  '<application>\n    <component name="CountryRegionSetting">\n        <countryregion name="CN"/>\n    </component>\n</application>\n');
const threadsDir = path.join(project, '.quallens/agent/threads');
const previousThreads = new Set(await fs.readdir(threadsDir).catch(() => []));
const unzip = spawn('/usr/bin/unzip', ['-q', plugin, '-d', paths.plugins]);
if (await new Promise(resolve => unzip.once('exit', resolve)) !== 0) throw Error('HOST_PLUGIN_UNZIP');
const options = (await fs.readFile(path.join(studio, 'bin/devecostudio.vmoptions'), 'utf8')).split('\n').filter(line => line && !line.startsWith('#'));
const vmArgs = [...options, ...launch.additionalJvmArguments.map(value => value.replaceAll('$APP_PACKAGE', path.dirname(studio))),
  ...['config', 'system', 'log', 'plugins'].map(name => `-Didea.${name}.path=${paths[name]}`),
  `-Duser.home=${paths.home}`, `-Didea.home.path=${studio}`, '-Didea.initially.ask.config=never',
  '-Didea.trust.all.projects=true', '-Djb.consents.confirmation.enabled=false',
  '-Dide.show.tips.on.startup.default.value=false', '-Dide.no.platform.update=true',
  '-cp', launch.bootClassPathJarNames.map(name => path.join(studio, 'lib', name)).join(path.delimiter),
  launch.mainClass, project];
const launchLog = await fs.open(path.join(paths.log, 'launcher.log'), 'w');
const fixtureLock = path.join(project, 'entry/oh-package-lock.json5');
const fixtureLockBefore = await fs.readFile(fixtureLock);
const host = spawn(java, vmArgs, { cwd: project, env: { PATH: process.env.PATH, HOME: paths.home,
  SHELL: process.env.SHELL || (process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : '/bin/zsh'), LANG: 'en_US.UTF-8',
  QUALLENS_MEMORY_EXTRACTION: 'off', DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
  stdio: ['ignore', launchLog.fd, launchLog.fd] });
const exited = new Promise(resolve => host.once('exit', resolve));
let status = 'FAIL';
let result = '';
try {
  const deadline = Date.now() + 60000;
  while (!await fs.access(path.join(paths.log, 'idea.log')).then(() => true, () => false)) {
    if (host.exitCode !== null || Date.now() > deadline) throw Error(`HOST_STARTUP: ${stage}`);
    await delay(200);
  }
  const agent = spawn(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`,
    'HostStreamCheck', String(host.pid), paths.output, paths.config, project, '0', jar], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { agent.once('error', reject); agent.once('exit', resolve); });
  result = await fs.readFile(path.join(paths.output, 'result.txt'), 'utf8').catch(() => 'missing result.txt');
  if (code !== 0 || !result.startsWith('PASS\n')) throw Error(`HOST_STREAM_FAILED: ${stage}`);
  status = 'PASS';
  for (const file of ['result.txt', 'stream-refresh.png', 'result-replaces-delta.png', 'approval-during-stream.png', 'cancel-stops-delta.png']) {
    await fs.copyFile(path.join(paths.output, file), path.join(evidenceHost, file));
  }
  const pluginZip = { path: path.relative(root, plugin), sha256: await hash(plugin) };
  const evidenceValue = { schemaVersion: development ? 'quallens.host-stream-development/1' : 'quallens.host-ui-evidence/1',
    generatedAt: new Date().toISOString(),
    result: status, method: 'synthetic-agent-task-host-ui',
    scenarios: result.split('\n').filter(line => /^(stream-refresh|result-replaces-delta|approval-during-stream|cancel-stops-delta)$/.test(line)),
    package: development ? { pluginZip } : { pluginZip,
      debugKitHar: { path: path.relative(root, har), sha256: await hash(har) },
      cliTgz: { path: path.relative(root, cli), sha256: await hash(cli) } },
    host: { version: `DevEco Studio ${metadata.version} (${metadata.buildNumber})`,
      configuration: 'isolated configuration/HOME via validation/host-stream.mjs --live-host', project: 'packages/QualLensDebugKit' },
    files: ['result.txt', 'stream-refresh.png', 'result-replaces-delta.png', 'approval-during-stream.png', 'cancel-stops-delta.png'],
    limitations: ['Agent task events are synthesized through the real SessionInteraction/Workbench UI; model transport is covered by model-stream.mjs',
      'protocol-2.1-rejects-old is verified separately by protocol-2.0.mjs', 'physical IME and screen reader are not covered',
      ...(development ? ['local plugin only; no official distribution or acceptance binding'] : [])] };
  await fs.writeFile(path.join(evidenceHost, 'host-stream.json'), JSON.stringify(evidenceValue, null, 2) + '\n');
  if (!development) {
    const acceptanceFile = path.join(evidence, 'host-acceptance.json');
    const acceptance = JSON.parse(await fs.readFile(acceptanceFile, 'utf8'));
    acceptance.package = evidenceValue.package;
    acceptance.host = evidenceValue.host;
    for (const item of acceptance.items) {
      if (['stream-refresh', 'approval-during-stream', 'cancel-stops-delta', 'result-replaces-delta'].includes(item.id)) {
        item.status = 'verified'; item.evidence = ['host-ui/host-stream.json', 'host-ui/result.txt'];
        item.reason = 'isolated DevEco host + synthetic Agent task through real Workbench UI';
        item.verification = 'current-package-rerun'; item.verifiedAt = new Date().toISOString();
      }
    }
    acceptance.lastRun = { ...(acceptance.lastRun ?? {}), at: new Date().toISOString(), hostStream: 'passed' };
    await fs.writeFile(acceptanceFile, JSON.stringify(acceptance, null, 2) + '\n');
  }
} finally {
  host.kill('SIGTERM');
  const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
  await exited; clearTimeout(timer); await launchLog.close();
  if (!(await fs.readFile(fixtureLock)).equals(fixtureLockBefore)) await fs.writeFile(fixtureLock, fixtureLockBefore);
  const currentThreads = await fs.readdir(threadsDir).catch(() => []);
  for (const id of currentThreads) {
    if (previousThreads.has(id) || !/^(ide|ide-turn-[a-f0-9-]{36}|ide-tool-[a-f0-9-]{36})$/.test(id)) continue;
    await fs.rm(path.join(threadsDir, id), { recursive: true, force: true }).catch(() => {});
  }
}
console.log(result.trim());
console.log(`Host stream evidence: ${path.join(evidenceHost, 'host-stream.json')}`);
if (status !== 'PASS') process.exitCode = 1;
