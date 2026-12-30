import { finishHostSoak, hostSoak } from '../../../scripts/host-soak.mjs';
import { validationEvidence, validationHostLease } from '../../../scripts/validation-evidence.mjs';
import { sameFixtureOhpmLock } from '../../../scripts/device-evidence.mjs';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { scanPressure } from './scan-pressure.mjs';

// Explicit opt-in: a second IDE process, but always the repository's single HarmonyOS fixture.
if (!process.argv.includes('--live-host')) throw Error('Use --live-host with a built plugin and validationHostTools JAR');
const pluginArguments = process.argv.filter(value => value.startsWith('--plugin-zip='));
const explicitPlugin = pluginArguments[0]?.slice('--plugin-zip='.length);
if (pluginArguments.length > 1) throw Error('HOST_PLUGIN_SELECTION_CONFLICT');
if (explicitPlugin !== undefined && !path.isAbsolute(explicitPlugin)) throw Error('HOST_PLUGIN_ABSOLUTE');
if (explicitPlugin && process.argv.some(value => value.startsWith('--large-report-perf=') ||
    value.startsWith('--startup-perf=') && value !== '--startup-perf=explicit'))
  throw Error('HOST_PLUGIN_SELECTION_CONFLICT');
if (explicitPlugin && (!(await fs.stat(explicitPlugin)).isFile() || !explicitPlugin.endsWith('.zip')))
  throw Error('HOST_PLUGIN_ZIP_REQUIRED');
if (process.argv.includes('--ui-refinement') && !process.argv.includes('--appgallery'))
  throw Error('--ui-refinement requires --appgallery; native rendering remains a separate strict check');
const root = path.resolve(import.meta.dirname, '../../..'), project = path.join(root, 'packages/QualLensDebugKit');
const liveModelSettings = process.argv.includes('--model-settings-live');
const localModelSettings = process.argv.includes('--model-settings-focus');
const modelSettings = liveModelSettings || localModelSettings;
const releaseHost = await validationHostLease(root);
process.once('beforeExit', () => { void releaseHost().catch(error => { if (error.code !== 'ENOENT') console.error('HOST_LEASE_RELEASE'); }); });
const studio = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const metadata = JSON.parse(await fs.readFile(path.join(studio, 'Resources/product-info.json')));
const launch = metadata.launch.find(value => value.os === 'macOS');
const java = path.join(studio, 'jbr/Contents/Home/bin/java');
const issueArgument = process.argv.find(value => value.startsWith('--issue='));
const issue = issueArgument ? await fs.realpath(issueArgument.slice('--issue='.length)) : undefined;
const presentationOnly = process.argv.includes('--presentation-only');
if (presentationOnly && process.argv.slice(2).some(value =>
  !['--live-host', '--presentation-only'].includes(value) && !value.startsWith('--plugin-zip=')))
  throw Error('--presentation-only is a standalone offline workflow');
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
const jar = path.join(root, 'adapters/deveco/build/libs', presentationOnly ? 'quallens-host-presentation.jar' :
  issue ? 'quallens-host-validation.jar' : 'quallens-host-tools.jar');
const workbenchScanOnly = process.argv.includes('--workbench-scan');
const workbenchOnly = workbenchScanOnly || process.argv.includes('--workbench');
if (workbenchScanOnly && process.argv.slice(2).some(value => !['--live-host', '--workbench-scan'].includes(value) &&
    !value.startsWith('--plugin-zip='))) throw Error('--workbench-scan is a standalone offline workflow');
