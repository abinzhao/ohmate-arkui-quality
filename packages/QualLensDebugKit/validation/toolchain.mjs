import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProcessRunner, ToolchainResolver, commandEnvironment, parseDeviceList, selectDevice,
  prepareBuild, executeBuild } from '../../toolchain/src/index.ts';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DevecoMcpClient } from '../../toolchain/src/commands/mcp.ts';
import { matchesCommandUsage, helpFailureReason } from '../../toolchain/src/discovery/usage.ts';
import { resolveSymbolFile } from '../../core/src/symbols/index.ts';
import { prepareSymbolTool } from '../../agent-runtime/src/tools/symbols.ts';
import * as toolchain from '../../toolchain/src/index.ts';
import { prepareDeviceTool } from '../../agent-runtime/src/tools/devices.ts';
import { prepareCrashInspectTool } from '../../agent-runtime/src/tools/crash.ts';

const signal = () => new AbortController().signal;
const projectRoot = path.resolve('packages/QualLensDebugKit');

test('符号 URI 在盘符和 UNC 路径只解码一次，截断的工程目标不能跳转', async t => {
  for (const root of ['C:\\中文 工程','\\\\server\\share\\中文 工程']) {
    const name = '引用#%20.ets';
    const uri = pathToFileURL(path.win32.join(root,name), {windows:true});
    assert.deepEqual(resolveSymbolFile(uri.href,root), {file:name,inProject:true});
  }
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'符号 #%')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file='来源#%.ets', valid=pathToFileURL(path.join(root,file)).href;
  await fs.writeFile(path.join(root,file),'export const 来源: number = 1;\n');
  const range={start:{line:0,character:13},end:{line:0,character:15}};
  const cli={call:async()=>({status:'completed',tool:'references',value:[{uri:valid,range},
    {uri:pathToFileURL(path.join(root,'来源')).href,range}],durationMs:1})};
  const tool=await prepareSymbolTool('symbol.references',root,cli,{identity:'test',tools:{}},0,async()=>{},signal());
  const reply=await tool.handler({file,line:0,character:13},signal());
  assert.equal(reply.status,'incomplete');
  assert.deepEqual(reply.data.locations.map(row=>row.file),[file]);
  assert.ok(reply.missing.some(reason=>reason.includes('来源')));
});

test('命令探针只接受完整命令路径及精确别名', () => {
  for (const name of ['design2arkts','d2a']) assert.ok(matchesCommandUsage('design2arkts|d2a [options]',[name]));
  assert.ok(matchesCommandUsage('check lint [options]',['check','lint']));
  for (const usage of ['[options] [command]', 'check [options] [command]', 'check linting']) {
    assert.equal(matchesCommandUsage(usage,['check','lint']), false);
  }
  assert.equal(helpFailureReason(null, '错误: 未找到 DevEco Testing 安装'), 'DEPENDENCY_MISSING');
  assert.equal(helpFailureReason(null, 'Error: AppAnalyzer CLI is not available in DevEco Studio.'), 'DEPENDENCY_MISSING');
  assert.equal(helpFailureReason('check [options]', ''), 'USAGE_MISMATCH');
  assert.equal(helpFailureReason(null, 'unexpected failure'), 'USAGE_MISSING');
});

test('符号 MCP 完成握手后列工具，根目录可往返，全切点 UTF-8 不失真', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), '体验 #% ')));
  t.after(() => fs.rm(root, {recursive:true,force:true}));
  const server = path.join(root, 'symbol.mjs');
  const fixture = [
    "import {createInterface} from 'node:readline'; import {fileURLToPath} from 'node:url';",
    "const paged=false; let ready=false, roots, uri, listId; const send=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');",
    "createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);",
    "if(m.method==='initialize'){uri=m.params.rootUri;if(uri!==m.params.workspaceFolders[0].uri)process.exit(2);send(m.id,{protocolVersion:'2024-11-05',serverInfo:{name:'test'}});}",
    "else if(m.method==='notifications/initialized'){ready=m.id===undefined;}",
    "else if(m.method==='tools/list'){if(!ready)process.exit(3);if(m.params.cursor==='optional'){send(m.id,{tools:[{name:'restart'}]});return;}listId=m.id;process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:900,method:'roots/list'})+'\\n');}",
    "else if(m.id===900){roots=m.result.roots[0].uri;send(listId,{tools:[{name:'definition'}],...(paged?{nextCursor:'optional'}:{})});}",
    "else if(m.method==='tools/call'){const text='é中文😀';const value=JSON.stringify({text,root:fileURLToPath(uri),env:process.env.PROJECT_PATH,roots});",
    "const raw=Buffer.from(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:value}]}})+'\\n');",
    "const cut=raw.indexOf(Buffer.from(text))+m.params.arguments.cut; process.stdout.write(raw.subarray(0,cut));setTimeout(()=>process.stdout.write(raw.subarray(cut)),8);}});"
  ].join('\n');
  await fs.writeFile(server,fixture);
  const make = () => new DevecoMcpClient({environment:()=>({})},{identity:'test',tools:{cli:{realPath:server},node:{realPath:process.execPath}}},root);
  const client=make();
  try {
    const absent = await client.call('restart', {cut:0}, signal());
    assert.equal(absent.status, 'unavailable', '不能向只登记了 definition 的服务发送重启请求');
    assert.equal(absent.error, 'MCP_TOOL_NOT_REGISTERED: restart');
    for (let cut=0;cut<=Buffer.byteLength('é中文😀');cut++) {
      const response=await client.call('definition',{cut},signal());
      assert.equal(response.status,'completed',response.error);
      assert.deepEqual(response.value,{text:'é中文😀',root,env:root,roots:pathToFileURL(root).href});
    }
  } finally {await client.close();}
  await fs.writeFile(server, fixture.replace('const paged=false', 'const paged=true'));
  const registered = make();
  try { assert.equal((await registered.call('restart', {cut:0}, signal())).status, 'completed'); }
  finally { await registered.close(); }
  await fs.writeFile(server,fixture.replace('2024-11-05','unrecognized'));
  const invalid=make();
  try {assert.match((await invalid.call('definition',{},signal())).error,/MCP_PROTOCOL_VERSION/);}
  finally {await invalid.close();}
});

