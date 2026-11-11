import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

const options = {
  palette: 'teal', theme: 'dark', style: 'spatial', device: 'phone', pageType: 'home', locale: 'zh-CN'
};
const spec = {
  title: '设备管理首页',
  subtitle: '集中查看设备状态与告警',
  eyebrow: 'DEVICE CENTER',
  pageType: 'home',
  hero: { title: '设备管理', description: '在线状态、告警和处理入口都在这里。', actions: [{ label: '添加设备', kind: 'primary', icon: 'plus' }] },
  sections: [
    { type: 'metrics', title: '运行概览', items: [
      { title: '在线设备', value: '128' }, { title: '待处理告警', value: '7' }, { title: '离线设备', value: '3' }
    ] },
    { type: 'list', title: '最近告警', items: [
      { title: '东区网关离线', description: '3 分钟前', status: '告警', badge: '高' },
      { title: '会议室温度偏高', description: '12 分钟前', status: '正常' }
    ] }
  ],
  primaryAction: { label: '处理告警', kind: 'primary', icon: 'arrow' },
  assumptions: ['使用演示设备数据']
};

test('UI design brief assessment guides incomplete requirements before generation', () => {
  const incomplete = core.assessUiDesignBrief('设计一个登录页', { ...options, pageType: 'auto' });
  assert.equal(incomplete.complete, false);
  assert.ok(incomplete.missing.includes('target'));
  assert.ok(incomplete.guidance.includes('还需要补充'));
  const complete = core.assessUiDesignBrief('为门店店长设计设备管理首页，展示在线状态、告警和处理入口。', options);
  assert.equal(complete.complete, true);
  assert.equal(complete.guidance, '');
});

test('UI design renders standalone HTML and keeps a version chain', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-'));
  try {
    const first = await core.uiDesign({ projectRoot: root, spec, options });
    assert.equal(first.version, 1);
    assert.equal(first.options.palette, 'teal');
    assert.ok(first.html.startsWith('<!doctype html>'));
    assert.ok(first.html.includes('设备管理首页'));
    assert.ok(first.html.includes('--accent:#187F78'));
    assert.ok(first.html.includes('data-theme="dark"'));
    assert.ok(first.html.includes('data-style="spatial"'));
    assert.ok(!/https?:\/\//.test(first.html), 'generated UI must not depend on remote assets');
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design.html'));
    assert.ok(first.artifacts.some(artifact => artifact.name === 'ui-design-spec.json'));

    const second = await core.uiDesign({ projectRoot: root, parentDesignId: first.designId,
      spec: { ...spec, title: '设备管理首页 · 第二版', assumptions: ['保留第一版结构'] }, options: { ...options, theme: 'light' } });
    assert.equal(second.version, 2);
    assert.equal(second.parentDesignId, first.designId);
    assert.ok(second.html.includes('第二版'));
    assert.ok(second.html.includes('data-theme="light"'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('UI design escapes model text and rejects invalid options', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-ui-design-xss-'));
  try {
    const data = await core.uiDesign({ projectRoot: root,
      spec: { ...spec, title: '<script>alert(1)</script>', subtitle: '<img src=x onerror=alert(1)>' }, options });
    assert.ok(!data.html.includes('<script>alert(1)</script>'));
    assert.ok(data.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!data.html.includes('<img src=x'));
    await assert.rejects(() => core.uiDesign({ projectRoot: root, spec, options: { ...options, palette: 'unknown' } }), /UI_DESIGN_PALETTE/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
