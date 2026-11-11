import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash,
  type Finding, type QualityRun } from '@quallens/contracts';
import { withinRoot } from '../context.js';
import { appGalleryPath, appGalleryImageHeader } from '../appgallery/appgallery-reader.js';
import { escapeHtml } from '../reports.js';
import type { AssetsData, PosterBrand, PosterDevice, PosterInput, PosterPreset, PosterRatio, PosterShot,
  PosterLogo, PosterSpec, PosterTheme, PosterVariant, PosterValidation } from './assets-types.js';

const PRESETS: PosterPreset[] = ['appgallery', 'promo'];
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
function wrap(value: string, limit: number, maxLines: number): string[] {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (/[\u3400-\u9fff]/.test(clean)) {
    const lines: string[] = [];
    for (let index = 0; index < clean.length && lines.length < maxLines; index += limit) lines.push(clean.slice(index, index + limit));
    return lines;
  }
  const words = clean.split(' '), lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) line = word;
    else if (`${line} ${word}`.length <= limit) line += ` ${word}`;
    else { lines.push(line); line = word; if (lines.length >= maxLines) break; }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}
function textBlock(lines: string[], x: number, y: number, size: number, lineHeight: number, fill: string, weight = 700): string {
  return lines.map((line, index) => `<text x="${x}" y="${y + index * lineHeight}" fill="${xml(fill)}" font-family="system-ui, -apple-system, 'HarmonyOS Sans', sans-serif" font-size="${size}" font-weight="${weight}">${xml(line)}</text>`).join('');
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
function frameMarkup(device: PosterDevice | undefined, shot: PosterShot | undefined, x: number, y: number, width: number, height: number,
  theme: 'light' | 'dark', accent: string, id: string): string {
  const colors = posterColors(theme, { accent, surface: '#F7F8FC', text: '#17171F', fontFamily: 'HarmonyOS Sans' });
  const radius = device === 'phone' ? 44 : device === 'tablet' ? 30 : 20;
  const screenX = x + 14, screenY = y + (device === 'phone' ? 22 : 14), screenW = width - 28, screenH = height - (device === 'phone' ? 44 : 28);
  const image = shot ? `<image href="${shot.dataUri}" x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>` :
    `<rect x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" rx="18" fill="${colors.card}" opacity=".85"/><rect x="${screenX + 30}" y="${screenY + 48}" width="${screenW - 60}" height="14" rx="7" fill="${accent}" opacity=".35"/><rect x="${screenX + 30}" y="${screenY + 82}" width="${screenW - 110}" height="9" rx="5" fill="${colors.line}"/>`;
  const notch = device === 'phone' ? `<rect x="${x + width / 2 - 54}" y="${y + 9}" width="108" height="8" rx="4" fill="${colors.card}" opacity=".55"/>` : '';
  return `<defs><clipPath id="${id}"><rect x="${screenX}" y="${screenY}" width="${screenW}" height="${screenH}" rx="24"/></clipPath></defs><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${theme === 'light' ? '#F7F8FC' : '#0D1018'}" stroke="${theme === 'light' ? '#D8DFEE' : '#4A5268'}" stroke-width="3"/><rect x="${x + 5}" y="${y + 5}" width="${width - 10}" height="${height - 10}" rx="${radius - 5}" fill="none" stroke="${accent}" opacity=".25"/>${notch}${image}`;
}
function posterSvg(spec: PosterSpec, variant: { theme: 'light' | 'dark'; width: number; height: number; device?: PosterDevice; ratio?: PosterRatio; id: string }): string {
  const colors = posterColors(variant.theme, spec.brand), landscape = variant.width > variant.height;
  const titleLines = wrap(spec.title, landscape ? 13 : 9, 3), subtitleLines = wrap(spec.subtitle, landscape ? 28 : 20, 3);
  const shot = spec.shots[0];
  const copyX = landscape ? 100 : 74, copyY = landscape ? 150 : 150;
  const titleSize = landscape ? 64 : 56, subSize = landscape ? 24 : 22;
  const title = textBlock(titleLines, copyX, copyY, titleSize, titleSize + 12, colors.ink, 800);
  const subtitle = textBlock(subtitleLines, copyX, copyY + titleLines.length * (titleSize + 12) + 28, subSize, subSize + 10, colors.sub, 400);
  const deviceWidth = variant.device === 'phone' ? 300 : variant.device === 'tablet' ? 500 : 620;
  const deviceHeight = variant.device === 'phone' ? 600 : variant.device === 'tablet' ? 340 : 350;
  const deviceX = landscape ? variant.width - deviceWidth - 110 : (variant.width - deviceWidth) / 2;
  const deviceY = landscape ? (variant.height - deviceHeight) / 2 + 40 : variant.height - deviceHeight - 90;
  const frame = frameMarkup(variant.device, shot, deviceX, deviceY, deviceWidth, deviceHeight, variant.theme, spec.brand.accent, `clip-${variant.id}`);
  const cta = spec.cta ? `<rect x="${copyX}" y="${copyY + titleLines.length * (titleSize + 12) + subtitleLines.length * (subSize + 10) + 74}" width="${Math.min(320, spec.cta.length * 26 + 58)}" height="54" rx="27" fill="${spec.brand.accent}"/><text x="${copyX + 28}" y="${copyY + titleLines.length * (titleSize + 12) + subtitleLines.length * (subSize + 10) + 108}" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="20" font-weight="700">${xml(spec.cta)}</text>` : '';
  const label = spec.preset === 'appgallery' ? 'AppGallery' : 'HarmonyOS';
  const logoWidth = landscape ? 180 : 150, logoHeight = 56, logoX = variant.width - copyX - logoWidth, logoY = 38;
  const logo = spec.logo ? `<image href="${spec.logo.dataUri}" x="${logoX}" y="${logoY}" width="${logoWidth}" height="${logoHeight}" preserveAspectRatio="xMaxYMid meet"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${variant.width}" height="${variant.height}" viewBox="0 0 ${variant.width} ${variant.height}"><defs><linearGradient id="bg-${variant.id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${colors.bg1}"/><stop offset="1" stop-color="${colors.bg2}"/></linearGradient><radialGradient id="glow-${variant.id}" cx="80%" cy="16%" r="55%"><stop stop-color="${spec.brand.accent}" stop-opacity=".38"/><stop offset="1" stop-color="${spec.brand.accent}" stop-opacity="0"/></radialGradient></defs><rect width="${variant.width}" height="${variant.height}" fill="url(#bg-${variant.id})"/><rect width="${variant.width}" height="${variant.height}" fill="url(#glow-${variant.id})"/><text x="${copyX}" y="78" fill="${spec.brand.accent}" font-family="system-ui,sans-serif" font-size="18" font-weight="700" letter-spacing="3">${xml(label)} · QUALENS</text>${logo}${title}${subtitle}${cta}${frame}<text x="${copyX}" y="${variant.height - 46}" fill="${colors.sub}" font-family="system-ui,sans-serif" font-size="14">${xml(spec.brand.fontFamily)} · ${variant.theme === 'light' ? 'Light' : 'Dark'} · ${variant.width} × ${variant.height}</text></svg>`;
}
function posterHtml(spec: PosterSpec, variants: PosterVariant[]): string {
  return `<!doctype html><html lang="${spec.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.title)} · QualLens Poster</title><style>body{margin:0;background:#eef2fb;color:#182033;font-family:system-ui,-apple-system,'HarmonyOS Sans',sans-serif}main{max-width:1400px;margin:auto;padding:28px}h1{font-size:26px;margin:0 0 6px}p{color:#667085;margin:0 0 22px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px}.card{background:#fff;border:1px solid #dce4f3;border-radius:16px;padding:12px;box-shadow:0 12px 30px rgba(31,48,91,.08)}.meta{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:#667085;margin-bottom:8px}.preview{width:100%;height:auto;border-radius:10px;background:#f7f9ff}code{font-family:ui-monospace,monospace;color:#4f7cff}</style></head><body><main><h1>${escapeHtml(spec.title)}</h1><p>${escapeHtml(spec.subtitle)} · ${escapeHtml(spec.preset)} · ${variants.length} variants</p><div class="grid">${variants.map(variant => `<article class="card"><div class="meta"><span>${escapeHtml(variant.fileName)}</span><span>${variant.width} × ${variant.height} · ${variant.theme}</span></div><img class="preview" src="data:image/svg+xml;base64,${Buffer.from(variant.svg).toString('base64')}" alt="${escapeHtml(variant.fileName)}"></article>`).join('')}</div></main></body></html>`;
}
function validate(spec: PosterSpec, variants: PosterVariant[], findings: Finding[], run: QualityRun): PosterValidation {
  const missing: string[] = [];
  if (!spec.shots.length) missing.push('未提供截图；海报使用占位预览，不能作为商店截图交付');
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
    if (variant.svg.includes('NaN') || variant.svg.includes('undefined')) missing.push(`${variant.fileName}: SVG 含无效数值`);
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
  return `# ${spec.title}\n\n${spec.subtitle}\n\n- Preset: ${spec.preset}\n- Theme: ${spec.theme}\n- Variants: ${variants.length}\n- Shots: ${spec.shots.length}\n- Logo: ${spec.logo?.file ?? 'none'}\n\n## Variants\n\n${variants.map(variant => `- \`${variant.fileName}\` · ${variant.width}×${variant.height} · ${variant.theme}`).join('\n')}\n\n## Validation\n\n- dimensions: ${validation.dimensions}\n- shot format: ${validation.shotFormat}\n- text length: ${validation.textLength}\n- missing: ${validation.missing.join('; ') || 'none'}\n\n## Findings\n\n${findings.length ? findings.map(finding => `- **${finding.ruleId}** ${finding.message}`).join('\n') : 'No deterministic asset findings.'}\n`;
}
function portableSpec(spec: PosterSpec) {
  return { ...spec, ...(spec.logo ? { logo: { ...spec.logo, dataUri: undefined } } : {}),
    shots: spec.shots.map(shot => ({ ...shot, dataUri: undefined })) };
}
export async function assets(input: PosterInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const preset = validPreset(input.preset), theme = validTheme(input.theme), devices = validDevices(input.devices), ratios = validRatios(input.ratios);
  if (input.title !== undefined && (typeof input.title !== 'string' || Buffer.byteLength(input.title) > 400)) throw Error('ASSET_TITLE');
  if (input.subtitle !== undefined && (typeof input.subtitle !== 'string' || Buffer.byteLength(input.subtitle) > 1200)) throw Error('ASSET_SUBTITLE');
  if (input.shots !== undefined && (!Array.isArray(input.shots) || input.shots.length > 20 || input.shots.some(shot => typeof shot !== 'string' || !shot.trim()))) throw Error('ASSET_SHOTS');
  if (input.locale !== undefined && !['zh-CN', 'en'].includes(input.locale)) throw Error('ASSET_LOCALE');
  const root = await fs.realpath(input.projectRoot), startedAt = new Date().toISOString();
  const shots: PosterShot[] = [];
  for (const file of input.shots ?? []) { input.signal?.throwIfAborted(); shots.push(await readShot(root, file, input.signal)); }
  if (input.brand?.logo !== undefined && (typeof input.brand.logo !== 'string' || !input.brand.logo.trim())) throw Error('ASSET_LOGO');
  const logo = input.brand?.logo ? await readLogo(root, input.brand.logo.trim(), input.signal) : undefined;
  const brand = { accent: validColor(input.brand?.accent, '#4F7CFF'), surface: validColor(input.brand?.surface, '#F7F8FC'),
    text: validColor(input.brand?.text, '#17171F'), fontFamily: text(input.brand?.fontFamily, 'HarmonyOS Sans'), ...(logo ? { logo: logo.file } : {}) };
  const spec: PosterSpec = { schemaVersion: 'quallens.poster-spec/1.0', preset, title: text(input.title, preset === 'appgallery' ? '一页掌握核心体验' : '让每一次操作更清晰'),
    subtitle: text(input.subtitle, 'HarmonyOS · 本地优先 · 证据可追溯'), cta: text(input.cta), theme, devices, ratios, brand, ...(logo ? { logo } : {}),
    locale: input.locale ?? 'zh-CN', shots };
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'assets', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: shots.map(shot => shot.file), inputHash: '', environment: { coreVersion: CORE_VERSION,
      preset, theme, devices, ratios, locale: spec.locale }, status: 'completed', startedAt, finishedAt: '',
    findings: [], evidence: shots.map((shot, index) => ({ id: `asset-${index}`, source: shot.file, sourceVersion: 'workspace',
      contentHash: shot.contentHash, inputHash: '', createdAt: startedAt, environment: { format: shot.format, width: shot.width, height: shot.height, bytes: shot.bytes },
      result: 'read', missing: [] })), missing: [], errors: [] };
  const variants: PosterVariant[] = [];
  const themes: ('light' | 'dark')[] = theme === 'both' ? ['light', 'dark'] : [theme];
  if (preset === 'appgallery') for (const device of devices) for (const colorTheme of themes) {
    const size = DIMENSIONS[device], id = `${device}-${colorTheme}`;
    const svg = posterSvg(spec, { ...size, theme: colorTheme, device, id });
    variants.push({ id, preset, device, theme: colorTheme, width: size.width, height: size.height,
      fileName: `appgallery-${device}-${colorTheme}.svg`, svg, html: '' });
  }
  else for (const ratio of ratios) for (const colorTheme of themes) {
    const size = RATIO_DIMENSIONS[ratio], id = `${ratio.replace(':', 'x')}-${colorTheme}`;
    const svg = posterSvg(spec, { ...size, theme: colorTheme, ratio, id });
    variants.push({ id, preset, ratio, theme: colorTheme, width: size.width, height: size.height,
      fileName: `promo-${ratio.replace(':', 'x')}-${colorTheme}.svg`, svg, html: '' });
  }
  for (const variant of variants) variant.html = posterHtml(spec, [variant]);
  const html = posterHtml(spec, variants);
  const findings: Finding[] = [];
  const validation = validate(spec, variants, findings, run);
  run.findings = findings;
  run.missing = validation.missing;
  run.status = validation.missing.length ? 'incomplete' : 'completed';
  const inputHash = stableHash({ spec: portableSpec(spec),
    variants: variants.map(variant => [variant.fileName, variant.width, variant.height, variant.theme]), validation });
  run.inputHash = inputHash;
  run.evidence = run.evidence.map(item => ({ ...item, inputHash }));
  const manifest = JSON.stringify({ schemaVersion: 'quallens.poster-manifest/1.0', generatedAt: startedAt, inputHash,
    spec: portableSpec(spec),
    variants: variants.map(variant => ({ id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height,
      theme: variant.theme, contentType: 'image/svg+xml', contentHash: contentHash(variant.svg) })),
    validation, findings: findings.map(finding => finding.id) }, null, 2);
  run.finishedAt = new Date().toISOString();
  const json = JSON.stringify({ schema: 'quallens.poster-spec/1.0', generatedAt: startedAt, spec: portableSpec(spec), variants: variants.map(variant => ({
      id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height, theme: variant.theme,
      contentType: 'image/svg+xml', contentHash: contentHash(variant.svg) })), validation, findings }, null, 2);
  const data: AssetsData = { schemaVersion: 'quallens.assets/1.0', summary: `发布素材 · ${variants.length} 个版本 · ${spec.shots.length} 张截图`,
    spec, variants, validation, findings, html, markdown: markdown(spec, variants, validation, findings), json, manifest };
  run.data = data;
  return run;
}