test('CodeScanner absolute file URIs preserve Unicode, spaces and literal percent signs', () => {
  const root = path.resolve('中文 Project %20');
  const file = 'src/图 %20.cpp';
  const locations = [{ physicalLocation: { artifactLocation: { uri: pathToFileURL(path.join(root, file)).href },
    region: { startLine: 2 } } }];
  const results = toolchain.parseCodeScannerSarif(JSON.stringify({ runs: [{ results: [{ ruleId: 'fixture', locations }] }] }), root);
  assert.equal(results[0]?.file, file);
});
test('combined CodeScanner coverage needs engine execution evidence, even with no findings', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cpp-coverage-'));
  const script = path.join(root, 'plugins/codescanner/code-scanner-agent/index.js');
  await fs.mkdir(path.dirname(script), { recursive: true });
  await fs.writeFile(script, '// fixture: discovery only');
  try {
    for (const succeeded of [true, false]) {
      const runner = { async run({ args }) {
        const output = args[args.indexOf('--outputDir') + 1], logs = args[args.indexOf('--logDir') + 1];
        await fs.writeFile(path.join(output, 'merged.sarif'), JSON.stringify({ runs: [{ results: [] }] }));
        if (succeeded) await fs.writeFile(path.join(logs, 'code-scanner-agent.log'),
          '[2026-12-01T00:00:00.000] [INFO]  [cpp-agent] Succeeded in 10ms\n');
        return { status: 'completed', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 10 };
      } };
      const snapshot = { home: root, tools: {} };
      const result = await toolchain.runCodeScanner(runner, snapshot, root, signal(), 'both');
      assert.equal(result.discovery.source, 'deveco-plugin');
      assert.equal(result.missing.some(item => item.includes('C++')), !succeeded);
      assert.deepEqual(result.diagnostics, []);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('process execution drains bounded output, preserves exit codes and never interprets shell arguments', async () => {
  const runner = new ProcessRunner();
  try {
    const result = await runner.run({ executable: process.execPath,
      args: ['-e', 'process.stdout.write(process.argv[1]); process.stderr.write("E".repeat(50000)); process.exitCode=17', '$(exit 99);*'],
      cwd: projectRoot, outputLimit: 4096, timeoutMs: 3000 }, signal());
    assert.equal(result.exitCode, 17);
    assert.equal(result.stdout, '$(exit 99);*');
    assert.equal(result.truncated, true);
    assert.ok(Buffer.byteLength(result.stdout + result.stderr) <= 4096);
    assert.equal(runner.activeCount, 0);
  } finally { await runner.close(); }
});

test('cancellation kills the entire owned process group, including a child ignoring SIGTERM', async () => {
  const runner = new ProcessRunner(), abort = new AbortController();
  let descendant, started;
  const ready = new Promise(resolve => { started = resolve; });
  const done = runner.run({ executable: process.execPath, cwd: projectRoot, timeoutMs: 5000, outputLimit: 4096,
    args: ['-e', `const {spawn}=require("node:child_process");
      const child=spawn(process.execPath,["-e",'process.on("SIGTERM",()=>{}); console.log("ready"); setInterval(()=>{},1000)']);
      child.stdout.once("data",()=>console.log(child.pid)); setInterval(()=>{},1000)`],
    onOutput: text => { descendant = Number(text.trim()); if (descendant) started(); } }, abort.signal);
  await ready; abort.abort();
  const result = await done;
  assert.equal(result.status, 'cancelled');
  assert.equal(runner.activeCount, 0);
  assert.throws(() => process.kill(descendant, 0), { code: 'ESRCH' });
  await runner.close();
});

test('timeout and owner close settle execution before releasing resources', async () => {
  const runner = new ProcessRunner();
  const timed = await runner.run({ executable: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: projectRoot, timeoutMs: 40, outputLimit: 4096 }, signal());
  assert.equal(timed.status, 'timedOut');
  const running = runner.run({ executable: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: projectRoot, timeoutMs: 5000, outputLimit: 4096 }, signal());
  await runner.close();
  assert.equal((await running).status, 'cancelled');
  assert.equal(runner.activeCount, 0);
  await assert.rejects(runner.run({ executable: process.execPath, args: [], cwd: projectRoot,
    timeoutMs: 100, outputLimit: 100 }, signal()), /PROCESS_CLOSED/);
});

test('Darwin reaping EPERM is accepted only after the owned group is proved absent', async () => {
  const runner = new ProcessRunner(), kill = process.kill;
  let injected = false;
  process.kill = function(pid, signal) {
    if (pid < 0 && signal === 'SIGKILL' && !injected) {
      injected = true;
      throw Object.assign(Error('reaping fixture'), { code: 'EPERM' });
    }
    return kill.call(process, pid, signal);
  };
  try {
    const result = await runner.run({ executable: process.execPath, args: ['-e', 'process.exit(0)'],
      cwd: projectRoot, timeoutMs: 3000, outputLimit: 1024 }, signal());
    assert.ok(injected); assert.equal(result.status, 'completed');
  } finally { process.kill = kill; await runner.close(); }
});

test('discovery honors explicit paths, probes actual flags and invalidates changed executables', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tools-')), runner = new ProcessRunner();
  try {
    const cli = path.join(temp, 'cli.mjs');
    await fs.writeFile(cli, `const a=process.argv.slice(2);
      if(a[0]==="--version") console.log("99.0.0");
      else if(a[0]==="log") console.log("Usage: devecocli log [options]\\n --device <device>\\n --tail <num>\\n --level <level>\\n --bundle-name <bundle-name>\\n --from <start>\\n --to <end>");
      else console.log("Usage: devecocli [options]\\nCommands:\\n  log [options]   Logs");`);
    const resolver = new ToolchainResolver(runner, { node: process.execPath, cli, studio: '', clt: '', sdk: '' });
    const snapshot = await resolver.discover(signal());
    assert.equal(snapshot.tools.cli.version, '99.0.0');
    assert.equal((await resolver.capability(snapshot, 'log', signal())).available, true);
    assert.equal((await resolver.capability(snapshot, 'log.parse', signal())).available, false,
      'a larger version must not invent --path or --stack');
    await fs.appendFile(cli, '\n// changed');
    await assert.rejects(resolver.verify(snapshot), /TOOLCHAIN_CHANGED/);
    await assert.rejects(new ToolchainResolver(runner, { node: '/missing-node' }).discover(signal()), /EXPLICIT_TOOL/);
  } finally { await runner.close(); await fs.rm(temp, { recursive: true, force: true }); }
});

test('child environment excludes model credentials and forces telemetry off', () => {
  const env = commandEnvironment({ PATH: '/bin', HOME: '/home/example', DEEPSEEK_API_KEY: 'DO_NOT_FORWARD',
    NODE_OPTIONS: '--require unknown', DEVECO_CLI_DISABLE_TELEMETRY: '0' });
  assert.equal(env.DEEPSEEK_API_KEY, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.DEVECO_CLI_DISABLE_TELEMETRY, '1');
});

test('Windows command resolution uses PATHEXT, ProgramFiles and node.exe without a shell', () => {
  const env = toolchain.commandEnvironment({ Path: 'C:\\Windows\\System32', PATHEXT: '.EXE;.CMD', ComSpec: 'C:\\Windows\\cmd.exe' }, 'win32');
  assert.equal(env.PATH, 'C:\\Windows\\System32');
  assert.equal(env.PATHEXT, '.EXE;.CMD');
  assert.equal(env.ComSpec, 'C:\\Windows\\cmd.exe');
  assert.deepEqual(toolchain.executableNames('devecocli', 'win32', { PATHEXT: '.EXE;.CMD' }),
    ['devecocli', 'devecocli.exe', 'devecocli.cmd']);
  assert.equal(toolchain.nodeRelative('win32'), 'node/node.exe');
  const homes = toolchain.defaultStudioHomes({ ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' },
    'win32', 'C:\\Users\\u');
  assert.ok(homes.some(home => home.includes('DevEco Studio')));
  assert.ok(homes.some(home => home.includes('Huawei')));
});

test('CLI discovery finds a PATH installation without a Studio installation', { skip: process.platform === 'win32' }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-path-cli-')), runner = new ProcessRunner();
  const bin = path.join(temp, 'bin'), cli = path.join(bin, 'devecocli');
  await fs.mkdir(bin);
  await fs.writeFile(cli, `#!${process.execPath}\nprocess.stdout.write("99.0.0\\n");\n`, { mode: 0o755 });
  const previous = process.env.PATH;
  process.env.PATH = bin;
  try {
    const resolver = new ToolchainResolver(runner, { studio: '', clt: '', sdk: '' });
    const snapshot = await resolver.discover(signal());
    assert.equal(snapshot.tools.cli?.version, '99.0.0');
    assert.equal(snapshot.tools.cli?.source, 'path');
  } finally {
    process.env.PATH = previous;
    await runner.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('desktop discovery finds a custom NVM installation and supplies Node to its launcher', { skip: process.platform === 'win32' }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-desktop-cli-')), runner = new ProcessRunner();
  const bin = path.join(temp, 'custom-nvm', 'versions', 'node', path.basename(path.dirname(path.dirname(process.execPath))), 'bin');
  const cli = path.join(bin, 'devecocli');
  const previous = { HOME: process.env.HOME, PATH: process.env.PATH, NVM_DIR: process.env.NVM_DIR };
  try {
    await fs.mkdir(bin, { recursive: true });
    await fs.writeFile(cli, '#!/bin/sh\nexec /usr/bin/env node -e \'console.log("999.0.0")\'\n', { mode: 0o755 });
    Object.assign(process.env, { HOME: temp, PATH: '/usr/bin:/bin', NVM_DIR: path.join(temp, 'custom-nvm') });
    const resolver = new ToolchainResolver(runner, { node: process.execPath, studio: '', clt: '', sdk: '', managedHome: temp });
    const snapshot = await resolver.discover(signal());
    assert.equal(snapshot.tools.cli?.path, cli);
    assert.equal(snapshot.tools.cli?.version, '999.0.0');
    assert.equal((await resolver.cli(snapshot, ['--version'], temp, signal())).stdout.trim(), '999.0.0');
    await fs.writeFile(cli, '#!/bin/sh\nexit 1\n');
    const unverified = await resolver.discover(signal());
    assert.equal(unverified.tools.cli, undefined);
    assert.equal(unverified.cliProbeFailed, true);
    await fs.unlink(cli);
    const absent = await resolver.discover(signal());
    assert.equal(absent.tools.cli, undefined);
    assert.equal(absent.cliProbeFailed, undefined);
  } finally {
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await runner.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('device selection distinguishes empty, multiple and physical devices', () => {
  const one = parseDeviceList('[{"name":"Phone","serial":"127.0.0.1:5555","kind":"emulator","deviceType":"phone"}]');
  assert.equal(selectDevice(one).name, 'Phone');
  assert.throws(() => selectDevice([]), /NO_DEVICE/);
  assert.throws(() => selectDevice([...one, { ...one[0], name: 'Tablet', serial: '127.0.0.1:5556' }]), /DEVICE_SELECTION/);
  assert.throws(() => selectDevice([{ ...one[0], kind: 'device' }]), /PHYSICAL_DEVICE/);
  assert.throws(() => parseDeviceList('[{"name":"Incomplete"}]'), /DEVICE_FORMAT/);
  assert.throws(() => parseDeviceList('[{"name":"P","serial":"x","kind":"emulator"}]\nFull output saved to: /tmp/a'), /DEVICE_FORMAT/);
});

test('latest UI layout bounds arrays and selector matches resolve to the same center', () => {
  const tree = [{ type: 'Button', id: 'login', text: '登录', bounds: [10, 20, 110, 80], children: [] }];
  assert.deepEqual(runtime.findNodeCenter(tree, '登录'), { x: 60, y: 50 });
  assert.deepEqual(runtime.centerFromBounds([10, 20, 110, 80]), { x: 60, y: 50 });
  assert.deepEqual(runtime.centerFromBounds('[10,20][110,80]'), { x: 60, y: 50 });
  assert.equal(runtime.centerFromBounds('not bounds'), undefined);
});

test('official DevEco lint, ArkTS and compatibility diagnostics keep code locations', () => {
  const lint = toolchain.parseLintReport(JSON.stringify({ issues: [{
    file: 'entry/src/main/ets/Index.ets', line: 12, column: 7, severity: 'error', rule: 'arkts-no-any', message: 'Avoid any'
  }], summary: {} }), '/project');
  assert.deepEqual(lint[0], { file: 'entry/src/main/ets/Index.ets', line: 12, column: 7, severity: 'high',
    rule: 'DEVECO-LINT-arkts-no-any', message: 'Avoid any',
    suggestion: '按 DevEco Code Linter 的诊断修复；先核对规则来源和当前 SDK 约束。', source: 'lint' });
  const arkts = toolchain.parseArktsReport('entry/src/main/ets/Index.ets:12:7 - error: Type mismatch (ARKTS-123)', '/project');
  assert.equal(arkts[0].file, 'entry/src/main/ets/Index.ets');
  assert.equal(arkts[0].line, 12); assert.equal(arkts[0].column, 7);
  assert.equal(arkts[0].rule, 'DEVECO-ARKTS-ARKTS-123');
  const compat = toolchain.parseCompatReport(JSON.stringify({ records: [{
    apiDefinition: 'Foo.bar', codeLocation: 'entry/src/main/ets/Index.ets:20:3', title: 'Foo.bar removed',
    changeType: 'Removed', changeId: 'C-1', affectedVersions: '6.0.0(20)'
  }], count: 1 }), '/project');
  assert.equal(compat[0].file, 'entry/src/main/ets/Index.ets');
  assert.equal(compat[0].line, 20); assert.equal(compat[0].column, 3);
  assert.equal(compat[0].severity, 'high');
  const localized = toolchain.parseCompatReport(JSON.stringify({ records: [{
    apiDefinition: 'Foo.bar', codeLocation: 'entry/src/main/ets/Index.ets:20', changeType: '接口删除',
    title: '=HYPERLINK("https://example.com/changelog","接口删除说明")', changeId: 'C-2', affectedVersions: 'ALL'
  }] }), '/project');
  assert.equal(localized[0].severity, 'high');
  assert.equal(localized[0].line, 20);
  assert.equal(localized[0].column, 1);
  assert.equal(localized[0].message, '接口删除说明 (接口删除)');
  assert.equal(toolchain.compatTitle('plain title'), 'plain title');
  assert.equal(toolchain.offsetAt('one\ntwo\nthree', 2, 2), 5);
});

test('official Native crash location cannot be borrowed from another thread', () => {
  const auxiliaryFrame = '#00 at other (entry/src/main/cpp/demo.cpp:9:2)';
  const data = { logType: 'cpp_crash', 'key-report': { threads: [
    { role: 'fault', tid: 11, frames: ['#00 pc 0001 /system/lib64/libc.so'] },
    { role: 'other', tid: 12, frames: [auxiliaryFrame] },
  ] } };
  const report = toolchain.parseCrashLogReport(JSON.stringify(data), '/project');
  assert.equal(report.topProjectFrame, undefined);
  assert.equal(report.threads[1].frames[0].line, 9);
  data['key-report'].threads[0].frames = [];
  data['key-report'].threads[1].frames = [];
  const raw = `Fault thread info:\nTid:11, Name:worker\nOther thread info:\nTid:12, Name:main\n${auxiliaryFrame}`;
  const fallback = toolchain.parseCrashLogReport(JSON.stringify(data), '/project', raw);
  assert.deepEqual(fallback.threads[0].frames, []);
  assert.equal(fallback.topProjectFrame, undefined);
});

test('mem-analyzer samples normalize without exposing an unstable command', () => {
  const normalized = toolchain.normalizeMemAnalyzer({ schemaVersion: 1, meta: { schemaVersion: '1' }, data: {
    entries: [{ kind: 'jsleak', status: 'candidate', candidate: 'LeakedBitmap', message: 'retained',
      frames: ['#00 at cache entry/src/main/ets/Cache.ets:9:4', '#01 pc 0001 /system/lib64/libace.z.so'],
      retainedBytes: 4096 }] } });
  assert.equal(normalized.available, true);
  assert.equal(normalized.entries[0].kind, 'jsleak');
  assert.equal(normalized.entries[0].frames.length, 2);
  assert.equal(normalized.entries[0].fields.retainedBytes, 4096);
  assert.deepEqual(normalized.missing, []);
  const empty = toolchain.normalizeMemAnalyzer({ data: {} });
  assert.equal(empty.entries.length, 0);
  assert.match(empty.missing[0], /没有可识别/);
});

test('official crash log reports keep fault-thread frames and project code locations', () => {  const report = toolchain.parseCrashLogReport(JSON.stringify({
    schemaVersion: '1.0.0', logType: 'js_crash', identify: { 'process-name': 'com.example.app' },
    'key-report': { 'basic-info': { 'device-type': 'phone' }, threads: [{
      role: 'fault', tid: 123, name: 'main', frames: [
        '#00 at onPageShow (entry/src/main/ets/pages/Index.ets:12:34)',
        '#01 pc 0000000000123456 /system/lib64/libace.z.so'
      ]
    }], binders: [{
      caller: 'remote:BinderProxy', callee: 'local:ServiceStub', interface: 'IAbilityConnection',
      chain: ['#00 at dispatch entry/src/main/ets/service/Handler.ets:40:8', '#01 pc 0000000000234567 /system/lib64/libbinder.z.so']
    }] }
  }), '/project');
  assert.equal(report.logType, 'js_crash');
  assert.equal(report.binders.length, 1);
  assert.equal(report.binders[0].frames[0].file, 'entry/src/main/ets/service/Handler.ets');
  assert.equal(report.binders[0].frames[0].line, 40);
  assert.equal(report.binders[0].frames[1].file, undefined);
  assert.equal(report.binders[0].caller, 'remote:BinderProxy');
  assert.equal(report.threads[0].frames[0].file, 'entry/src/main/ets/pages/Index.ets');
  assert.equal(report.threads[0].frames[0].line, 12);
  assert.equal(report.threads[0].frames[0].column, 34);
  assert.equal(report.threads[0].frames[1].file, undefined);
  assert.deepEqual(report.topProjectFrame, { raw: '#00 at onPageShow (entry/src/main/ets/pages/Index.ets:12:34)',
    file: 'entry/src/main/ets/pages/Index.ets', line: 12, column: 34 });
  assert.deepEqual(toolchain.frameLocation('#02 pc 0000 /project/entry/src/main/ets/pages/Index.ets:8:2', '/project'),
    { file: 'entry/src/main/ets/pages/Index.ets', line: 8, column: 2 });
  assert.deepEqual(toolchain.frameLocation('#03 pc 0000 /system/lib64/libace.z.so', '/project'), {});
  assert.throws(() => toolchain.parseCrashLogReport('not json', '/project'), /CRASH_LOG_JSON/);
  assert.throws(() => toolchain.parseCrashLogReport(JSON.stringify({ logType: 'Bad Type' }), '/project'), /CRASH_LOG_JSON/);
  const fallback = toolchain.parseCrashLogReport(JSON.stringify({ schemaVersion: '1.0.0', logType: 'js_crash',
    'key-report': { threads: [{ role: 'fault', frames: [] }] } }), '/project',
    'Reason: Error\nStacktrace:\n    at anonymous entry (entry/src/main/ets/DemoSession.ets:346:15)\n' +
    'HybridStack:\n#00 pc 0001 /system/lib64/libark_jsruntime.so\n');
  assert.deepEqual(fallback.topProjectFrame, { raw: 'at anonymous entry (entry/src/main/ets/DemoSession.ets:346:15)',
    file: 'entry/src/main/ets/DemoSession.ets', line: 346, column: 15 });
  const stack = toolchain.parseCrashLogReport(JSON.stringify({ schemaVersion: '1.0.0', logType: 'sample_stack',
    source: { kind: 'file', path: 'sample.txt' }, identify: {}, summary: { total: 3 },
    hotspots: [{ count: 2, frame: 'entry/src/main/ets/pages/Index.ets:5' }] }), '/project');
  assert.equal(stack.hotspots.length, 1);
  assert.deepEqual(stack.summary, { total: 3 });
});

test('emulator parsing and actions require an existing unique instance and never accept reset options', () => {
  const devices = toolchain.parseEmulatorList(JSON.stringify([
    { name: 'Phone 26', status: 'stopped', serial: null, deviceType: 'phone', osVersion: '26' }
  ]));
  assert.deepEqual(toolchain.emulatorArguments(devices, 'start', 'Phone 26'), ['emulator', 'start', 'Phone 26']);
  assert.throws(() => toolchain.emulatorArguments(devices, 'start', '--boot-mode=reset'), /EMULATOR_SELECTION/);
  assert.throws(() => toolchain.emulatorArguments(devices, 'stop', 'Phone 26'), /EMULATOR_STATE/);
  assert.throws(() => toolchain.parseEmulatorList('[{"name":"P","status":"broken","serial":null}]'), /EMULATOR_FORMAT/);
});

test('official emulator transitions can be running before or after the device transport is connected', () => {
  const pending = toolchain.parseEmulatorList('[{"name":"Phone 26","status":"running","serial":null}]');
  assert.equal(pending[0].serial, null);
  assert.deepEqual(toolchain.emulatorArguments(pending, 'stop', 'Phone 26'), ['emulator', 'stop', 'Phone 26']);
  assert.throws(() => toolchain.emulatorArguments(pending, 'start', 'Phone 26'), /EMULATOR_STATE/);
});

test('emulator stop confirms an asynchronous terminal state without replaying the stop command', async () => {
  let calls = 0, stops = 0;
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      if (args[1] === 'stop') { stops++; return { status: 'completed', exitCode: 0, stdout: 'stopped', stderr: '', truncated: false }; }
      calls++;
      return { status: 'completed', exitCode: 0, truncated: false, stdout: JSON.stringify([
        { name: 'Phone 26', status: calls >= 3 ? 'stopped' : 'running', serial: calls === 1 ? '127.0.0.1:5555' : null }
      ]) };
    }
  };
  const tool = await prepareDeviceTool('emulator.stop', projectRoot, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
  const result = await tool.handler({ name: 'Phone 26' }, signal());
  assert.equal(result.status, 'completed');
  assert.equal(result.data.statusAfter, 'stopped');
  assert.equal(stops, 1);
  assert.equal(calls, 3);
});

test('cancelling emulator terminal observation does not repeat the side effect', async () => {
  const abort = new AbortController();
  let calls = 0, stops = 0;
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      if (args[1] === 'stop') { stops++; return { status: 'completed', exitCode: 0, stdout: '', stderr: '', truncated: false }; }
      if (++calls === 2) abort.abort();
      return { status: 'completed', exitCode: 0, truncated: false,
        stdout: '[{"name":"Phone 26","status":"running","serial":null}]' };
    }
  };
  const tool = await prepareDeviceTool('emulator.stop', projectRoot, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
  await assert.rejects(tool.handler({ name: 'Phone 26' }, abort.signal), { name: 'AbortError' });
  assert.equal(stops, 1); assert.equal(calls, 2);
});

test('log capture enforces a bundle, ordered bounded time range and distinct follow semantics', () => {
  const options = { device: '127.0.0.1:5555', bundleName: 'io.quallens.validation', level: 'E',
    fromSeconds: 300, toSeconds: 10, tail: 200 };
  assert.deepEqual(toolchain.logArguments(options), ['log', '--device', options.device,
    '--bundle-name', options.bundleName, '--level', 'E', '--tail', '200', '--from', '300s', '--to', '10s']);
  const followed = toolchain.logArguments({ ...options, toSeconds: 0, followSeconds: 5 });
  assert.ok(followed.includes('--follow')); assert.ok(!followed.includes('--to'));
  for (const change of [{ bundleName: '' }, { fromSeconds: 1 }, { tail: 50001 }, { followSeconds: 301 },
    { level: '--crash' }, { device: '--all' }, { arbitrary: 'shell' }])
    assert.throws(() => toolchain.logArguments({ ...options, ...change }), /LOG_OPTIONS/);
});

test('scaffold preview validates name/path/content and creates no files', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-preview-'));
  try {
    const target = path.join(temp, 'SampleApp');
    const preview = await toolchain.scaffoldPreview({ target, name: 'SampleApp', apiLevel: 26 }, false);
    assert.equal(preview.mode, 'preview-only'); assert.equal(preview.available, false);
    assert.ok(preview.arguments.includes('SampleApp'));
    assert.equal(await fs.access(target).then(() => true, () => false), false);
    await assert.rejects(toolchain.scaffoldPreview({ target, name: '中文名称', apiLevel: 26 }, true), /SCAFFOLD_NAME/);
    await fs.mkdir(target); await fs.writeFile(path.join(target, 'keep.txt'), 'keep');
    await assert.rejects(toolchain.scaffoldPreview({ target, name: 'SampleApp', apiLevel: 26 }, true), /SCAFFOLD_NOT_EMPTY/);
    await fs.symlink(target, path.join(temp, 'linked'));
    await assert.rejects(toolchain.scaffoldPreview({ target: path.join(temp, 'linked', 'Child'), name: 'Child', apiLevel: 26 }, true), /SCAFFOLD_SYMLINK/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('optional local documentation absence returns before invoking any CLI command', async () => {
  const runner = { run() { throw Error('MUST_NOT_EXECUTE'); } }, resolver = new ToolchainResolver(runner);
  const result = await toolchain.discoverLocalDocs({ tools: {}, identity: 'missing' });
  assert.equal(result.available, false);
  await assert.rejects(toolchain.executeLocalDocs(resolver, { tools: {} }, result, projectRoot,
    'search', { query: 'List' }, signal()), /LOCAL_DOCS_UNAVAILABLE/);
});

test('fixed build uses real project selection and stops on a failed dependency install', async () => {
  const calls = [], runner = { async run(command) {
    calls.push(command);
    return { status: 'failed', exitCode: 19, stdout: '', stderr: 'install failed', truncated: false, durationMs: 1 };
  } };
  const resolver = new ToolchainResolver(runner);
  const snapshot = { schemaVersion: 1, identity: 'fixture', tools: Object.fromEntries(['node', 'hvigor', 'ohpm', 'java'].map(name =>
    [name, { path: process.execPath, realPath: process.execPath, hash: '', files: [] }])), home: null, sdk: '/fixture/sdk',
    kind: 'none', metadata: [], missing: [] };
  resolver.verify = async () => {};
  const plan = await prepareBuild(resolver, snapshot, projectRoot, 'sync',
    { product: 'default', buildMode: 'release', debugKitRequest: 'on' });
  assert.deepEqual(plan.steps[0].args.slice(1), ['install', '--all']);
  assert.deepEqual(plan.steps[1].args.slice(1), ['--sync', '--mode', 'project', '-p', 'product=default',
    '-p', 'buildMode=release', '--no-daemon']);
  const result = await executeBuild(resolver, plan, signal());
  assert.equal(result.status, 'failed'); assert.equal(result.exitCode, 19); assert.equal(calls.length, 1);
  runner.run = async () => ({ status: 'failed', exitCode: 1, stdout: 'RELEASE_GUARD: incomplete; missing proof',
    stderr: '', truncated: false, durationMs: 1 });
  assert.equal((await executeBuild(resolver, plan, signal())).status, 'incomplete', 'missing production proof must stay blocked');
  await assert.rejects(prepareBuild(resolver, snapshot, projectRoot, 'build',
    { product: '--bad', buildMode: 'debug', debugKitRequest: 'auto' }), /BUILD_SELECTION/);
  await assert.rejects(prepareBuild(resolver, snapshot, os.tmpdir(), 'build',
    { product: 'default', buildMode: 'debug', debugKitRequest: 'auto' }), /ENOENT/);
});

test('build preserves the first actionable multibyte diagnostic after a long stdout and before a long stderr tail', async () => {
  const runner = new ProcessRunner();
  const file = 'entry/src/main/ets/components/LabExamples.ets';
  const script = `process.stdout.write('x'.repeat(270000), () => {
    process.stderr.write('x'.repeat(94000) + '\\n> hvigor ERROR: 10605008 ArkTS Compiler Error\\nError Message: 类型不匹配 At File: ${file}:42:7\\n' +
      'x'.repeat(270000) + '\\n> hvigor ERROR: BUILD FAILED in 2 s\\n', () => { process.exitCode = 1; });
  });`;
  const resolver = { runner, async verify() {} };
  const plan = { projectRoot: await fs.realpath(projectRoot), inputs: [], identity: 'fixture', steps: [{
    label: '构建', executable: process.execPath, args: ['-e', script], cwd: projectRoot, timeoutMs: 10000, outputLimit: 256 * 1024
  }] };
  try {
    const result = await executeBuild(resolver, plan, signal());
    assert.equal(result.status, 'failed');
    assert.equal(result.exitCode, 1);
    assert.equal(result.truncated, true);
    assert.equal(result.firstDiagnostic?.code, '10605008');
    assert.equal(result.firstDiagnostic?.message, '类型不匹配');
    assert.deepEqual(result.firstDiagnostic?.location, { file, line: 42, column: 7 });
    const step = result.steps[0];
    assert.ok(!step.stderr.includes('类型不匹配'), 'diagnostic must survive even outside both raw windows');
    assert.ok(step.stderr.includes('BUILD FAILED in 2 s'));
    assert.ok(Buffer.byteLength(step.stdout + step.stderr) <= 256 * 1024);
    assert.equal(result.diagnosticCoverage, 'partial');
  } finally { await runner.close(); }
});

test('build separates official terminal status from process status and does not make foreign paths clickable', async () => {
  const runner = { async run() {
    return { status: 'completed', exitCode: 0, truncated: false, durationMs: 1, stdout:
      '> hvigor ERROR: 10605008 ArkTS Compiler Error\nError Message: type mismatch At File: C:\\outside path\\Page.ets:9:2\n' +
      '> hvigor ERROR: BUILD FAILED in 1 s', stderr: '' };
  } };
  const resolver = { runner, async verify() {} };
  const plan = { projectRoot: await fs.realpath(projectRoot), inputs: [], identity: 'fixture', steps: [{ label: '构建' }] };
  const result = await executeBuild(resolver, plan, signal());
  assert.equal(result.steps[0].status, 'completed');
  assert.equal(result.steps[0].buildOutcome, 'failed');
  assert.equal(result.status, 'failed');
  assert.equal(result.exitCode, 0);
  assert.equal(result.firstDiagnostic?.location, undefined);
  assert.match(result.firstDiagnostic?.reportedLocation ?? '', /Page\.ets:9:2/);
  runner.run = async () => ({ status: 'completed', exitCode: 0, truncated: false, durationMs: 1,
    stdout: '> hvigor WARN: Skip sign because no signingConfigs profile is configured\ncompile note: strings "BUILD FAILED", "RELEASE_GUARD: incomplete"\n> hvigor BUILD SUCCESSFUL in 1 s', stderr: '' });
  const warnings = await executeBuild(resolver, plan, signal());
  assert.equal(warnings.status, 'completed');
  assert.equal(warnings.steps[0].buildOutcome, 'completed');
  assert.equal(warnings.firstDiagnostic?.severity, 'warning');
});

test('build explains a recognized ArkTS signature with a retest and does not infer it from a bare code', async () => {
  const file = 'entry/src/main/ets/pages/Index.ets';
  const output = (header, message) => ({ status: 'failed', exitCode: 1, truncated: false, durationMs: 1, stdout: '',
    stderr: `> hvigor ERROR: ${header}\nError Message: ${message} At File: ${file}:1:1\n> hvigor ERROR: BUILD FAILED in 1 s` });
  const runner = { async run() { return output('10605008 ArkTS Compiler Error', "Type 'string' is not assignable to type 'number'."); } };
  const resolver = { runner, async verify() {} };
  const plan = { projectRoot: await fs.realpath(projectRoot), inputs: [], identity: 'fixture', steps: [{ label: '构建' }] };
  const result = await executeBuild(resolver, plan, signal());
  assert.equal(result.status, 'failed');
  assert.equal(result.firstDiagnostic?.guidance?.kind, 'type-mismatch');
  assert.match(result.firstDiagnostic?.guidance?.verification ?? '', /相同.*构建/);
  assert.ok(result.firstDiagnostic?.guidance?.source?.includes('bdaa857d'));
  runner.run = async () => output('10605008 ArkTS Compiler Error', 'Unexpected fixture output');
  const unknown = await executeBuild(resolver, plan, signal());
  assert.equal(unknown.firstDiagnostic?.guidance?.kind, 'unknown');
  runner.run = async () => output('10605008 Custom Diagnostic', "Type 'string' is not assignable to type 'number'.");
  assert.equal((await executeBuild(resolver, plan, signal())).firstDiagnostic?.guidance?.kind, 'unknown');
  runner.run = async () => ({ ...output('unused', 'unused'),
    stderr: `> hvigor ERROR: ArkTS Compiler Error\n\x1b[31m1 ERROR: \x1b[31m10505001 ArkTS Compiler Error\n\x1b[31mError Message: Type 'string' is not assignable to type 'number'. At File: ${file}:1:1\n> hvigor ERROR: BUILD FAILED in 1 s` });
  const numbered = await executeBuild(resolver, plan, signal());
  assert.equal(numbered.firstDiagnostic?.code, '10505001');
  assert.equal(numbered.firstDiagnostic?.guidance?.kind, 'type-mismatch');
  for (const [message, kind] of [
    ["Property 'foo' does not exist on type 'MyCard'.", 'missing-property'],
    ["Cannot find module '@ohos/library' or its corresponding type declarations.", 'module-resolution'],
    ["Property 'foo' does not exist on disk.", 'unknown'],
    ["Cannot find module while executing installed code.", 'unknown']
  ]) {
    runner.run = async () => output('10505001 ArkTS Compiler Error', message);
    assert.equal((await executeBuild(resolver, plan, signal())).firstDiagnostic?.guidance?.kind, kind);
  }
});

test('uncertain process cleanup preserves the resource lock and prevents blind replay', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cleanup-')), project = new runtime.ProjectRuntime(temp);
  const identity = { threadId: 'cleanup', turnId: 'turn-1', generation: 0, inputHash: contentHash('cleanup') };
  const configure = async registry => registry.register({
    id: 'fixture.cleanup', version: '1', description: 'cleanup', inputSchema: {}, outputSchema: {}, effect: 'build',
    requiredCapabilities: [], timeoutMs: 5000, outputLimit: 4096, resourceLocks: ['toolchain']
  }, () => { throw Error('PROCESS_CLEANUP: injected failure'); },
  { projectRoot: await fs.realpath(temp), targets: [await fs.realpath(temp)], executableHash: contentHash('fixture'), configRevision: 0 });
  try {
    await project.runTool(identity, 'fixture.cleanup', {}, configure,
      { onApproval: request => project.approve(identity, request.id, 'approve') });
    assert.equal((await project.recover('cleanup')).uncertainActions.length, 1);
    await assert.rejects(new runtime.ResourceLocks(await fs.realpath(temp)).acquire(['toolchain']), /RESOURCE_BUSY/);
    await assert.rejects(project.runTool({ ...identity, turnId: 'turn-2' }, 'fixture.cleanup', {}, configure, {}), /RECOVERY_REQUIRED/);
  } finally { await project.close(); await fs.rm(temp, { recursive: true, force: true }); }
});

test('standalone tools require a host approval, bind input identity and journal the real result', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-tool-turn-'));
  const project = new runtime.ProjectRuntime(temp);
  let calls = 0;
  const identity = { threadId: 'tool-turn', turnId: 'turn-1', generation: 1, inputHash: contentHash('build') };
  const configure = async registry => registry.register({ id: 'fixture.build', version: '1', description: 'fixture build',
    inputSchema: { type: 'object', additionalProperties: false }, outputSchema: {}, effect: 'build',
    requiredCapabilities: ['build'], resourceLocks: ['toolchain'], timeoutMs: 1000, outputLimit: 4096 },
    () => { calls++; return { status: 'failed', exitCode: 23, data: { message: 'build failed' } }; },
    { projectRoot: await fs.realpath(temp), targets: [await fs.realpath(temp)], executableHash: contentHash('fixture'), configRevision: 1 });
  try {
    assert.equal(typeof project.runTool, 'function');
    const pending = await project.runTool(identity, 'fixture.build', {}, configure, {});
    assert.equal(pending.status, 'requiresApproval'); assert.equal(calls, 0);
    const next = { ...identity, turnId: 'turn-2' };
    const result = await project.runTool(next, 'fixture.build', {}, configure, { onApproval: request => {
      assert.throws(() => project.approve({ ...next, generation: 2 }, request.id, 'approve'), /INPUT_IDENTITY/);
      project.approve(next, request.id, 'approve');
    } });
    assert.equal(calls, 1); assert.equal(result.status, 'failed'); assert.equal(result.exitCode, 23);
    const recovery = await project.recover(identity.threadId);
    assert.equal(recovery.uncertainActions.length, 0);
  } finally { await project.close(); await fs.rm(temp, { recursive: true, force: true }); }
});

if (process.argv.includes('--live-toolchain')) test('live local toolchain sync and build use the sole validation project', async () => {
  const project = new runtime.ProjectRuntime(projectRoot);
  const service = new runtime.ToolchainService(projectRoot, path.resolve('build/node/hvigor-plugin.cjs'));
  project.attach('toolchain', service);
  const threadId = `validation-toolchain-${randomUUID()}`;
  try {
    for (const toolId of ['toolchain.doctor', 'toolchain.sync', 'toolchain.build']) {
      const identity = { threadId, turnId: randomUUID(), generation: 0, inputHash: contentHash(toolId) };
      const result = await project.runTool(identity, toolId, {}, (registry, signal) => service.register(registry, toolId, signal),
        { onApproval: request => project.approve(identity, request.id, 'approve') });
      console.log(JSON.stringify({ toolId, status: result.status, exitCode: result.exitCode, error: result.error,
        data: toolId === 'toolchain.doctor' ? { versions: Object.fromEntries(Object.entries(result.data?.tools ?? {}).map(([k, t]) => [k, t.version])),
          identity: result.data?.identity, capabilities: result.data?.capabilities } :
          { ...result.data, steps: result.data?.steps?.map(s => ({ ...s, stdout: s.stdout.slice(-1200), stderr: s.stderr.slice(-1200) })) } }));
      assert.equal(result.status, 'completed', `${toolId}: ${JSON.stringify(result.error ?? result.data)}`);
    }
  } finally {
    await project.close();
    await fs.rm(path.join(projectRoot, '.quallens/agent/threads', threadId), { recursive: true, force: true });
  }
});

if (process.argv.includes('--live-device')) test('live simulator logs preserve scope and evidence; follow cancellation drains processes', async () => {
  const project = new runtime.ProjectRuntime(projectRoot), service = new runtime.ToolchainService(projectRoot);
  project.attach('toolchain', service);
  const threadId = `validation-device-${randomUUID()}`;
  const invoke = (toolId, args) => {
    const identity = { threadId, turnId: randomUUID(), generation: 0, inputHash: contentHash(JSON.stringify(args)) };
    return project.runTool(identity, toolId, args, (registry, signal) => service.register(registry, toolId, signal),
      { onApproval: request => project.approve(identity, request.id, 'approve') });
  };
  try {
    const listed = await invoke('device.list', {});
    const device = selectDevice(listed.data.devices);
    assert.equal(device.kind, 'emulator');
    const result = await invoke('device.logs', { device: device.serial, bundleName: 'io.quallens.quality.validation',
      level: 'E', fromSeconds: 300, tail: 30 });
    console.log(JSON.stringify({ tool: 'device.logs', status: result.status, exitCode: result.exitCode,
      bytes: Buffer.byteLength(result.data?.evidence?.result ?? ''), missing: result.missing, error: result.error,
      stderr: result.data?.stderr }));
    assert.equal(result.status, 'completed');
    assert.equal(result.evidence[0].contentHash, contentHash(result.evidence[0].result));
    assert.equal(result.evidence[0].environment.bundleName, 'io.quallens.quality.validation');
    const runner = new ProcessRunner(), resolver = new ToolchainResolver(runner);
    try {
      const snapshot = await resolver.discover(signal()), abort = new AbortController();
      const command = toolchain.logArguments({ device: device.serial, bundleName: 'io.quallens.quality.validation',
        level: 'E', followSeconds: 30 });
      const timer = setTimeout(() => abort.abort(), 1800);
      const followed = await resolver.cli(snapshot, command, projectRoot, abort.signal, { timeoutMs: 5000 });
      clearTimeout(timer);
      assert.equal(followed.status, 'cancelled');
      assert.equal(runner.activeCount, 0);
    } finally { await runner.close(); }
  } finally {
    await project.close();
    await fs.rm(path.join(projectRoot, '.quallens/agent/threads', threadId), { recursive: true, force: true });
  }
});

if (process.argv.includes('--live-emulator')) test('explicit stopped emulator starts and stops without changing other instances', { timeout: 240000 }, async () => {
  const name = process.argv[process.argv.indexOf('--live-emulator') + 1];
  assert.ok(name && !name.startsWith('--'), 'pass an existing stopped emulator name');
  const project = new runtime.ProjectRuntime(projectRoot), service = new runtime.ToolchainService(projectRoot);
  project.attach('toolchain', service);
  const threadId = `validation-emulator-${randomUUID()}`;
  const invoke = async (toolId, args) => {
    const identity = { threadId, turnId: randomUUID(), generation: 0, inputHash: contentHash(JSON.stringify(args)) };
    return project.runTool(identity, toolId, args, (registry, signal) => service.register(registry, toolId, signal),
      { onApproval: request => project.approve(identity, request.id, 'approve') });
  };
  let attempted = false;
  try {
    const before = await invoke('emulator.list', {});
    assert.equal(before.status, 'completed');
    assert.equal(before.data.instances.find(instance => instance.name === name)?.status, 'stopped');
    const others = before.data.instances.filter(instance => instance.name !== name).map(({ name, status }) => ({ name, status }));
    attempted = true;
    const started = await invoke('emulator.start', { name });
    assert.equal(started.status, 'completed', 'start: ' + JSON.stringify(started.error ?? started.data));
    const during = await invoke('emulator.list', {});
    assert.equal(during.data.instances.find(instance => instance.name === name)?.status, 'running');
    const stopped = await invoke('emulator.stop', { name });
    assert.equal(stopped.status, 'completed', 'stop: ' + JSON.stringify(stopped.error ?? stopped.data));
    const after = await invoke('emulator.list', {});
    assert.equal(after.data.instances.find(instance => instance.name === name)?.status, 'stopped');
    assert.deepEqual(after.data.instances.filter(instance => instance.name !== name).map(({ name, status }) => ({ name, status })), others);
    attempted = false;
    console.log(JSON.stringify({ tool: 'emulator.lifecycle', started: true, stopped: true, otherInstancesUnchanged: true }));
  } finally {
    try {
      if (attempted) {
        const current = await invoke('emulator.list', {});
        assert.equal(current.status, 'completed', 'restoration needs a readable current catalog');
        if (current.data?.instances?.find(instance => instance.name === name)?.status === 'running') {
          const restored = await invoke('emulator.stop', { name });
          assert.equal(restored.status, 'completed', 'restore the explicitly selected emulator');
        }
      }
    } finally {
      await project.close();
      await fs.rm(path.join(projectRoot, '.quallens/agent/threads', threadId), { recursive: true, force: true });
    }
  }
});

if (process.argv.includes('--live-docs')) test('installed local DevEco docs search/read preserve the package and content identity', async () => {
  const runner = new ProcessRunner(), resolver = new ToolchainResolver(runner);
  const cache = path.join(projectRoot, '.quallens/agent/docs-cache');
  const existed = await fs.access(cache).then(() => true, () => false);
  try {
    const snapshot = await resolver.discover(signal()), docs = await toolchain.discoverLocalDocs(snapshot);
    assert.equal(docs.available, true, docs.reason);
    const result = await toolchain.executeLocalDocs(resolver, snapshot, docs, projectRoot,
      'search', { query: 'LazyForEach', limit: 1 }, signal());
    console.log(JSON.stringify({ operation: 'docs.search', status: result.status, truncated: result.truncated,
      bytes: Buffer.byteLength(result.stdout), sourceVersion: result.sourceVersion, contentHash: result.contentHash,
      stderr: result.stderr.slice(-500) }));
    assert.equal(result.status, 'completed');
    assert.equal(result.truncated, false);
    const hits = JSON.parse(result.stdout);
    assert.ok(hits.length && hits[0].documentId);
    const read = await toolchain.executeLocalDocs(resolver, snapshot, docs, projectRoot,
      'read', { id: hits[0].documentId }, signal());
    assert.equal(read.status, 'completed');
    assert.ok(read.stdout.includes('LazyForEach'));
    assert.equal(read.contentHash, contentHash(read.stdout));
  } finally {
    await runner.close();
    if (!existed) await fs.rm(cache, { recursive: true, force: true });
  }
});

test('signature rejection stops capture and layout verification before inspecting the old app', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-signing-'));
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      commands.push(args);
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]), stderr: '' };
      if (args[0] === 'run') return { status: 'failed', exitCode: 1, truncated: false, stdout: '',
        stderr: 'code:9568332\nerror: install sign info inconsistent.' };
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const snapshot = { identity: 'fixture', tools: {} };
    const capture = await runtime.prepareCaptureTool(root, resolver, snapshot, 1, async () => {}, signal());
    const captured = await capture.handler({ stabilize: false }, signal());
    assert.equal(captured.status, 'failed');
    assert.deepEqual(captured.data.files, []);
    assert.match(captured.missing.join('\n'), /9568332.*同签名/);
    const beforeDesign = commands.length;
    const design = await runtime.prepareDesignVerifyTool(root, resolver, snapshot, 1, async () => {}, signal());
    const verified = await design.handler({}, signal());
    assert.equal(verified.status, 'failed');
    assert.deepEqual(verified.data.screens, []);
    assert.match(verified.missing.join('\n'), /9568332.*同签名/);
    assert.equal(commands.filter(args => args[0] === 'run').length, 2);
    assert.ok(!commands.some(args => args[0] === 'ui' && ['screenshot', 'screenrecord'].includes(args[1])));
    for (const processCommands of [commands.slice(0, beforeDesign), commands.slice(beforeDesign)]) {
      const install = processCommands.findIndex(args => args[0] === 'run');
      assert.ok(install >= 0);
      assert.ok(!processCommands.slice(install + 1).some(args => args[0] === 'ui' && args[1] === 'layout'));
    }
    assert.ok(!commands.some(args => args.includes('--uninstall')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('signature rejection on relaunch stops further pages and does not publish design evidence', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-relaunch-signing-'));
  const bundleName = 'com.example.demo';
  await fs.mkdir(path.join(root, 'AppScope'));
  await fs.writeFile(path.join(root, 'AppScope/app.json5'), JSON.stringify({ app: { bundleName } }));
  try {
    for (const prepare of [runtime.prepareCaptureTool, runtime.prepareDesignVerifyTool]) {
      let launches = 0, page = 'home';
      const commands = [];
      const ok = (stdout = '') => ({ status: 'completed', exitCode: 0, truncated: false, stdout, stderr: '' });
      const resolver = {
        capability: async () => ({ available: true }),
        cli: async (_snapshot, args) => {
          commands.push(args);
          if (args[0] === 'run') return ++launches === 1 ? ok() :
            { ...ok(), status: 'failed', exitCode: 1, stderr: 'code:9568332\nerror: install sign info inconsistent.' };
          if (args[0] === 'device' && args[1] === 'list') return ok(JSON.stringify([
            { name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]));
          if (args[0] === 'device' && args[1] === 'app') return ok(JSON.stringify(page === 'launcher' ? [] : [bundleName]));
          if (args[0] === 'ui' && args[1] === 'layout') return ok(JSON.stringify({
            type: 'WindowScene', bounds: '[0,0][1080,2340]',
            children: [{ type: 'Button', text: page, clickable: true, bounds: '[0,100][300,260]' }]
          }));
          if (args[0] === 'ui' && args[1] === 'find') return ok(JSON.stringify({ id: 'node-1' }));
          if (args[0] === 'ui' && args[1] === 'click') page = 'subpage';
          if (args[0] === 'ui' && args[1] === 'press_key' && args[2] === 'back') page = 'launcher';
          if (args[0] === 'ui' && args[1] === 'screenshot') await fs.writeFile(args[args.indexOf('--path') + 1], Buffer.alloc(2048));
          return ok();
        }
      };
      const tool = await prepare(root, resolver, { identity: 'fixture', tools: {} }, 1, async () => {}, signal());
      const capture = prepare === runtime.prepareCaptureTool;
      const report = await tool.handler({ labels: ['first', 'second'], ...(capture ? { stabilize: false } : {}) }, signal());
      const lastLaunch = commands.findLastIndex(args => args[0] === 'run');
      assert.equal(report.status, 'failed');
      assert.match(report.missing.join('\n'), /9568332.*同签名/);
      assert.equal(launches, 2);
      assert.equal(commands.filter(args => args[0] === 'ui' && args[1] === 'click').length, 1);
      assert.ok(!commands.slice(lastLaunch + 1).some(args => args[0] === 'ui' && ['layout', 'find', 'screenshot'].includes(args[1])));
      assert.ok(!commands.some(args => args.includes('--uninstall')));
      if (capture) assert.equal(report.data.files.length, 2, 'keep captures from before the failure');
      else assert.equal(report.data.evidence, null, 'do not publish a partial run as device verification');
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('one-click capture installs, captures the first screen and taps each labelled entry', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device') return { status: 'completed', exitCode: 0, truncated: false, stderr: '',
        stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false, stderr: '',
        stdout: JSON.stringify({ children: [{ attributes: { text: '设置', bounds: '[40,300][680,420]' } }] }) };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        await fs.writeFile(args[index + 1], Buffer.concat([png, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ labels: ['设置'] }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.equal(result.data.files.length, 2);
    assert.ok(result.data.files.every(file => file.file.startsWith('.quallens/captures/')));
    // 默认复用已安装应用：每次 --uninstall 都会重新触发系统隐私弹窗，抓图永远拿不到干净首屏。
    assert.ok(commands.some(command => command.startsWith('run --skip-build') && !command.includes('--uninstall')));
    assert.ok(!commands.some(command => command.startsWith('run --skip-build --uninstall')));
    assert.ok(commands.some(command => command.startsWith('ui click') && command.includes('360 360')),
      'click uses the centre of the dumped bounds');
    assert.ok(commands.filter(command => command.startsWith('ui screenshot')).length === 2);
    assert.ok(await fs.stat(path.join(root, result.data.files[0].file)).then(stat => stat.size > 1024));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('capture reports a missing entry instead of failing the whole run', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      if (args[0] === 'device') return { status: 'completed', exitCode: 0, truncated: false, stderr: '',
        stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: '{}' };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        await fs.writeFile(args[index + 1], Buffer.concat([png, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ labels: ['不存在的入口'] }, signal());
    assert.equal(result.status, 'incomplete');
    assert.ok(result.missing.some(text => text.includes('不存在的入口')));
    assert.equal(result.data.files.length, 1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('crash analysis uses the official log --crash JSON and keeps project frame locations', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-crashlog-'));
  await fs.writeFile(path.join(root, 'faultlog.txt'), 'fixture');
  const commands = [];
  const resolver = {
    capability: async (_snapshot, name) => ({ available: name === 'log.crash', command: ['log'], flags: [], helpHash: '' }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: JSON.stringify({
        schemaVersion: '1.0.0', logType: 'js_crash',
        'key-report': { 'basic-info': {}, threads: [{ role: 'fault', frames: ['#00 at foo (entry/src/main/ets/pages/Index.ets:7:3)'] }] }
      }) };
    }
  };
  const runner = new ProcessRunner();
  try {
    const tool = await prepareCrashInspectTool(root, resolver, { identity: 'fixture', tools: {} }, 1,
      async () => {}, signal());
    const result = await tool.handler({ path: 'faultlog.txt' }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.equal(result.data.report.topProjectFrame.file, 'entry/src/main/ets/pages/Index.ets');
    assert.equal(result.data.report.topProjectFrame.line, 7);
    assert.ok(commands.some(command => command.startsWith('log --crash --path')));
    await assert.rejects(tool.handler({ path: '../outside.log' }, signal()), /CRASH_PATH/);
    await assert.rejects(tool.handler({ path: 'faultlog.txt', mode: 'stack' }, signal()), /DEVECO_STACK_UNAVAILABLE/);
  } finally { await runner.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('auto-approved capture tool runs without an approval prompt while other tools keep approval', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-approval-'));
  try {
    const registry = new runtime.ToolRegistry({ policy: new runtime.ApprovalPolicy(),
      locks: new runtime.ResourceLocks(root), artifacts: new runtime.ArtifactStore(root, 'thread-approval'),
      autoApprove: descriptor => descriptor.id === 'device.capture' });
    const descriptor = id => ({ id, version: '1.0.0', description: 'fixture', inputSchema: { type: 'object', additionalProperties: false },
      outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 1000, outputLimit: 1024,
      resourceLocks: ['devices'] });
    const binding = { projectRoot: root, targets: [root], executableHash: 'a'.repeat(64), configRevision: 0 };
    registry.register(descriptor('device.capture'), async () => ({ data: { ok: true } }), binding);
    registry.register(descriptor('device.logs'), async () => ({ data: { ok: true } }), binding);
    const allowed = await registry.execute('call-1', 'device.capture', {}, signal());
    assert.equal(allowed.result.status, 'completed');
    const blocked = await registry.execute('call-2', 'device.logs', {}, signal());
    assert.equal(blocked.result.status, 'requiresApproval');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('verify arguments are bounded and the plan is a single argument', () => {
  const args = toolchain.verifyArguments({ testPlan: '打开首页\n点击设置', bundleName: 'com.example.app', device: '127.0.0.1:5555', freshStart: true });
  assert.deepEqual(args, ['verify', '--test-plan', '打开首页\n点击设置', '--bundle-name', 'com.example.app', '--device', '127.0.0.1:5555']);
  assert.ok(toolchain.verifyArguments({ testPlan: 'x', bundleName: 'com.example.app', freshStart: false }).includes('--no-fresh-start'));
  assert.throws(() => toolchain.verifyArguments({ testPlan: '  ', bundleName: 'com.example.app', freshStart: true }), /VERIFY_PLAN_REQUIRED/);
  assert.throws(() => toolchain.verifyArguments({ testPlan: 'x'.repeat(8001), bundleName: 'com.example.app', freshStart: true }), /VERIFY_PLAN_LIMIT/);
  assert.throws(() => toolchain.verifyArguments({ testPlan: 'x', bundleName: 'not a bundle', freshStart: true }), /VERIFY_BUNDLE/);
  assert.throws(() => toolchain.verifyArguments({ testPlan: 'x', bundleName: 'com.example.app', device: 'bad device', freshStart: true }), /VERIFY_DEVICE/);
});

test('verify results keep gaps distinct from failures and tolerate trailing notices', () => {
  const passed = toolchain.parseVerifyResult(JSON.stringify({ success: true, id: 'task-1', successPart: ['打开首页'],
    failPart: [], failType: '' }) + '\nNew docs version 1.3.9 available');
  assert.equal(passed.success, true);
  assert.equal(passed.id, 'task-1');
  assert.equal(toolchain.verifyConclusion(passed), 'passed');
  const failed = toolchain.parseVerifyResult(JSON.stringify({ success: false, failType: 'verification_failed',
    successPart: ['打开首页'], failPart: [{ text: '点击设置后仍是首页' }] }));
  assert.equal(toolchain.verifyConclusion(failed), 'failed');
  assert.deepEqual(failed.failPart, ['点击设置后仍是首页']);
  assert.equal(toolchain.verifyConclusion(toolchain.parseVerifyResult('{"success":false,"failType":"unsupported"}')), 'unsupported');
  assert.equal(toolchain.verifyConclusion(toolchain.parseVerifyResult('{"success":false,"failType":"invalid_plan"}')), 'invalid-plan');
  assert.equal(toolchain.verifyConclusion(toolchain.parseVerifyResult('{"success":false,"failType":"inconclusive"}')), 'incomplete');
  assert.equal(toolchain.verifyConclusion(toolchain.parseVerifyResult('{"success":false,"reason":"未配置多模态模型"}')), 'incomplete');
  assert.ok(toolchain.verifyGaps(toolchain.parseVerifyResult('{"success":false,"failType":"inconclusive"}'))[0].includes('未取得可判定结论'));
  assert.deepEqual(toolchain.verifyGaps(passed), []);
  const wrapped = toolchain.parseVerifyResult(JSON.stringify({ success: false,
    reason: 'UI 意图校验执行失败。请将以下内容原文告知用户，不要修改或补充，告知后立即停止，不要再调用任何工具，不要继续当前任务：「UI 意图校验暂不可用：未配置多模态模型。」' }));
  assert.equal(wrapped.reason, 'UI 意图校验暂不可用：未配置多模态模型。');
  assert.deepEqual(toolchain.verifyLogArguments('task-1', 'error', 5000), ['verify', 'log', '--id', 'task-1', '--search-keywords', 'error', '--max-log-size', '5000']);
  assert.throws(() => toolchain.verifyLogArguments('../escape'), /VERIFY_ID/);
  assert.deepEqual(toolchain.verifyScreenshotArguments('task-1', '/tmp/shots'), ['verify', 'screenshot', '--id', 'task-1', '--save-path', '/tmp/shots']);
});

test('fold states are limited to emulators that report a foldable type', () => {
  assert.deepEqual(toolchain.foldStatesFor('foldable'), ['open', 'half-open', 'close']);
  assert.deepEqual(toolchain.foldStatesFor('triplefold').slice(0, 3), ['single', 'double', 'triple']);
  assert.deepEqual(toolchain.foldStatesFor('phone'), []);
  assert.deepEqual(toolchain.foldStatesFor(undefined), []);
  assert.deepEqual(toolchain.foldArguments('QualLensFold', 'half-open', toolchain.foldStatesFor('foldable')),
    ['emulator', 'fold', 'half-open', '--target', 'QualLensFold']);
  assert.throws(() => toolchain.foldArguments('QualLensFold', 'half', toolchain.foldStatesFor('foldable')), /EMULATOR_FOLD_STATE/);
  const instance = toolchain.emulatorForDevice([{ name: 'QualLensFold', status: 'running', serial: '127.0.0.1:5555',
    deviceType: 'foldable' }], { name: 'QualLensFold', serial: '127.0.0.1:5555', kind: 'emulator' });
  assert.equal(instance.deviceType, 'foldable');
});

test('verify tool records steps, log and screenshots without upgrading gaps', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-verify-tool-'));
  await fs.mkdir(path.join(root, 'AppScope'), { recursive: true });
  await fs.writeFile(path.join(root, 'AppScope/app.json5'), '{ "app": { "bundleName": "com.example.verify" } }\n');
  const commands = [];
  const completed = stdout => ({ status: 'completed', exitCode: 0, truncated: false, stdout, stderr: '' });
  let mode = 'pass';
  const resolver = {
    verify: async () => {},
    capability: async () => ({ available: true, command: [], flags: [], helpHash: '' }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device') return completed(JSON.stringify([{ name: 'Phone', serial: '127.0.0.1:5555', kind: 'emulator' }]));
      if (args[0] === 'verify' && args[1] === '--test-plan') return completed(mode === 'pass'
        ? JSON.stringify({ success: true, id: 'task-1', successPart: ['打开首页'], failPart: [], failType: '' })
        : JSON.stringify({ success: false, id: 'task-2', failType: 'inconclusive', successPart: [], failPart: [] }));
      if (args[0] === 'verify' && args[1] === 'log') return completed('I/App: token=abc123 ok');
      if (args[0] === 'verify' && args[1] === 'screenshot') {
        await fs.writeFile(path.join(args[args.indexOf('--save-path') + 1], 'shot-1.png'), Buffer.alloc(2048, 1));
        return completed('');
      }
      return completed('');
    }
  };
  const runner = new ProcessRunner();
  try {
    const tool = await runtime.prepareVerifyTool(root, resolver, { identity: 'fixture', tools: {} }, 1, async () => {}, signal(), runner);
    const passed = await tool.handler({ testPlan: '打开首页并确认可见' }, signal());
    assert.equal(passed.status, 'completed', JSON.stringify(passed.missing));
    assert.equal(passed.data.conclusion, 'passed');
    assert.equal(passed.data.bundleName, 'com.example.verify');
    assert.deepEqual(passed.data.steps, [{ index: 1, text: '打开首页', result: 'success' }]);
    assert.ok(passed.data.log.file.endsWith('device.log'));
    assert.equal(passed.data.screenshots.length, 1);
    assert.ok(!passed.data.markdown.includes('abc123'), '设备日志必须脱敏');
    mode = 'inconclusive';
    const gap = await tool.handler({ testPlan: '打开首页并确认可见' }, signal());
    assert.equal(gap.status, 'incomplete');
    assert.equal(gap.data.conclusion, 'incomplete');
    assert.ok(gap.missing.some(item => item.includes('未取得可判定结论')));
    await assert.rejects(tool.handler({ testPlan: 'x', bundleName: 'not a bundle' }, signal()), /VERIFY_BUNDLE/);
    assert.ok(commands.some(command => command.startsWith('verify --test-plan')));
  } finally { await runner.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('capture theme both records a light and a dark series and restores the original view mode', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-theme-'));
  // Real 8×8 white and dark PNGs: the luminance check must see a real change.
  const lightPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGP4jwMwDC0JALoev0Ewkwr8AAAAAElFTkSuQmCC', 'base64');
  const darkPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGMQwQEYhpYEAN0TDwGnz5/SAAAAAElFTkSuQmCC', 'base64');
  const commands = [];
  let viewmode = 'light';
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'device' && args[1] === 'viewmode') {
        if (args[2] !== 'light' && args[2] !== 'dark') return { status: 'completed', exitCode: 0, truncated: false,
          stderr: '', stdout: viewmode };
        viewmode = args[2];
        return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: '' };
      }
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify({ type: 'root', bounds: '[0,0][1080,2340]' }) };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        const target = args[index + 1];
        await fs.writeFile(target, Buffer.concat([target.includes('dark-') ? darkPng : lightPng, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ theme: 'both' }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.deepEqual(result.data.themes, ['light', 'dark']);
    assert.equal(result.data.files.length, 2);
    assert.deepEqual(result.data.files.map(file => file.theme), ['light', 'dark']);
    assert.ok(result.data.files.every(file => file.file.includes(`${file.theme}-`)));
    assert.ok(commands.includes('device viewmode dark --device 127.0.0.1:5555'));
    assert.equal(viewmode, 'light', 'the original view mode is restored after the dark series');
    assert.ok(result.data.deviceNotes.some(note => note.includes('已恢复设备主题')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('capture can reset the target app before the first screen', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-reset-'));
  await fs.mkdir(path.join(root, 'AppScope'), { recursive: true });
  await fs.writeFile(path.join(root, 'AppScope', 'app.json5'), '{ "app": { "bundleName": "com.example.demo" } }');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify({ type: 'root', bounds: '[0,0][1080,2340]' }) };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        await fs.writeFile(args[index + 1], Buffer.concat([png, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ resetState: 'clear-data' }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.ok(commands.some(command => command.startsWith('device app cleardata --bundle com.example.demo')));
    // 重置必须发生在启动与首屏截图之前，否则首屏仍是上一轮状态。
    assert.ok(commands.indexOf(commands.find(command => command.startsWith('device app cleardata'))) <
      commands.indexOf(commands.find(command => command.startsWith('run --skip-build'))));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('capture stabilizes rotation and the screen-off timeout, then restores both', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-stabilize-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify({ type: 'root', bounds: '[0,0][1080,2340]' }) };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        await fs.writeFile(args[index + 1], Buffer.concat([png, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ stabilize: true }, signal());
    assert.equal(result.status, 'completed', JSON.stringify(result.missing));
    assert.ok(commands.includes('device screen rotation-lock on --device 127.0.0.1:5555'));
    assert.ok(commands.includes('device screen sleeptime 600000 --device 127.0.0.1:5555'));
    assert.ok(commands.includes('device screen rotation-lock off --device 127.0.0.1:5555'));
    assert.ok(commands.includes('device screen sleeptime 30000 --device 127.0.0.1:5555'));
    assert.ok(result.data.deviceNotes.some(note => note.includes('原状态不可读')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('design verify keeps the same layout in both themes instead of deduplicating across themes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-design-theme-'));
  const dump = JSON.stringify({ type: 'root', bounds: '[0,0][1080,2340]', children: [
    { type: 'WindowScene', bounds: '[0,80][1080,2280]', children: [
      { type: 'Button', text: '登录', clickable: true, bounds: '[100,200][400,320]' }
    ] }
  ] });
  let viewmode = 'light';
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'device' && args[1] === 'viewmode') {
        if (args[2] !== 'light' && args[2] !== 'dark') return { status: 'completed', exitCode: 0, truncated: false,
          stderr: '', stdout: viewmode };
        viewmode = args[2];
        return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: '' };
      }
      if (args[0] === 'device' && args[1] === 'app') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ bundleName: 'com.example.demo' }]) };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: dump };
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareDesignVerifyTool(root, resolver, { identity: 'fixture', tools: {} }, 1,
      async () => {}, signal());
    const result = await tool.handler({ theme: 'both', launch: false, density: 480 }, signal());
    assert.deepEqual(result.data.themes, ['light', 'dark']);
    assert.equal(result.data.screens.length, 2);
    assert.deepEqual(result.data.screens.map(screen => screen.theme), ['light', 'dark']);
    assert.ok(result.data.screens.every(screen => screen.trusted));
    assert.ok(result.data.entries.every(entry => entry.theme === 'light' || entry.theme === 'dark'));
    assert.equal(viewmode, 'light');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('DevEco Testing arguments are bounded and the report is parsed without inferring a verdict', () => {
  assert.deepEqual(toolchain.testingRunArguments({ service: 'MemLeakTest', bundleName: 'com.example.app',
    device: '127.0.0.1:5555', duration: 10 }),
  ['testing', 'run', 'MemLeakTest', '--package', 'com.example.app', '--sn', '127.0.0.1:5555', '--yes', '--duration', '10']);
  assert.deepEqual(toolchain.testingRunArguments({ service: 'StandardTest', bundleName: 'com.example.app',
    device: 'serial', type: 'performance,stability' }).slice(-2), ['--type', 'performance,stability']);
  assert.throws(() => toolchain.testingRunArguments({ service: 'bad service', bundleName: 'com.example.app', device: 's' }), /TESTING_SERVICE/);
  assert.throws(() => toolchain.testingRunArguments({ service: 'X', bundleName: 'nope', device: 's' }), /TESTING_BUNDLE/);
  assert.throws(() => toolchain.testingRunArguments({ service: 'X', bundleName: 'com.example.app', device: 's', duration: 0 }), /TESTING_DURATION/);
  assert.throws(() => toolchain.testingRunArguments({ service: 'X', bundleName: 'com.example.app', device: 's', type: 'Bad Type' }), /TESTING_TYPE/);
  const parsed = toolchain.parseTestingRun('[TASK_START] taskId=abc123\n测试应用：com.example.app\n测试时长：10 分钟\n[REPORT] 报告已生成：reports/run-1');
  assert.equal(parsed.taskId, 'abc123');
  assert.equal(parsed.reportGenerated, true);
  assert.equal(parsed.reportDir, 'reports/run-1');
  assert.equal(parsed.hasError, false);
  const failed = toolchain.parseTestingRun('[ERROR] 5400001 服务启动失败');
  assert.equal(failed.hasError, true);
  const rows = toolchain.parseTestingList('| 服务 | ServiceKey | 版本 | 最新 | 状态 |\n| 内存 | MemLeakTest | 1.0.0 | 1.0.1 | Outdated |');
  assert.deepEqual(rows, [{ service: '内存', serviceKey: 'MemLeakTest', status: 'Outdated', version: '1.0.0', latest: '1.0.1' }]);
});

test('environment controls build fixed commands and reject out-of-range values', () => {
  assert.deepEqual(toolchain.networkSimArguments({ action: 'start', device: '127.0.0.1:5555', id: 3 }),
    ['device', 'network-sim', 'start', '--device', '127.0.0.1:5555', '--id', '3']);
  assert.deepEqual(toolchain.networkSimArguments({ action: 'stop', device: '127.0.0.1:5555' }),
    ['device', 'network-sim', 'stop', '--device', '127.0.0.1:5555']);
  assert.throws(() => toolchain.networkSimArguments({ action: 'start', device: 's' }), /NETWORK_SCENARIO/);
  assert.deepEqual(toolchain.locationArguments({ action: 'set', device: 's', latitude: 39.9, longitude: 116.4 }),
    ['device', 'location', 'set', '--latitude', '39.9', '--longitude', '116.4', '--device', 's']);
  assert.deepEqual(toolchain.locationArguments({ action: 'clear', device: 's' }), ['device', 'location', 'disable', '--device', 's']);
  assert.throws(() => toolchain.locationArguments({ action: 'set', device: 's', latitude: 91, longitude: 0 }), /LOCATION_LATITUDE/);
  assert.throws(() => toolchain.locationArguments({ action: 'set', device: 's', latitude: 0, longitude: 181 }), /LOCATION_LONGITUDE/);
  assert.deepEqual(toolchain.emulatorCreateArguments({ name: 'phone-api26', imageRoot: '/opt/images/26' }),
    ['emulator', 'create', 'phone-api26', '--image-root', '/opt/images/26']);
  assert.throws(() => toolchain.emulatorCreateArguments({ name: '-bad', imageRoot: '/opt' }), /EMULATOR_NAME/);
});

test('verify preconditions enable weak network and location, then restore them after the plan', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-verify-pre-'));
  await fs.mkdir(path.join(root, 'AppScope'), { recursive: true });
  await fs.writeFile(path.join(root, 'AppScope', 'app.json5'), '{ "app": { "bundleName": "com.example.demo" } }');
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true, command: [], flags: [], helpHash: '' }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone', serial: '127.0.0.1:5555', kind: 'device' }]) };
      return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: '[TASK_START] taskId=verify-1' };
    }
  };
  try {
    const tool = await runtime.prepareVerifyTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    for (const coordinate of [{ locationLatitude: 0 }, { locationLongitude: 0 }])
      await assert.rejects(tool.handler({ testPlan: '打开首页', ...coordinate }, signal()), /VERIFY_LOCATION_PAIR/);
    assert.deepEqual(commands, []);
    const result = await tool.handler({ testPlan: '打开首页', networkScenarioId: 3, locationLatitude: 39.9,
      locationLongitude: 116.4 }, signal());
    assert.ok(commands.includes('device network-sim start --device 127.0.0.1:5555 --id 3'));
    assert.ok(commands.includes('device network-sim stop --device 127.0.0.1:5555'));
    assert.ok(commands.includes('device location set --latitude 39.9 --longitude 116.4 --device 127.0.0.1:5555'));
    assert.ok(commands.includes('device location disable --device 127.0.0.1:5555'));
    const verifyAt = commands.findIndex(command => command.startsWith('verify --test-plan'));
    assert.ok(commands.findIndex(command => command.startsWith('device network-sim start')) < verifyAt);
    assert.ok(commands.findIndex(command => command.startsWith('device network-sim stop')) > verifyAt);
    assert.deepEqual(result.data.preconditions, ['弱网场景 3 已启用', '模拟定位 39.9,116.4 已启用']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('passthrough testing capability is probed from the root help, not a forwarded --help', async () => {
  const calls = [];
  const runner = { run: async command => {
    calls.push(command.args.join(' '));
    return { status: 'completed', exitCode: 0, truncated: false, stderr: '',
      stdout: 'Usage: devecocli [options] [command]\n\nCommands:\n  testing        Run DevEco Testing CLI commands\n  build          Build\n' };
  } };
  const resolver = new ToolchainResolver(runner);
  const snapshot = { identity: 'fixture', tools: {
    cli: { realPath: '/opt/bin/devecocli', version: '1.3.10' },
    node: { realPath: process.execPath, version: 'v22.0.0' }
  } };
  const list = await resolver.capability(snapshot, 'testing.list', signal());
  assert.equal(list.available, true);
  assert.deepEqual(calls, ['--help'], 'the root help is used instead of forwarding --help to the client');
  const missing = await new ToolchainResolver({ run: async () => ({ status: 'completed', exitCode: 0,
    truncated: false, stderr: '', stdout: 'Commands:\n  build  Build\n' }) }).capability(snapshot, 'testing.run', signal());
  assert.equal(missing.available, false);
  assert.equal(missing.reason, 'CAPABILITY_UNVERIFIED');
});


test('capture reports a theme that never applied instead of labelling identical screenshots', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-capture-same-theme-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const resolver = {
    capability: async () => ({ available: true }),
    cli: async (_snapshot, args) => {
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone 26', serial: '127.0.0.1:5555', kind: 'emulator' }]) };
      if (args[0] === 'device' && args[1] === 'viewmode') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: args[2] === 'light' || args[2] === 'dark' ? '' : 'light' };
      if (args[0] === 'ui' && args[1] === 'layout') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify({ type: 'root', bounds: '[0,0][1080,2340]' }) };
      if (args[0] === 'ui' && args[1] === 'screenshot') {
        const index = args.indexOf('--path');
        // The same bytes for both themes: the device accepted `viewmode` but nothing changed.
        await fs.writeFile(args[index + 1], Buffer.concat([png, Buffer.alloc(2048)]));
      }
      return { status: 'completed', exitCode: 0, truncated: false, stdout: '', stderr: '' };
    }
  };
  try {
    const tool = await runtime.prepareCaptureTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ theme: 'both' }, signal());
    assert.equal(result.status, 'incomplete');
    assert.ok(result.missing.some(text => text.includes('浅色与深色截图完全相同')), JSON.stringify(result.missing));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('DevEco Testing run returns the report directory without calling it a pass', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-testing-'));
  const report = path.join(root, 'report-1');
  await fs.mkdir(report);
  await fs.writeFile(path.join(report, 'summary.json'), '{"ok":true}');
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true, command: [], flags: [], helpHash: '' }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone', serial: '127.0.0.1:5555', kind: 'device' }]) };
      return { status: 'completed', exitCode: 0, truncated: false, stderr: '',
        stdout: `[TASK_START] taskId=task-9\n测试应用：com.example.app\n[REPORT] 报告已生成：${report}` };
    }
  };
  try {
    const tool = await runtime.prepareTestingTool('test.serviceRun', root, resolver, { identity: 'fixture' },
      1, async () => {}, signal());
    const result = await tool.handler({ service: 'MemLeakTest', bundleName: 'com.example.app', duration: 5 }, signal());
    assert.ok(commands.includes('testing run MemLeakTest --package com.example.app --sn 127.0.0.1:5555 --yes --duration 5'));
    assert.equal(result.data.taskId, 'task-9');
    assert.equal(result.data.reportDir, report);
    assert.deepEqual(result.data.reportFiles, [{ name: 'summary.json', bytes: 11 }]);
    // Exit code 0 is not a pass: the report has to be read.
    assert.equal(result.data.conclusion, 'inconclusive');
    assert.equal(result.status, 'incomplete');
    assert.ok(result.missing.some(text => text.includes('服务结论需读取报告')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('weak-network start reports the applied scenario and device', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-network-'));
  const commands = [];
  const resolver = {
    capability: async () => ({ available: true, command: [], flags: [], helpHash: '' }),
    cli: async (_snapshot, args) => {
      commands.push(args.join(' '));
      if (args[0] === 'device' && args[1] === 'list') return { status: 'completed', exitCode: 0, truncated: false,
        stderr: '', stdout: JSON.stringify([{ name: 'Phone', serial: '127.0.0.1:5555', kind: 'device' }]) };
      return { status: 'completed', exitCode: 0, truncated: false, stderr: '', stdout: 'Network simulation started.' };
    }
  };
  try {
    const tool = await runtime.prepareEnvironmentTool(root, resolver, { identity: 'fixture' }, 1, async () => {}, signal());
    const result = await tool.handler({ action: 'network-start', scenarioId: 5 }, signal());
    assert.ok(commands.includes('device network-sim start --device 127.0.0.1:5555 --id 5'));
    assert.equal(result.status, 'completed');
    assert.equal(result.data.action, 'network-start');
    assert.match(result.data.output, /Network simulation started/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
