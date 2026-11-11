import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash,
  type Finding, type QualityRun } from '@quallens/contracts';
import { withinRoot } from '../context.js';
import { writeManagedArtifacts, type ManagedArtifact } from '../artifacts.js';
import { appGalleryPath, appGalleryImageHeader } from '../appgallery/appgallery-reader.js';
import { escapeHtml } from '../reports.js';
import type { AssetsData, PosterAssetKind, PosterBrand, PosterDevice, PosterInput, PosterPreset, PosterRatio, PosterShot,
  PosterLogo, PosterSpec, PosterTheme, PosterVariant, PosterValidation } from './assets-types.js';

const PRESETS: PosterPreset[] = ['appgallery', 'promo', 'brand'];
const DEVICES: PosterDevice[] = ['phone', 'tablet', 'pc'];
const RATIOS: PosterRatio[] = ['1:1', '4:5', '9:16', '16:9', '3:2'];
const THEMES: PosterTheme[] = ['light', 'dark', 'both'];
const DIMENSIONS: Record<PosterDevice, { width: number; height: number }> = {
  phone: { width: 1080, height: 1920 }, tablet: { width: 1920, height: 1280 }, pc: { width: 1920, height: 1080 }
};
const RATIO_DIMENSIONS: Record<PosterRatio, { width: number; height: number }> = {
  '1:1': { width: 1080, height: 1080 }, '4:5': { width: 1080, height: 1350 }, '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 }, '3:2': { width: 1620, height: 1080 }
};

function text(value: unknown, fallback = ''): string { return typeof value === 'string' ? value.trim() : fallback; }
function validColor(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(value)) throw Error('ASSET_COLOR');
  return value;
}
function validPreset(value: string | undefined): PosterPreset {
  const preset = value ?? 'appgallery';
  if (!PRESETS.includes(preset as PosterPreset)) throw Error('ASSET_PRESET');
  return preset as PosterPreset;
}
function validTheme(value: string | undefined): PosterTheme {
  const theme = value ?? 'both';
  if (!THEMES.includes(theme as PosterTheme)) throw Error('ASSET_THEME');
  return theme as PosterTheme;
}
function validDevices(value: PosterDevice[] | undefined): PosterDevice[] {
  if (value === undefined) return ['phone', 'tablet', 'pc'];
  if (!Array.isArray(value) || !value.length || value.some(item => !DEVICES.includes(item))) throw Error('ASSET_DEVICES');
  return [...new Set(value)];
}
function validRatios(value: PosterRatio[] | undefined): PosterRatio[] {
  if (value === undefined) return ['1:1', '4:5', '9:16', '16:9'];
  if (!Array.isArray(value) || !value.length || value.some(item => !RATIOS.includes(item))) throw Error('ASSET_RATIOS');
  return [...new Set(value)];
}
function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function wrapAll(value: string, limit: number): string[] {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (/[\u3400-\u9fff]/.test(clean)) {
    const lines: string[] = [];
    for (let index = 0; index < clean.length; index += limit) lines.push(clean.slice(index, index + limit));
    return lines;
  }
  const words = clean.split(' '), lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) line = word;
    else if (`${line} ${word}`.length <= limit) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}
