import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import * as core from '../../core/src/index.ts';
import { rasterizeSvg } from '../../cli/src/assets.ts';

function pngPixels(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8, width = 0, height = 0, colorType = 0, interlace = 0;
  const data = [];
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); colorType = chunk[9]; interlace = chunk[12]; }
    else if (type === 'IDAT') data.push(chunk);
    else if (type === 'IEND') break;
    offset += length + 12;
  }
  assert.ok([2, 6].includes(colorType), 'golden PNG must be RGB/RGBA');
  assert.equal(interlace, 0, 'golden PNG must be non-interlaced');
  const bpp = colorType === 6 ? 4 : 3, stride = width * bpp, raw = inflateSync(Buffer.concat(data)), pixels = Buffer.alloc(width * height * bpp);
  let input = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[input++], row = pixels.subarray(y * stride, (y + 1) * stride), prior = y ? pixels.subarray((y - 1) * stride, y * stride) : undefined;
    for (let x = 0; x < stride; x++) {
      const value = raw[input++], left = x >= bpp ? row[x - bpp] : 0, up = prior ? prior[x] : 0, upperLeft = prior && x >= bpp ? prior[x - bpp] : 0;
      const paeth = () => { const p = left + up - upperLeft, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upperLeft); return pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft; };
      row[x] = (value + (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth())) & 255;
    }
  }
  return { width, height, pixels, bpp };
}
function assertVisual(bytes, expected, label) {
  const image = pngPixels(bytes);
  assert.equal(image.width, expected.width, `${label} width`);
  assert.equal(image.height, expected.height, `${label} height`);
  let opaque = 0; const colors = new Set();
  for (let i = 0; i < image.pixels.length; i += image.bpp) {
    if (image.bpp === 3 || image.pixels[i + 3]) opaque++;
    if (i % (image.bpp * 100) === 0) colors.add(`${image.pixels[i]},${image.pixels[i + 1]},${image.pixels[i + 2]},${image.bpp === 4 ? image.pixels[i + 3] : 255}`);
  }
  assert.ok(opaque / (image.width * image.height) > 0.95, `${label} must not be blank`);
  assert.ok(colors.size >= 12, `${label} must retain real visual variation`);
}
function assertSvgBounds(svg, expected, label) {
  const width = Number(/\bwidth="(\d+)"/.exec(svg.slice(0, 4096))?.[1]);
  const height = Number(/\bheight="(\d+)"/.exec(svg.slice(0, 4096))?.[1]);
  assert.equal(width, expected.width, `${label} SVG width`);
  assert.equal(height, expected.height, `${label} SVG height`);
  assert.ok(!svg.includes('NaN') && !svg.includes('undefined'), `${label} contains an invalid number`);
  for (const match of svg.matchAll(/<(?:text|image)\b([^>]*)>/g)) {
    const attrs = match[1], x = Number(/\bx="(-?\d+(?:\.\d+)?)"/.exec(attrs)?.[1]);
    const y = Number(/\by="(-?\d+(?:\.\d+)?)"/.exec(attrs)?.[1]);
    const itemWidth = Number(/\bwidth="(\d+(?:\.\d+)?)"/.exec(attrs)?.[1] ?? 0);
    const itemHeight = Number(/\bheight="(\d+(?:\.\d+)?)"/.exec(attrs)?.[1] ?? 0);
    assert.ok(Number.isFinite(x) && x >= 0 && x <= width, `${label} node x outside viewBox`);
    assert.ok(Number.isFinite(y) && y >= 0 && y <= height, `${label} node y outside viewBox`);
    assert.ok(x + itemWidth <= width + 0.5, `${label} node right edge outside viewBox`);
    assert.ok(y + itemHeight <= height + 0.5, `${label} node bottom edge outside viewBox`);
  }
}

