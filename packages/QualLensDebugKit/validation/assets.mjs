import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';
import { rasterizeSvg } from '../../cli/src/assets.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const chrome = process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined;
const browserAvailable = chrome ? await fs.access(chrome).then(() => true, () => false) : false;

async function artifactText(root, artifact) {
  assert.ok(artifact?.path, 'managed artifact reference is required');
  return fs.readFile(path.join(root, artifact.path), 'utf8');
}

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
    assert.ok(await Promise.all(data.variants.map(async item => (await artifactText(root, item.artifact)).includes('<svg'))).then(values => values.every(Boolean)));
    assert.ok(data.variants.every(item => item.artifact && item.htmlArtifact));
    assert.ok(data.html.includes('src="promo-1x1-light.svg"') && !data.html.includes('data:image/svg+xml'));
    assert.ok(data.manifest.includes('quallens.poster-manifest/1.0'));
    assert.ok(data.artifactsRoot.startsWith('.quallens/artifacts/assets/'));
    assert.ok(data.artifacts.length >= 9);
    assert.ok(!JSON.stringify(data).includes('data:image/png;base64,'));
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
    assert.ok((await Promise.all(run.data.variants.map(async item =>
      (await artifactText(root, item.artifact)).includes('<image href="data:image/png;base64,')))).every(Boolean));
    assert.ok((await Promise.all(run.data.variants.map(async item =>
      (await artifactText(root, item.htmlArtifact)).includes('src="data:image/svg+xml;base64,')))).every(Boolean));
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

test('large screenshots stay on disk and the bridge-facing result remains bounded', async () => {
  const root = await project();
  try {
    const large = Buffer.alloc(2 * 1024 * 1024);
    png.copy(large, 0);
    for (const name of ['one.png', 'two.png', 'three.png']) await fs.writeFile(path.join(root, name), large);
    const run = await core.assets({ projectRoot: root, preset: 'appgallery', shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'both', title: 'Bounded', subtitle: 'Artifact channel' });
    const encoded = JSON.stringify(run);
    assert.ok(Buffer.byteLength(encoded) < 256 * 1024, 'result must not inline screenshot or SVG Base64');
    assert.ok(!encoded.includes('data:image/'));
    assert.ok(run.data.artifacts.every(item => item.bytes > 0 && item.contentHash.length === 64));
    assert.equal(new Set(run.data.artifacts.map(item => item.id)).size, run.data.artifacts.length, 'artifact references are unique');
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.ok(svg.includes('data:image/png;base64,'), 'standalone SVG retains its embedded screenshot');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('multi-shot narrative embeds up to three screenshots with annotations and fitted copy', async () => {
  const root = await project();
  try {
    const run = await core.assets({ projectRoot: root, preset: 'promo', shots: ['one.png', 'two.png', 'three.png'],
      theme: 'light', ratios: ['1:1'], title: '这是一个需要自动缩小并保持安全区的长标题',
      subtitle: '用三张真实界面讲清从发现问题到完成整改的完整链路', annotations: ['发现问题', '定位证据', '完成整改'] });
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.equal((svg.match(/<image href="data:image\/png;base64,/g) ?? []).length, 3);
    for (const note of ['发现问题', '定位证据', '完成整改']) assert.ok(svg.includes(note));
    assert.ok(svg.includes('3 shots'));
    assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('brand preset produces a reusable logo-led kit without requiring app screenshots', async () => {
  const root = await project();
  try {
    const lightLogo = Buffer.concat([png, Buffer.from('light-logo')]);
    const darkLogo = Buffer.concat([png, Buffer.from('dark-logo')]);
    await fs.writeFile(path.join(root, 'brand-light.png'), lightLogo);
    await fs.writeFile(path.join(root, 'brand-dark.png'), darkLogo);
    const run = await core.assets({ projectRoot: root, preset: 'brand', brand: {
      logoLight: 'brand-light.png', logoDark: 'brand-dark.png', accent: '#2F6BFF' },
      title: 'QualLens', subtitle: 'HarmonyOS quality evidence', theme: 'both', ratios: ['1:1', '4:5', '9:16', '16:9', '3:2'] });
    assert.equal(run.status, 'completed');
    assert.equal(run.data.variants.length, 18);
    assert.ok(run.data.variants.every(variant => variant.fileName.startsWith('brand-')));
    for (const [kind, width, height] of [['icon', 1024, 1024], ['feature-graphic', 1024, 500],
      ['startup', 1080, 1920], ['store-cover', 1920, 1080]])
      assert.ok(run.data.variants.some(variant => variant.kind === kind && variant.width === width && variant.height === height));
    assert.equal(run.data.artifacts.filter(artifact => artifact.role === 'logo').length, 2);
    const lightIcon = run.data.variants.find(variant => variant.kind === 'icon' && variant.theme === 'light');
    const darkIcon = run.data.variants.find(variant => variant.kind === 'icon' && variant.theme === 'dark');
    assert.ok((await artifactText(root, lightIcon.artifact)).includes(lightLogo.toString('base64')));
    assert.ok((await artifactText(root, darkIcon.artifact)).includes(darkLogo.toString('base64')));
    assert.ok(run.data.manifest.includes('feature-graphic') && run.data.manifest.includes('store-cover'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('headless browser rasterizer covers AppGallery sizes with Chinese text and alpha', {
  skip: !browserAvailable
}, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-raster-'));
  const previous = process.env.QUALLENS_SVG_RASTERIZER;
  process.env.QUALLENS_SVG_RASTERIZER = 'browser';
  try {
    for (const [width, height] of [[1080, 1920], [1920, 1280], [1920, 1080]]) {
      const svg = path.join(root, `${width}x${height}.svg`), pngFile = svg.replace(/\.svg$/, '.png');
      await fs.writeFile(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
        `<circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#4F7CFF"/>` +
        `<text x="60" y="120" font-size="56" fill="#17171F">鸿蒙发布素材</text></svg>`);
      assert.equal(await rasterizeSvg(svg, pngFile, new AbortController().signal), true);
      const bytes = await fs.readFile(pngFile);
      assert.equal(bytes.readUInt32BE(16), width);
      assert.equal(bytes.readUInt32BE(20), height);
      assert.equal(bytes[25], 6, 'browser PNG must preserve an alpha channel');
      assert.ok(bytes.length > 1024);
    }
  } finally {
    if (previous === undefined) delete process.env.QUALLENS_SVG_RASTERIZER;
    else process.env.QUALLENS_SVG_RASTERIZER = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});