const docsExportFocus = process.argv.includes('--docs-export-focus');
const designReviewFocus = process.argv.includes('--design-review-focus');
const designRevisionFocus = process.argv.includes('--design-revision-focus');
const uiDesignFocus = process.argv.includes('--ui-design-focus');
const docsGenerateFocus = process.argv.includes('--docs-generate-focus');
const docsTitleInspect = process.argv.includes('--docs-title-inspect');
const crashCompareFocus = process.argv.includes('--crash-compare-focus');
const knowledgeFocus = process.argv.includes('--knowledge-focus');
const rulesFocus = process.argv.includes('--rules-focus');
const returnFocus = process.argv.includes('--return-focus');
const buildDiagnosticsFocus = process.argv.includes('--build-diagnostics-focus');
const governanceDocsFocus = process.argv.includes('--governance-docs-focus');
if ((buildDiagnosticsFocus || governanceDocsFocus) && process.argv.slice(2).some(value => value.startsWith('--') &&
  !['--live-host', buildDiagnosticsFocus ? '--build-diagnostics-focus' : '--governance-docs-focus', '--evidence-output'].includes(value) &&
  !value.startsWith('--plugin-zip='))) throw Error('Build and governance focus scenarios are standalone offline workflows');
if ((docsExportFocus || designReviewFocus || designRevisionFocus || uiDesignFocus || docsGenerateFocus || docsTitleInspect || crashCompareFocus || knowledgeFocus || rulesFocus || returnFocus) &&
    process.argv.length !== 4 + Number(Boolean(explicitPlugin)))
  throw Error('Focus regressions are standalone offline workflows');
const soakAt = process.argv.indexOf('--soak-ms');
const soakDuration = soakAt >= 0 ? Number(process.argv[soakAt + 1]) : undefined;
const traceDocsWait = process.argv.includes('--trace-docs-wait');
if (soakAt >= 0 && (!workbenchOnly || !Number.isSafeInteger(soakDuration) || soakDuration < 10_000 ||
  soakDuration > 7_200_000 || process.argv.includes('--live-model')))
  throw Error('--soak-ms requires --workbench and a duration from 10000 to 7200000');
if (traceDocsWait && (process.argv.length !== 7 + Number(Boolean(explicitPlugin)) || !workbenchOnly || !(soakDuration >= 180_000 && soakDuration <= 900_000)))
  throw Error('--trace-docs-wait requires --workbench --soak-ms and a diagnostic duration from 180000 to 900000');
const pressureReport = process.argv.includes('--pressure-report');
const indexedReport = process.argv.includes('--large-report-indexing');
const reportPerf = process.argv.find(value => value.startsWith('--large-report-perf='))?.slice('--large-report-perf='.length);
if (reportPerf !== undefined && !path.isAbsolute(reportPerf)) throw Error('--large-report-perf requires an absolute plugin ZIP');
const largeReport = process.argv.includes('--large-report') || indexedReport || pressureReport || reportPerf !== undefined;
if (largeReport && process.argv.length !== 4 + Number(Boolean(explicitPlugin)))
  throw Error('Large-report checks are standalone offline workflows');
const previewOnly = process.argv.includes('--native-preview');
if (previewOnly && process.argv.length !== 4 + Number(Boolean(explicitPlugin)))
  throw Error('--native-preview is a standalone offline workflow');
const perf = process.argv.find(value => value.startsWith('--startup-perf='))?.slice('--startup-perf='.length);
const lazyPages = process.argv.includes('--lazy-pages');
if ((lazyPages && perf !== 'local') || perf !== undefined && (!['release', 'local', 'explicit'].includes(perf) ||
    perf === 'explicit' && !explicitPlugin || process.argv.length !== 4 + Number(lazyPages) + Number(Boolean(explicitPlugin))))
  throw Error('Use --live-host --startup-perf=release|local; --lazy-pages is only for the local bundle');
const dockedOutputOnly = process.argv.includes('--docked-output');
const startupCatalogOnly = process.argv.includes('--startup-catalog');
const hostConcurrency = process.argv.slice(2).filter(value => ['--settings-conflict', '--build-agent-concurrency'].includes(value));
if (hostConcurrency.length > 1 || hostConcurrency.length && process.argv.slice(2).some(value => value.startsWith('--') &&
    !['--live-host', '--evidence-output', ...hostConcurrency].includes(value) && !value.startsWith('--plugin-zip=')))
  throw Error('Host concurrency checks are standalone offline workflows');
