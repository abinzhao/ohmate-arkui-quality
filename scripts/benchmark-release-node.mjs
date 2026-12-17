// 只在系统临时目录生成输入和缓存；从指定源码打包，串行复跑基线与候选。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { PerformanceObserver } from 'node:perf_hooks';
import { createHook } from 'node:async_hooks';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { hash, releaseConditions, subjectIdentity } from './release-performance.mjs';
import { productIdentity } from './acceptance-status.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const digest = value => hash(JSON.stringify(value));
const relative = file => file.split(path.sep).join('/');
const sizes = { snapshot: 2 ** 21, discovery: 2 ** 20, agent: 2 ** 19 };
const component = (id, label = 'fixture') =>
  `@ComponentV2\nstruct Perf${id} { build() { Text('${label}') } }\n`;
const fill = size => component('Large') + '// ' + 'a'.repeat(size - Buffer.byteLength(component('Large')) - 3);
const sourceText = (i, label = 'fixture') => i % 10 === 9 ? component(i, label) :
  `export const perf${i}: string = '${label}';\n`;
const full = Array.from({ length: 5000 }, (_, i) => [`entry/src/main/ets/Perf${i}.ets`, sourceText(i)]);
const single = full.slice(0, 1);
const boundary = Object.entries(sizes).flatMap(([name, bytes]) => [0, 1].map(i =>
  [`bounds/${name}-${i}/Fixture.ets`, fill(bytes + i)]));
const markers = {
  'build-profile.json5': { app: { buildModeSet: [{name: 'debug'}], products: [{name: 'default', targetSdkVersion: '6.0.0(20)', compatibleSdkVersion: '6.0.0(20)'}] },
    modules: [{name: 'entry', srcPath: './entry', targets: [{name: 'default', applyToProducts: ['default']}]}] },
  'oh-package.json5': {name: 'rel01-fixture', version: '1.0.0'},
  'AppScope/app.json5': {app: {bundleName: 'io.quallens.performance'}},
  'entry/src/main/module.json5': {module: {name: 'entry', type: 'entry'}},
  'entry/oh-package.json5': {name: 'entry', version: '1.0.0'}
};
const inputs = [...Object.entries(markers).map(([name, value]) => [name, JSON.stringify(value)]),
  ['hvigorfile.ts', 'export default {}'], ...single, ...boundary];

