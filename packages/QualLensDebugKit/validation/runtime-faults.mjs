import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { devecoCli } from './cli-path.mjs';
import { readZipEntries } from '../../../scripts/zip-archive.mjs';
import { productIdentity } from '../../../scripts/acceptance-status.mjs';

// Opt-in, emulator-only, developer-triggered real faults. Never an independent dataset.
if (!process.argv.includes('--live-device')) throw Error('RUNTIME_FAULTS_LIVE_REQUIRED');
const repo = path.resolve(import.meta.dirname, '../../..');
const project = path.join(repo, 'packages/QualLensDebugKit');
const outputAt = process.argv.indexOf('--output');
const output = outputAt >= 0 ? fs.realpathSync(process.argv[outputAt + 1]) : '';
if (!output.startsWith(fs.realpathSync(project) + path.sep) || !fs.statSync(output).isDirectory() || fs.readdirSync(output).length)
  throw Error('RUNTIME_FAULTS_EMPTY_PROJECT_OUTPUT_REQUIRED');
const bundle = 'io.quallens.quality.validation';
const allowedCases = ['json', 'uri', 'missing', 'native', 'freeze'];
const casesAt = process.argv.indexOf('--cases');
const selectedCases = casesAt >= 0 ? (process.argv[casesAt + 1] ?? '').split(',') : allowedCases;
if (!selectedCases.length || selectedCases.some(id => !allowedCases.includes(id)) || new Set(selectedCases).size !== selectedCases.length)
  throw Error('RUNTIME_FAULTS_CASES');
const freezeWatchdog = process.argv.includes('--freeze-watchdog');
const freezeExit = process.argv.includes('--freeze-exit');
if (freezeWatchdog && (selectedCases.length !== 1 || selectedCases[0] !== 'freeze'))
  throw Error('RUNTIME_FAULTS_WATCHDOG_REQUIRES_FREEZE_ONLY');
if (freezeExit && (freezeWatchdog || selectedCases.length !== 1 || selectedCases[0] !== 'freeze'))
  throw Error('RUNTIME_FAULTS_EXIT_REQUIRES_FREEZE_ONLY');