const concurrencyMode = hostConcurrency[0]?.slice(2);
if (startupCatalogOnly && process.argv.slice(2).some(value => value.startsWith('--') &&
    !['--live-host', '--startup-catalog', '--evidence-output'].includes(value) && !value.startsWith('--plugin-zip=')))
  throw Error('--startup-catalog is a standalone offline workflow');
const quickFixRace = process.argv.includes('--quickfix-race');
if (quickFixRace && process.argv.slice(2).some(value => !['--live-host', '--quickfix-race'].includes(value) &&
    !value.startsWith('--plugin-zip='))) throw Error('--quickfix-race is a standalone offline workflow');
const quickFixOnly = quickFixRace || process.argv.includes('--quickfix');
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
// 宿主 ZIP 能正常加载，不代表验证工程自身的 Hvigor 插件已构建。
if (buildDiagnosticsFocus || governanceDocsFocus || workbenchOnly || dockedOutputOnly || concurrencyMode) {
  const hvigorBundle = path.join(root, 'build/node/hvigor-plugin.cjs');
  if (!(await fs.lstat(hvigorBundle).catch(error => {
    if (error.code === 'ENOENT') return undefined; throw error;
  }))?.isFile()) throw Error('HOST_FIXTURE_HVIGOR_REQUIRED: run pnpm build:ci-node before opening the fixture');
}
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tools-host-'));
const paths = Object.fromEntries(['config', 'system', 'log', 'plugins', 'home', 'output'].map(name => [name, path.join(stage, name)]));
for (const folder of Object.values(paths)) await fs.mkdir(folder);
if ((buildDiagnosticsFocus || governanceDocsFocus) && process.argv.includes('--evidence-output'))
  paths.output = await validationEvidence(root, governanceDocsFocus ? 'governance-docs' : 'build-diagnostics');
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
const pluginName = `quallens-deveco-plugin-${version}.zip`;
const plugin = explicitPlugin ?? reportPerf ?? (perf === 'release' ? path.join(root, `dist/quallens-${version}`, pluginName)
  : path.join(root, 'adapters/deveco/build/distributions', pluginName));
const har = path.join(root, 'build/node/quallens-debug-kit.har');
const cli = path.join(root, `dist/quallens-${version}/quallens-cli-${version}.tgz`);
const sha256 = file => fs.readFile(file).then(bytes => createHash('sha256').update(bytes).digest('hex'));
let startupConditions, soakIdentity, fixtureDigest, fixtureInputs, fixtureInputsBefore;
if (perf || reportPerf || soakDuration !== undefined) {
  const listed = spawnSync('git', ['ls-files', '-z', '--', 'entry', ...(soakDuration === undefined ? [] : ['debugkit']),
    'AppScope', 'build-profile.json5',
    'oh-package.json5', 'oh-package-lock.json5'], { cwd: project, encoding: 'utf8' });
  const files = listed.stdout?.split('\0').filter(Boolean).sort() ?? [];
  if (listed.status !== 0 || !files.length) throw Error('STARTUP_PERF_FIXTURE');
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  fixtureInputs = () => Promise.all(files.map(async file => [file, await sha256(path.join(project, file))]));
  fixtureInputsBefore = await fixtureInputs();
  fixtureDigest = async () => digest(await fixtureInputs());
  startupConditions = {
    hostBuild: metadata.buildNumber,
    fixtureSha256: digest(fixtureInputsBefore),
    sdkSha256: await sha256(path.join(studio, 'sdk/default/openharmony/ets/oh-uni-package.json')),
    machineSha256: digest([os.platform(), os.arch(), os.release(), os.cpus()[0].model, os.cpus().length, os.totalmem(), locale]),
    validationSha256: await sha256(jar)
  };
  if (soakDuration !== undefined) {
    const validation = [jar, import.meta.filename, ...['host-soak.mjs', 'host-soak-budget.mjs'].map(name => path.join(root, 'scripts', name))];
    const { hostBuild, ...conditions } = startupConditions;
    soakIdentity = { build: hostBuild, conditions: { ...conditions, pluginSha256: await sha256(plugin),
      validationSha256: digest(await Promise.all(validation.map(sha256))) },
      verify: async () => await fixtureDigest() === conditions.fixtureSha256 &&
        await sha256(plugin) === soakIdentity.conditions.pluginSha256 &&
        digest(await Promise.all(validation.map(sha256))) === soakIdentity.conditions.validationSha256 };
  }
}
const hostReportIdentity = async () => ({...startupConditions, fixtureSha256: await sha256(path.join(project, 'validation/ide/report-fixture.mjs')),
  validationSha256: createHash('sha256').update(JSON.stringify([await sha256(jar), await sha256(import.meta.filename)])).digest('hex'),
  pluginSha256: await sha256(plugin)});
