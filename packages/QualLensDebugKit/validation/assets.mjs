import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-assets-'));
  for (const [index, name] of ['one.png', 'two.png', 'three.png'].entries())
    await fs.writeFile(path.join(root, name), Buffer.concat([png, Buffer.from([index])]));
  return root;
}

test('promo posters emit ratio variants, validation and manifest without requiring a model', async () => {
  const root = await project();
  try {
    const run = await core.assets({ projectRoot: root, preset: 'promo', shots: ['one.png'], title: '更快找到问题',
      subtitle: '本地优先的 HarmonyOS 质量证据', theme: 'both', ratios: ['1:1', '9:16'] });
    assert.equal(run.taskType, 'assets');
    assert.equal(run.status, 'completed');
    const data = run.data;
    assert.equal(data.variants.length, 4);
    assert.deepEqual(data.variants.map(item => [item.width, item.height, item.theme]), [
      [1080, 1080, 'light'], [1080, 1080, 'dark'], [1080, 1920, 'light'], [1080, 1920, 'dark']
    ]);
    assert.ok(data.variants.every(item => item.svg.includes('<svg') && item.html.includes('data:image/svg+xml')));
    assert.ok(data.manifest.includes('quallens.poster-manifest/1.0'));
    assert.equal(data.validation.dimensions, 'passed');
    assert.equal(data.validation.shotFormat, 'passed');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('project logo is validated, embedded in every SVG, and omitted from portable JSON payloads', async () => {
  const root = await project();
  try {
    await fs.writeFile(path.join(root, 'brand.png'), png);
    const run = await core.assets({ projectRoot: root, preset: 'promo', shots: ['one.png'], theme: 'both',
      ratios: ['1:1'], brand: { logo: 'brand.png' }, title: 'Brand proof', subtitle: 'Embedded project logo' });
    assert.equal(run.status, 'completed');
    assert.equal(run.data.spec.logo.file, 'brand.png');
    assert.equal(run.data.spec.brand.logo, 'brand.png');
    assert.ok(run.data.variants.every(item => item.svg.includes('<image href="data:image/png;base64,')));
    assert.ok(run.data.variants.every(item => item.html.includes('data:image/svg+xml')));
    assert.ok(!run.data.manifest.includes('data:image/png;base64,'));
    assert.ok(!run.data.json.includes('data:image/png;base64,'));
    assert.match(run.data.manifest, /"contentHash"/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('AppGallery requires three screenshots and reports the exact gap', async () => {
  const root = await project();
  try {
    const incomplete = await core.assets({ projectRoot: root, preset: 'appgallery', shots: ['one.png'], devices: ['phone'], theme: 'light' });
    assert.equal(incomplete.status, 'incomplete');
    assert.ok(incomplete.missing.some(text => /至少需要 3 张/.test(text)));
    assert.ok(incomplete.findings.some(finding => finding.ruleId === 'ASSET-APPGALLERY-COUNT'));
    await fs.writeFile(path.join(root, 'duplicate.png'), Buffer.concat([png, Buffer.from([0])]));
    const duplicate = await core.assets({ projectRoot: root, preset: 'appgallery', shots: ['one.png', 'two.png', 'duplicate.png'],
      devices: ['phone'], theme: 'light' });
    assert.equal(duplicate.status, 'incomplete');
    assert.ok(duplicate.findings.some(finding => finding.ruleId === 'ASSET-DUPLICATE-SHOT'));
    const complete = await core.assets({ projectRoot: root, preset: 'appgallery', shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'light' });
    assert.equal(complete.status, 'completed');
    assert.equal(complete.data.variants.length, 1);
    assert.equal(complete.data.variants[0].width, 1080);
    assert.equal(complete.data.variants[0].height, 1920);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('asset inputs reject path escape and unsupported image formats', async () => {
  const root = await project();
  try {
    await assert.rejects(() => core.assets({ projectRoot: root, shots: ['../escape.png'] }), /APPGALLERY_PATH|PATH/);
    await fs.writeFile(path.join(root, 'bad.svg'), '<svg/>');
    await assert.rejects(() => core.assets({ projectRoot: root, shots: ['bad.svg'] }), /ASSET_SHOT_FORMAT/);
    await assert.rejects(() => core.assets({ projectRoot: root, brand: { logo: '../logo.png' } }), /APPGALLERY_PATH|PATH/);
    await assert.rejects(() => core.assets({ projectRoot: root, brand: { logo: 'bad.svg' } }), /ASSET_LOGO_FORMAT/);
    await assert.rejects(() => core.assets({ projectRoot: root, brand: { logo: 'missing.png' } }), /ENOENT|ASSET_LOGO/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
