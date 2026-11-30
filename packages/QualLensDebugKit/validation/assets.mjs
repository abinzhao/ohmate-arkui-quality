import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as core from '../../core/src/index.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const chromeCandidates = process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] :
  process.platform === 'win32' ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).flatMap(root => [path.join(root, 'Google/Chrome/Application/chrome.exe'),
      path.join(root, 'Microsoft/Edge/Application/msedge.exe')]) : ['google-chrome', 'chromium'];
const browserAvailable = (await Promise.all(chromeCandidates.map(file => fs.access(file).then(() => true, () => false)))).some(Boolean);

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

test('device posters emit one series per device and page with exact store sizes', async () => {
  const root = await project();
  try {
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      theme: 'both', devices: ['phone', 'pc'], title: '证据可追溯', subtitle: '本地扫描与材料核验' });
    assert.equal(run.taskType, 'assets');
    assert.equal(run.status, 'completed');
    const data = run.data;
    assert.equal(data.variants.length, 12);
    assert.deepEqual(data.validation.perDevice, { phone: 6, tablet: 0, pc: 6 });
    assert.equal(data.validation.dimensions, 'passed');
    assert.equal(data.validation.layout, 'passed');
    assert.equal(data.validation.contrast, 'passed');
    assert.equal(data.validation.textLength, 'passed');
    assert.ok(data.variants.every(variant => /^appgallery-(phone|pc)-\d-(light|dark)\.svg$/.test(variant.fileName)));
    const phone = data.variants.find(variant => variant.device === 'phone' && variant.page === 1 && variant.theme === 'light');
    assert.deepEqual([phone.width, phone.height], [1080, 1920]);
    const pc = data.variants.find(variant => variant.device === 'pc');
    assert.deepEqual([pc.width, pc.height], [1920, 1080]);
    const svg = await artifactText(root, phone.artifact);
    assert.ok(svg.includes('第 1 / 3') && svg.includes('1080 × 1920'));
    assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
    const portraitHtml = await artifactText(root, phone.htmlArtifact);
    const overview = await artifactText(root, data.artifacts.find(item => item.name === 'poster.html'));
    assert.ok(portraitHtml.includes(svg), 'single poster HTML must include the generated artwork');
    assert.ok(overview.includes(svg), 'overview must render when copied apart from sibling images');
    assert.ok(!/<img\b[^>]*\bsrc=["']appgallery-/.test(overview));
    assert.ok(data.manifest.includes('quallens.poster-manifest/2.0'));
    assert.ok(data.artifacts.some(artifact => artifact.name === 'upload-checklist.md'));
    assert.ok(data.checklist.includes('| phone | 1080×1920 | 3 / 3 |'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('screenshot base64 containing NaN is not reported as an invalid SVG number', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-assets-nan-'));
  try {
    // 补齐到 3 字节边界后追加 0x35 0xA3 0x40：base64 恰好是 “NaNA”，
    // 截图 data URI 里因此出现 “NaN”，但它不是 SVG 数值。
    const padding = Buffer.alloc((3 - (png.length % 3)) % 3);
    const shot = Buffer.concat([png, padding, Buffer.from([0x35, 0xA3, 0x40])]);
    assert.ok(shot.toString('base64').includes('NaN'), 'fixture must embed the literal NaN');
    await fs.writeFile(path.join(root, 'one.png'), shot);
    const run = await core.assets({ projectRoot: root, shots: ['one.png'], devices: ['phone'], theme: 'light' });
    assert.equal(run.status, 'incomplete', 'page count gap stays reported');
    assert.ok(!run.missing.some(text => /SVG 含无效数值/.test(text)), 'base64 payload is not an SVG number');
    assert.ok(!run.findings.some(finding => finding.ruleId === 'ASSET-SVG-INVALID'));
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.ok(svg.includes('NaN'), 'screenshot payload must still contain the literal NaN');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('AppGallery series requires three pages and reports the exact gap', async () => {
  const root = await project();
  try {
    const incomplete = await core.assets({ projectRoot: root, shots: ['one.png'], devices: ['phone'], theme: 'light' });
    assert.equal(incomplete.status, 'incomplete');
    assert.ok(incomplete.missing.some(text => /至少 3 张/.test(text)));
    assert.ok(incomplete.findings.some(finding => finding.ruleId === 'ASSET-APPGALLERY-COUNT'));
    assert.deepEqual(incomplete.data.validation.screenshotCoverage,
      { current: 1, minimum: 3, remaining: 2 });
    await fs.writeFile(path.join(root, 'duplicate.png'), Buffer.concat([png, Buffer.from([0])]));
    const duplicate = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'duplicate.png'],
      devices: ['phone'], theme: 'light' });
    assert.equal(duplicate.status, 'incomplete');
    assert.ok(duplicate.findings.some(finding => finding.ruleId === 'ASSET-DUPLICATE-SHOT'));
    assert.equal(duplicate.data.validation.screenshotCoverage.remaining, 1);
    const complete = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'light' });
    assert.equal(complete.data.validation.screenshotCoverage.remaining, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('dark screenshots pair with the same page and mismatched counts are rejected', async () => {
  const root = await project();
  try {
    await fs.writeFile(path.join(root, 'dark-one.png'), Buffer.concat([png, Buffer.from([9])]));
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      darkShots: ['dark-one.png', 'dark-one.png', 'dark-one.png'], devices: ['phone'], theme: 'both' });
    assert.equal(run.status, 'incomplete', 'duplicate dark screenshots must be reported, not silently accepted');
    await assert.rejects(() => core.assets({ projectRoot: root, shots: ['one.png', 'two.png'],
      darkShots: ['dark-one.png'], devices: ['phone'] }), /ASSET_DARK_SHOTS/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('dark-only posters can be generated from dark screenshots alone', async () => {
  const root = await project();
  try {
    const run = await core.assets({ projectRoot: root, darkShots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'dark' });
    assert.equal(run.status, 'completed');
    assert.equal(run.data.variants.length, 3);
    assert.ok(run.data.variants.every(variant => variant.theme === 'dark'));
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.ok(svg.includes('第 1 / 3'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('poster branding honors the font and the theme-specific logo', async () => {
  const root = await project();
  try {
    const lightLogo = Buffer.concat([png, Buffer.from([1])]);
    const darkLogo = Buffer.concat([png, Buffer.from([2])]);
    await fs.writeFile(path.join(root, 'logo-light.png'), lightLogo);
    await fs.writeFile(path.join(root, 'logo-dark.png'), darkLogo);
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'both',
      brand: { fontFamily: 'Test Sans', surface: '#123456', logoLight: 'logo-light.png', logoDark: 'logo-dark.png' } });
    const lightVariant = run.data.variants.find(variant => variant.theme === 'light' && variant.page === 1);
    const darkVariant = run.data.variants.find(variant => variant.theme === 'dark' && variant.page === 1);
    assert.ok(lightVariant && darkVariant);
    const light = await artifactText(root, lightVariant.artifact);
    const dark = await artifactText(root, darkVariant.artifact);
    assert.ok(light.includes('font-family="Test Sans"'));
    assert.ok(dark.includes('font-family="Test Sans"'));
    assert.ok(light.includes(lightLogo.toString('base64')));
    assert.ok(dark.includes(darkLogo.toString('base64')));
    assert.ok(!light.includes(darkLogo.toString('base64')));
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

test('large screenshots stay on disk and the overview reports when it reaches the inline budget', async () => {
  const root = await project();
  try {
    const large = Buffer.alloc(3 * 1024 * 1024);
    png.copy(large, 0);
    for (const name of ['one.png', 'two.png', 'three.png']) await fs.writeFile(path.join(root, name), large);
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'both', title: 'Bounded', subtitle: 'Artifact channel' });
    const encoded = JSON.stringify(run);
    assert.ok(Buffer.byteLength(encoded) < 256 * 1024, 'result must not inline screenshot or SVG Base64');
    assert.ok(!encoded.includes('data:image/'));
    assert.ok(run.data.artifacts.every(item => item.bytes > 0 && item.contentHash.length === 64));
    assert.equal(new Set(run.data.artifacts.map(item => item.id)).size, run.data.artifacts.length);
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.ok(svg.includes('data:image/png;base64,'), 'standalone SVG retains its embedded screenshot');
    const overview = await artifactText(root, run.data.artifacts.find(item => item.name === 'poster.html'));
    assert.ok(overview.includes('<svg '), 'HTML artwork stays in the managed file, not the bridge payload');
    assert.ok(Buffer.byteLength(overview) <= 32 * 1024 * 1024);
    assert.match(overview, /总览达到内嵌上限/);
    for (const variant of run.data.variants) {
      const standalone = await artifactText(root, variant.htmlArtifact);
      assert.ok(standalone.includes('<svg '), 'each poster remains portable when aggregated previews exceed the limit');
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('long copy fails the length check while layout stays free of overlap', async () => {
  const root = await project();
  try {
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'],
      devices: ['phone'], theme: 'light',
      title: '这是一个明显超过八个汉字的超长主标题', subtitle: '用三张真实界面讲清从发现问题到完成整改的完整链路与证据' });
    assert.equal(run.data.validation.textLength, 'failed');
    assert.equal(run.data.validation.layout, 'passed');
    assert.ok(run.findings.some(finding => finding.ruleId === 'ASSET-TEXT-LENGTH'));
    const svg = await artifactText(root, run.data.variants[0].artifact);
    assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('brand accent is read from project color resources when not supplied', async () => {
  const root = await project();
  try {
    await fs.mkdir(path.join(root, 'AppScope/resources/base/element'), { recursive: true });
    await fs.writeFile(path.join(root, 'AppScope/app.json5'),
      '{ app: { bundleName: "com.example.poster", label: "$string:app_name", icon: "$media:app_icon" } }');
    await fs.writeFile(path.join(root, 'AppScope/resources/base/element/string.json'),
      JSON.stringify({ string: [{ name: 'app_name', value: '海报示例' }] }));
    await fs.writeFile(path.join(root, 'AppScope/resources/base/element/color.json'),
      JSON.stringify({ color: [{ name: 'brand_primary', value: '#2F6BFF' }] }));
    const run = await core.assets({ projectRoot: root, shots: ['one.png', 'two.png', 'three.png'], devices: ['phone'], theme: 'light' });
    assert.equal(run.data.spec.brand.accent, '#2F6BFF');
    assert.equal(run.data.spec.title, '海报示例');
    assert.equal(run.data.manifest.includes('"source": "AppScope/resources/base/element/color.json"'), true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('headless browser rasterizer covers device canvases with Chinese text and alpha', {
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
      assert.equal(await core.rasterizeSvg(svg, pngFile, new AbortController().signal), true);
      const bytes = await fs.readFile(pngFile);
      assert.equal(bytes.readUInt32BE(16), width);
      assert.equal(bytes.readUInt32BE(20), height);
      assert.ok(bytes.length > 1024);
    }
  } finally {
    if (previous === undefined) delete process.env.QUALLENS_SVG_RASTERIZER;
    else process.env.QUALLENS_SVG_RASTERIZER = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});
