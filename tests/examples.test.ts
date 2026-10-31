import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { docs, discoverFiles } from '../packages/core/src/index.js';
import { contentHash } from '../packages/contracts/src/index.js';
import { exampleCompilePlan, verifyExamples, copyExampleBuildDependency } from '../packages/hvigor-plugin/src/examples.js';
import { ohmateQuality } from '../packages/hvigor-plugin/src/index.js';

test('真实示例编译计划必须覆盖全部支持项，只能在模块内生成入口', async () => {
  const source = 'export function add(a: number, b: number): number { return a+b; }';
  const run = await docs({ projectRoot: process.cwd(), files: [{
    file: 'entry/src/main/ets/utils/math.ets', text: source, revision: '1', contentHash: contentHash(source)
  }] });
  const plan = exampleCompilePlan(run);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].modulePath, 'entry');
  assert.equal(plan[0].examples.length, 1);
  assert.match(plan[0].entryText, /import \{ OHMate_/);
  assert.match(plan[0].entryText, /Example0\(\)/);
  assert.ok(!plan[0].entryText.includes('verifyContract()'));
  (run.data as any).examples[0].file = '../outside.ets';
  assert.throws(() => exampleCompilePlan(run), /PATH/);
});
test('Hvigor配置阶段只注册任务，required不能在未执行情况下返回通过', async () => {
  const registered: { name: string; run: () => Promise<void>; dependencies?: string[] }[] = [];
  const plugin = ohmateQuality();
  plugin.apply({ getNodeDir: () => ({ filePath: '/missing' }), registerTask: task => { registered.push(task); } });
  assert.deepEqual(registered.map(t => t.name), ['ohmateScan', 'ohmateDocs', 'ohmateVerifyExamples', 'ohmateBuildPolicy', 'ohmateQuality']);
  assert.deepEqual(registered.at(-1)!.dependencies, ['ohmateScan', 'ohmateDocs']);
  await assert.rejects(registered[0].run(), /CONTEXT/);
});
test('提取后的源码变化拒绝编译旧示例，不得调用构建进程', async () => {
  const root = path.resolve('tests/fixtures/OHMateIdeFixture');
  const snapshots = await discoverFiles(root);
  const run = await docs({ projectRoot: root, files: snapshots.files });
  run.evidence[0].contentHash = 'old';
  await assert.rejects(verifyExamples(root, run, { command: '/no-such-command' }), /STALE/);
});
test('示例隔离保留仓库外层构建插件原字节，不改用户源码且拒绝符号链接', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-example-dependency-'));
  try {
    const root = path.join(temp, 'source'), scratch = path.join(temp, 'scratch');
    await fs.mkdir(root); await fs.mkdir(scratch);
    const text = "import { ohmateQuality } from '../hvigor-plugin.cjs';\nexport default { plugins: [ohmateQuality()] };";
    await fs.writeFile(path.join(root, 'hvigorfile.ts'), text);
    await fs.writeFile(path.join(scratch, 'hvigorfile.ts'), text);
    const bytes = Buffer.from('module.exports={ohmateQuality:()=>({})};');
    await fs.writeFile(path.join(temp, 'hvigor-plugin.cjs'), bytes);
    await copyExampleBuildDependency(root, scratch);
    assert.equal(await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8'), text);
    assert.deepEqual(await fs.readFile(path.join(scratch, '.ohmate-example-build/hvigor-plugin.cjs')), bytes);
    assert.match(await fs.readFile(path.join(scratch, 'hvigorfile.ts'), 'utf8'), /\.ohmate-example-build/);
    await fs.writeFile(path.join(scratch, 'hvigorfile.ts'), text);
    await fs.unlink(path.join(temp, 'hvigor-plugin.cjs'));
    await fs.symlink(path.join(root, 'hvigorfile.ts'), path.join(temp, 'hvigor-plugin.cjs'));
    await assert.rejects(copyExampleBuildDependency(root, scratch), /BUILD_DEPENDENCY/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
