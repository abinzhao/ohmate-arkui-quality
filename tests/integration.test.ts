import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { integrationPlan, integrationPlanHash } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import { startupTemplate } from '../packages/core/src/integration-startup-template.js';
const JSON5 = createRequire(path.resolve('packages/core/package.json'))('json5');
const pagePath = 'entry/src/main/ets/pages/Index.ets';
const startupPath = 'entry/src/main/ets/ohmate/DebugKitStartup.ets';

async function startupFixture(run: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-startup-'));
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    await run(root);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test('单Entry启动计划保留业务生命周期，重复无变化，撤销保留后续用户代码', async () => startupFixture(async root => {
  const original = (await fs.readFile(path.join(root, pagePath), 'utf8')).replace('  build()', `  private visits: number = 0;
  aboutToAppear(): void { this.visits++; }
  aboutToDisappear(): void { this.visits--; }
  onBackPress(): boolean { return this.visits > 5; }
  build()`);
  await fs.writeFile(path.join(root, pagePath), original);
  const plan = await integrationPlan(root, { kitModules: ['entry'] });
  assert.equal(plan.kit.startup?.status, 'planned');
  const page = plan.files.find(f => f.path === pagePath)!;
  assert.ok(page?.newText);
  assert.ok(page.newText.includes('this.visits++'));
  assert.ok(page.newText.includes('this.visits--'));
  assert.ok(page.newText.includes('return this.visits > 5'));
  assert.ok(plan.files.some(f => f.path === startupPath));
  assert.equal(await fs.readFile(path.join(root, pagePath), 'utf8'), original);
  await applyIntegration(root, plan);
  assert.equal((await integrationPlan(root)).files.length, 0);
  await fs.appendFile(path.join(root, pagePath), '\n// later user code');
  await applyIntegration(root, await integrationPlan(root, { kitModules: [] }));
  assert.equal(await fs.readFile(path.join(root, pagePath), 'utf8'), original + '\n// later user code');
  await assert.rejects(fs.stat(path.join(root, startupPath)));
}));

test('启动点拒绝修改受管理片段，部分源码写入可恢复；入口变更使计划失效', async () => startupFixture(async root => {
  const plan = await integrationPlan(root, { kitModules: ['entry'] });
  const page = plan.files.find(f => f.path === pagePath)!;
  assert.ok(page, '启动点必须属于同一接入事务');
  const ability = path.join(root, 'entry/src/main/ets/entryability/EntryAbility.ets');
  const original = await fs.readFile(ability, 'utf8');
  await fs.appendFile(ability, '\n// changed after preview');
  await assert.rejects(applyIntegration(root, plan), /STALE/);
  await fs.writeFile(ability, original);
  await fs.mkdir(path.join(root, '.ohmate'), { recursive: true });
  await fs.writeFile(path.join(root, page.path), page.newText!);
  await fs.writeFile(path.join(root, '.ohmate/recovery.json'), JSON.stringify(plan));
  await applyIntegration(root, await integrationPlan(root, { action: 'recover' }));
  assert.equal(await fs.readFile(path.join(root, pagePath), 'utf8'), page.expectedText);
  await applyIntegration(root, await integrationPlan(root, { kitModules: ['entry'] }));
  await fs.appendFile(path.join(root, startupPath), '\n// modified helper');
  await assert.rejects(integrationPlan(root, { action: 'remove' }), /CONFLICT/);
}));

test('复杂导航和不确定入口保留源码并明确手动启动，不伪造自动接入', async () => startupFixture(async root => {
  const file = path.join(root, pagePath);
  const original = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, original.replace('Column()', 'Navigation()'));
  let plan = await integrationPlan(root, { kitModules: ['entry'] });
  assert.equal(plan.kit.startup?.status, 'manual');
  assert.ok(plan.kit.startup?.reason);
  assert.ok(!plan.files.some(f => f.path.endsWith('.ets')));
  await fs.writeFile(file, original);
  const ability = path.join(root, 'entry/src/main/ets/entryability/EntryAbility.ets');
  await fs.writeFile(ability, (await fs.readFile(ability, 'utf8')).replace("'pages/Index'", 'this.page'));
  plan = await integrationPlan(root, { kitModules: ['entry'] });
  assert.equal(plan.kit.startup?.status, 'manual');
  assert.ok(!plan.files.some(f => f.path.endsWith('.ets')));
}));

