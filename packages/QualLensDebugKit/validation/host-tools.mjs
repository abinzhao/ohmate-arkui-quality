import { hostSoak } from '../../../scripts/host-soak.mjs';
import { validationEvidence, validationHostLease } from '../../../scripts/validation-evidence.mjs';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Explicit opt-in: a second IDE process, but always the repository's single HarmonyOS fixture.
if (!process.argv.includes('--live-host')) throw Error('Use --live-host with a built plugin and validationHostTools JAR');
if (process.argv.includes('--ui-refinement') && !process.argv.includes('--appgallery'))
  throw Error('--ui-refinement requires --appgallery; native rendering remains a separate strict check');
const root = path.resolve(import.meta.dirname, '../../..'), project = path.join(root, 'packages/QualLensDebugKit');
const liveModel = process.env.QUALLENS_LIVE_MODEL || 'deepseek-flash';
const releaseHost = await validationHostLease(root);
process.once('beforeExit', () => { void releaseHost().catch(error => { if (error.code !== 'ENOENT') console.error('HOST_LEASE_RELEASE'); }); });
const studio = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json')));
const launch = metadata.launch.find(value => value.os === 'macOS');
const java = path.join(studio, 'jbr/Contents/Home/bin/java');
const issueArgument = process.argv.find(value => value.startsWith('--issue='));
const issue = issueArgument ? await fs.realpath(issueArgument.slice('--issue='.length)) : undefined;
const reopenScan = process.argv.find(value => value.startsWith('--reopen-scan='))?.slice('--reopen-scan='.length);
if (reopenScan !== undefined && (!/^[a-zA-Z0-9-]{1,128}$/.test(reopenScan) ||
    process.argv.some(value => ['--workbench', '--appgallery', '--live-model'].includes(value))))
  throw Error('--reopen-scan requires one archive ID and a standalone offline workflow');
if (issue && (reopenScan || process.argv.includes('--workbench') || process.argv.includes('--appgallery') || process.argv.includes('--live-model')))
  throw Error('--issue is a standalone offline desktop workflow');
if (issue) {
  const file = await fs.stat(issue);
  if (!file.isFile() || !issue.endsWith('.zip') || file.size > 16 * 1024 * 1024) throw Error('HOST_ISSUE_ZIP_REQUIRED');
}
const jar = path.join(root, 'adapters/deveco/build/libs', issue ? 'quallens-host-validation.jar' : 'quallens-host-tools.jar');
const workbenchOnly = process.argv.includes('--workbench');
const dockedOutputOnly = process.argv.includes('--docked-output');
const quickFixOnly = process.argv.includes('--quickfix');
const freezeOnly = process.argv.includes('--freeze-supplement');
const preflightOnly = process.argv.includes('--preflight');
const appAnalyzerErrorOnly = process.argv.includes('--appanalyzer-error');
if (preflightOnly && appAnalyzerErrorOnly)
  throw Error('--preflight and --appanalyzer-error are separate standalone workflows');
if ((preflightOnly || appAnalyzerErrorOnly) && (issue || workbenchOnly || reopenScan || dockedOutputOnly ||
    quickFixOnly || freezeOnly || process.argv.some(value => ['--appgallery', '--presentation', '--live-model'].includes(value))))
  throw Error('--preflight/--appanalyzer-error are standalone offline workflows');
if (dockedOutputOnly && (issue || workbenchOnly || quickFixOnly || reopenScan ||
    process.argv.some(value => ['--appgallery', '--presentation', '--live-model'].includes(value))))
  throw Error('--docked-output is a standalone offline workflow');
if (quickFixOnly && (issue || workbenchOnly || reopenScan ||
    process.argv.some(value => ['--appgallery', '--live-model'].includes(value))))
  throw Error('--quickfix is a standalone offline workflow');
if (freezeOnly && (issue || workbenchOnly || dockedOutputOnly || quickFixOnly || reopenScan ||
    process.argv.some(value => ['--appgallery', '--presentation', '--live-model'].includes(value))))
  throw Error('--freeze-supplement is a standalone offline workflow');