const env = { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' };
const cliFile = devecoCli();
const cli = args => execFileSync(process.execPath, [cliFile, ...args], { cwd: project, env, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
const json = text => JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
const devices = json(cli(['device', 'list', '--format', 'json']));
// An explicit --device selects one emulator; otherwise require exactly one so a
// capture can never silently run on a different target (physical phones are rejected).
const requestedSerial = process.argv.includes('--device') ? process.argv[process.argv.indexOf('--device') + 1] : undefined;
const target = requestedSerial ? devices.find(device => device.serial === requestedSerial) : devices.length === 1 ? devices[0] : undefined;
if (!target || target.kind !== 'emulator') throw Error('RUNTIME_FAULTS_ONE_EMULATOR_REQUIRED');
const serial = target.serial;
const studio = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const hdcFile = path.join(studio, 'sdk/default/openharmony/toolchains/hdc');
const hdc = args => execFileSync(hdcFile, ['-t', serial, ...args], { encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
const input = args => hdc(['shell', 'uitest', 'uiInput', ...args]);
const appPids = () => hdc(['shell', 'pidof ' + bundle + ' || true']).trim().split(/\s+/).filter(value => /^\d+$/.test(value));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hapAt = process.argv.indexOf('--hap');
if (hapAt >= 0 && (!process.argv[hapAt + 1] || process.argv[hapAt + 1].startsWith('--')))
  throw Error('RUNTIME_FAULTS_HAP_REQUIRED');
const hapFile = hapAt >= 0 ? path.resolve(process.argv[hapAt + 1]) :
  path.join(project, 'entry/build/default/outputs/default/entry-default-unsigned.hap');
const hapBytes = fs.readFileSync(hapFile);
const hapHash = hash(hapBytes);
const entries = readZipEntries(hapBytes);
const module = JSON.parse(entries.find(entry => entry.name === 'module.json').data);
if (module.app.bundleName !== bundle || module.app.debug !== true ||
  module.app.versionName !== JSON.parse(fs.readFileSync(path.join(repo, 'package.json'))).version)
  throw Error('RUNTIME_FAULTS_DEBUG_HAP_IDENTITY');
const applicationIds = new Set(entries.filter(entry => entry.name.endsWith('.abc'))
  .flatMap(entry => entry.data.toString('latin1').match(/ql-build-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? []));
if (applicationIds.size !== 1) throw Error('RUNTIME_FAULTS_APPLICATION_BUILD_ID_REQUIRED');
const [applicationBuildId] = applicationIds;
const report = { schemaVersion: 'quallens.runtime-fault-capture/1', startedAt: new Date().toISOString(),
  productSource: productIdentity(repo), captureToolHash: hash(fs.readFileSync(import.meta.filename)), node: process.version, cli: cli(['--version']).trim(),
  device: { name: target.name, kind: 'emulator', apiVersion: hdc(['shell', 'param', 'get', 'const.ohos.apiversion']).trim() },
  bundle, version: module.app.versionName, hapHash, applicationBuildId, applicationBuildObserved: false, independent: false,
  provenance: 'developer-triggered-real-runtime-faults', selectedCases, cases: [], status: 'running',
  ...(freezeWatchdog ? { freezeTrigger: 'delayed-main-thread-watchdog' } : {}),
  ...(freezeExit ? { freezeTrigger: 'input-block-15s-exit-check' } : {}),
  boundary: 'Actual system faultlogs from the unique demo. Trigger intent is developer truth; this is not external business fault evidence or independent Top1 accuracy.' };
const save = () => fs.writeFileSync(path.join(output, 'capture.json'), JSON.stringify(report, null, 2) + '\n');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);
let width = 0, height = 0;
function read() {
  const tree = json(cli(['ui', 'layout', '--device', serial, '--format', 'json']));
  width = tree[0].bounds[2]; height = tree[0].bounds[3]; return flatten(tree);
}
function tap(value) {
  for (let i = 0; i < 10; i++) {
    const node = read().find(node => (node.id === value || node.text === value) && node.bounds &&
      node.bounds[1] >= 0 && node.bounds[3] < height - 60 && node.bounds[3] > node.bounds[1]);
    if (node) {
      input(['click', String(Math.round((node.bounds[0] + node.bounds[2]) / 2)), String(Math.round((node.bounds[1] + node.bounds[3]) / 2))]);
      return;
    }
    input(['swipe', String(Math.round(width * .72)), String(Math.round(height * .8)), String(Math.round(width * .72)), String(Math.round(height * .35)), '1800']);
  }
  throw Error('RUNTIME_FAULTS_VISIBLE_NODE: ' + value);
}
async function launch() {
  hdc(['shell', 'aa', 'force-stop', bundle]);
  hdc(['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', bundle]);
  for (let i = 0; i < 12; i++) {
    let nodes;
    try { nodes = read(); }
    catch (error) {
      if (!String(error.stderr ?? error.message).includes('could not detect focused window')) throw error;
      await pause(500); continue;
    }
    if (nodes.some(node => node.id === 'demo-root')) {
      const actual = nodes.find(node => node.id?.startsWith('ql-build-'))?.id;
      if (actual && actual !== applicationBuildId) throw Error('RUNTIME_FAULTS_INSTALLED_BUILD_MISMATCH');
      if (!actual) { await pause(500); continue; }
      report.applicationBuildObserved = true; save();
      if (nodes.some(node => node.text === '启用调试')) tap('启用调试');
      await pause(1200); return;
    }
    await pause(500);
  }
  throw Error('RUNTIME_FAULTS_APPLICATION_BUILD_NOT_OBSERVED');
}
const directory = '/data/log/faultlog/faultlogger';
function logs() {
  return hdc(['shell', 'ls', directory]).split(/\s+/).filter(name =>
    /^[A-Za-z0-9._-]+$/.test(name) && name.includes(bundle) && /^(?:jscrash|cppcrash|appfreeze)-/.test(name));
}
try {
  save();
  for (const id of selectedCases) {
    await launch(); const before = new Set(logs());
    const expectedFamily = id === 'native' ? 'cppcrash-' : id === 'freeze' ? 'appfreeze-' : 'jscrash-';
    const record = { id, expectedFamily, triggeredAt: new Date().toISOString(), logs: [], analysis: [], gaps: [] };
    report.cases.push(record); save();
    if (id === 'native') tap('触发 Native Crash');
    else {
      tap('demo-route-FaultLab'); tap('lab-section-crashes');
      const freezeButton = freezeExit ? 'lab-freeze-exit' : freezeWatchdog ? 'lab-freeze-watchdog' : 'lab-freeze-block';
      let queuedInput;
      if (freezeExit) {
        const running = appPids();
        if (running.length !== 1) throw Error('RUNTIME_FAULTS_FREEZE_PROCESS_REQUIRED');
        // 首次点击可能已在框架层确认，在阻塞期间向页面静态说明发一次输入，验证系统输入超时路径。
        const caption = read().find(node => node.text?.startsWith('选择后仍须系统弹窗确认') &&
          node.bounds && node.bounds[1] >= 0 && node.bounds[3] < height - 60 && node.bounds[3] > node.bounds[1]);
        if (caption) queuedInput = caption.bounds;
        record.exitCheck = { observed: false };
        record.triggeredAt = new Date().toISOString(); save();
      }
      tap(id === 'freeze' ? freezeButton : 'lab-crash-' + id);
      if (queuedInput) {
        await pause(3000);
        if (appPids().length) {
          input(['click', String(Math.round((queuedInput[0] + queuedInput[2]) / 2)),
            String(Math.round((queuedInput[1] + queuedInput[3]) / 2))]);
          record.queuedInputSent = true;
        }
      }
    }
    if (id !== 'freeze') tap('触发并退出');
    let captured = [];
    for (let i = 0; i < 16; i++) {
      await pause(1500);
      captured = logs().filter(name => !before.has(name));
      if (captured.some(name => name.startsWith(expectedFamily))) break;
    }
    if (freezeExit) {
      const deadline = Date.now() + 22000;
      while (Date.now() < deadline) {
        if (!appPids().length) {
          record.exitCheck = { observed: true, at: new Date().toISOString() }; break;
        }
        await pause(800);
      }
      if (!record.exitCheck.observed) record.gaps.push('Demo process did not exit during the freeze observation window');
    }
    for (const name of captured.slice(0, 4)) {
      const target = path.join(output, name);
      hdc(['file', 'recv', `${directory}/${name}`, target]);
      if (fs.statSync(target).size > 8 * 1024 * 1024) throw Error('RUNTIME_FAULTS_LOG_LIMIT');
      record.logs.push({ file: name, sha256: hash(fs.readFileSync(target)), bytes: fs.statSync(target).size });
      const analyzed = spawnSync(process.execPath, [path.join(repo, 'build/node/quallens.mjs'), 'analyze', '--kind', 'crash',
        '--project', project, '--input', target, '--no-model', '--format', 'json'],
      { cwd: repo, env, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
      if (analyzed.error || ![0, 2].includes(analyzed.status)) record.gaps.push(`analysis failed: ${name}`);
      else {
        JSON.parse(analyzed.stdout);
        const file = id + '-' + record.analysis.length + '-analysis.json';
        fs.writeFileSync(path.join(output, file), analyzed.stdout);
        record.analysis.push({ file, exitCode: analyzed.status, sha256: hash(analyzed.stdout) });
      }
    }
    if (!record.logs.length) record.gaps.push('No new application-only system faultlog observed');
    if (!record.logs.some(log => log.file.startsWith(expectedFamily))) record.gaps.push('Expected fault family was not observed');
    save(); console.log(JSON.stringify({ case: id, logs: record.logs.length, gaps: record.gaps }));
  }
  if (hash(fs.readFileSync(hapFile)) !== hapHash) throw Error('RUNTIME_FAULTS_HAP_CHANGED');
  if (productIdentity(repo).sha256 !== report.productSource.sha256) throw Error('RUNTIME_FAULTS_PRODUCT_SOURCE_CHANGED');
  report.status = report.cases.every(record => record.logs.length && !record.gaps.length) ? 'passed-development-run' : 'incomplete';
  process.exitCode = report.status === 'passed-development-run' ? 0 : 2;
} catch (error) {
  report.status = 'failed'; report.error = error.code ?? error.message; process.exitCode = 1;
} finally { report.finishedAt = new Date().toISOString(); save(); }
