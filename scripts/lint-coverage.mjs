import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const count = n => Number.isSafeInteger(n) && n >= 0;
const relativeFile = (root, file) => typeof file === 'string' && file ?
  path.relative(root, path.resolve(root, file)).split(path.sep).join('/') : '';

function engineExecution(root, wanted, observation) {
  const trace = { pid: null, files: [], failures: [], logHash: null, exitHash: null, invalid: false };
  const log = observation?.log;
  const exits = observation?.exits;
  if (typeof log !== 'string') return trace;
  trace.logHash = sha256(log);
  const attempted = new Set();
  let pid = '', finished = false;
  for (const line of log.split(/\r?\n/)) {
    const value = /^\[[^\]]+\] \[INFO\] \[(\d+)\] - (.+)$/.exec(line.trimEnd());
    if (!value) continue;
    const [, issuer, event] = value;
    if (event === 'hpauditor scanning start') {
      if (pid) trace.invalid = true;
      pid = issuer;
    } else if (event.startsWith('Executing on: ')) {
      const name = event.slice('Executing on: '.length);
      const file = relativeFile(root, name);
      if (!pid || finished || issuer !== pid || !path.isAbsolute(name) || !wanted.has(file) || attempted.has(file)) {
        trace.invalid = true;
      }
      attempted.add(file);
    } else if (event.startsWith('hpauditor completed, exitCode:')) {
      if (!pid || finished || issuer !== pid || event !== 'hpauditor completed, exitCode:0') trace.invalid = true;
      finished = true;
    }
  }
  if (!finished || typeof exits !== 'string' || !exits.trim()) return trace;
  trace.exitHash = sha256(exits);
  const completed = new Set();
  const files = [], failures = [];
  try {
    for (const line of exits.trimEnd().split(/\r?\n/)) {
      const exit = JSON.parse(line);
      const file = relativeFile(root, exit?.file);
      const normal = count(exit.code) && exit.signal === null;
      const signalled = exit.code === null && typeof exit.signal === 'string' && /^SIG[A-Z0-9]+$/.test(exit.signal);
      if (!attempted.has(file) || completed.has(file) || typeof exit.file !== 'string' || !path.isAbsolute(exit.file) ||
        !Number.isSafeInteger(exit.pid) || String(exit.pid) !== pid || !(normal || signalled)) {
        trace.invalid = true;
        continue;
      }
      completed.add(file);
      if (exit.code === 0) files.push(file);
      else {
        const errors = (Array.isArray(exit.errors) ? exit.errors.slice(0, 8) : []).flatMap(e =>
          typeof e?.code === 'string' && /^TXL\d{4}E$/.test(e.code) ? [{ code: e.code,
            ...(count(e.limitCycles) ? { limitCycles: e.limitCycles } : {}), ...(count(e.line) ? { line: e.line } : {}) }] : []);
        failures.push({ file, code: exit.code, signal: exit.signal, errors });
      }
    }
  } catch { trace.invalid = true; }
  if (!trace.invalid) Object.assign(trace, { pid: Number(pid), files: files.sort(), failures });
  return trace;
}