async function renderVariants(root, run, variants, report) {
  for (const variant of variants) {
    const svg = path.join(root, variant.fileName), png = svg.replace(/\.svg$/, '.png');
    const source = await core.readManagedArtifact(root, variant.artifact);
    assertSvgBounds(source.toString('utf8'), variant, variant.fileName);
    await fs.writeFile(svg, source);
    assert.equal(await rasterizeSvg(svg, png, new AbortController().signal), true, `rasterize ${variant.fileName}`);
    assertVisual(await fs.readFile(png), variant, variant.fileName);
    report.push({ file: variant.fileName, kind: variant.kind, theme: variant.theme, width: variant.width, height: variant.height });
  }
}

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-visual-golden-')));
const previous = process.env.QUALLENS_SVG_RASTERIZER;
process.env.QUALLENS_SVG_RASTERIZER = 'browser';
try {
  for (const [index, name] of ['light-1.0-460-home.png', 'dark-1.0-460-settings-0.png', 'dark-1.0-460-tools-0.png'].entries())
    await fs.copyFile(path.resolve('docs/evidence/host', name), path.join(root, `shot-${index + 1}.png`));
  await fs.copyFile(path.resolve('packages/QualLensDebugKit/entry/src/main/resources/base/media/startIcon.png'), path.join(root, 'logo.png'));
  const report = [];
  const assets = await core.assets({ projectRoot: root, preset: 'appgallery', shots: ['shot-1.png', 'shot-2.png', 'shot-3.png'],
    devices: ['phone', 'tablet', 'pc'], theme: 'both', title: '质量证据一目了然', subtitle: '三张截图讲清发现、定位与整改',
    annotations: ['发现问题', '定位证据', '完成整改'], brand: { logo: 'logo.png' } });
  assert.equal(assets.status, 'completed');
  assert.equal(assets.data.variants.length, 6);
  await renderVariants(root, assets, assets.data.variants, report);

  const longCopy = await core.assets({ projectRoot: root, preset: 'promo', shots: ['shot-1.png', 'shot-2.png', 'shot-3.png'],
    ratios: ['1:1', '9:16', '16:9'], theme: 'both', fontScale: 1.5,
    title: '从发现问题到完成整改的完整证据链', subtitle: '三张截图呈现质量检查、证据定位和整改复核，长文案自动缩小并保持商店安全区' });
  assert.ok(longCopy.data.variants.every(variant => variant.kind === 'poster'));
  const longSvg = (await core.readManagedArtifact(root, longCopy.data.variants[0].artifact)).toString('utf8');
  const longText = [...longSvg.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map(match => match[1]).join('');
  assert.ok(longText.includes('从发现问题到完成整改的完整证据链') && longText.includes('整改复核'), 'long copy must not be truncated');
  await renderVariants(root, longCopy, longCopy.data.variants, report);

  const brand = await core.assets({ projectRoot: root, preset: 'brand', theme: 'both',
    ratios: ['1:1', '4:5', '9:16', '16:9', '3:2'], title: 'QualLens', subtitle: 'HarmonyOS quality evidence',
    brand: { logoLight: 'logo.png', logoDark: 'logo.png', accent: '#2F6BFF' } });
  assert.equal(brand.data.variants.filter(variant => variant.kind !== 'poster').length, 8);
  await renderVariants(root, brand, brand.data.variants.filter(variant => variant.kind !== 'poster'), report);

  const design = await core.design({ projectRoot: path.resolve('packages/QualLensDebugKit'), mode: 'generate', devices: ['phone', 'tablet'] });
  const cover = design.data.artifacts.find(artifact => artifact.name === 'design-cover.svg');
  const svg = path.join(root, 'design-cover.svg'), png = path.join(root, 'design-cover.png');
  const coverSource = await core.readManagedArtifact(path.resolve('packages/QualLensDebugKit'), cover);
  assertSvgBounds(coverSource.toString('utf8'), { width: 1200, height: 760 }, 'design-cover.svg');
  await fs.writeFile(svg, coverSource);
  assert.equal(await rasterizeSvg(svg, png, new AbortController().signal), true);
  assertVisual(await fs.readFile(png), { width: 1200, height: 760 }, 'design-cover.svg');
  report.push({ file: 'design-cover.svg', kind: 'design', theme: 'light', width: 1200, height: 760 });

  await fs.writeFile(path.join(root, 'broken.png'), 'not-a-png');
  await assert.rejects(() => core.assets({ projectRoot: root, preset: 'promo', shots: ['broken.png'] }), /ASSET_SHOT_FORMAT/);
  console.log(JSON.stringify({ status: 'passed', cases: report.length, designCover: true, invalidImageRejected: true, report }, null, 2));
} finally {
  if (previous === undefined) delete process.env.QUALLENS_SVG_RASTERIZER;
  else process.env.QUALLENS_SVG_RASTERIZER = previous;
  await fs.rm(root, { recursive: true, force: true });
}
