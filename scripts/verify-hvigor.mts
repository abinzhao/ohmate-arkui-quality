// 独立 ESM 入口，在临时真实工程执行 Hvigor。
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';

const home = process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-hvigor-host-'));
const root = path.join(temp, 'project');
const output = path.resolve('build/hvigor-verification');
await fs.mkdir(output, { recursive: true });
await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
  filter: source => !source.split(path.sep).some(p => ['build', '.git', '.idea', '.ohmate', '.hvigor'].includes(p)) });
async function run(name: string, args: string[], expected = 0) {
  const result = await new Promise<{ code: number; log: string }>((resolve, reject) => {
    const child = spawn(path.join(home, 'tools/node/bin/node'), [path.join(home, 'tools/hvigor/bin/hvigorw.js'),
      ...args, '--no-daemon'], { cwd: root, env: { ...process.env,
        DEVECO_HOME: home, DEVECO_SDK_HOME: path.join(home, 'sdk'), JAVA_HOME: path.join(home, 'jbr/Contents/Home') } });
    let log = '';
    child.stdout.on('data', data => { log += String(data); });
    child.stderr.on('data', data => { log += String(data); });
    child.on('error', reject); child.on('close', code => resolve({ code: code ?? 1, log }));
  });
  await fs.writeFile(path.join(output, `${name}.log`), result.log);
  console.log(`${name}: exit ${result.code}`);
  if (expected === 0) assert.equal(result.code, 0, result.log.slice(-4000));
  else assert.notEqual(result.code, 0);
  return result.log;
}
try {
  await applyIntegration(root, await integrationPlan(root, { product: 'default' }));
  const tree = await run('task-tree', ['taskTree', '--mode', 'project', '-p', 'product=default']);
  assert.match(tree, /assembleApp/);
  const quality = await run('quality', ['ohmateQuality', '--mode', 'project', '-p', 'product=default']);
  assert.match(quality, /ohmateQuality/);
  const second = await run('repeat', ['ohmateQuality', '--mode', 'project', '-p', 'product=default']);
  assert.match(second, /OHMate UP-TO-DATE/);
  await run('examples', ['ohmateVerifyExamples', '--mode', 'project', '-p', 'product=default']);
  const file = path.join(root, 'entry/src/main/ets/pages/Index.ets');
  const original = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, '@Entry\n@ComponentV2\nstruct Sample {\n @Local count: number = 0;\n' +
    ' build() { Text(this.count.toString()) }\n update(): void { this.count = this.count; }\n}');
  const failed = await run('required-block', ['assembleApp', '--mode', 'project', '-p', 'product=default'], 1);
  assert.match(failed, /QUALITY/);
  assert.ok(!failed.includes('Finished :entry:default@CompileArkTS'));
  await fs.writeFile(file, original);
  await run('build', ['assembleApp', '--mode', 'project', '-p', 'product=default', '-p', 'buildMode=debug']);
  await fs.writeFile(file, '@Entry\n@ComponentV2\nstruct Sample {\n @Local count: number = 0;\n' +
    ' build() { Text(this.count.toString()) }\n update(): void { this.count = this.count; }\n}');
  const moduleFailed = await run('module-required-block', ['assembleHap', '--mode', 'module',
    '-p', 'module=entry@default', '-p', 'product=default'], 1);
  assert.match(moduleFailed, /QUALITY/);
  assert.ok(!moduleFailed.includes('Finished :entry:default@CompileArkTS'));
  await fs.writeFile(file, original);
  await run('module-build', ['assembleHap', '--mode', 'module', '-p', 'module=entry@default', '-p', 'product=default']);
  const profile = path.join(root, 'build-profile.json5');
  const text = await fs.readFile(profile, 'utf8');
  // 有意保持接入时记录 default，实际命令选择 alternate；报告必须跟随真实构建身份。
  await fs.writeFile(profile, text.replace('"products": [', '"products": [{"name":"alternate","compatibleSdkVersion":"26.0.0",' +
    '"targetSdkVersion":"26.0.0","runtimeOS":"HarmonyOS"},').replace('"applyToProducts": [', '"applyToProducts": ["alternate",'));
  await run('alternate-product', ['ohmateQuality', '--mode', 'project', '-p', 'product=alternate', '-p', 'buildMode=release']);
  const alternate = JSON.parse(await fs.readFile(path.join(root, '.ohmate/reports/scan.json'), 'utf8'));
  assert.equal(alternate.environment.product, 'alternate');
  assert.equal(alternate.environment.buildMode, 'release');
  await fs.cp(path.join(root, '.ohmate/reports'), path.join(output, 'reports'), { recursive: true });
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed', home,
    cases: ['task-tree', 'quality', 'repeat', 'examples', 'required-block', 'build', 'module-required-block', 'module-build',
      'alternate-product'] }, null, 2));
} finally {
  await fs.cp(path.join(root, '.ohmate/reports'), path.join(output, 'reports'), { recursive: true }).catch(() => {});
  await fs.rm(temp, { recursive: true, force: true });
}
