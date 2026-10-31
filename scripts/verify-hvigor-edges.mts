import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';
import { docs, discoverFiles, type DocsData } from '../packages/core/src/index.js';
import { verifyExamples } from '../packages/hvigor-plugin/src/examples.js';
import { ohmateQuality, type TaskRegistration } from '../packages/hvigor-plugin/src/index.js';

const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-hvigor-edges-'));
const root = path.join(temp, 'project'), output = path.resolve('build/hvigor-edges');
await fs.mkdir(output, { recursive: true });
await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
  filter: source => !source.split(path.sep).some(p => ['build', '.git', '.idea', '.ohmate', '.hvigor'].includes(p)) });
const cases: string[] = [], identities: { name: string; runId: string; environment: unknown }[] = [];
async function run(name: string, product = 'default', mode = 'debug') {
  const result = await new Promise<{ code: number; log: string }>((resolve, reject) => {
    const child = spawn(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
      'ohmateScan', '--mode', 'project', '-p', `product=${product}`, '-p', `buildMode=${mode}`, '--no-daemon'],
      { cwd: root, env: { ...process.env, DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'),
        JAVA_HOME: path.join(home, 'jbr/Contents/Home') } });
    let log = '';
    const timeout = setTimeout(() => child.kill('SIGTERM'), 60000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => {
      if (log.length < 1024 * 1024) log += String(data).slice(0, 1024 * 1024 - log.length);
    });
    child.on('error', reject); child.on('close', code => { clearTimeout(timeout); resolve({ code: code ?? 1, log }); });
  });
  await fs.writeFile(path.join(output, `${name}.log`), result.log);
  assert.equal(result.code, 0, result.log.slice(-4000));
  const report = JSON.parse(await fs.readFile(path.join(root, '.ohmate/reports/scan.json'), 'utf8'));
  identities.push({ name, runId: report.runId, environment: report.environment });
  return report;
}
async function changed(name: string, mutate: () => Promise<unknown>, product = 'default', mode = 'debug') {
  const previous = identities.at(-1)!.runId;
  await mutate(); const report = await run(name, product, mode);
  assert.notEqual(report.runId, previous, `${name} 必须使缓存失效`);
  cases.push(name); console.log(`${name}: passed`); return report;
}
try {
  await applyIntegration(root, await integrationPlan(root, { product: 'default' }));
  const first = await run('initial'), repeated = await run('repeat');
  assert.equal(repeated.runId, first.runId); cases.push('same-input-cache-hit');
  await changed('source-invalidation', () => fs.appendFile(path.join(root, 'entry/src/main/ets/pages/Index.ets'), '\n// cache identity\n'));
  await changed('configuration-invalidation', () => fs.writeFile(path.join(root, 'ohmate.config.json5'), '{maxDepth: 10}'));
  const profile = path.join(root, 'build-profile.json5');
  const original = await fs.readFile(profile, 'utf8');
  const moduleProfile = path.join(root, 'entry/build-profile.json5');
  const moduleOriginal = await fs.readFile(moduleProfile, 'utf8');
  await changed('target-invalidation', async () => {
    await fs.writeFile(moduleProfile, moduleOriginal.replace('"targets": [', '"targets": [{"name":"alternate"},'));
    await fs.writeFile(profile, original.replace(/("targets":\s*\[\s*\{\s*"name"\s*:\s*)"default"/, '$1"alternate"'));
  });
  await fs.writeFile(moduleProfile, moduleOriginal);
  await fs.writeFile(profile, original);
  await run('target-restored');
  await changed('build-mode-invalidation', async () => {}, 'default', 'release');
  const alternate = original.replace('"products": [', '"products": [{"name":"alternate","compatibleSdkVersion":"26.0.0",' +
    '"targetSdkVersion":"26.0.0","runtimeOS":"HarmonyOS"},').replace('"applyToProducts": [', '"applyToProducts": ["alternate",');
  await changed('product-invalidation', () => fs.writeFile(profile, alternate), 'alternate');
  await fs.writeFile(profile, alternate.replace(/"targetSdkVersion"\s*:\s*"26.0.0"/g,
    '"targetSdkVersion":"20.0.0"').replace(/"compatibleSdkVersion"\s*:\s*"26.0.0"/g, '"compatibleSdkVersion":"20.0.0"'));
  const registrations: TaskRegistration[] = [];
  ohmateQuality({ product: 'default' }).apply({ getNodeDir: () => ({ filePath: root }),
    getContext: () => ({ getCurrentProduct: () => ({ getProductName: () => 'alternate' }), getBuildMode: () => 'debug' }),
    registerTask: task => { registrations.push(task); } });
  await registrations.find(t => t.name === 'ohmateScan')!.run();
  const apiChanged = JSON.parse(await fs.readFile(path.join(root, '.ohmate/reports/scan.json'), 'utf8'));
  assert.notEqual(apiChanged.runId, identities.at(-1)!.runId);
  assert.equal(apiChanged.environment.targetApi, 20); cases.push('standalone-api-invalidation');
  await fs.writeFile(profile, original);
  await run('api-restored');
  const bundle = path.join(root, '.ohmate/hvigor-plugin.cjs'), bundleText = await fs.readFile(bundle, 'utf8');
  for (const [constant, version] of [['RULE_VERSION', '0.1.1'], ['CORE_VERSION', '0.1.1'], ['SCHEMA_VERSION', '1.1']] as const) {
    const needle = new RegExp(`var ${constant} = "[^"]+";`);
    assert.ok(needle.test(bundleText));
    await changed(`${constant.toLowerCase()}-invalidation`,
      () => fs.writeFile(bundle, bundleText.replace(needle, `var ${constant} = "${version}";`)));
    await fs.writeFile(bundle, bundleText); await run(`${constant.toLowerCase()}-restored`);
  }
  await changed('corrupt-report-invalidation', () => fs.writeFile(path.join(root, '.ohmate/reports/scan.json'), '{}'));
  const snapshots = await discoverFiles(root);
  for (const [name, invalid] of [['example-compile-failure', '\nMissingVerificationSymbol();\n'],
    ['example-missing-dependency', "\nimport { missing } from './missing-dependency';\n"]] as const) {
    const report = await docs({ projectRoot: root, files: snapshots.files, targetApi: 26 });
    (report.data as DocsData).examples[0].text += invalid;
    const compiled = await verifyExamples(root, report);
    await fs.writeFile(path.join(output, `${name}.log`), compiled.log);
    assert.notEqual(compiled.exitCode, 0); assert.equal(report.status, 'failed');
    assert.ok(compiled.examples.every(e => e.status === 'failed' || e.status === 'unsupported'));
    cases.push(name); console.log(`${name}: passed`);
  }
  const command = spawnSync('which', ['devecocli'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(path.isAbsolute(command));
  const marker = path.join(temp, 'compile.pid'), wrapper = path.join(temp, 'compile.sh');
  const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
  await fs.writeFile(wrapper, `#!/bin/sh\nprintf '%s' "$$" > ${quote(marker)}\nexec ${quote(command)} "$@"\n`, { mode: 0o700 });
  const report = await docs({ projectRoot: root, files: snapshots.files, targetApi: 26 });
  const abort = new AbortController();
  const compilation = verifyExamples(root, report, { signal: abort.signal, command: wrapper });
  const rejected = assert.rejects(compilation, /CANCELLED/);
  const deadline = Date.now() + 20000;
  let pid = 0;
  while (Date.now() < deadline) {
    pid = Number(await fs.readFile(marker, 'utf8').catch(() => '0'));
    if (pid) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(pid, '必须实际启动官方构建入口再取消');
  abort.abort(); await rejected;
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
  assert.ok((report.data as DocsData).examples.every(e => e.status !== 'passed'));
  cases.push('running-real-compile-cancellation'); console.log('running-real-compile-cancellation: passed');
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed', cases, identities,
    cancelledPid: pid, limitations: ['规则/Core/schema变化在临时包中注入版本常量，验证真实Hvigor缓存身份，不代表另一个已发行版本',
      'API20使用真实插件公开任务函数独立调用，只检查扫描缓存，不代表API20 Hvigor宿主或SDK编译通过'] }, null, 2));
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', cases, identities, error: String(error) }, null, 2));
  throw error;
} finally { await fs.rm(temp, { recursive: true, force: true }); }