export function lintCoverage(root, inputs, report, expected = [], observation) {
  const wanted = new Set(inputs.map(([file]) => file));
  const summary = report?.summary;
  const gaps = [];
  const diagnostics = [];
  const counts = { Error: 0, Warning: 0, Suggestion: 0 };
  let invalid = !Array.isArray(report?.issues) || !count(summary?.filesChecked) ||
    summary.filesChecked > wanted.size || summary.issues !== report.issues.length;
  for (const raw of Array.isArray(report?.issues) ? report.issues : []) {
    const file = relativeFile(root, raw?.file);
    const { line, column, rule, severity } = raw ?? {};
    if (!wanted.has(file) || !count(line) || line < 1 || !count(column) || column < 1 ||
      typeof rule !== 'string' || !rule || !Object.hasOwn(counts, severity)) {
      invalid = true;
      continue;
    }
    counts[severity]++;
    diagnostics.push({ file, line, column, rule, severity });
  }
  if (counts.Error !== summary?.errors || counts.Warning !== summary?.warnings ||
    counts.Suggestion !== summary?.suggestions) invalid = true;
  const diagnosticFiles = new Set(diagnostics.map(issue => issue.file));
  if (diagnosticFiles.size > (summary?.filesChecked ?? 0)) invalid = true;
  const execution = engineExecution(root, wanted, observation);
  // Official coverage requires the matching native close, even if another engine diagnosed the file.
  const observed = observation === undefined ? diagnosticFiles : new Set(execution.files);
  if (invalid) gaps.push('LINT_REPORT_INVALID');
  if (execution.invalid) gaps.push('LINT_EXECUTION_INVALID');
  if (execution.failures.length) gaps.push('LINT_NATIVE_FILE_FAILED');
  const invalidControls = expected.filter(control => !control.line || !control.column);
  const missingControls = expected.filter(control => control.positive && !diagnostics.some(issue =>
    issue.file === control.file && issue.line === control.line && issue.column === control.column &&
    issue.rule === control.rule && issue.severity === 'Warning'));
  const unexpectedControls = expected.filter(control => !control.positive && diagnostics.some(issue =>
    issue.file === control.file && issue.rule === control.rule && issue.line >= control.line && issue.line <= control.endLine));
  if (invalidControls.length) gaps.push('LINT_CONTROL_ANCHOR_INVALID');
  if (missingControls.length) gaps.push('LINT_POSITIVE_CONTROL_MISSING');
  if (unexpectedControls.length) gaps.push('LINT_NEGATIVE_CONTROL_HIT');
  if (counts.Error) gaps.push('LINT_ERRORS');
  if (!inputs.length || observed.size < wanted.size) gaps.push('LINT_COVERAGE_UNCONFIRMED');
  return {
    status: invalid || execution.invalid || execution.failures.length || counts.Error ||
      invalidControls.length || missingControls.length || unexpectedControls.length ? 'failed' :
      gaps.length ? 'incomplete' : 'passed',
    inputHash: sha256(JSON.stringify(inputs)), inputCount: wanted.size,
    reportedFiles: count(summary?.filesChecked) ? summary.filesChecked : null,
    observedFiles: observed.size, executionPid: execution.pid, executionFiles: execution.files,
    executionFailures: execution.failures, engineLogHash: execution.logHash,
    engineExitHash: execution.exitHash, diagnostics, controls: expected, invalidControls, missingControls, unexpectedControls, gaps
  };
}

const harScope = 'debugkit/src/main/ets';
const harEntry = 'debugkit/Index.ets';
const demoScope = 'entry/src/main/ets';
const fixtureRule = '@performance/avoid-overusing-custom-component-check';
const fixtureComponents = new Map([
  [demoScope + '/components/LabExamples.ets', [
    ['OfficialLintLeaf', true], ['NestedLabLayout', true], ['StableLabRows', false], ['FanoutLabSummary', false]
  ]],
  [demoScope + '/components/ResourceLabExamples.ets', [['ImageDecodeLab', true]]],
  [demoScope + '/pages/ReviewQualityFixture.ets', [['ReviewQualityFixture', true]]]
]);
// These curated top-level struct declarations are the SDK diagnostic anchors. Never infer them from its report.
export function componentControls(file, source) {
  const lines = source.split(/\r?\n/);
  const declarations = lines.map(line => /^((?:export\s+)?struct\s+)(\w+)\s*\{\s*$/.exec(line));
  return (fixtureComponents.get(file) ?? []).map(([component, positive]) => {
    const index = declarations.findIndex(match => match?.[2] === component);
    const end = index < 0 ? -1 : lines.findIndex((line, n) => n > index && /^}\s*$/.test(line));
    const unique = end > index && !declarations.slice(index + 1).some(match => match?.[2] === component);
    return { file, rule: fixtureRule, component, positive, line: unique ? index + 1 : null,
      column: unique ? declarations[index][1].length + 1 : null, endLine: unique ? end + 1 : null };
  });
}
const groupOf = name => name === harEntry || name.startsWith(harScope + '/') ? 'productionHar' :
  fixtureComponents.has(name) || /(?:LabExamples|FaultLab|QualityFixture)\.ets$/.test(name) ? 'fixtures' : 'demoAndPublicExamples';