test('启动模板在import/create/attach在途退出时释放资源，返回和正常退出无重复清理', async () => {
  const code = transformSync(startupTemplate, { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve };
  };
  for (const stage of ['import', 'create', 'attach', 'ready']) {
    const pending = deferred();
    const reached = deferred();
    const events: string[] = [];
    let activationEntry: boolean | undefined;
    let windowId: string | undefined;
    const module = { exports: {} as { OhmateStartup: new (...args: any[]) => any } };
    new Function('require', 'module', 'exports', code)(
      () => ({ window: { getLastWindow: async () => ({ getWindowProperties: () => ({ id: 7 }) }) },
        bundleManager: { BundleFlag: { GET_BUNDLE_INFO_DEFAULT: 0 },
          getBundleInfoForSelf: async () => ({ versionName: 'test', versionCode: 1 }) } }), module, module.exports);
    const runtime = { setEnabled: async () => { events.push('enable'); }, dispose: async () => { events.push('dispose-runtime'); } };
    const overlay = { handleBack: () => true, dispose: () => { events.push('dispose-overlay'); } };
    async function wait(at: string) { if (stage === at) { reached.resolve(); await pending.promise; } }
    const kit = {
      createDebugKit: async () => { events.push('create'); await wait('create'); return runtime; },
      attachDebugOverlay: async (_runtime: object, _ui: object, _context: object,
        options: { activationEntry?: boolean; windowId: string }) => {
        activationEntry = options.activationEntry;
        windowId = options.windowId;
        events.push('attach'); await wait('attach'); return overlay;
      }
    };
    const loading = (async () => { await wait('import'); return kit; })();
    const session = new module.exports.OhmateStartup({
      getHostContext: () => ({ applicationInfo: { versionName: 'test', versionCode: 1 } })
    }, 'entry', 'root');
    session.start(loading);
    if (stage === 'ready') {
      // Drain the known async initialization chain, without sleeping or replacing its lifecycle.
      await session.setup;
      assert.equal(session.back(), true);
    } else await reached.promise;
    const cleanup = session.dispose();
    assert.equal(session.dispose(), cleanup);
    pending.resolve();
    await cleanup;
    assert.equal(session.back(), false);
    assert.equal(events.filter(e => e === 'dispose-runtime').length, stage === 'import' ? 0 : 1);
    assert.equal(events.filter(e => e === 'dispose-overlay').length, ['attach', 'ready'].includes(stage) ? 1 : 0);
    assert.equal(events.includes('enable'), false, '启动不能覆盖用户保存的停采选择');
    if (events.includes('attach')) {
      assert.equal(activationEntry, true, '停采状态必须保留显式启用入口');
      assert.equal(windowId, 'window-7', '真实窗口ID必须满足Kit命名契约');
    }
  }
});

test('未保存页面参与启动预览，路径越界与符号链接拒绝读取或恢复', async () => startupFixture(async root => {
  const original = await fs.readFile(path.join(root, pagePath), 'utf8');
  const unsaved = original.replace(/\r\n?/g, '\n') + '\n// unsaved';
  const plan = await integrationPlan(root, { kitModules: ['entry'], sourceFiles: { [pagePath]: unsaved } });
  const page = plan.files.find(f => f.path === pagePath)!;
  assert.equal(page.expectedText, original);
  assert.equal(page.expectedDocumentText, unsaved);
  assert.ok(page.newText?.endsWith('// unsaved'));
  const { integrationPath } = await import('../packages/core/src/integration-files.js');
  await assert.rejects(integrationPath(root, 'entry/src/main/ets/entryability/EntryAbility.ets'), /PATH/);
  await assert.rejects(integrationPath(root, 'ghost/src/main/ets/pages/Index.ets'), /PATH/);
  await assert.rejects(integrationPath(root, 'entry/src/main/ets/pages/../Index.ets'), /PATH/);
  await fs.symlink(path.join(root, 'entry/src/main/ets/pages'), path.join(root, 'entry/src/main/ets/ohmate'));
  await assert.rejects(integrationPlan(root, { kitModules: ['entry'] }), /PATH/);
}));

