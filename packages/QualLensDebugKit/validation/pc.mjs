import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash } from '../../contracts/src/index.ts';
import { analyzeGovernance } from '../../core/src/index.ts';

const snapshot = (file, text) => ({ file, text, revision: 'fixture', contentHash: contentHash(text) });
const json = (file, value) => snapshot(file, JSON.stringify(value));
const moduleJson = (deviceTypes, modes) => json('entry/src/main/module.json5', { module: {
  name: 'entry', type: 'entry', deviceTypes,
  abilities: [{ name: 'EntryAbility', supportWindowMode: modes }]
} });

test('PC 画像识别设备/窗口声明、断点与键鼠线索，并排除测试源码', async () => {
  const files = [
    moduleJson(['phone', 'tablet', '2in1'], ['fullscreen', 'split', 'floating']),
    snapshot('entry/src/main/ets/pages/Adaptive.ets', `@Entry @ComponentV2 struct Adaptive {
      build() { GridRow({ columns: 12 }) { GridCol() { Text('PC').onHover(() => {}) } } }
    }`),
    snapshot('entry/src/main/ets/pages/PhoneOnly.ets', `@Entry @ComponentV2 struct PhoneOnly {
      build() { Column() { Button('提交').onClick(() => {}) }.width(360) }
    }`),
    snapshot('entry/src/ohosTest/ets/test/Ignored.ets', `@Entry @ComponentV2 struct Ignored { build() { Text('x') } }`)
  ];
  const result = await analyzeGovernance({ operation: 'pc', files });
  assert.equal(result.status, 'completed', result.missing.join(';'));
  const ids = result.findings.map(finding => `${finding.ruleId}:${finding.file}`);
  assert.ok(!ids.some(id => id.endsWith('Adaptive.ets')), '有断点/悬停的页面不误报');
  assert.ok(!ids.some(id => id.includes('ohosTest')), '测试源码不进入 PC 画像');
  assert.ok(result.findings.some(finding => finding.ruleId === 'PC-ADAPTIVE-BREAKPOINT' && finding.file.endsWith('PhoneOnly.ets')));
  assert.ok(result.findings.some(finding => finding.ruleId === 'PC-INPUT-AFFORDANCE' && finding.file.endsWith('PhoneOnly.ets')));
  assert.equal(result.details.pc.sourceFiles, 2);
  assert.deepEqual(result.details.pc.runtimeSteps, ['全屏', '分屏', '悬浮']);
  assert.ok(result.notes.some(note => /窗口状态.*设备/.test(note)));
});

test('未声明 2in1 或窗口模式时给出可定位缺口', async () => {
  const result = await analyzeGovernance({ operation: 'pc', files: [
    moduleJson(['phone'], []),
    snapshot('entry/src/main/ets/pages/Index.ets', `@Entry @ComponentV2 struct Index { build() { Text('x') } }`)
  ] });
  assert.equal(result.status, 'completed');
  assert.ok(result.findings.some(finding => finding.ruleId === 'PC-DEVICE-DECLARED'));
  assert.ok(result.findings.some(finding => finding.ruleId === 'PC-WINDOW-MODE'));
});