const belongsTo = (name, target) => name === target || name.startsWith(target + '/');
function inputsIn(project, scopes) {
  const files = [];
  function walk(relative) {
    for (const item of fs.readdirSync(path.join(project, relative), { withFileTypes: true })) {
      const name = relative + '/' + item.name;
      if (item.isSymbolicLink()) throw Error('LINT_INPUT_SYMLINK');
      if (item.isDirectory()) walk(name);
      if (item.isFile() && name.endsWith('.ets')) files.push(name);
    }
  }
  for (const target of scopes) {
    const stat = fs.lstatSync(path.join(project, target));
    if (stat.isSymbolicLink()) throw Error('LINT_INPUT_SYMLINK');
    if (stat.isDirectory()) walk(target);
    else if (stat.isFile() && target.endsWith('.ets')) files.push(target);
    else throw Error('LINT_INPUT_TYPE');
  }
  return files.sort().map(file => {
    const bytes = fs.readFileSync(path.join(project, file));
    // 此格式会被当前引擎转换，拒绝在原工作树上运行写回。
    if (bytes.includes(13) && !bytes.includes(10)) throw Error('LINT_CR_ONLY_INPUT: ' + file);
    return [file, sha256(bytes)];
  });
}

export function runOfficialLintCoverage(project, sdkHome, output, cli = process.env.QUALLENS_DEVECO_CLI ?? 'devecocli',
  keepTraces = false) {
  const ets = path.resolve(sdkHome, 'default/openharmony/ets');
  const metadata = fs.readFileSync(path.join(ets, 'oh-uni-package.json'));
  const component = fs.readFileSync(path.join(ets, 'component/common.d.ts'));
  const sdk = { apiVersion: String(JSON.parse(metadata).apiVersion),
    metadataHash: sha256(metadata), declarationHash: sha256(component) };
  const env = { ...process.env, DEVECO_SDK_HOME: sdkHome, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' };
  delete env.NODE_OPTIONS;
  const run = (args, options = env) => spawnSync(cli, args, { cwd: project, env: options, encoding: 'utf8',
    timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  const version = run(['--version']);
  if (version.status !== 0 || !/^\d+\.\d+\.\d+(?:[-.+][\w.-]+)?$/.test(version.stdout.trim()))
    throw Error('LINT_CLI_VERSION_REQUIRED');
  const product = 'default';
  const configuration = ['build-profile.json5', 'code-linter.json5'].map(file =>
    [file, sha256(fs.readFileSync(path.join(project, file)))]);
  const scope = [harScope, harEntry, demoScope];
  const inputs = inputsIn(project, scope);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-lint-'));
  const agent = path.join(process.env.DEVECO_HOME ?? path.dirname(path.resolve(sdkHome)), 'plugins/codelinter/performanceAgent');
  const binary = path.join(agent, process.platform === 'win32' ? 'hpaudit.exe' : 'hpaudit');
  const launcher = path.join(agent, 'index.js');
  const observer = fileURLToPath(new URL('./lint-native-observer.cjs', import.meta.url));
  const hashFile = file => fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null;
  const engine = { binaryHash: hashFile(binary), launcherHash: hashFile(launcher),
    observerHash: hashFile(observer) };
  const readTrace = file => {
    if (!fs.existsSync(file) || fs.statSync(file).size > 8 * 1024 * 1024) return undefined;
    return fs.readFileSync(file);
  };
  const runs = [];
  const traceRoot = output + '.traces';
  try {
    if (keepTraces) {
      if (fs.existsSync(output)) throw Error('LINT_RECEIPT_EXISTS');
      fs.mkdirSync(traceRoot, { mode: 0o700 });
    }
    for (const target of scope) {
      const home = fs.mkdtempSync(path.join(folder, 'run-'));
      const file = path.join(home, 'report.json');
      const trace = path.join(home, 'native-exit.jsonl');
      const child = run(['check', 'lint', target, '--product', product, '--config-path', 'code-linter.json5',
        '--format', 'json', '--output-path', file], { ...env, HOME: home, USERPROFILE: home,
        NODE_OPTIONS: '--require ' + JSON.stringify(observer),
        QUALLENS_LINT_AGENT: launcher, QUALLENS_LINT_BINARY: binary, QUALLENS_LINT_EXIT_TRACE: trace });
      let report, raw, reportHash = null;
      try {
        raw = fs.readFileSync(file);
        reportHash = sha256(raw);
        report = JSON.parse(raw);
      } catch { /* 回执必须报告工具或 JSON 缺失。 */ }
      const expected = target === demoScope ? [...fixtureComponents.keys()].flatMap(name =>
        componentControls(name, fs.readFileSync(path.join(project, name), 'utf8'))) : [];
      const log = readTrace(path.join(home, '.codelinter', 'hpauditor.log')), exits = readTrace(trace);
      const observation = { log: log?.toString('utf8'), exits: exits?.toString('utf8') };
      const round = String(runs.length + 1);
      if (keepTraces) {
        const dir = path.join(traceRoot, round);
        fs.mkdirSync(dir, { mode: 0o700 });
        for (const [name, bytes] of [['report.json', raw], ['hpauditor.log', log], ['native-exit.jsonl', exits]])
          if (bytes) fs.writeFileSync(path.join(dir, name), bytes, { flag: 'wx', mode: 0o600 });
      }
      const inspected = lintCoverage(project, inputs.filter(([name]) => belongsTo(name, target)), report, expected, observation);
      runs.push({ scope: target, exitCode: child.status, reportHash, ...inspected,
        ...(keepTraces ? { localTraceDir: path.basename(traceRoot) + '/' + round } : {}),
        ...(child.error || child.status !== 0 ? { status: 'failed', gaps: [...inspected.gaps, 'LINT_COMMAND_FAILED'] } : {}) });
    }
    if (JSON.stringify(inputsIn(project, scope)) !== JSON.stringify(inputs) ||
      configuration.some(([file, hash]) => sha256(fs.readFileSync(path.join(project, file))) !== hash))
      throw Error('LINT_INPUT_CHANGED');
    if (engine.binaryHash !== hashFile(binary) || engine.launcherHash !== hashFile(launcher) ||
      engine.observerHash !== hashFile(observer)) throw Error('LINT_ENGINE_CHANGED');
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  const groups = Object.fromEntries(['productionHar', 'demoAndPublicExamples', 'fixtures'].map(id => {
    const members = inputs.filter(([name]) => groupOf(name) === id);
    const observed = new Set(runs.flatMap(runResult => runResult.executionFiles).filter(file => groupOf(file) === id));
    return [id, { files: members, observedFiles: observed.size, inputHash: sha256(JSON.stringify(members)) }];
  }));
  const status = runs.some(r => r.status === 'failed') ? 'failed' : runs.every(r => r.status === 'passed') ? 'passed' : 'incomplete';
  const receipt = { schemaVersion: 'quallens.official-lint/2', status, product, configuration,
    sdk, engine, cliVersion: version.stdout.trim(), groups, runs };
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return receipt;
}

if (process.argv[1] && path.basename(process.argv[1]) === 'lint-coverage.mjs' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keepTraces = process.argv.length === 4 && process.argv[3] === '--keep-traces';
  if (!process.env.DEVECO_SDK_HOME || (process.argv.length !== 3 && !keepTraces))
    throw Error('用法：DEVECO_SDK_HOME=<SDK 根> pnpm lint:coverage <新回执文件> [--keep-traces]');
  const project = path.resolve(import.meta.dirname, '../packages/QualLensDebugKit');
  const output = path.resolve(process.argv[2]);
  const receipt = runOfficialLintCoverage(project, process.env.DEVECO_SDK_HOME, output, undefined, keepTraces);
  console.log(`官方 Lint：${receipt.status}；回执：${output}`);
  process.exitCode = receipt.status === 'passed' ? 0 : receipt.status === 'incomplete' ? 2 : 1;
}