const reportIdentityBefore = reportPerf ? await hostReportIdentity() : undefined;
const legacyReportPerf = reportIdentityBefore?.pluginSha256 === 'f44a6ff84c1db5ef0db19b04dff3b3f126a4bdbf4795803d176714fa6e6f7dfb';
const legacySoakWorkbench = await sha256(plugin) === 'f44a6ff84c1db5ef0db19b04dff3b3f126a4bdbf4795803d176714fa6e6f7dfb';
await fs.writeFile(path.join(paths.output, 'package.json'), JSON.stringify({
  schemaVersion: 'quallens.host-package/1', generatedAt: new Date().toISOString(),
  plugin: { path: plugin, sha256: await sha256(plugin) }, validation: { path: jar, sha256: await sha256(jar) },
  host: { buildNumber: metadata.buildNumber, version: metadata.version }, project,
  ...(startupConditions ? { startupConditions } : {}),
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
  // 仅信任本次隔离进程启动参数中登记的自有验证工程，不写用户 IDE 的信任配置。
  '-Didea.trust.all.projects=true',
  '-Dide.show.tips.on.startup.default.value=false', '-Dide.no.platform.update=true',
  '-cp', launch.bootClassPathJarNames.map(name => path.join(studio, 'lib', name)).join(path.delimiter),
  launch.mainClass, project];
const output = await fs.open(path.join(paths.log, 'launcher.log'), 'w');
const projectConfig = path.join(project, '.quallens/agent/config.json');
const exposureFile = path.join(project, '.quallens/agent/development-exposure.json');
let configBackup, configOwned = false, exposureBackup, exposureOwned = false, host, exited;
const conversationDir = path.join(project, '.quallens/agent/conversations');
const previousConversations = new Set(modelSettings ? await fs.readdir(conversationDir).catch(error => {
  if (error.code !== 'ENOENT') throw error; return [];
}) : []);
let comparisonModel;
const dockedExamples = new Map();
const dockedExampleDir = path.join(project, 'entry/src/main/ets/quallens_examples');
const fixtureLock = path.join(project, 'entry/oh-package-lock.json5');
const contractFile = path.join(project, 'entry/src/main/ets/components/B3PublicContract.ets');
let previewContract;
let fixtureLockBefore;
hostRun: try {
  if (pressureReport) await fs.writeFile(path.join(paths.output, 'scan-pressure-input.json'), JSON.stringify(await scanPressure(root, stage)));
  // DevEco 打开工程时就可能刷新锁文件；只走查工作台也须恢复原始字节。
  fixtureLockBefore = await fs.readFile(fixtureLock);
  if (previewOnly) {
    const source = await fs.readFile(new URL('./fixtures/B3PublicContract.ets.txt', import.meta.url));
    await fs.writeFile(contractFile, source, { flag: 'wx' });
    previewContract = source;
  }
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
  if (buildDiagnosticsFocus || governanceDocsFocus || modelSettings || issue || workbenchOnly || docsExportFocus || designReviewFocus || designRevisionFocus || uiDesignFocus || docsGenerateFocus || docsTitleInspect || crashCompareFocus || knowledgeFocus || rulesFocus || perf || previewOnly || presentationOnly || preflightOnly || appAnalyzerErrorOnly || dockedOutputOnly || startupCatalogOnly || concurrencyMode || reopenScan || process.argv.includes('--appgallery') || process.argv.includes('--live-model')) {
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
    const models = [];
    if (crashCompareFocus) {
      // HTTP 夹具只验证真实宿主、Bridge 传输和取消；不冒充本机模型质效验收。
      comparisonModel = createServer(async (request, response) => {
        try {
          let body = '';
          for await (const chunk of request) body += chunk;
          const candidate = JSON.parse(JSON.parse(body).messages[1].content).candidates[0];
          await delay(1800);
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
            patternId: candidate.pattern.id, evidenceIds: candidate.evidenceIds,
          }) } }] }));
        } catch { if (!response.destroyed) { response.statusCode = 400; response.end(); } }
      });
      await new Promise((resolve, reject) => {
        comparisonModel.once('error', reject);
        comparisonModel.listen(0, '127.0.0.1', resolve);
      });
      models.push({ id: 'crash-compare-fixture', name: 'Comparison fixture', provider: { type: 'local',
        endpoint: `http://127.0.0.1:${comparisonModel.address().port}/v1`, model: 'fixture' } });
    }
    if (localModelSettings) {
      comparisonModel = createServer((request, response) => {
        request.resume();
        if (request.headers.authorization !== 'Bearer local-fixture-key-085') { response.writeHead(401); response.end(); return; }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(request.method === 'GET' ? { data: [{ id: 'fixture-model' }] }
          : { choices: [{ finish_reason: 'stop', message: { content: 'pong' } }] }));
      });
      await new Promise((resolve, reject) => {
        comparisonModel.once('error', reject);
        comparisonModel.listen(0, '127.0.0.1', resolve);
      });
      await fs.writeFile(path.join(paths.output, 'model-fixture-address.txt'), `http://127.0.0.1:${comparisonModel.address().port}/v1`);
    }
    if (models.length) {
      const folder = path.join(paths.home, '.quallens/models');
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(folder, 'config.json'), JSON.stringify({
        schemaVersion: 1, revision: 1, models, defaultModelId: '', keys: {}
      }), { mode: 0o600 });
    }
    await fs.writeFile(projectConfig, JSON.stringify({
      schemaVersion: 2, revision: 0, models: [], activeModelId: '',
      // 窗口启动与构建会并行读取工程设置；完整的 V2 夹具无需争抢迁移写锁。
      memory: { text: '', enabled: false },
      memoryConfig: { autoExtract: true, budget: 'standard', globalMemory: true, migrationNotice: true },
      globalRules: { entries: [] }, rules: { entries: [] },
      tools: { nodePath: '', cliPath: '' }, rulesLength: 'full',
      selection: { automatic: false, product: '', buildMode: 'debug', debugKitRequest: 'auto' }
    }), { mode: 0o600 });
  }
  host = spawn(java, vmArgs, { cwd: project,
    env: { PATH: process.env.PATH, HOME: paths.home, SHELL: process.env.SHELL || '/bin/zsh',
      QUALLENS_HOME: paths.home,
      LANG: locale === 'zh' ? 'zh_CN.UTF-8' : 'en_US.UTF-8', QUALLENS_MEMORY_EXTRACTION: 'off',
      DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
    stdio: ['ignore', output.fd, output.fd] });
  console.log(`Isolated IDE PID ${host.pid}; artifacts ${stage}`);
  exited = new Promise(resolve => { host.once('exit', resolve); host.once('error', resolve); });
  const deadline = Date.now() + 60000;
  while (!await fs.access(path.join(paths.log, 'idea.log')).then(() => true, () => false)) {
    if (host.exitCode !== null || Date.now() > deadline) throw Error(`HOST_STARTUP: ${stage}`);
    await delay(200);
  }
  if (reportPerf) {
    // 热态报告采样从官方首轮同步之后开始，不把 OHPM/Hvigor 并发工作计入报告长尾。
    const syncDeadline = Date.now() + 90_000;
    const hostLog = path.join(paths.log, 'idea.log');
    while (true) {
      const log = await fs.readFile(hostLog, 'utf8');
      if (/AppAnalyzerSyncListener\s+-\s+project sync success\b/.test(log)) break;
      if (host.exitCode !== null || Date.now() > syncDeadline) throw Error('HOST_REPORT_PROJECT_SYNC');
      await delay(250);
    }
    const synced = await fs.readFile(fixtureLock);
    const restored = !synced.equals(fixtureLockBefore);
    if (restored) {
      // 本地包记账位可被 IDE 增删。只还原已知等价的原字节，真实依赖变化直接阻断采样。
      if (!sameFixtureOhpmLock(fixtureLockBefore, synced))
        throw Error('HOST_REPORT_SYNC_CHANGED_DEPENDENCIES');
      await fs.writeFile(fixtureLock, fixtureLockBefore);
    }
    if (await fixtureDigest() !== startupConditions.fixtureSha256) throw Error('HOST_REPORT_SYNC_CHANGED_INPUT');
    await fs.writeFile(path.join(paths.output, 'report-preflight.json'), JSON.stringify({
      projectSyncObserved: true, restoredEquivalentLock: restored,
      projectFixtureSha256: startupConditions.fixtureSha256
    }, null, 2) + '\n');
  }
  const agent = spawn(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`,
    presentationOnly ? 'HostPresentationCheck' : issue ? 'HostUiCheck' : 'HostToolsCheck',
    String(host.pid), await fs.realpath(paths.output), paths.config, project,
    ...(liveModelSettings ? ['model-settings-live'] : localModelSettings ? ['model-settings-focus'] : []),
    ...(issue ? [`--issue=${issue}`] : []),
    ...(buildDiagnosticsFocus ? ['build-diagnostics-focus'] : governanceDocsFocus ? ['governance-docs-focus'] : returnFocus ? ['return-focus'] : crashCompareFocus ? ['crash-compare-focus'] : knowledgeFocus ? ['knowledge-focus'] : rulesFocus ? ['rules-focus'] : freezeOnly ? ['freeze-supplement'] : quickFixOnly ? [quickFixRace ? 'quickfix-race' : 'quickfix'] :
      preflightOnly ? ['preflight'] : appAnalyzerErrorOnly ? ['appanalyzer-error'] :
      dockedOutputOnly ? ['docked-output'] : startupCatalogOnly ? ['startup-catalog'] : concurrencyMode ? [concurrencyMode] :
      docsExportFocus ? ['docs-export-focus'] : designReviewFocus ? ['design-review-focus'] : designRevisionFocus ? ['design-revision-focus'] : uiDesignFocus ? ['ui-design-focus'] :
      docsGenerateFocus ? ['docs-generate-focus'] : docsTitleInspect ? ['docs-title-inspect'] :
      workbenchScanOnly ? ['workbench-scan'] :
      workbenchOnly ? [soakDuration !== undefined && legacySoakWorkbench && !traceDocsWait ? 'soak-workbench-legacy' : traceDocsWait ? 'workbench-docs-trace' : 'workbench'] : previewOnly ? ['native-preview'] : largeReport ? [legacyReportPerf ? 'large-report-perf-v071' : reportPerf ? 'large-report-perf' : pressureReport ? 'pressure-report' : indexedReport ? 'large-report-indexing' : 'large-report'] :
      perf ? [lazyPages ? 'startup-lazy' : 'startup-perf'] : reopenScan ? [`reopen-scan=${reopenScan}`] : []),
    ...(process.argv.includes('--appgallery') ? [process.argv.includes('--ui-refinement') ? 'appgallery-ui' : 'appgallery'] : []),
    ...(process.argv.includes('--live-model') ? ['live-model'] : [])], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { agent.once('error', reject); agent.once('exit', resolve); });
  if (code !== 0) throw Error(`HOST_TOOLS_FAILED: ${stage}`);
  if (presentationOnly) {
    const result = await fs.readFile(path.join(paths.output, 'result.txt'), 'utf8');
    const [status, observedLocale] = result.split('\n', 2);
    if (status !== 'PASS' || !new RegExp(`^locale=${locale}(?:-|$)`).test(observedLocale))
      throw Error(`HOST_PRESENTATION_LOCALE: ${observedLocale || 'missing'}`);
    console.log(`Displayed presentation passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (modelSettings) {
    console.log(`Isolated model settings checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (buildDiagnosticsFocus || governanceDocsFocus || docsExportFocus || designReviewFocus || designRevisionFocus || uiDesignFocus || docsGenerateFocus || docsTitleInspect || knowledgeFocus || rulesFocus || returnFocus) {
    console.log(`Workbench focus check passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (largeReport) {
    if (reportPerf) {
      const reportIdentityAfter = await hostReportIdentity();
      if (JSON.stringify(reportIdentityBefore) !== JSON.stringify(reportIdentityAfter) ||
        await fixtureDigest() !== startupConditions.fixtureSha256) {
        // 宿主自动恢复锁文件前保留变化原件，避免清理后丢失身份失配的根因。
        const after = await fixtureInputs();
        await fs.writeFile(path.join(paths.output, 'host-report-input-change.json'), JSON.stringify({
          schemaVersion: 'quallens.host-report-input-change/1', before: reportIdentityBefore, after: reportIdentityAfter,
          fixtureInputsBefore, fixtureInputsAfter: after,
          changed: after.filter(([file, sha]) => fixtureInputsBefore.find(row => row[0] === file)?.[1] !== sha)
        }, null, 2) + '\n');
        await fs.writeFile(path.join(paths.output, 'fixture-lock-before.json5'), fixtureLockBefore);
        await fs.copyFile(fixtureLock, path.join(paths.output, 'fixture-lock-after.json5'));
        throw Error('HOST_REPORT_INPUT_CHANGED');
      }
      const samples = JSON.parse(await fs.readFile(path.join(paths.output, 'large-report-samples.json')));
      if (samples.length !== 31) throw Error('HOST_REPORT_SAMPLES_MISSING');
      await fs.writeFile(path.join(paths.output, 'large-report-perf.json'), JSON.stringify({
        schemaVersion: 'quallens.host-report-performance/1', conditions: reportIdentityBefore,
        projectFixtureSha256: startupConditions.fixtureSha256, warmup: 1,
        samples: samples.slice(1).map((sample, i) => ({round: i + 1, ...sample}))
      }, null, 2) + '\n');
    }
    console.log(`Large report checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (previewOnly) {
    console.log(`Native Previewer checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (perf) {
    console.log(`${lazyPages ? 'Startup lazy pages' : `Startup sample ${perf}`}; scoped evidence ${paths.output}`);
    break hostRun;
  }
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
  if (crashCompareFocus) {
    console.log(`Isolated comparison workflow passed (HTTP fixture); scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (dockedOutputOnly || startupCatalogOnly || concurrencyMode) {
    const label = concurrencyMode ?? (startupCatalogOnly ? 'Startup catalog' : 'Docked output');
    console.log(`${label} checks passed; scoped evidence ${paths.output}`);
    break hostRun;
  }
  if (workbenchOnly || reopenScan) {
    if (soakDuration !== undefined) {
      const poison = new AbortController();
      const stop = () => poison.abort(Error('HOST_SOAK_INTERRUPTED'));
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      try {
        await hostSoak({ java, jar, studio, host, output: await fs.realpath(paths.output), config: paths.config, project,
          durationMs: soakDuration, identity: soakIdentity, signal: poison.signal, traceDocsWait, legacyWorkbench: legacySoakWorkbench });
      } finally {
        process.off('SIGINT', stop); process.off('SIGTERM', stop);
      }
    }
    console.log(`${reopenScan ? 'Archive reopening' : workbenchScanOnly ? 'Workbench scan checks' : 'Workbench checks'} passed; scoped evidence ${paths.output}`);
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
  if (process.argv.includes('--inspect')) {
    console.log(`Inspection ready; create ${path.join(paths.output, 'inspection.done')} to close the isolated IDE`);
    const deadline = Date.now() + 600000;
    while (!await fs.access(path.join(paths.output, 'inspection.done')).then(() => true, () => false)) {
      if (host.exitCode !== null || Date.now() > deadline) throw Error('HOST_INSPECTION_TIMEOUT');
      await delay(200);
    }
  }
} catch (failure) {
  if (reportPerf) {
    const samples = await fs.readFile(path.join(paths.output, 'large-report-samples.json'), 'utf8').then(JSON.parse).catch(() => []);
    const partial = await fs.readFile(path.join(paths.output, 'large-report-sample.json'), 'utf8').then(JSON.parse).catch(() => null);
    await fs.writeFile(path.join(paths.output, 'large-report-perf-partial.json'), JSON.stringify({
      schemaVersion: 'quallens.host-report-performance-partial/1', status: 'failed', conditions: reportIdentityBefore,
      projectFixtureSha256: startupConditions.fixtureSha256, warmup: 1,
      samples: samples.slice(1), partial, reason: failure.message
    }, null, 2) + '\n');
  }
  throw failure;
} finally {
  if (host) {
    host.kill('SIGTERM');
    const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
    await exited; clearTimeout(timer);
  }
  if (comparisonModel) {
    comparisonModel.closeAllConnections();
    await new Promise(resolve => comparisonModel.close(resolve));
  }
  if (fixtureLockBefore) {
    const current = await fs.readFile(fixtureLock);
    if (!current.equals(fixtureLockBefore)) await fs.writeFile(fixtureLock, fixtureLockBefore);
  }
  if (previewContract) {
    if (!(await fs.readFile(contractFile)).equals(previewContract)) throw Error('HOST_PREVIEW_CONTRACT_CHANGED');
    await fs.unlink(contractFile);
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
    const current = spawnSync('/bin/ps', ['-o', 'lstart=,comm=', '-p', String(entry.pid)], { encoding: 'utf8', timeout: 5000,
      env: { ...process.env, LC_ALL: 'C' } });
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
  if (pressureReport) await fs.rm(path.join(paths.output, 'scan-pressure-input.json'), { force: true });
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
  if (modelSettings) {
    for (const name of await fs.readdir(conversationDir).catch(() => [])) {
      if (!previousConversations.has(name) && /^[a-f0-9-]{36}\.json$/.test(name))
        await fs.rm(path.join(conversationDir, name));
    }
    const runIds = await fs.readFile(path.join(paths.output, 'model-settings-run-ids.txt'), 'utf8').catch(() => '');
for (const id of runIds.trim().split('\n').filter(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
      await fs.rm(path.join(project, '.quallens/runs', `${id}.json`), { force: true });
  }
  if (modelSettings || process.argv.includes('--live-model')) {
    await fs.rm(path.join(paths.home, '.quallens/models/config.json'), { force: true });
  }
  if (soakIdentity && host) {
    const hostExited = host.exitCode !== null || host.signalCode !== null;
    const sameInputs = await soakIdentity.verify();
    const outcome = await finishHostSoak(paths.output, { hostExited, remaining, explicitlyStopped: stopped, sameInputs,
      status: hostExited && !remaining ? 'passed' : 'failed' });
    if (outcome) {
      console.log(`Host soak gate (${outcome.code}): ${outcome.detail}; ${outcome.reportFile}`);
      if (outcome.code === 1 || soakDuration === 7_200_000 && outcome.code !== 0) process.exitCode = outcome.code;
    }
  }
  if (remaining) throw Error('HOST_CHILD_CLEANUP');
  // Preserve diagnostics for inspection; this task's caller cleans the printed owned directory.
}
