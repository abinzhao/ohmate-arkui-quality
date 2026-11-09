import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Explicit opt-in: a second IDE process, but always the repository's single HarmonyOS fixture.
if (!process.argv.includes('--live-host')) throw Error('Use --live-host with a built plugin and validationHostTools JAR');
const root = path.resolve(import.meta.dirname, '../../..'), project = path.join(root, 'packages/QualLensDebugKit');
const studio = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json')));
const launch = metadata.launch.find(value => value.os === 'macOS');
const java = path.join(studio, 'jbr/Contents/Home/bin/java');
const jar = path.join(root, 'adapters/deveco/build/libs/quallens-host-tools.jar');
await fs.access(jar);
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tools-host-'));
const paths = Object.fromEntries(['config', 'system', 'log', 'plugins', 'home', 'output'].map(name => [name, path.join(stage, name)]));
for (const folder of Object.values(paths)) await fs.mkdir(folder);
// 全新隔离配置会被 DevEco 自动判定为海外区域，首次启动弹出最终用户协议模态框，
// 阻塞工程打开并让所有 UI 检查超时。开发机真实配置的区域是 CN；这里只声明同一区域，
// 不复制个人配置、不接受任何协议，也不写入用户标识。
await fs.mkdir(path.join(paths.config, 'options'), { recursive: true });
await fs.writeFile(path.join(paths.config, 'options/country.region.xml'),
  '<application>\n    <component name="CountryRegionSetting">\n        <countryregion name="CN"/>\n    </component>\n</application>\n');
const locale = process.env.QUALLENS_HOST_LOCALE === 'zh' ? 'zh' : 'en';
// 仅设置 JVM 默认区域不足以切换 DevEco 的 DynamicBundle；语言包由 IDE 自带的
// LocalizationStateService 选择。中文轮写入隔离配置，英文轮保持缺省。
if (locale === 'zh') await fs.writeFile(path.join(paths.config, 'options/ide.general.xml'),
  '<application>\n  <component name="LocalizationStateService">\n    <option name="selectedLocale" value="zh-CN" />\n  </component>\n</application>\n');
const threads = path.join(project, '.quallens/agent/threads');
const previousThreads = new Set(await fs.readdir(threads).catch(error => {
  if (error.code === 'ENOENT') return []; throw error;
}));
const plugin = path.join(root, 'adapters/deveco/build/distributions/quallens-deveco-plugin-0.1.0.zip');
if (spawnSync('/usr/bin/unzip', ['-q', plugin, '-d', paths.plugins]).status !== 0) throw Error('HOST_PLUGIN_UNZIP');
const options = (await fs.readFile(path.join(studio, 'bin/devecostudio.vmoptions'), 'utf8')).split('\n').filter(s => s && !s.startsWith('#'));
// 布局矩阵需要同一隔离宿主的英文与中文两轮；JVM 区域与 LocalizationStateService
// 同时设置，避免 DynamicBundle 回退到 LANG=en_US 让中文断言静默变成英文。
const localeArgs = locale === 'zh' ? ['-Duser.language=zh', '-Duser.country=CN'] : ['-Duser.language=en', '-Duser.country=US'];
console.log(`Host locale ${locale}`);
const vmArgs = [...options, ...localeArgs, ...launch.additionalJvmArguments.map(s => s.replaceAll('$APP_PACKAGE', path.dirname(studio))),
  ...['config', 'system', 'log', 'plugins'].map(name => `-Didea.${name}.path=${paths[name]}`),
  `-Duser.home=${paths.home}`, `-Didea.home.path=${studio}`, '-Didea.initially.ask.config=never',
  '-Didea.trust.all.projects=true', '-Djb.consents.confirmation.enabled=false',
  '-Dide.show.tips.on.startup.default.value=false', '-Dide.no.platform.update=true',
  '-cp', launch.bootClassPathJarNames.map(name => path.join(studio, 'lib', name)).join(path.delimiter),
  launch.mainClass, project];
const output = await fs.open(path.join(paths.log, 'launcher.log'), 'w');
const host = spawn(java, vmArgs, { cwd: project, env: { PATH: process.env.PATH, HOME: paths.home, LANG: locale === 'zh' ? 'zh_CN.UTF-8' : 'en_US.UTF-8' },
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
  if (process.argv.includes('--presentation')) {
    const presentationJar = path.join(root, 'adapters/deveco/build/libs/quallens-host-presentation.jar');
    await fs.access(presentationJar);
    const screenshots = path.join(paths.output, 'presentation');
    await fs.mkdir(screenshots);
    const presentation = spawn(java, ['-cp', `${presentationJar}${path.delimiter}${path.join(studio, 'lib/*')}`,
      'HostPresentationCheck', String(host.pid), screenshots, paths.config, project], { stdio: 'inherit' });
    const status = await new Promise((resolve, reject) => { presentation.once('error', reject); presentation.once('exit', resolve); });
    const resultFile = path.join(screenshots, 'result.txt');
    const result = await fs.readFile(resultFile, 'utf8').catch(() => '');
    if (status !== 0 || !result.startsWith('PASS\n')) throw Error(`HOST_PRESENTATION_FAILED: ${stage}`);
    // 证据只保存计数与结果文本；378 张截图默认留在隔离输出目录，需要交付时由
    // QUALLENS_PRESENTATION_EVIDENCE 指向仓库外目录再复制，避免把大体积矩阵塞进 Git。
    const evidenceHost = path.join(root, 'packages/QualLensDebugKit/validation/evidence/host-ui');
    await fs.mkdir(evidenceHost, { recursive: true });
    const passed = result.split('\n').filter(Boolean).length - 2;
    await fs.copyFile(resultFile, path.join(evidenceHost, `presentation-${locale}.txt`));
    await fs.writeFile(path.join(evidenceHost, `presentation-${locale}.json`), JSON.stringify({
      schemaVersion: 'quallens.presentation-evidence/1', generatedAt: new Date().toISOString(), locale,
      passed, screenshots: (await fs.readdir(screenshots)).filter(name => name.endsWith('.png')).length,
      result: 'PASS' }, null, 2) + '\n');
    const external = process.env.QUALLENS_PRESENTATION_EVIDENCE;
    if (external) {
      await fs.mkdir(external, { recursive: true });
      await fs.cp(screenshots, external, { recursive: true, force: true });
    }
  }
  if (process.argv.includes('--inspect')) {
    console.log(`Inspection ready; create ${path.join(paths.output, 'inspection.done')} to close the isolated IDE`);
    const deadline = Date.now() + 600000;
    while (!await fs.access(path.join(paths.output, 'inspection.done')).then(() => true, () => false)) {
      if (host.exitCode !== null || Date.now() > deadline) throw Error('HOST_INSPECTION_TIMEOUT');
      await delay(200);
    }
  }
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
    await fs.rm(path.join(project, '.quallens/runs', `runtime-${id.slice('ide-tool-'.length)}.json`), { force: true });
  }
  // Preserve diagnostics for inspection; this task's caller cleans the printed owned directory.
}