test('HAR按模块接入保留JSON5注释、原字节与质量独立；重复、撤销及二进制恢复', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-har-integration-'));
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const config = '{ /* user config */ qualityChecks: { enabled: false }, debugKit: { enabled: false, productionProducts: [] } }';
    await fs.writeFile(path.join(root, 'ohmate.config.json5'), config);
    const packageFile = path.join(root, 'entry/oh-package.json5');
    const original = await fs.readFile(packageFile, 'utf8');
    const plan = await integrationPlan(root, { product: 'default', kitModules: ['entry'] });
    assert.equal(plan.kit.available, true);
    const har = plan.files.find(f => f.path.endsWith('.har'))!;
    assert.ok(har, 'Kit接入必须含实际HAR字节');
    assert.equal(har.encoding, 'base64');
    await applyIntegration(root, plan);
    assert.deepEqual(await fs.readFile(path.join(root, har.path)), await fs.readFile('build/node/ohmate-debug-kit.har'));
    assert.equal(JSON5.parse(await fs.readFile(packageFile, 'utf8')).dependencies['@ohmate/debug-kit'],
      'file:../.ohmate/ohmate-debug-kit.har');
    assert.equal(JSON5.parse(await fs.readFile(path.join(root, 'ohmate.config.json5'), 'utf8')).debugKit.enabled, true);
    assert.equal((await integrationPlan(root)).files.length, 0, '重复质量接入保留已有Kit');
    await fs.appendFile(packageFile, '\n// later user edit');
    await applyIntegration(root, await integrationPlan(root, { kitModules: [] }));
    assert.equal(await fs.readFile(packageFile, 'utf8'), original + '\n// later user edit');
    assert.equal(await fs.readFile(path.join(root, 'ohmate.config.json5'), 'utf8'), config);
    assert.ok((await fs.readFile(path.join(root, 'hvigorfile.ts'), 'utf8')).includes('ohmateQuality'));
    await assert.rejects(fs.stat(path.join(root, har.path)));
    const next = await integrationPlan(root, { kitModules: ['entry'] });
    const binary = next.files.find(f => f.path.endsWith('.har'))!;
    await fs.writeFile(path.join(root, binary.path), Buffer.from(binary.newText!, 'base64'));
    await fs.writeFile(path.join(root, '.ohmate/recovery.json'), JSON.stringify(next));
    await applyIntegration(root, await integrationPlan(root, { action: 'recover' }));
    await assert.rejects(fs.stat(path.join(root, binary.path)));
    await assert.rejects(fs.stat(path.join(root, '.ohmate/recovery.json')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Kit拒绝低兼容API、未知模块、HAR损坏与非法编码；质量接入仍可用', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-har-boundary-'));
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const profileFile = path.join(root, 'build-profile.json5');
    const original = await fs.readFile(profileFile, 'utf8');
    const profile = JSON5.parse(original);
    profile.app.products[0].compatibleSdkVersion = 20;
    await fs.writeFile(profileFile, JSON.stringify(profile));
    await assert.rejects(integrationPlan(root, { kitModules: ['entry'] }), /KIT_API/);
    assert.equal((await integrationPlan(root)).action, 'apply');
    await fs.writeFile(profileFile, original);
    await assert.rejects(integrationPlan(root, { kitModules: ['unknown'] }), /KIT_MODULE/);
    const plan = await integrationPlan(root, { kitModules: ['entry'] });
    const binary = plan.files.find(f => f.path.endsWith('.har'))!;
    binary.newText = 'malformed base64!';
    plan.planHash = integrationPlanHash(plan);
    await assert.rejects(applyIntegration(root, plan), /ENCODING/);
    await assert.rejects(fs.stat(path.join(root, '.ohmate/recovery.json')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('接入预览无写入，保留现有插件；重复、原文冲突、用户修改与撤销有边界', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-integration-'));
  const root = path.join(temp, 'project');
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const file = path.join(root, 'hvigorfile.ts');
    const original = await fs.readFile(file, 'utf8');
    const plan = await integrationPlan(root, { product: 'default' });
    assert.equal(await fs.readFile(file, 'utf8'), original);
    assert.equal(plan.kit.available, true);
    assert.deepEqual(plan.kit.modules, []);
    const unsaved = original.replace(/\r\n?/g, '\n') + '\n// unsaved user comment';
    const documentPlan = await integrationPlan(root, { product: 'default', configurationFiles: { 'hvigorfile.ts': unsaved } });
    const edit = documentPlan.files.find(f => f.path === 'hvigorfile.ts')!;
    assert.equal(edit.expectedText, original);
    assert.equal(edit.expectedDocumentText, unsaved);
    assert.ok(edit.newText?.includes('// unsaved user comment'));
    await fs.appendFile(file, '\n// user');
    await assert.rejects(applyIntegration(root, plan), /STALE/);
    await fs.writeFile(file, original);
    await applyIntegration(root, plan);
    assert.match(await fs.readFile(file, 'utf8'), /appTasks/);
    assert.equal((await integrationPlan(root, { product: 'default' })).files.length, 0);
    await fs.appendFile(file, '\n// user');
    const undo = await integrationPlan(root, { product: 'default', action: 'remove' });
    await applyIntegration(root, undo);
    assert.equal(await fs.readFile(file, 'utf8'), original + '\n// user');
    await assert.rejects(fs.stat(path.join(root, '.ohmate/hvigor-plugin.cjs')));
    await applyIntegration(root, await integrationPlan(root, { product: 'default' }));
    await fs.appendFile(path.join(root, '.ohmate/hvigor-plugin.cjs'), '\n// changed');
    await assert.rejects(integrationPlan(root, { product: 'default', action: 'remove' }), /CONFLICT/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('部分写入事务可恢复原文；冲突保留日志，配置变化使旧计划失效', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-recovery-'));
  try {
    await fs.cp(path.resolve('tests/fixtures/OHMateIdeFixture'), root, { recursive: true,
      filter: source => !source.split(path.sep).some(p => ['build', '.hvigor', '.ohmate', 'oh_modules'].includes(p)) });
    const plan = await integrationPlan(root, { product: 'default' });
    await fs.writeFile(path.join(root, 'ohmate.config.json5'), '{maxDepth: 9}');
    await assert.rejects(applyIntegration(root, plan), /PLAN/);
    await fs.unlink(path.join(root, 'ohmate.config.json5'));
    await fs.mkdir(path.join(root, '.ohmate'));
    await fs.writeFile(path.join(root, '.ohmate/recovery.json'), JSON.stringify(plan));
    const first = plan.files[0];
    await fs.writeFile(path.join(root, first.path), first.newText!);
    await assert.rejects(integrationPlan(root), /RECOVERY/);
    const recover = await integrationPlan(root, { action: 'recover' });
    await applyIntegration(root, recover);
    assert.equal(await fs.readFile(path.join(root, first.path), 'utf8'), first.expectedText);
    await assert.rejects(fs.stat(path.join(root, '.ohmate/recovery.json')));
    // 崩溃发生在首个文件写入前时也必须能清除待恢复日志。
    await fs.writeFile(path.join(root, '.ohmate/recovery.json'), JSON.stringify(plan));
    await applyIntegration(root, await integrationPlan(root, { action: 'recover' }));
    await assert.rejects(fs.stat(path.join(root, '.ohmate/recovery.json')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
