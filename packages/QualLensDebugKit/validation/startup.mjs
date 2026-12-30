import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentHash } from '../../contracts/src/index.ts';
import { scan } from '../../core/src/index.ts';

// The runner bundles this entry into a temp directory, so resolve persistent samples from the repo root.
const samples = path.resolve('packages/QualLensDebugKit/entry/src/main/ets/pages');
const startupRules = new Set(['ARKUI-STARTUP-SYNC-WORK', 'ARKUI-STARTUP-HEAVY-IMPORT', 'ARKUI-STARTUP-WEB-PRELOAD']);
const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });

async function analyze(file, text) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-startup-'));
  try {
    return await scan({ projectRoot: root, files: [snapshot(file, text)], scanScope: 'current-file', targetApi: 26,
      maxDepth: 5, maxBuildComponents: 80, configurationHash: `startup-${file}` });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

const ids = run => run.findings.map(finding => finding.ruleId).filter(id => startupRules.has(id));

test('启动性能画像：同步工作、重模块静态导入与 Web 预加载线索分别命中', async () => {
  const sync = await analyze('entry/src/main/ets/pages/StartupLabSync.ets',
    await fs.readFile(path.join(samples, 'StartupLabSync.ets'), 'utf8'));
  const syncIds = [...new Set(ids(sync))];
  assert.deepEqual(syncIds, ['ARKUI-STARTUP-SYNC-WORK']);
  assert.equal(sync.findings.find(finding => finding.ruleId === 'ARKUI-STARTUP-SYNC-WORK').severity, 'medium');

  const heavy = await analyze('entry/src/main/ets/pages/StartupLabHeavy.ets',
    await fs.readFile(path.join(samples, 'StartupLabHeavy.ets'), 'utf8'));
  const heavyIds = ids(heavy);
  assert.equal(heavyIds.filter(id => id === 'ARKUI-STARTUP-HEAVY-IMPORT').length, 2, heavyIds.join(','));
  assert.ok(heavyIds.includes('ARKUI-STARTUP-WEB-PRELOAD'), heavyIds.join(','));
  const heavyImport = heavy.findings.find(finding => finding.ruleId === 'ARKUI-STARTUP-HEAVY-IMPORT');
  assert.equal(heavyImport.severity, 'low');
  assert.match(heavyImport.message, /lazy import/);
  assert.match(heavyImport.applicableVersions, /not measured latency/);
  assert.equal(heavyImport.ruleSource?.skill, 'harmonyos-ui-dev-debug-tuning');
  assert.match(heavyImport.ruleSource?.hash ?? '', /^[a-f0-9]{64}$/);
  const preload = heavy.findings.find(finding => finding.ruleId === 'ARKUI-STARTUP-WEB-PRELOAD');
  assert.match(preload.message, /预连接/);
  assert.match(preload.suggestion, /Trace/);
  assert.equal(preload.ruleSource?.path, 'text/19-arkweb-image-transfer-performance.md');

  const lazy = await analyze('entry/src/main/ets/pages/StartupLabLazy.ets',
    await fs.readFile(path.join(samples, 'StartupLabLazy.ets'), 'utf8'));
  assert.deepEqual(ids(lazy), [], '动态 import 的正例不应命中启动风险');

  const performance = sync.data.qualityDimensions.find(dimension => dimension.id === 'page-performance');
  assert.ok(performance.missing.some(message => message.includes('Trace')), '静态发现必须与 Trace 实测分开');
  assert.ok(performance.missing.some(message => message.includes('不证明实际卡顿')));
});

for (const decorator of ['Component', 'ComponentV2']) {
  test(`非 Entry 的 ${decorator} 生命周期同步调用不进入启动画像`, async () => {
    const run = await analyze('entry/src/main/ets/components/SyncHelper.ets', `@${decorator}
struct SyncHelper {
  aboutToAppear(): void { JSON.parse('{"count":1}'); }
  onPageShow(): void { JSON.stringify([1, 2]); }
  build() { Text('helper') }
}
`);
    assert.deepEqual(ids(run), [], '普通组件的同步生命周期不是首页启动证据');
  });
}
test('Entry 文件中的普通子组件同步生命周期不冒充入口组件启动风险', async () => {
  const run = await analyze('entry/src/main/ets/pages/EntryWithHelper.ets', `@Entry
@ComponentV2
struct EntryWithHelper {
  build() { SyncChild() }
}
@ComponentV2
struct SyncChild {
  aboutToAppear(): void { JSON.parse('{"count":1}'); }
  build() { Text('child') }
}
`);
  assert.deepEqual(ids(run), [], '必须限定调用所在的 Entry 组件，而非只看整个文件');
});

test('启动规则只针对 @Entry 首页，且预连接后不再提示 Web 预加载', async () => {
  const component = await analyze('entry/src/main/ets/components/Helper.ets', `import { http } from '@kit.NetworkKit';
import { webview } from '@kit.ArkWeb';
@ComponentV2
struct Helper {
  private controller: webview.WebviewController = new webview.WebviewController();
  build() { Web({ src: 'https://example.com', controller: this.controller }) }
}
`);
  assert.deepEqual(ids(component), [], '非 @Entry 文件不是快启点，不能按首页重模块提示');

  const preconnected = await analyze('entry/src/main/ets/pages/Index.ets', `import { webview } from '@kit.ArkWeb';
@Entry
@ComponentV2
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  aboutToAppear(): void {
    this.controller.prepareForPageLoad('https://example.com', true, 2);
  }
  build() { Web({ src: 'https://example.com', controller: this.controller }) }
}
`);
  const preconnectedIds = ids(preconnected);
  assert.ok(!preconnectedIds.includes('ARKUI-STARTUP-WEB-PRELOAD'), preconnectedIds.join(','));
  assert.ok(preconnectedIds.includes('ARKUI-STARTUP-HEAVY-IMPORT'), 'ArkWeb 静态导入仍按重模块提示');
  for (const prepare of ['LocalCache.preconnect()', 'this.other.prepareForPageLoad("https://example.com", true, 2)']) {
    const result = await analyze('entry/src/main/ets/pages/Index.ets', `import { webview } from '@kit.ArkWeb';
      class LocalCache { static preconnect() {} }
      @Entry @ComponentV2 struct Index {
        private controller = new webview.WebviewController();
        private other = new webview.WebviewController();
        aboutToAppear() { ${prepare}; }
        build() { Web({ src: 'https://example.com', controller: this.controller }) }
      }`);
    assert.ok(ids(result).includes('ARKUI-STARTUP-WEB-PRELOAD'), prepare);
  }
});