async function sample(bundle, sdk, stage, output, sourceSha256, subjectSha256, sourceProductSha256, mode) {
  const diagnostic = mode === 'agent-diagnostics';
  const { scan, discoverFiles, SourceReader, contentHash, runAgent, modelSnapshot, KnowledgeIndex, quallensQuality } =
    await import(pathToFileURL(bundle));
  const projectRoot = await fs.realpath(stage);
  for (const [name, value] of inputs) {
    const target = path.join(projectRoot, name);
    await fs.mkdir(path.dirname(target), {recursive: true});
    await fs.writeFile(target, value);
  }
  const ets = path.join(sdk, 'default/openharmony/ets');
  const metadata = await fs.readFile(path.join(ets, 'oh-uni-package.json'));
  const conditions = {
    sdkSha256: hash(metadata),
    machineSha256: digest([os.platform(), os.arch(), os.release(), os.cpus()[0].model, os.cpus().length, os.totalmem(), 'en']),
    validationSha256: hash(await fs.readFile(import.meta.filename))
  };
  const bundleSha256 = hash(await fs.readFile(bundle));
  const samples = {};
  const gc = [];
  const gcObserver = diagnostic ? new PerformanceObserver(list => {
    for (const entry of list.getEntries()) gc.push({ atMs: entry.startTime, durationMs: entry.duration, kind: entry.detail.kind });
  }) : undefined;
  gcObserver?.observe({ entryTypes: ['gc'] });
  const snapshot = ([file, text]) => ({file, text, revision: 'rel01', contentHash: contentHash(text)});
  const files = full.map(snapshot);
  const result = r => digest([r.status, r.scope, r.missing, r.errors, r.findings.map(f => [f.ruleId, f.file, f.range])]);
  const measure = async (kind, fixture, fn, runs = 30) => {
    let resultSha256;
    const rows = [];
    const warmup = diagnostic ? 3 : 1;
    for (let i = 1 - warmup; i <= runs; i++) {
      const {identity, ...row} = await fn(i);
      if (i <= 0) resultSha256 = digest(identity);
      else {
        // 增量轮次使用相同变更形状，结果身份仍须保持一致。
        assert.equal(digest(identity), resultSha256, kind + '：输出发生漂移');
        rows.push({round: i, ...row});
      }
    }
    samples[kind] = {schemaVersion: 'quallens.release-performance-run/1', metric: kind,
      subjectSha256: subjectSha256 || digest([sourceSha256, bundleSha256]), resultSha256,
      conditions: {...conditions, fixtureSha256: digest(fixture)}, warmup, samples: rows};
    await fs.writeFile(output, JSON.stringify({schemaVersion: diagnostic ? 'quallens.agent-phase-diagnostic/1' : 'quallens.release-node-collection/1',
      ...(diagnostic ? {scoreable: false, loadAverage: os.loadavg(), gc} : {}),
      sourceSha256, bundleSha256, subjectSha256, sourceProductSha256, reports: samples}, null, 2) + '\n');
    console.log(kind, rows.length);
  };
  const scanRow = async (selected, cacheDirectory, scanScope = 'current-file') => {
    const start = performance.now();
    const run = await scan({projectRoot, files: selected, qualityFiles: [], scanScope, targetApi: 26, cacheDirectory});
    const ms = performance.now() - start;
    const incremental = run.data.incremental ?? {};
    // 工程报告还登记参与质量检查的 JSON5 与构建脚本，源码覆盖只核对本夹具的 ETS。
    const sourceScope = run.scope.filter(file => file.endsWith('.ets'));
    const scopeCount = selected.length === sourceScope.length &&
      selected.every((file, index) => file.file === sourceScope[index]) ? selected.length : 0;
    const findingLimitReached = run.findings.length >= 2000;
    return {identity: result(run), ms, status: run.status, scopeCount, missingCount: run.missing.length,
      findingCount: run.findings.length, firstRule: run.findings[0]?.ruleId ?? null,
      errorCount: run.errors.length, findingLimitReached, cacheEnabled: Boolean(cacheDirectory),
      hits: incremental.hits ?? null, misses: incremental.misses ?? null, bytes: Buffer.byteLength(selected[0].text)};
  };
  if (!diagnostic) {
  await measure('singleCold', single, () => scanRow(files.slice(0, 1)));
  const oneCache = path.join(projectRoot, 'one-cache');
  await scanRow(files.slice(0, 1), oneCache);
  await measure('singleWarm', single, () => scanRow(files.slice(0, 1), oneCache));
  const manyCache = path.join(projectRoot, 'many-cache');
  await scanRow(files, manyCache, 'project');
  const changed = ['increment-a', 'increment-b'].map(label =>
    [snapshot([full[0][0], sourceText(0, label)]), ...files.slice(1)]);
  await measure('incremental', [full, 'increment-a', 'increment-b'], i => scanRow(changed[i % 2], manyCache, 'project'));
  await measure('fullCoverage', full, () => scanRow(files, undefined, 'project'));
  const large = boundary.find(([name]) => name === 'bounds/snapshot-0/Fixture.ets');
  await measure('snapshot', large, () => scanRow([snapshot(large)]));
  await measure('sourceLimits', boundary, async () => {
    const {files: found, missing} = await discoverFiles(projectRoot, {roots: ['bounds/discovery-0', 'bounds/discovery-1']});
    const source = new SourceReader(projectRoot, []);
    const allowed = await source.read('bounds/agent-0/Fixture.ets');
    const agentError = await source.read('bounds/agent-1/Fixture.ets').then(() => null, error => error.message);
    const row = {discoveryAtBytes: found.length === 1 && Buffer.byteLength(found[0].text),
      discoveryOverBytes: (await fs.stat(path.join(projectRoot, 'bounds/discovery-1/Fixture.ets'))).size,
      discoveryGap: missing.length === 1 && missing[0].includes('bounds/discovery-1/Fixture.ets') && missing[0].includes('1 MiB'),
      agentAtBytes: Buffer.byteLength(allowed.text), agentOverBytes: (await fs.stat(path.join(projectRoot, 'bounds/agent-1/Fixture.ets'))).size,
      agentError};
    return {...row, identity: row};
  }, 1);
  }
  const knowledge = new KnowledgeIndex({schemaVersion: '1.0', sources: []});
  const prompt = '读取工程声明';
  const answer = '已读取本地声明。';
  let activeTrace;
  const restore = [];
  let ioHook;
  if (diagnostic) {
    const {ToolRegistry, EvidenceLedger} = await import(pathToFileURL(bundle));
    // S2：只记录提交、回调和校验边界，不缩短真实 I/O 或终态重读窗口。
    const pendingIo = new Map();
    ioHook = createHook({
      init(id, type, triggerId) {
        if (activeTrace && type === 'FSREQPROMISE') {
          pendingIo.set(id, activeTrace);
          activeTrace.push({stage: 'io-submit', id, triggerId, atMs: performance.now()});
        }
      },
      before(id) { pendingIo.get(id)?.push({stage: 'io-callback', id, atMs: performance.now()}); },
      after(id) { pendingIo.get(id)?.push({stage: 'io-callback-end', id, atMs: performance.now()}); },
      destroy(id) { pendingIo.delete(id); }
    }).enable();
    const wrapSync = (object, method, name, retain = false) => {
      const original = object[method];
      object[method] = function(...args) {
        const trace = activeTrace;
        if (trace) trace.push({stage: name + '-start', atMs: performance.now()});
        try { return original.apply(this, args); }
        finally { if (trace) trace.push({stage: name + '-end', atMs: performance.now()}); }
      };
      if (retain) restore.push(() => { object[method] = original; });
    };
    const wrap = (object, method, name, retain = true) => {
      const original = object[method];
      if (typeof original !== 'function') return;
      object[method] = async function(...args) {
        const trace = activeTrace;
        const at = performance.now();
        if (trace) trace.push({stage: name + '-start', atMs: at});
        try {
          if (object === ToolRegistry.prototype && method === 'execute') {
            const tool = this.tools.get(args[1]);
            if (tool) {
              wrapSync(tool.validate, 'input', 'validate-input');
              wrapSync(tool.validate, 'output', 'validate-output');
            }
          }
          const value = await original.apply(this, args);
          if (object === fs && method === 'open')
            for (const method of ['stat', 'read', 'close']) wrap(value, method, 'handle.' + method, false);
          return value;
        }
        finally { if (trace) trace.push({stage: name + '-end', atMs: performance.now()}); }
      };
      if (retain) restore.push(() => { object[method] = original; });
    };
    for (const method of ['lstat', 'realpath', 'stat', 'readFile', 'open']) wrap(fs, method, 'fs.' + method);
    wrap(SourceReader.prototype, 'read', 'source-read');
    wrap(SourceReader.prototype, 'guarded', 'source-fence');
    wrap(SourceReader.prototype, 'diskText', 'disk-text');
    wrap(SourceReader.prototype, 'verify', 'source-verify');
    // 注册阶段的编译分配会在后续异步读取期间触发自然 GC，须与工具窗口共同复算。
    wrapSync(ToolRegistry.prototype, 'register', 'tool-register', true);
    wrap(ToolRegistry.prototype, 'execute', 'tool-execute');
    wrap(EvidenceLedger.prototype, 'record', 'ledger');
  }
  try {
  await measure('agent', [prompt, answer, inputs[1]], async () => {
    let calls = 0, modelNs = 0, startTool, dispatchMs;
    const events = [];
    const start = performance.now();
    const cpu = diagnostic ? process.cpuUsage() : undefined;
    const eventLoop = diagnostic ? performance.eventLoopUtilization() : undefined;
    if (diagnostic) activeTrace = events;
    const run = await runAgent({projectRoot, prompt}, {knowledge,
      modelSnapshot: modelSnapshot({type: 'local', endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture'}, 0),
      ...(diagnostic ? {onPhase: phase => events.push({stage: 'phase-' + phase, atMs: performance.now()})} : {}),
      model: {async complete(messages) {
        const at = performance.now();
        const citation = /工具观察 ([^\s]+) /.exec(messages.at(-1).content)?.[1];
        const value = calls++ === 0
          ? {type: 'tool', text: '读取', tool: 'source.read', arguments: {path: 'oh-package.json5'}, citations: []}
          : {type: 'final', text: answer, tool: '', arguments: {}, citations: citation ? [citation] : []};
        modelNs += performance.now() - at;
        return value;
      }},
      onEvent: event => {
        if (event.phase === 'tool-start') {
          startTool = performance.now();
          if (diagnostic) events.push({stage: 'tool-start', atMs: startTool});
        }
        if (event.phase === 'tool-result') {
          dispatchMs = performance.now() - startTool;
          if (diagnostic) events.push({stage: 'tool-result', atMs: startTool + dispatchMs});
        }
      }});
    const localMs = performance.now() - start - modelNs;
    if (diagnostic) activeTrace = undefined;
    const steps = run.data.steps ?? [];
    const resultMatched = run.status === 'completed' && calls === 2 && steps[0]?.status === 'completed' &&
      steps[0]?.observation.includes('rel01-fixture');
    return {identity: [run.status, steps.map(s => s.status), resultMatched], localMs, dispatchMs,
      taskStatus: run.status, toolStatus: steps[0]?.status, toolCalls: steps.length, resultMatched, offline: true,
      ...(diagnostic ? {events, cpu: process.cpuUsage(cpu), eventLoop: performance.eventLoopUtilization(eventLoop)} : {})};
  });
  } finally { activeTrace = undefined; ioHook?.disable(); gcObserver?.disconnect(); for (const undo of restore.reverse()) undo(); }
  if (diagnostic) return;
  // 用解析器计数，不以“命中”日志或 runId 单独推断没有解析。
  const actual = path.join(ets, 'build-tools/ets-loader/node_modules/typescript');
  const counter = path.join(projectRoot, 'parser/node_modules/count-parser');
  await fs.mkdir(counter, {recursive: true});
  await fs.writeFile(path.join(counter, 'package.json'), '{"version":"1.0.0","main":"index.cjs"}');
  await fs.writeFile(path.join(counter, 'index.cjs'), `const real=require(${JSON.stringify(actual)});
let calls=0; module.exports={...real,count:()=>calls,createSourceFile(...args){calls++;return real.createSourceFile(...args)}};`);
  const parser = (await import(pathToFileURL(path.join(counter, 'index.cjs')))).default;
  process.env.QUALLENS_ARKTS_PARSER = counter;
  const tasks = [];
  quallensQuality({required: false}).apply({getNodeDir: () => ({filePath: projectRoot}),
    registerTask: task => tasks.push(task)});
  const run = tasks.find(t => t.name === 'quallensScan').run;
  const report = async () => JSON.parse(await fs.readFile(path.join(projectRoot, '.quallens/reports/scan.json'), 'utf8'));
  const before = parser.count();
  await run();
  assert.ok(parser.count() > before, '冷路径解析器计数器未生效');
  const previous = await report();
  const inputReady = channel('quallens.hvigor.scan-input-verified');
  let ready;
  const onInputReady = () => { ready = performance.now(); };
  inputReady.subscribe(onInputReady);
  try { await measure('hvigor', inputs.slice(0, 7), async () => {
    const count = parser.count();
    const started = performance.now();
    ready = undefined;
    await run();
    const finished = performance.now();
    const current = await report();
    return {identity: result(current), ms: ready === undefined ? null : finished - ready, taskMs: finished - started,
      inputCollectionMs: ready === undefined ? null : ready - started,
      parserCalls: parser.count() - count, reportReused: current.runId === previous.runId};
  }); } finally { inputReady.unsubscribe(onInputReady); }
}

async function main() {
  if (process.argv[2] === '--sample') return sample(...process.argv.slice(3));
  const prepare = process.argv[2] === '--prepare';
  const diagnostic = process.argv[2] === '--agent-diagnostics';
  const [sourceInput, sdkInput, outputInput, manifestInput, side, ...extra] = process.argv.slice(prepare || diagnostic ? 3 : 2);
  if (diagnostic && manifestInput) throw Error('NODE_DIAGNOSTICS_NOT_COMPARABLE');
  if (!sourceInput || !sdkInput || !outputInput || Boolean(manifestInput) !== ['baseline', 'candidate'].includes(side))
    throw Error('用法：node scripts/benchmark-release-node.mjs <源码目录> <SDK目录> <临时报告> [<发行清单> baseline|candidate]');
  if (extra.length || prepare && manifestInput) throw Error('NODE_PREPARE_ARGUMENTS');
  const [source, sdk, output] = [sourceInput, sdkInput, outputInput].map(v => path.resolve(v));
  const tmp = await fs.realpath(os.tmpdir());
  if (!(await fs.realpath(path.dirname(output))).startsWith(tmp + path.sep) && await fs.realpath(path.dirname(output)) !== tmp)
    throw Error('报告先写系统临时目录');
  const stage = await fs.mkdtemp(path.join(tmp, 'quallens-rel01-node-'));
  const project = path.join(stage, 'fixture');
  await fs.mkdir(project);
  const bundle = path.join(stage, 'collect.mjs');
  try {
    const alias = {};
    for (const name of ['contracts', 'core', 'agent-runtime', 'toolchain'])
      alias[`@quallens/${name}`] = path.join(source, 'packages', name, 'src/index.ts');
    const entry = (pkg, file) => JSON.stringify(path.join(source, 'packages', pkg, 'src', file + '.ts'));
    const built = await build({ absWorkingDir: source, bundle: true, metafile: true, platform: 'node',
      format: 'esm', target: 'node22', outfile: bundle, alias,
      nodePaths: [path.join(repo, 'node_modules'), ...['core', 'toolchain', 'agent-runtime', 'hvigor-plugin', 'contracts']
        .map(name => path.join(repo, 'packages', name, 'node_modules'))],
      banner: {js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);'},
      stdin: {resolveDir: source, contents: `
        export {scan} from ${entry('core', 'scan')};
        export {discoverFiles} from ${entry('core', 'context')};
        export {KnowledgeIndex} from ${entry('core', 'index')};
        export {SourceReader, runAgent, modelSnapshot} from ${entry('agent-runtime', 'index')};
        export {ToolRegistry} from ${entry('agent-runtime', 'tools/registry')};
        export {EvidenceLedger} from ${entry('agent-runtime', 'context/evidence')};
        export {contentHash} from ${entry('contracts', 'index')};
        export {quallensQuality} from ${entry('hvigor-plugin', 'index')};
      `} });
    const list = Object.keys(built.metafile.inputs).filter(file => file !== '<stdin>').sort();
    const sourceSha256 = digest(await Promise.all(list.map(async file => [relative(file), hash(await fs.readFile(path.resolve(source, file)))])));
    let subjectSha256, sourceProductSha256;
    if (prepare) {
      const checkout = spawnSync('git', ['rev-parse', '--show-toplevel'], {cwd: source, encoding: 'utf8'});
      assert.equal(checkout.status, 0, '准备时必须使用完整 Git 源码');
      assert.equal(await fs.realpath(checkout.stdout.trim()), await fs.realpath(source), '准备时必须使用完整 Git 根');
      sourceProductSha256 = productIdentity(source).sha256;
      await fs.copyFile(bundle, output + '.bundle.mjs', ((await import('node:fs')).constants.COPYFILE_EXCL));
      await fs.writeFile(output, JSON.stringify({schemaVersion: 'quallens.release-node-preparation/1',
        sourceSha256, sourceProductSha256, bundleSha256: hash(await fs.readFile(bundle))}, null, 2) + '\n', {flag: 'wx'});
      return;
    }
    if (manifestInput) {
      const release = JSON.parse(await fs.readFile(manifestInput, 'utf8')), subject = release[side];
      subjectSha256 = subjectIdentity(subject);
      const checkout = spawnSync('git', ['rev-parse', '--show-toplevel'], {cwd: source, encoding: 'utf8'});
      assert.equal(await fs.realpath(checkout.stdout.trim()), await fs.realpath(source), '绑定时必须使用完整冻结 Git 源码');
      sourceProductSha256 = productIdentity(source).sha256;
      assert.equal(sourceProductSha256, subject.sourceSha256, '源码与发行清单不一致');
      assert.equal(hash(await fs.readFile(bundle)), subject.artifacts.nodeBenchmark.sha256, '采集包与发行清单不一致');
      assert.deepEqual(releaseConditions(sdk), {machineSha256: release.machineSha256, sdkSha256: release.sdkSha256});
    }
    await fs.writeFile(output, '', {flag: 'wx'});
    await fs.copyFile(bundle, output + '.bundle.mjs', ((await import('node:fs')).constants.COPYFILE_EXCL));
    const run = spawnSync(process.execPath, [import.meta.filename, '--sample', bundle, sdk, project, output, sourceSha256,
      subjectSha256 ?? '', sourceProductSha256 ?? '', ...(diagnostic ? ['agent-diagnostics'] : [])],
      {cwd: repo, stdio: 'inherit', timeout: 300_000,
        env: {PATH: '/usr/bin:/bin', DEVECO_SDK_HOME: sdk, LANG: 'en_US.UTF-8', QUALLENS_MEMORY_EXTRACTION: 'off',
          DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all'}});
    if (run.error) throw run.error;
    if (manifestInput) assert.equal(productIdentity(source).sha256, sourceProductSha256, '采样期间发行源码发生变化');
    process.exitCode = run.status ?? 1;
  } finally { await fs.rm(stage, {recursive: true, force: true}); }
}
await main();