const freezeProofInputs = [process.env.QUALLENS_FREEZE_PROOF_ORIGINAL, process.env.QUALLENS_FREEZE_PROOF_JSON];
if (freezeProofInputs.some(Boolean) && (!freezeOnly || !freezeProofInputs.every(Boolean)))
  throw Error('The Freeze proof test needs --freeze-supplement and both input files.');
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
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const plugin = path.join(root, `adapters/deveco/build/distributions/quallens-deveco-plugin-${version}.zip`);
const har = path.join(root, 'build/node/quallens-debug-kit.har');
const cli = path.join(root, `dist/quallens-${version}/quallens-cli-${version}.tgz`);
const sha256 = file => fs.readFile(file).then(bytes => createHash('sha256').update(bytes).digest('hex'));
let liveKey = process.argv.includes('--live-model') ? process.env.DEEPSEEK_API_KEY : undefined;
if (process.argv.includes('--live-model') && !liveKey) {
  const handle = await fs.open(path.join(root, '.local-model-key'), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 4096 || (stat.mode & 0o077)) throw Error('HOST_LIVE_CREDENTIAL');
    liveKey = (await handle.readFile('utf8')).trim();
    if (!liveKey || /[\s\0]/.test(liveKey)) throw Error('HOST_LIVE_CREDENTIAL');
  } finally { await handle.close(); }
}
await fs.writeFile(path.join(paths.output, 'package.json'), JSON.stringify({
  schemaVersion: 'quallens.host-package/1', generatedAt: new Date().toISOString(),
  plugin: { path: plugin, sha256: await sha256(plugin) }, validation: { path: jar, sha256: await sha256(jar) },
  host: { buildNumber: metadata.buildNumber, version: metadata.version }, project,
  ...(issue ? { issue: { sha256: await sha256(issue) } } : {})
}, null, 2));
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
const projectConfig = path.join(project, '.quallens/agent/config.json');
const exposureFile = path.join(project, '.quallens/agent/development-exposure.json');
let configBackup, configOwned = false, exposureBackup, exposureOwned = false, host, exited;
const dockedExamples = new Map();
const dockedExampleDir = path.join(project, 'entry/src/main/ets/quallens_examples');
const fixtureLock = path.join(project, 'entry/oh-package-lock.json5');
let fixtureLockBefore;
hostRun: try {
  // Opening the host can update the lock even in a workflow that does not edit dependencies.
  if (dockedOutputOnly || quickFixOnly || freezeOnly || preflightOnly || appAnalyzerErrorOnly) fixtureLockBefore = await fs.readFile(fixtureLock);
  if (freezeProofInputs.every(Boolean)) {
    for (const [index, name, maxBytes] of [[0, 'captured-freeze.log', 2 * 1024 * 1024], [1, 'captured-proof.json', 8192]]) {
      const input = freezeProofInputs[index], stat = await fs.lstat(input);
      if (!stat.isFile() || !stat.size || stat.size > maxBytes) throw Error('FREEZE_PROOF_TEST_INPUT');
      await fs.copyFile(input, path.join(paths.output, name), constants.COPYFILE_EXCL);
    }
  }
  if (dockedOutputOnly) {
    // Regenerating docs can remove managed examples; retain those in the presentation check.
    for (const file of await fs.readdir(dockedExampleDir, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []; throw error;
    })) {
      if (file.isFile() && /^QualLens_[a-f0-9]{12}\.ets$/.test(file.name))
        dockedExamples.set(file.name, await fs.readFile(path.join(dockedExampleDir, file.name)));
    }
  }
  if (issue || workbenchOnly || dockedOutputOnly || reopenScan || process.argv.includes('--appgallery') || process.argv.includes('--live-model')) {
    // 新能力验收使用临时有效配置；工程历史配置可能仍带旧产品迁移标记。
    // 原字节仅留在内存，并在宿主退出后恢复，不放进日志或截图证据。
    const stat = await fs.lstat(projectConfig).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024)) throw Error('HOST_PROJECT_CONFIG_PATH');
    if (stat) configBackup = await fs.readFile(projectConfig);
    await fs.mkdir(path.dirname(projectConfig), { recursive: true });
    // 复制或重命名过的验证工程可能保留另一根目录的曝光 scope。只隔离测试前置状态，
    // 不修补旧台账签名、不丢弃原记录；本轮真实曝光另存为开发证据，不能计入独立评测。
    const exposure = await fs.lstat(exposureFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (exposure && (!exposure.isFile() || exposure.isSymbolicLink() || exposure.size > 2 * 1024 * 1024))
      throw Error('HOST_PROJECT_EXPOSURE_PATH');
    if (exposure) {
      exposureBackup = path.join(stage, 'project-exposure.original');
      await fs.rename(exposureFile, exposureBackup);
    }
    exposureOwned = true;
    configOwned = true;
    const liveModels = process.argv.includes('--live-model') ? [{ id: 'deepseek-flash', name: `DeepSeek · ${liveModel}`,
      provider: { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: liveModel, reasoning: 'high' } }] : [];
    await fs.writeFile(projectConfig, JSON.stringify({
      schemaVersion: 2, revision: 0, models: liveModels, activeModelId: liveModels.length ? 'deepseek-flash' : '',
      memory: { text: '', enabled: false }, globalRules: { entries: [] }, rules: { entries: [] },
      tools: { nodePath: '', cliPath: '' }, rulesLength: 'full',
      selection: { automatic: false, product: '', buildMode: 'debug', debugKitRequest: 'auto' }
    }), { mode: 0o600 });
  }
  host = spawn(java, vmArgs, { cwd: project,
    env: { PATH: process.env.PATH, HOME: paths.home, SHELL: process.env.SHELL || '/bin/zsh',
      ...(liveKey ? { DEEPSEEK_API_KEY: liveKey } : {}),
      LANG: locale === 'zh' ? 'zh_CN.UTF-8' : 'en_US.UTF-8', QUALLENS_MEMORY_EXTRACTION: 'off' },
    stdio: ['ignore', output.fd, output.fd] });
  console.log(`Isolated IDE PID ${host.pid}; artifacts ${stage}`);
  exited = new Promise(resolve => { host.once('exit', resolve); host.once('error', resolve); });
  const deadline = Date.now() + 60000;
  while (!await fs.access(path.join(paths.log, 'idea.log')).then(() => true, () => false)) {
    if (host.exitCode !== null || Date.now() > deadline) throw Error(`HOST_STARTUP: ${stage}`);
    await delay(200);
  }
  const agent = spawn(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`,
    issue ? 'HostUiCheck' : 'HostToolsCheck', String(host.pid), paths.output, paths.config, project,
    ...(issue ? [`--issue=${issue}`] : []),
    ...(freezeOnly ? ['freeze-supplement'] : quickFixOnly ? ['quickfix'] :
      preflightOnly ? ['preflight'] : appAnalyzerErrorOnly ? ['appanalyzer-error'] :
      dockedOutputOnly ? ['docked-output'] :
      workbenchOnly ? ['workbench'] : reopenScan ? [`reopen-scan=${reopenScan}`] : []),
    ...(process.argv.includes('--appgallery') ? [process.argv.includes('--ui-refinement') ? 'appgallery-ui' : 'appgallery'] : []),
    ...(process.argv.includes('--live-model') ? ['live-model'] : [])], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { agent.once('error', reject); agent.once('exit', resolve); });
  if (code !== 0) throw Error(`HOST_TOOLS_FAILED: ${stage}`);
  if (issue) {
    console.log(`Desktop issue import passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (quickFixOnly) {
    console.log(`Quick Fix host checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (preflightOnly) {
    console.log(`Preflight host check passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (appAnalyzerErrorOnly) {
    console.log(`AppAnalyzer failure-path host check passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (freezeOnly) {
    console.log(`Freeze supplement host checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (dockedOutputOnly) {
    console.log(`Docked output checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (workbenchOnly || reopenScan) {
    if (workbenchOnly && process.argv.includes('--soak-ms'))
      await hostSoak({ java, jar, studio, host, output: paths.output, config: paths.config, project,
        durationMs: Number(process.argv[process.argv.indexOf('--soak-ms') + 1]), mode: 'workbench' });
    console.log(`${reopenScan ? 'Archive reopening' : 'Workbench checks'} passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  const evidenceRoot = await validationEvidence(root, 'host-tools');
  const acceptanceFile = path.join(evidenceRoot, 'host-acceptance.json');
  const acceptance = JSON.parse(await fs.readFile(acceptanceFile, 'utf8'));
  const stamp = new Date().toISOString();
  acceptance.lastRun = { ...(acceptance.lastRun ?? {}), at: stamp, hostToolsFunctional: 'passed' };
  acceptance.package = {
    pluginZip: { path: path.relative(root, plugin), sha256: await sha256(plugin) },
    debugKitHar: { path: path.relative(root, har), sha256: await sha256(har) },
    cliTgz: { path: path.relative(root, cli), sha256: await sha256(cli) }
  };
  acceptance.hostTools = {
    status: 'passed', command: 'pnpm test:host --live-host --appgallery --ui-refinement', generatedAt: stamp,
    scope: 'isolated DevEco host: navigation, settings/tools/dependencies/analyzers, knowledge first body, docs catalog preview/copy, appgallery review/exports, conversation no-model preflight/ACK/history and plain-chat context',
    limitations: 'native Previewer rendering, physical IME, screen reader and pixel-level regression are separate checks'
  };
  await fs.writeFile(acceptanceFile, JSON.stringify(acceptance, null, 2) + '\n');
  console.log(`${process.argv.includes('--ui-refinement') ? 'Displayed UI scope passed; native rendering excluded' :
    'Displayed tools regression passed'}; screenshots ${paths.output}`);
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
    const evidenceHost = path.join(evidenceRoot, 'host-ui');
    await fs.mkdir(evidenceHost, { recursive: true });
    const passed = result.split('\n').filter(Boolean).length - 2;
    const currentPackage = JSON.parse(await fs.readFile(acceptanceFile, 'utf8')).package?.pluginZip?.sha256;
    await fs.copyFile(resultFile, path.join(evidenceHost, `presentation-${locale}.txt`));
    await fs.writeFile(path.join(evidenceHost, `presentation-${locale}.json`), JSON.stringify({
      schemaVersion: 'quallens.presentation-evidence/1', generatedAt: new Date().toISOString(), locale,
      passed, screenshots: (await fs.readdir(screenshots)).filter(name => name.endsWith('.png')).length,
      packageSha256: currentPackage, result: 'PASS' }, null, 2) + '\n');
    const presentationAcceptance = JSON.parse(await fs.readFile(acceptanceFile, 'utf8'));
    const presentationItem = presentationAcceptance.items.find(item => item.id === 'presentation-matrix');
    const currentLocale = async code => {
      try {
        const data = JSON.parse(await fs.readFile(path.join(evidenceHost, `presentation-${code}.json`), 'utf8'));
        return data.result === 'PASS' && data.packageSha256 === currentPackage;
      } catch { return false; }
    };
    const enCurrent = await currentLocale('en');
    const zhCurrent = await currentLocale('zh');
    const complete = enCurrent && zhCurrent;
    const passedLocales = [enCurrent && 'EN', zhCurrent && 'ZH'].filter(Boolean);
    const pendingLocales = [!enCurrent && 'EN', !zhCurrent && 'ZH'].filter(Boolean);
    if (presentationItem) {
      presentationItem.status = complete ? 'verified' : 'partial';
      const previous = Array.isArray(presentationItem.evidence) ? presentationItem.evidence : [];
      presentationItem.evidence = [...new Set([...previous.filter(value => value.startsWith('host-ui/presentation-')),
        `host-ui/presentation-${locale}.txt`, `host-ui/presentation-${locale}.json`])];
      presentationItem.reason = complete
        ? 'current package presentation matrix EN/ZH passed'
        : `current package presentation matrix ${passedLocales.join('/') || 'none'} passed; ${pendingLocales.join('/')} pending`;
      presentationItem.verification = 'current-package-rerun'; presentationItem.verifiedAt = new Date().toISOString();
    }
    presentationAcceptance.lastRun = { ...(presentationAcceptance.lastRun ?? {}), at: new Date().toISOString(),
      presentation: complete ? 'passed:en+zh'
        : `partial:${passedLocales.map(value => value.toLowerCase()).join('+') || 'none'}:current-package` };
    await fs.writeFile(acceptanceFile, JSON.stringify(presentationAcceptance, null, 2) + '\n');
    const external = process.env.QUALLENS_PRESENTATION_EVIDENCE;
    if (external) {
      await fs.mkdir(external, { recursive: true });
      await fs.cp(screenshots, external, { recursive: true, force: true });
    }
  }
  if (process.argv.includes('--soak-ms')) {
    await hostSoak({ java, jar, studio, host, output: paths.output, config: paths.config, project,
      durationMs: Number(process.argv[process.argv.indexOf('--soak-ms') + 1]),
      mode: process.argv.includes('--ui-refinement') ? 'appgallery-ui' : 'appgallery' });
    await fs.copyFile(path.join(paths.output, 'host-soak.json'), path.join(evidenceRoot, 'host-soak.json'));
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
  if (host) {
    host.kill('SIGTERM');
    const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
    await exited; clearTimeout(timer);
  }
  if (fixtureLockBefore) {
    const current = await fs.readFile(fixtureLock);
    if (!current.equals(fixtureLockBefore)) await fs.writeFile(fixtureLock, fixtureLockBefore);
  }
  if (dockedOutputOnly) {
    if (dockedExamples.size) await fs.mkdir(dockedExampleDir, { recursive: true });
    for (const [name, bytes] of dockedExamples) {
      await fs.writeFile(path.join(dockedExampleDir, name), bytes, { flag: 'wx' }).catch(error => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
  }
  const ownedProcessesFile = path.join(paths.output, 'host-owned-children.json');
  const ownedProcesses = await fs.readFile(ownedProcessesFile, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return []; throw error;
  });
  const sameProcess = entry => {
    if (!Number.isSafeInteger(entry.pid) || entry.pid < 1 || typeof entry.identity !== 'string') throw Error('HOST_CHILD_IDENTITY');
    const current = spawnSync('/bin/ps', ['-o', 'lstart=,comm=', '-p', String(entry.pid)], { encoding: 'utf8', timeout: 5000 });
    return current.status === 0 && current.stdout.trim() === entry.identity;
  };
  let stopped = 0;
  for (const entry of ownedProcesses) if (sameProcess(entry)) {
    try { process.kill(entry.pid, 'SIGTERM'); stopped++; } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  if (stopped) await delay(2000);
  for (const entry of ownedProcesses) if (sameProcess(entry)) {
    try { process.kill(entry.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  if (ownedProcesses.some(sameProcess)) await delay(1000);
  const remaining = ownedProcesses.filter(sameProcess).length;
  await fs.writeFile(path.join(paths.output, 'host-cleanup.json'), JSON.stringify({
    schemaVersion: 'quallens.host-cleanup/1', recorded: ownedProcesses.length, explicitlyStopped: stopped,
    remaining, status: remaining ? 'failed' : 'passed',
    boundary: 'Only recorded descendants with unchanged PID/start-time/executable identity; no other IDE processes are targeted.'
  }, null, 2) + '\n');
  if (remaining) throw Error('HOST_CHILD_CLEANUP');
  await output.close();
  if (exposureOwned) {
    const created = await fs.lstat(exposureFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (created) {
      if (!created.isFile() || created.isSymbolicLink()) throw Error('HOST_PROJECT_EXPOSURE_PATH');
      await fs.copyFile(exposureFile, path.join(paths.output, 'development-exposure.fixture.json'));
      await fs.rm(exposureFile);
    }
    if (exposureBackup) await fs.rename(exposureBackup, exposureFile);
    console.log('Temporary exposure ledger restored; fixture exposure retained as development evidence');
  }
  if (configOwned) {
    if (configBackup) await fs.writeFile(projectConfig, configBackup);
    else await fs.rm(projectConfig, { force: true });
    console.log('Temporary project Agent config restored');
  }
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
  for (const name of await fs.readdir(threads).catch(() => [])) {
    if (!previousThreads.has(name) && /^ide-turn-[a-f0-9-]{36}$/.test(name)) {
      await fs.rm(path.join(threads, name), { recursive: true, force: true });
    }
  }
  // Preserve diagnostics for inspection; this task's caller cleans the printed owned directory.
}