function wrap(value: string, limit: number, maxLines: number): string[] {
  const lines = wrapAll(value, limit);
  if (lines.length <= maxLines) return lines;
  const visible = lines.slice(0, maxLines);
  visible[maxLines - 1] = visible[maxLines - 1].slice(0, Math.max(1, limit - 1)) + '…';
  return visible;
}
function textBlock(lines: string[], x: number, y: number, size: number, lineHeight: number, fill: string, weight = 700): string {
  return lines.map((line, index) => `<text x="${x}" y="${y + index * lineHeight}" fill="${xml(fill)}" font-family="system-ui, -apple-system, 'HarmonyOS Sans', sans-serif" font-size="${size}" font-weight="${weight}">${xml(line)}</text>`).join('');
}
function fitCopy(value: string, maxWidth: number, maxLines: number, startSize: number, minSize: number) {
  const chinese = /[\u3400-\u9fff]/.test(value);
  for (let size = startSize; size >= minSize; size -= 2) {
    const average = chinese ? size : size * 0.6;
    const lines = wrapAll(value, Math.max(4, Math.floor(maxWidth / average)));
    const widest = Math.max(0, ...lines.map(line => [...line].reduce((width, char) =>
      width + (/[\u3400-\u9fff]/.test(char) ? size : size * 0.6), 0)));
    if (lines.length <= maxLines && widest <= maxWidth) return { lines, size };
  }
  return { lines: wrap(value, Math.max(4, Math.floor(maxWidth / minSize)), maxLines), size: minSize };
}
function readImage(buffer: Buffer): { format: string; width: number | null; height: number | null } {
  const header = appGalleryImageHeader(buffer);
  return { format: header.format, width: header.width, height: header.height };
}
async function readShot(root: string, relative: string, signal?: AbortSignal): Promise<PosterShot> {
  appGalleryPath(relative);
  signal?.throwIfAborted();
  const target = await withinRoot(root, relative);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 10 * 1024 * 1024) throw Error('ASSET_SHOT');
  const buffer = await fs.readFile(target);
  const image = readImage(buffer);
  if (!['png', 'jpeg'].includes(image.format)) throw Error('ASSET_SHOT_FORMAT');
  return { file: relative, contentHash: contentHash(buffer.toString('base64')), bytes: buffer.length,
    format: image.format, width: image.width, height: image.height,
    dataUri: `data:image/${image.format === 'jpeg' ? 'jpeg' : 'png'};base64,${buffer.toString('base64')}` };
}
async function readLogo(root: string, relative: string, signal?: AbortSignal): Promise<PosterLogo> {
  appGalleryPath(relative);
  signal?.throwIfAborted();
  const target = await withinRoot(root, relative);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 5 * 1024 * 1024) throw Error('ASSET_LOGO');
  const buffer = await fs.readFile(target);
  const image = readImage(buffer);
  if (!['png', 'jpeg'].includes(image.format) || !image.width || !image.height) throw Error('ASSET_LOGO_FORMAT');
  return { file: relative, contentHash: contentHash(buffer.toString('base64')), bytes: buffer.length,
    format: image.format as 'png' | 'jpeg', width: image.width, height: image.height,
    dataUri: `data:image/${image.format};base64,${buffer.toString('base64')}` };
}
function posterColors(theme: 'light' | 'dark', brand: PosterSpec['brand']) {
  return theme === 'light' ? { bg1: '#F2F5FF', bg2: brand.surface, ink: brand.text, sub: '#667085', card: '#FFFFFF', line: '#DCE4F3' } :
    { bg1: '#171923', bg2: '#252A3A', ink: '#FFFFFF', sub: '#B8C0D4', card: '#202535', line: '#3A4257' };
}
function logoFor(spec: PosterSpec, theme: 'light' | 'dark'): PosterLogo | undefined {
  return theme === 'light' ? spec.logoLight ?? spec.logoDark : spec.logoDark ?? spec.logoLight;
}
function logoMarkup(logo: PosterLogo | undefined, x: number, y: number, width: number, height: number): string {
  return logo?.dataUri ? `<image href="${logo.dataUri}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>` : '';
}
function brandAssetSvg(spec: PosterSpec, kind: Exclude<PosterAssetKind, 'poster'>,
  theme: 'light' | 'dark', id: string): string {
  const sizes: Record<Exclude<PosterAssetKind, 'poster'>, { width: number; height: number }> = {
    icon: { width: 1024, height: 1024 }, 'feature-graphic': { width: 1024, height: 500 },
    startup: { width: 1080, height: 1920 }, 'store-cover': { width: 1920, height: 1080 }
  };
  const size = sizes[kind], colors = posterColors(theme, spec.brand), logo = logoFor(spec, theme);
  const safe = kind === 'icon' ? 92 : kind === 'feature-graphic' ? 64 : 96;
  const landscape = size.width > size.height;
  const titleWidth = kind === 'feature-graphic' ? size.width * 0.52 : size.width - safe * 2;
  const scale = spec.fontScale;
  const titleFit = fitCopy(spec.title, titleWidth, kind === 'icon' ? 2 : 3,
    Math.round((kind === 'icon' ? 58 : landscape ? 76 : 64) * scale), Math.round(34 * scale));
  const subtitleFit = fitCopy(spec.subtitle, titleWidth, 3, Math.round((kind === 'icon' ? 24 : 30) * scale),
    Math.round(16 * scale));
  const titleY = kind === 'icon' ? size.height - 250 : kind === 'feature-graphic' ? 154 :
    kind === 'startup' ? size.height - 620 : 330;
  const title = textBlock(titleFit.lines, safe, titleY,
    titleFit.size, titleFit.size + 12, colors.ink, 800);
  const subtitle = textBlock(subtitleFit.lines, safe,
    titleY + titleFit.lines.length * (titleFit.size + 12) + 24,
    subtitleFit.size, subtitleFit.size + 10, colors.sub, 400);
  let mark = '';
  if (kind === 'icon') mark = logoMarkup(logo, safe, safe, size.width - safe * 2, size.height - safe * 2 - 300);
  if (kind === 'feature-graphic') mark = logoMarkup(logo, size.width - 388, 92, 300, 300);
  if (kind === 'startup') mark = logoMarkup(logo, safe, 210, size.width - safe * 2, 440);
  if (kind === 'store-cover') mark = logoMarkup(logo, size.width - 540, 96, 360, 220);
  const fallback = logo?.dataUri ? '' : `<text x="${safe}" y="${safe + 96}" fill="${spec.brand.accent}" font-family="system-ui,sans-serif" font-size="92" font-weight="800">${xml(spec.title.slice(0, 1) || 'Q')}</text>`;
  const accentBar = `<rect x="${safe}" y="${safe}" width="${kind === 'icon' ? 120 : 180}" height="8" rx="4" fill="${spec.brand.accent}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}"><defs><linearGradient id="bg-${id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${colors.bg1}"/><stop offset="1" stop-color="${colors.bg2}"/></linearGradient><radialGradient id="glow-${id}" cx="72%" cy="18%" r="62%"><stop stop-color="${spec.brand.accent}" stop-opacity=".32"/><stop offset="1" stop-color="${spec.brand.accent}" stop-opacity="0"/></radialGradient></defs><rect width="${size.width}" height="${size.height}" fill="url(#bg-${id})"/><rect width="${size.width}" height="${size.height}" fill="url(#glow-${id})"/>${accentBar}${fallback}${mark}${title}${subtitle}<text x="${safe}" y="${size.height - safe}" fill="${colors.sub}" font-family="system-ui,sans-serif" font-size="${kind === 'icon' ? 18 : 16}" letter-spacing="2">QUALENS · HARMONYOS BRAND · ${kind.toUpperCase()}</text></svg>`;
}
function frameMarkup(device: PosterDevice | undefined, shot: PosterShot | undefined, x: number, y: number, width: number, height: number,
  theme: 'light' | 'dark', accent: string, id: string): string {
  const colors = posterColors(theme, { accent, surface: '#F7F8FC', text: '#17171F', fontFamily: 'HarmonyOS Sans' });
  const radius = device === 'phone' ? 44 : device === 'tablet' ? 30 : 20;
  const screenX = x + 14, screenY = y + (device === 'phone' ? 22 : 14), screenW = width - 28, screenH = height - (device === 'phone' ? 44 : 28);
  const image = shot?.dataUri ? `<image href="${shot.dataUri}" x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>` :
    `<rect x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" rx="18" fill="${colors.card}" opacity=".85"/><rect x="${screenX + 30}" y="${screenY + 48}" width="${screenW - 60}" height="14" rx="7" fill="${accent}" opacity=".35"/><rect x="${screenX + 30}" y="${screenY + 82}" width="${screenW - 110}" height="9" rx="5" fill="${colors.line}"/>`;
  const notch = device === 'phone' ? `<rect x="${x + width / 2 - 54}" y="${y + 9}" width="108" height="8" rx="4" fill="${colors.card}" opacity=".55"/>` : '';
  return `<defs><clipPath id="${id}"><rect x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" rx="24"/></clipPath></defs><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${theme === 'light' ? '#F7F8FC' : '#0D1018'}" stroke="${theme === 'light' ? '#D8DFEE' : '#4A5268'}" stroke-width="3"/><rect x="${x + 5}" y="${y + 5}" width="${width - 10}" height="${height - 10}" rx="${radius - 5}" fill="none" stroke="${accent}" opacity=".25"/>${notch}${image}`;
}
function deviceCluster(spec: PosterSpec, variant: { theme: 'light' | 'dark'; width: number; height: number; device?: PosterDevice; id: string }): string {
  const landscape = variant.width > variant.height;
  const device = variant.device ?? 'phone';
  const layouts = landscape ? [
    { width: 520, height: 300, x: variant.width - 650, y: variant.height / 2 - 110 },
    { width: 300, height: 180, x: variant.width - 770, y: variant.height / 2 - 220 },
    { width: 240, height: 140, x: variant.width - 340, y: variant.height / 2 + 30 }
  ] : [
    { width: 300, height: 600, x: variant.width / 2 - 70, y: variant.height - 680 },
    { width: 170, height: 340, x: variant.width / 2 - 240, y: variant.height - 510 },
    { width: 130, height: 260, x: variant.width / 2 + 250, y: variant.height - 600 }
  ];
  const shots = spec.shots.length ? spec.shots.slice(0, 3) : [undefined];
  return layouts.slice(0, shots.length).map((layout, index) => {
    const frame = frameMarkup(device, shots[index], layout.x, layout.y, layout.width, layout.height,
      variant.theme, spec.brand.accent, `clip-${variant.id}-${index}`);
    const annotation = spec.annotations[index];
    if (!annotation) return frame;
    const noteWidth = Math.min(layout.width - 20, Math.max(84, annotation.length * 15 + 28));
    const noteY = Math.max(96, layout.y - 46);
    return `${frame}<rect x="${layout.x}" y="${noteY}" width="${noteWidth}" height="34" rx="17" fill="${spec.brand.accent}"/><text x="${layout.x + 14}" y="${noteY + 23}" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="15" font-weight="700">${xml(annotation.slice(0, 18))}</text>`;
  }).join('');
}
function posterSvg(spec: PosterSpec, variant: { theme: 'light' | 'dark'; width: number; height: number; device?: PosterDevice; ratio?: PosterRatio; id: string }): string {
  const colors = posterColors(variant.theme, spec.brand), landscape = variant.width > variant.height;
  const safeX = landscape ? 100 : 64, copyY = landscape ? 150 : 150;
  const copyWidth = landscape ? variant.width - 820 : variant.width - safeX * 2;
  const titleFit = fitCopy(spec.title, copyWidth, 3, Math.round((landscape ? 64 : 56) * spec.fontScale),
    Math.round(34 * spec.fontScale));
  const subtitleFit = fitCopy(spec.subtitle, copyWidth, 3, Math.round((landscape ? 24 : 22) * spec.fontScale),
    Math.round(16 * spec.fontScale));
  const titleLines = titleFit.lines, titleSize = titleFit.size;
  const subtitleLines = subtitleFit.lines, subSize = subtitleFit.size;
  const title = textBlock(titleLines, safeX, copyY, titleSize, titleSize + 12, colors.ink, 800);
  const subtitleY = copyY + titleLines.length * (titleSize + 12) + 28;
  const subtitle = textBlock(subtitleLines, safeX, subtitleY, subSize, subSize + 10, colors.sub, 400);
  const cluster = deviceCluster(spec, variant);
  const ctaY = subtitleY + subtitleLines.length * (subSize + 10) + 46;
  const ctaHeight = Math.round(54 * spec.fontScale);
  const cta = spec.cta ? `<rect x="${safeX}" y="${ctaY}" width="${Math.min(copyWidth, spec.cta.length * 26 + 58)}" height="${ctaHeight}" rx="${ctaHeight / 2}" fill="${spec.brand.accent}"/><text x="${safeX + 28}" y="${ctaY + Math.round(ctaHeight * 0.63)}" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="${Math.round(20 * spec.fontScale)}" font-weight="700">${xml(spec.cta)}</text>` : '';
  const label = spec.preset === 'appgallery' ? 'AppGallery' : spec.preset === 'brand' ? 'HarmonyOS Brand' : 'HarmonyOS';
  const logoWidth = landscape ? 180 : 150, logoHeight = 56, logoX = variant.width - safeX - logoWidth, logoY = 38;
  const logo = logoMarkup(logoFor(spec, variant.theme), logoX, logoY, logoWidth, logoHeight);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${variant.width}" height="${variant.height}" viewBox="0 0 ${variant.width} ${variant.height}"><defs><linearGradient id="bg-${variant.id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${colors.bg1}"/><stop offset="1" stop-color="${colors.bg2}"/></linearGradient><radialGradient id="glow-${variant.id}" cx="80%" cy="16%" r="55%"><stop stop-color="${spec.brand.accent}" stop-opacity=".38"/><stop offset="1" stop-color="${spec.brand.accent}" stop-opacity="0"/></radialGradient></defs><rect width="${variant.width}" height="${variant.height}" fill="url(#bg-${variant.id})"/><rect width="${variant.width}" height="${variant.height}" fill="url(#glow-${variant.id})"/><text x="${safeX}" y="78" fill="${spec.brand.accent}" font-family="system-ui,sans-serif" font-size="18" font-weight="700" letter-spacing="3">${xml(label)} · QUALENS</text>${logo}${title}${subtitle}${cta}${cluster}<text x="${safeX}" y="${variant.height - 46}" fill="${colors.sub}" font-family="system-ui,sans-serif" font-size="14">${xml(spec.brand.fontFamily)} · ${variant.theme === 'light' ? 'Light' : 'Dark'} · ${variant.width} × ${variant.height} · ${spec.shots.length} shots</text></svg>`;
}
function posterHtml(spec: PosterSpec, variants: PosterVariant[], svgById?: Map<string, string>): string {
  return `<!doctype html><html lang="${spec.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.title)} · QualLens Poster</title><style>body{margin:0;background:#eef2fb;color:#182033;font-family:system-ui,-apple-system,'HarmonyOS Sans',sans-serif}main{max-width:1400px;margin:auto;padding:28px}h1{font-size:26px;margin:0 0 6px}p{color:#667085;margin:0 0 22px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px}.card{background:#fff;border:1px solid #dce4f3;border-radius:16px;padding:12px;box-shadow:0 12px 30px rgba(31,48,91,.08)}.meta{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:#667085;margin-bottom:8px}.preview{width:100%;height:auto;border-radius:10px;background:#f7f9ff}code{font-family:ui-monospace,monospace;color:#4f7cff}</style></head><body><main><h1>${escapeHtml(spec.title)}</h1><p>${escapeHtml(spec.subtitle)} · ${escapeHtml(spec.preset)} · ${variants.length} variants</p><div class="grid">${variants.map(variant => {
    const svg = svgById?.get(variant.id), source = svg ? `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` : variant.fileName;
    return `<article class="card"><div class="meta"><span>${escapeHtml(variant.fileName)}</span><span>${variant.width} × ${variant.height} · ${variant.theme}</span></div><img class="preview" src="${escapeHtml(source)}" alt="${escapeHtml(variant.fileName)}"></article>`;
  }).join('')}</div></main></body></html>`;
}
function validate(spec: PosterSpec, variants: PosterVariant[], svgById: Map<string, string>, findings: Finding[], run: QualityRun): PosterValidation {
  const missing: string[] = [];
  if (spec.preset !== 'brand' && !spec.shots.length) missing.push('未提供截图；海报使用占位预览，不能作为商店截图交付');
  if (!spec.title.trim()) missing.push('缺少主标题');
  if (!spec.subtitle.trim()) missing.push('缺少副标题');
  if (spec.preset === 'appgallery' && spec.shots.length > 0 && spec.shots.length < 3)
    missing.push(`AppGallery 至少需要 3 张不同内容截图，当前 ${spec.shots.length} 张`);
  const uniqueShots = new Set(spec.shots.map(shot => shot.contentHash));
  if (spec.preset === 'appgallery' && uniqueShots.size !== spec.shots.length)
    missing.push('AppGallery 截图存在重复内容；每种设备至少需要 3 张不同内容');
  if (spec.title.length > 18 || spec.subtitle.length > 40) missing.push('标题或副标题超过建议长度，导出前需检查换行和裁切');
  for (const variant of variants) {
    if (variant.width <= 0 || variant.height <= 0) missing.push(`${variant.fileName}: 尺寸无效`);
    const svg = svgById.get(variant.id) ?? '';
    if (!svg.startsWith('<svg') || svg.includes('NaN') || svg.includes('undefined')) missing.push(`${variant.fileName}: SVG 含无效数值`);
  }
  const add = (ruleId: string, message: string, suggestion: string, confidence = 0.9) => {
    const id = stableHash([ruleId, message, spec.title, spec.shots.map(shot => shot.contentHash)]).slice(0, 24);
    if (run.findings.some(item => item.id === id)) return;
    findings.push({ id, ruleId, category: 'compliance', severity: 'medium', confidence, file: 'poster-spec',
      range: { start: 0, end: 0 }, message, suggestion, applicableVersions: 'AppGallery visual assets; current preset',
      evidence: spec.shots.map(shot => `asset:${shot.file}:${shot.contentHash.slice(0, 12)}`), fixCapability: 'manual', status: 'open' });
  };
  if (spec.preset === 'appgallery' && spec.shots.length < 3) add('ASSET-APPGALLERY-COUNT', `AppGallery 至少需要 3 张不同内容截图，当前 ${spec.shots.length} 张`,
    '补充核心功能页截图；数量满足不等于审核通过，内容、尺寸和第三方元素仍需人工核验。');
  if (spec.preset === 'appgallery' && uniqueShots.size !== spec.shots.length)
    add('ASSET-DUPLICATE-SHOT', 'AppGallery 截图存在重复内容', '替换为不同核心功能页，不能靠重复文件凑数量。');
  if (spec.title.length > 18 || spec.subtitle.length > 40) add('ASSET-TEXT-LENGTH', '标题或副标题超过建议长度，可能出现换行或裁切',
    '按目标比例缩短文案，并在导出的 SVG/PNG 中检查实际边界。', 0.8);
  for (const shot of spec.shots) if (!['png', 'jpeg'].includes(shot.format)) add('ASSET-SHOT-FORMAT', `${shot.file} 不是 PNG/JPEG`,
    '使用 PNG/JPEG 真机截图；不要将拉伸或滤镜后的图片冒充原始界面。');
  return { dimensions: variants.length ? 'passed' : 'failed', shotFormat: spec.shots.every(shot => ['png', 'jpeg'].includes(shot.format)) ? 'passed' : 'failed',
    textLength: spec.title.length <= 18 && spec.subtitle.length <= 40 ? 'passed' : 'failed', variants: variants.length, missing };
}
function markdown(spec: PosterSpec, variants: PosterVariant[], validation: PosterValidation, findings: Finding[]): string {
  return `# ${spec.title}\n\n${spec.subtitle}\n\n- Preset: ${spec.preset}\n- Locale: ${spec.locale}\n- Theme: ${spec.theme}\n- Variants: ${variants.length}\n- Shots: ${spec.shots.length}\n- Logo: ${spec.logo?.file ?? spec.logoLight?.file ?? spec.logoDark?.file ?? 'none'}\n- Logo light: ${spec.logoLight?.file ?? 'none'}\n- Logo dark: ${spec.logoDark?.file ?? 'none'}\n\n## Variants\n\n${variants.map(variant => `- \`${variant.fileName}\` · ${variant.kind} · ${variant.width}×${variant.height} · ${variant.theme} · ${variant.locale}`).join('\n')}\n\n## Validation\n\n- dimensions: ${validation.dimensions}\n- shot format: ${validation.shotFormat}\n- text length: ${validation.textLength}\n- missing: ${validation.missing.join('; ') || 'none'}\n\n## Findings\n\n${findings.length ? findings.map(finding => `- **${finding.ruleId}** ${finding.message}`).join('\n') : 'No deterministic asset findings.'}\n`;
}
function portableSpec(spec: PosterSpec) {
  return { ...spec, ...(spec.logo ? { logo: { ...spec.logo, dataUri: undefined } } : {}),
    ...(spec.logoLight ? { logoLight: { ...spec.logoLight, dataUri: undefined } } : {}),
    ...(spec.logoDark ? { logoDark: { ...spec.logoDark, dataUri: undefined } } : {}),
    shots: spec.shots.map(shot => ({ ...shot, dataUri: undefined })) };
}
export async function assets(input: PosterInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const preset = validPreset(input.preset), theme = validTheme(input.theme), devices = validDevices(input.devices), ratios = validRatios(input.ratios);
  if (input.title !== undefined && (typeof input.title !== 'string' || Buffer.byteLength(input.title) > 400)) throw Error('ASSET_TITLE');
  if (input.subtitle !== undefined && (typeof input.subtitle !== 'string' || Buffer.byteLength(input.subtitle) > 1200)) throw Error('ASSET_SUBTITLE');
  if (input.annotations !== undefined && (!Array.isArray(input.annotations) || input.annotations.length > 3 ||
    input.annotations.some(value => typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 160))) throw Error('ASSET_ANNOTATIONS');
  if (input.shots !== undefined && (!Array.isArray(input.shots) || input.shots.length > 20 || input.shots.some(shot => typeof shot !== 'string' || !shot.trim()))) throw Error('ASSET_SHOTS');
  if (input.locale !== undefined && !['zh-CN', 'en'].includes(input.locale)) throw Error('ASSET_LOCALE');
  if (input.fontScale !== undefined && (typeof input.fontScale !== 'number' || !Number.isFinite(input.fontScale) ||
    input.fontScale < 0.8 || input.fontScale > 2)) throw Error('ASSET_FONT_SCALE');
  const root = await fs.realpath(input.projectRoot), startedAt = new Date().toISOString();
  const shots: PosterShot[] = [];
  for (const file of input.shots ?? []) { input.signal?.throwIfAborted(); shots.push(await readShot(root, file, input.signal)); }
  for (const value of [input.brand?.logo, input.brand?.logoLight, input.brand?.logoDark])
    if (value !== undefined && (typeof value !== 'string' || !value.trim())) throw Error('ASSET_LOGO');
  const logoCache = new Map<string, PosterLogo>();
  const readBrandLogo = async (value: string | undefined): Promise<PosterLogo | undefined> => {
    if (!value) return undefined;
    const file = value.trim();
    const cached = logoCache.get(file);
    if (cached) return cached;
    const logo = await readLogo(root, file, input.signal);
    logoCache.set(file, logo);
    return logo;
  };
  const logo = await readBrandLogo(input.brand?.logo);
  const logoLight = await readBrandLogo(input.brand?.logoLight) ?? logo;
  const logoDark = await readBrandLogo(input.brand?.logoDark) ?? logo;
  const brand = { accent: validColor(input.brand?.accent, '#4F7CFF'), surface: validColor(input.brand?.surface, '#F7F8FC'),
    text: validColor(input.brand?.text, '#17171F'), fontFamily: text(input.brand?.fontFamily, 'HarmonyOS Sans'),
    ...(logo ? { logo: logo.file } : {}), ...(logoLight ? { logoLight: logoLight.file } : {}),
    ...(logoDark ? { logoDark: logoDark.file } : {}) };
  const spec: PosterSpec = { schemaVersion: 'quallens.poster-spec/1.0', preset,
    title: text(input.title, preset === 'appgallery' ? '一页掌握核心体验' : preset === 'brand' ? 'HarmonyOS 品牌素材' : '让每一次操作更清晰'),
    subtitle: text(input.subtitle, 'HarmonyOS · 本地优先 · 证据可追溯'), cta: text(input.cta),
    annotations: (input.annotations ?? []).map(value => value.trim()), fontScale: input.fontScale ?? 1,
    theme, devices, ratios, brand,
    ...(logo ? { logo } : {}), ...(logoLight ? { logoLight } : {}), ...(logoDark ? { logoDark } : {}),
    locale: input.locale ?? 'zh-CN', shots };
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'assets', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: shots.map(shot => shot.file), inputHash: '', environment: { coreVersion: CORE_VERSION,
      preset, theme, devices, ratios, locale: spec.locale }, status: 'completed', startedAt, finishedAt: '',
    findings: [], evidence: shots.map((shot, index) => ({ id: `asset-${index}`, source: shot.file, sourceVersion: 'workspace',
      contentHash: shot.contentHash, inputHash: '', createdAt: startedAt, environment: { format: shot.format, width: shot.width, height: shot.height, bytes: shot.bytes },
      result: 'read', missing: [] })), missing: [], errors: [] };
  const variants: PosterVariant[] = [];
  const svgById = new Map<string, string>(), htmlById = new Map<string, string>();
  const themes: ('light' | 'dark')[] = theme === 'both' ? ['light', 'dark'] : [theme];
  if (preset === 'appgallery') for (const device of devices) for (const colorTheme of themes) {
    const size = DIMENSIONS[device], id = `${device}-${colorTheme}`;
    const svg = posterSvg(spec, { ...size, theme: colorTheme, device, id });
    variants.push({ id, preset, kind: 'poster', device, theme: colorTheme, locale: spec.locale, width: size.width, height: size.height,
      fileName: `appgallery-${device}-${colorTheme}.svg` });
    svgById.set(id, svg);
  }
  else for (const ratio of ratios) for (const colorTheme of themes) {
    const size = RATIO_DIMENSIONS[ratio], id = `${ratio.replace(':', 'x')}-${colorTheme}`;
    const svg = posterSvg(spec, { ...size, theme: colorTheme, ratio, id });
    variants.push({ id, preset, kind: 'poster', ratio, theme: colorTheme, locale: spec.locale, width: size.width, height: size.height,
      fileName: `${preset === 'brand' ? 'brand' : 'promo'}-${ratio.replace(':', 'x')}-${colorTheme}.svg` });
    svgById.set(id, svg);
  }
  if (preset === 'brand') {
    for (const kind of ['icon', 'feature-graphic', 'startup', 'store-cover'] as const) for (const colorTheme of themes) {
      const dimensions = kind === 'icon' ? { width: 1024, height: 1024 } : kind === 'feature-graphic' ? { width: 1024, height: 500 } :
        kind === 'startup' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
      const id = `brand-${kind}-${colorTheme}`;
      variants.push({ id, preset, kind, theme: colorTheme, locale: spec.locale, width: dimensions.width, height: dimensions.height,
        fileName: `brand-${kind}-${colorTheme}.svg` });
      svgById.set(id, brandAssetSvg(spec, kind, colorTheme, id));
    }
  }
  for (const variant of variants) htmlById.set(variant.id, posterHtml(spec, [variant], svgById));
  const html = posterHtml(spec, variants);
  const findings: Finding[] = [];
  const validation = validate(spec, variants, svgById, findings, run);
  run.findings = findings;
  run.missing = validation.missing;
  run.status = validation.missing.length ? 'incomplete' : 'completed';
  const inputHash = stableHash({ spec: portableSpec(spec),
    variants: variants.map(variant => [variant.fileName, variant.width, variant.height, variant.theme]), validation });
  run.inputHash = inputHash;
  run.evidence = run.evidence.map(item => ({ ...item, inputHash }));
  const logoInputs: { name: string; role: 'logo'; contentType: string; content: Buffer }[] = [];
  const seenLogos = new Set<string>();
  for (const [name, value] of [['logo', spec.logo], ['logo-light', spec.logoLight], ['logo-dark', spec.logoDark]] as const) {
    if (!value || seenLogos.has(value.contentHash)) continue;
    seenLogos.add(value.contentHash);
    logoInputs.push({ name: `${name}.${value.format === 'jpeg' ? 'jpg' : 'png'}`, role: 'logo',
      contentType: `image/${value.format}`, content: Buffer.from(value.dataUri!.split(',')[1], 'base64') });
  }
  const artifactInputs = [
    ...spec.shots.map((shot, index) => ({ name: `shot-${index + 1}.${shot.format === 'jpeg' ? 'jpg' : 'png'}`,
      role: 'screenshot' as const, contentType: `image/${shot.format}`, content: Buffer.from(shot.dataUri!.split(',')[1], 'base64') })),
    ...logoInputs,
    ...variants.flatMap(variant => [
      { name: variant.fileName, role: 'svg' as const, contentType: 'image/svg+xml', content: svgById.get(variant.id)!, variantId: variant.id },
      { name: variant.fileName.replace(/\.svg$/, '.html'), role: 'html' as const, contentType: 'text/html',
        content: htmlById.get(variant.id)!, variantId: variant.id }
    ]),
    { name: 'poster.html', role: 'html' as const, contentType: 'text/html', content: html }
  ];
  const written = input.persistArtifacts === false ? { root: '', artifacts: [] as ManagedArtifact[] } :
    await writeManagedArtifacts(root, 'assets', run.runId, artifactInputs, input.signal);
  for (const variant of variants) {
    variant.artifact = written.artifacts.find(item => item.variantId === variant.id && item.role === 'svg');
    variant.htmlArtifact = written.artifacts.find(item => item.variantId === variant.id && item.role === 'html');
  }
  const manifest = JSON.stringify({ schemaVersion: 'quallens.poster-manifest/1.0', generatedAt: startedAt, inputHash,
    spec: portableSpec(spec),
    variants: variants.map(variant => ({ id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height,
      kind: variant.kind, theme: variant.theme, locale: variant.locale, contentType: 'image/svg+xml',
      contentHash: variant.artifact?.contentHash ?? contentHash(svgById.get(variant.id)!) })),
    artifacts: written.artifacts, validation, findings: findings.map(finding => finding.id) }, null, 2);
  run.finishedAt = new Date().toISOString();
  const json = JSON.stringify({ schema: 'quallens.poster-spec/1.0', generatedAt: startedAt, spec: portableSpec(spec), variants: variants.map(variant => ({
      id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height, kind: variant.kind,
      theme: variant.theme, locale: variant.locale,
      contentType: 'image/svg+xml', contentHash: variant.artifact?.contentHash ?? contentHash(svgById.get(variant.id)!) })), artifacts: written.artifacts,
      validation, findings }, null, 2);
  const base = input.persistArtifacts === false ? { artifacts: [] as ManagedArtifact[] } : await writeManagedArtifacts(root, 'assets', run.runId, [
    { name: 'poster-manifest.json', role: 'manifest', contentType: 'application/json', content: manifest },
    { name: 'poster.md', role: 'markdown', contentType: 'text/markdown', content: markdown(spec, variants, validation, findings) },
    { name: 'poster-spec.json', role: 'json', contentType: 'application/json', content: json }
  ], input.signal);
  const artifacts = [...written.artifacts, ...base.artifacts];
  const data: AssetsData = { schemaVersion: 'quallens.assets/1.1', summary: `发布素材 · ${variants.length} 个版本 · ${spec.shots.length} 张截图`,
    spec: portableSpec(spec), variants, artifactsRoot: written.root, artifacts, validation, findings, html,
    markdown: markdown(spec, variants, validation, findings), json, manifest };
  run.data = data;
  return run;
}
