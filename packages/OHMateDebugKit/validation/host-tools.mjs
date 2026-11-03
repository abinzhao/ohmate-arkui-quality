import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Explicit opt-in: a second IDE process, but always the repository's single HarmonyOS fixture.
if (!process.argv.includes('--live-host')) throw Error('Use --live-host with a built plugin and validationHostTools JAR');
const root = path.resolve(import.meta.dirname, '../../..'), project = path.join(root, 'packages/OHMateDebugKit');
const studio = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json')));
const launch = metadata.launch.find(value => value.os === 'macOS');
const java = path.join(studio, 'jbr/Contents/Home/bin/java');
const jar = path.join(root, 'adapters/deveco/build/libs/ohmate-host-tools.jar');
await fs.access(jar);
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-tools-host-'));
const paths = Object.fromEntries(['config', 'system', 'log', 'plugins', 'home', 'output'].map(name => [name, path.join(stage, name)]));
for (const folder of Object.values(paths)) await fs.mkdir(folder);
const threads = path.join(project, '.ohmate/agent/threads');
const previousThreads = new Set(await fs.readdir(threads).catch(error => {
  if (error.code === 'ENOENT') return []; throw error;
}));
const plugin = path.join(root, 'adapters/deveco/build/distributions/ohmate-deveco-plugin-0.1.0.zip');
if (spawnSync('/usr/bin/unzip', ['-q', plugin, '-d', paths.plugins]).status !== 0) throw Error('HOST_PLUGIN_UNZIP');
const options = (await fs.readFile(path.join(studio, 'bin/devecostudio.vmoptions'), 'utf8')).split('\n').filter(s => s && !s.startsWith('#'));
const vmArgs = [...options, ...launch.additionalJvmArguments.map(s => s.replaceAll('$APP_PACKAGE', path.dirname(studio))),
  ...['config', 'system', 'log', 'plugins'].map(name => `-Didea.${name}.path=${paths[name]}`),
  `-Duser.home=${paths.home}`, `-Didea.home.path=${studio}`, '-Didea.initially.ask.config=never',
  '-Didea.trust.all.projects=true', '-Djb.consents.confirmation.enabled=false',
  '-Dide.show.tips.on.startup.default.value=false', '-Dide.no.platform.update=true',
  '-cp', launch.bootClassPathJarNames.map(name => path.join(studio, 'lib', name)).join(path.delimiter),
  launch.mainClass, project];
const output = await fs.open(path.join(paths.log, 'launcher.log'), 'w');
const host = spawn(java, vmArgs, { cwd: project, env: { PATH: process.env.PATH, HOME: paths.home, LANG: 'en_US.UTF-8' },
  stdio: ['ignore', output.fd, output.fd] });
console.log(`Isolated IDE PID ${host.pid}; artifacts ${stage}`);
const exited = new Promise(resolve => host.once('exit', resolve));
try {
  const deadline = Date.now() + 60000;
  while (!await fs.access(path.join(paths.log, 'idea.log')).then(() => true, () => false)) {
    if (host.exitCode !== null || Date.now() > deadline) throw Error(`HOST_STARTUP: ${stage}`);
    await delay(200);
  }
  const agent = spawn(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`,
    'HostToolsCheck', String(host.pid), paths.output, paths.config, project], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { agent.once('error', reject); agent.once('exit', resolve); });
  if (code !== 0) throw Error(`HOST_TOOLS_FAILED: ${stage}`);
  console.log(`Displayed tools regression passed; screenshot ${path.join(paths.output, 'tools.png')}`);
} finally {
  host.kill('SIGTERM');
  const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
  await exited; clearTimeout(timer); await output.close();
  const owned = await fs.readFile(path.join(paths.output, 'threads.txt'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''; throw error;
  });
  for (const id of new Set(owned.trim().split('\n').filter(Boolean))) {
    if (!/^ide-tool-[a-f0-9-]{36}$/.test(id) || previousThreads.has(id)) throw Error('HOST_THREAD_OWNERSHIP');
    const target = path.join(threads, id);
    if (await fs.lstat(target).then(stat => stat.isSymbolicLink(), () => false)) throw Error('HOST_THREAD_SYMLINK');
    await fs.rm(target, { recursive: true, force: true });
  }
  // Preserve diagnostics for inspection; this task's caller cleans the printed owned directory.
}
