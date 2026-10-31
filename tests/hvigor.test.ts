import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverParser } from '../packages/core/src/parser.js';
import { ohmateQuality, type TaskRegistration } from '../packages/hvigor-plugin/src/index.js';

test('构建依赖质量任务；缓存只复用当前输入，篡改报告和配置变化必须重查', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-hvigor-test-'));
  const root = path.join(temp, 'project');
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const tasks: TaskRegistration[] = [];
    let selectedProduct = 'default', buildMode = 'debug';
    ohmateQuality({ product: 'default' }).apply({
      getNodeDir: () => ({ filePath: root }), registerTask: task => { tasks.push(task); },
      getContext: () => ({ getCurrentProduct: () => ({ getProductName: () => selectedProduct }), getBuildMode: () => buildMode }),
      getAllTasks: () => ['assembleHap', 'assembleApp'].map(name => ({ getName: () => name }))
    });
    const aggregate = tasks.find(t => t.name === 'ohmateQuality')!;
    assert.deepEqual(typeof aggregate.postDependencies === 'function' ? aggregate.postDependencies() : aggregate.postDependencies,
      ['PreBuildApp']);
    const scan = tasks[0];
    await scan.run();
    const report = path.join(root, '.ohmate/reports/scan.json');
    const first = JSON.parse(await fs.readFile(report, 'utf8'));
    assert.equal(first.data?.scanScope, 'project');
    await scan.run();
    assert.equal(JSON.parse(await fs.readFile(report, 'utf8')).runId, first.runId);
    const resource = path.join(root, 'entry/src/main/resources/base/element/string.json');
    const originalResource = await fs.readFile(resource, 'utf8');
    await fs.writeFile(resource, originalResource + '\n');
    await scan.run();
    assert.notEqual(JSON.parse(await fs.readFile(report, 'utf8')).runId, first.runId, '资源变化必须使质量缓存失效');
    await fs.writeFile(resource, originalResource);
    buildMode = 'release';
    await scan.run();
    assert.equal(JSON.parse(await fs.readFile(report, 'utf8')).environment.buildMode, 'release');
    selectedProduct = 'nonexistent';
    await assert.rejects(scan.run(), /PRODUCT/);
    selectedProduct = 'default'; buildMode = 'debug';
    await fs.writeFile(report, '{}');
    await scan.run();
    assert.notEqual(JSON.parse(await fs.readFile(report, 'utf8')).runId, first.runId);
    await fs.writeFile(path.join(root, 'ohmate.config.json5'), '{maxDepth: 1}');
    await scan.run();
    const configured = JSON.parse(await fs.readFile(report, 'utf8'));
    assert.notEqual(configured.environment.contextHash, first.environment.contextHash);
    const source = path.join(root, 'entry/src/main/ets/pages/Index.ets');
    const original = await fs.readFile(source, 'utf8');
    await fs.writeFile(source, '@ComponentV2\nstruct Sample {\n @Local count: number = 0;\n' +
      ' build() { Text(this.count.toString()) }\n update(): void { this.count = this.count; }\n}');
    await assert.rejects(scan.run(), /QUALITY/);
    assert.match(await fs.readFile(path.join(root, '.ohmate/reports/scan.junit.xml'), 'utf8'), /<failure/);
    await fs.writeFile(source, original);
    await fs.writeFile(path.join(root, 'ohmate.config.json5'), '{maxDepth: 5}');
    await scan.run();
    assert.match(await fs.readFile(path.join(root, '.ohmate/reports/scan.junit.xml'), 'utf8'), /failures="0"/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('同一TypeScript版本的不同ETS SDK快照也必须使Hvigor缓存失效', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-parser-cache-'));
  const root = path.join(temp, 'project'), parser = path.join(temp, 'parser');
  const previous = process.env.OHMATE_ARKTS_PARSER;
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const registrations: TaskRegistration[] = [];
    ohmateQuality().apply({ getNodeDir: () => ({ filePath: root }), registerTask: task => { registrations.push(task); } });
    await registrations[0].run();
    const report = path.join(root, '.ohmate/reports/scan.json');
    const first = JSON.parse(await fs.readFile(report, 'utf8'));
    await fs.mkdir(parser);
    const actual = path.join(process.env.DEVECO_HOME ?? '/Applications/DevEco-Studio.app/Contents',
      'tools/arktsdoc/node_modules/typescript');
    await fs.writeFile(path.join(parser, 'index.js'), `module.exports = require(${JSON.stringify(actual)});`);
    await fs.writeFile(path.join(parser, 'package.json'), '{"main":"index.js","version":"independent-sdk-snapshot"}');
    process.env.OHMATE_ARKTS_PARSER = parser;
    assert.equal(discoverParser().version, first.environment.parserVersion?.split('-')[0]);
    await registrations[0].run();
    const changed = JSON.parse(await fs.readFile(report, 'utf8'));
    assert.notEqual(changed.runId, first.runId, '仅language版本相同不能复用旧SDK结果');
    assert.equal(changed.environment.parserVersion, discoverParser().sdkVersion,
      'SDK身份包含版本与官方组件元数据/解析选项的hash');
  } finally {
    if (previous === undefined) delete process.env.OHMATE_ARKTS_PARSER; else process.env.OHMATE_ARKTS_PARSER = previous;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
