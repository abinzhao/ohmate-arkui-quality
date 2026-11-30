import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import JSON5 from 'json5';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type Finding, type QualityRun } from '@quallens/contracts';
import { withinRoot } from '../context.js';
import { writeManagedArtifacts, type ManagedArtifact } from '../artifacts.js';
import { appGalleryPath, appGalleryImageHeader } from '../appgallery/appgallery-reader.js';
import { escapeHtml } from '../reports.js';
import { CANVAS, MIN_PIXELS, contrastRatio, overlaps, renderPoster } from './poster-render.js';
import { resolveAccent } from './poster-brand.js';
import type { AssetsData, PosterDevice, PosterInput, PosterLogo, PosterShot, PosterSpec, PosterTheme,
  PosterValidation, PosterVariant } from './assets-types.js';

const DEVICES: PosterDevice[] = ['phone', 'tablet', 'pc'];
const THEMES: PosterTheme[] = ['light', 'dark', 'both'];
const MAX_SHOT_BYTES = 10 * 1024 * 1024;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MIN_PAGES = 3, MAX_PAGES = 10;

function text(value: unknown, fallback = ''): string { return typeof value === 'string' ? value.trim() : fallback; }
function validColor(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(value)) throw Error('ASSET_COLOR');
  return value;
}
function validTheme(value: string | undefined): PosterTheme {
  const theme = value ?? 'both';
  if (!THEMES.includes(theme as PosterTheme)) throw Error('ASSET_THEME');
  return theme as PosterTheme;
}
function validDevices(value: PosterDevice[] | undefined): PosterDevice[] {
  if (value === undefined) return [...DEVICES];
  if (!Array.isArray(value) || !value.length || value.some(item => !DEVICES.includes(item))) throw Error('ASSET_DEVICES');
  return [...new Set(value)];
}
function readImage(buffer: Buffer) {
  const header = appGalleryImageHeader(buffer);
  return { format: header.format, width: header.width, height: header.height };
}
async function readShot(root: string, relative: string, page: number, theme: 'light' | 'dark',
  signal?: AbortSignal): Promise<PosterShot> {
  appGalleryPath(relative);
  signal?.throwIfAborted();
  const target = await withinRoot(root, relative);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SHOT_BYTES) throw Error('ASSET_SHOT');
  const buffer = await fs.readFile(target);
  const image = readImage(buffer);
  if (!['png', 'jpeg'].includes(image.format)) throw Error('ASSET_SHOT_FORMAT');
  return { file: relative, contentHash: contentHash(buffer.toString('base64')), bytes: buffer.length,
    format: image.format, width: image.width, height: image.height, page, theme,
    dataUri: `data:image/${image.format === 'jpeg' ? 'jpeg' : 'png'};base64,${buffer.toString('base64')}` };
}
async function readLogo(root: string, relative: string, signal?: AbortSignal): Promise<PosterLogo> {
  appGalleryPath(relative);
  signal?.throwIfAborted();
  const target = await withinRoot(root, relative);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LOGO_BYTES) throw Error('ASSET_LOGO');
  const buffer = await fs.readFile(target);
  const image = readImage(buffer);
  if (!['png', 'jpeg'].includes(image.format) || !image.width || !image.height) throw Error('ASSET_LOGO_FORMAT');
  return { file: relative, contentHash: contentHash(buffer.toString('base64')), bytes: buffer.length,
    format: image.format as 'png' | 'jpeg', width: image.width, height: image.height,
    dataUri: `data:image/${image.format === 'jpeg' ? 'jpeg' : 'png'};base64,${buffer.toString('base64')}` };
}

function copyLength(value: string, cjkLimit: number, latinLimit: number): boolean {
  if (!value) return true;
  if (/[\u3400-\u9fff]/.test(value)) return [...value].length <= cjkLimit;
  return value.split(/\s+/).filter(Boolean).length <= latinLimit;
}

// Leave room for the HTML wrapper under the managed artifact's 32 MiB limit.
const MAX_HTML_ARTWORK_BYTES = 31 * 1024 * 1024;

function posterHtml(spec: PosterSpec, variants: PosterVariant[], artwork?: ReadonlyMap<string, { svg: string }>): string {
  const groups = DEVICES.filter(device => variants.some(variant => variant.device === device));
  let remaining = MAX_HTML_ARTWORK_BYTES;
  const cards = (device: PosterDevice) => variants.filter(variant => variant.device === device).map(variant => {
    const svg = artwork?.get(variant.id)?.svg;
    const bytes = svg ? Buffer.byteLength(svg) : 0;
    const inline = svg && bytes <= remaining;
    if (inline) remaining -= bytes;
    const note = !artwork ? '请打开素材包中的 HTML、SVG 或 PNG 查看海报。'
      : variants.length === 1 ? '预览超过内嵌上限，请单独打开 SVG 或 PNG。'
        : '总览达到内嵌上限，请打开同名独立 HTML、SVG 或 PNG。';
    return `<article class="card"><div class="meta"><span>${escapeHtml(variant.fileName)}</span>` +
      `<span>${variant.width} × ${variant.height} · ${variant.theme}</span></div>` +
      (inline ? svg : `<p class="omitted">${note}</p>`) + '</article>';
  }).join('');
  return `<!doctype html><html lang="${spec.locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.title)} · QualLens 宣传海报</title>` +
    `<style>body{margin:0;background:#eef2fb;color:#182033;font-family:${escapeHtml(spec.brand.fontFamily)},system-ui,-apple-system,'HarmonyOS Sans',sans-serif}` +
    `main{max-width:1400px;margin:auto;padding:28px}h1{font-size:26px;margin:0 0 6px}p{color:#667085;margin:0 0 20px}` +
    `h2{font-size:18px;margin:28px 0 12px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:18px}` +
    `.card{background:#fff;border:1px solid #dce4f3;border-radius:16px;padding:12px;box-shadow:0 12px 30px rgba(31,48,91,.08)}` +
    `.meta{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:#667085;margin-bottom:8px}` +
    `.card>svg{display:block;width:100%;height:auto;border-radius:10px;background:#f7f9ff}</style></head><body><main>` +
    `<h1>${escapeHtml(spec.title)}</h1><p>${escapeHtml(spec.subtitle)} · ${variants.length} 张 · ${spec.shots.length} 页</p>` +
    groups.map(device => `<h2>${device} · ${variants.filter(variant => variant.device === device).length} 张</h2><div class="grid">` +
      cards(device) + `</div>`).join('') + `</main></body></html>`;
}

function markdown(spec: PosterSpec, variants: PosterVariant[], validation: PosterValidation, findings: Finding[]): string {
  return `# ${spec.title}\n\n${spec.subtitle}\n\n- 设备：${spec.devices.join(' / ')}\n- 主题：${spec.theme}\n` +
    `- 语言：${spec.locale}\n- 页数：${spec.shots.length}\n- 海报：${variants.length} 张\n` +
    `- 强调色：${spec.brand.accent}\n- Logo：${spec.logo?.file ?? 'none'}${spec.logoLight ? `（浅色 ${spec.logoLight.file}）` : ''}${spec.logoDark ? `（深色 ${spec.logoDark.file}）` : ''}\n\n` +
    `## 设备分组\n\n${DEVICES.filter(device => validation.perDevice[device]).map(device =>
      `- ${device}：${validation.perDevice[device]} 张（深浅合计；${MIN_PIXELS[device].width}×${MIN_PIXELS[device].height} 起）`).join('\n')}\n\n` +
    `## 校验\n\n- 尺寸：${validation.dimensions}\n- 截图格式：${validation.shotFormat}\n- 文案长度：${validation.textLength}\n` +
    `- 文案与设备不重叠：${validation.layout}\n- 对比度：${validation.contrast}\n- 缺口：${validation.missing.join('；') || '无'}\n\n` +
    `## 发现\n\n${findings.length ? findings.map(finding => `- **${finding.ruleId}** ${finding.message}`).join('\n') : '无确定性素材问题。'}\n`;
}

function checklist(spec: PosterSpec, variants: PosterVariant[], validation: PosterValidation): string {
  const themes: ('light' | 'dark')[] = spec.theme === 'both' ? ['light', 'dark'] : [spec.theme];
  const rows = DEVICES.filter(device => spec.devices.includes(device)).map(device => {
    const counts = themes.map(theme => variants.filter(variant => variant.device === device && variant.theme === theme).length);
    const size = MIN_PIXELS[device];
    const ok = counts.every(count => count >= MIN_PAGES && count <= MAX_PAGES);
    // AppGallery counts light and dark separately; showing the total here would
    // mark 6+6 valid pages as an over-limit series.
    return `| ${device} | ${size.width}×${size.height} | ${counts.join(' / ')} | ${ok ? '待上传核对' : '数量不足'} |`;
  }).join('\n');
  return `# 上传清单\n\n- 应用：${spec.title}\n- 主题：${spec.theme}（深浅两套各自独立计数，不能跨套混用）\n` +
    `- 页数：${spec.shots.length}\n- 生成时间见 manifest\n\n| 设备 | 最低分辨率 | 本次张数（浅 / 深） | 状态 |\n| --- | --- | --- | --- |\n${rows}\n\n` +
    `## 提交前逐项确认\n\n- [ ] 每设备 3–10 张，且深浅两套不混用\n- [ ] 单张 PNG ≤5MB，尺寸与上表一致\n` +
    `- [ ] 截图内容与应用实际功能一致，不含未实现功能的宣传\n- [ ] 截图中无手机号、证件号、二维码等个人信息\n` +
    `- [ ] 无第三方品牌、竞品界面或非华为机型外观\n- [ ] 文案与截图内容对应，没有裁切或压字\n\n` +
    `> 海报生成不等于商店审核通过；尺寸与数量通过仍需人工核对内容与资质。\n`;
}

/**
 * 内嵌截图是 base64 data URI，随机字符里可能恰好出现 “NaN”。只检查 SVG 标记本身，
 * 否则合法海报会被稳定误判为无效数值。
 */
function invalidNumber(svg: string): boolean {
  return /NaN|undefined/.test(svg.replace(/data:[^;]*;base64,[A-Za-z0-9+/=]+/g, 'data:;base64,'));
}
function validate(spec: PosterSpec, variants: PosterVariant[], boxes: Map<string, { copy: { x: number; y: number; width: number; height: number };
  cluster: { x: number; y: number; width: number; height: number }; svg: string }>, findings: Finding[], run: QualityRun): PosterValidation {
  const missing: string[] = [];
  const perDevice = { phone: 0, tablet: 0, pc: 0 } as Record<PosterDevice, number>;
  for (const variant of variants) perDevice[variant.device]++;
  // A dark-only series is valid: count the larger theme rather than treating
  // "no light shots" as zero pages. The two themes are still counted
  // independently for the 3–10 rule.
  const lightPages = spec.shots.filter(shot => shot.theme === 'light').length;
  const darkPages = spec.shots.filter(shot => shot.theme === 'dark').length;
  const pages = Math.max(lightPages, darkPages);
  const lightUnique = new Set(spec.shots.filter(shot => shot.theme === 'light').map(shot => shot.contentHash)).size;
  const darkUnique = new Set(spec.shots.filter(shot => shot.theme === 'dark').map(shot => shot.contentHash)).size;
  const current = spec.theme === 'both' && lightPages && darkPages ? Math.min(lightUnique, darkUnique) :
    Math.max(lightUnique, darkUnique);
  const screenshotCoverage = { current, minimum: MIN_PAGES, remaining: Math.max(0, MIN_PAGES - current) };
  if (screenshotCoverage.remaining) {
    missing.push(`AppGallery 每设备至少 3 张不同内容截图，当前 ${current} 张，还缺 ${screenshotCoverage.remaining} 张`);
  }
  if (spec.theme === 'both' && !lightPages && darkPages) missing.push('双主题海报缺少浅色截图；请补充 --shots，或改用 --theme dark 生成纯深色系列');
  if (pages > MAX_PAGES) missing.push(`AppGallery 每设备最多 10 张，当前 ${pages} 张；已按前 10 页生成`);
  const unique = new Set(spec.shots.map(shot => shot.contentHash));
  if (unique.size !== spec.shots.length) missing.push('截图存在重复内容；每种设备需要 3–10 张不同页面');
  const titleOk = copyLength(spec.title, 8, 16), subtitleOk = copyLength(spec.subtitle, 20, 40);
  if (!titleOk || !subtitleOk) missing.push('标题需 ≤8 字（英文 ≤16 词）且副标题 ≤20 字（英文 ≤40 词）');
  let layoutOk = true, contrastOk = true, svgOk = true;
  for (const variant of variants) {
    const box = boxes.get(variant.id);
    if (!box) { layoutOk = false; continue; }
    if (overlaps(box.copy, box.cluster)) { layoutOk = false; missing.push(`${variant.fileName}: 文案与设备重叠`); }
    if (contrastRatio(variant.theme === 'light' ? spec.brand.text : '#FFFFFF',
      variant.theme === 'light' ? '#EFEDFC' : '#2C2C36') < 4.5) {
      contrastOk = false; missing.push(`${variant.fileName}: 文案与背景对比度低于 4.5:1`);
    }
    if (!box.svg.startsWith('<svg') || invalidNumber(box.svg)) {
      svgOk = false; missing.push(`${variant.fileName}: SVG 含无效数值`);
    }
    if (variant.width !== CANVAS[variant.device].width || variant.height !== CANVAS[variant.device].height) {
      missing.push(`${variant.fileName}: 画布尺寸与商店规格不一致`);
    }
  }
  for (const shot of spec.shots) if (!['png', 'jpeg'].includes(shot.format))
    missing.push(`${shot.file}: 不是 PNG/JPEG`);
  const add = (ruleId: string, message: string, suggestion: string, confidence = 0.9) => {
    const id = stableHash([ruleId, message, spec.title, spec.shots.map(shot => shot.contentHash)]).slice(0, 24);
    if (run.findings.some(item => item.id === id)) return;
    findings.push({ id, ruleId, category: 'compliance', severity: 'medium', confidence, file: 'poster-spec',
      range: { start: 0, end: 0 }, message, suggestion, applicableVersions: 'AppGallery 视觉素材；设备海报',
      evidence: spec.shots.map(shot => `asset:${shot.file}:${shot.contentHash.slice(0, 12)}`), fixCapability: 'manual', status: 'open' });
  };
  if (screenshotCoverage.remaining) add('ASSET-APPGALLERY-COUNT', `AppGallery 每设备至少需要 3 张不同内容截图，当前 ${current} 张`,
    '补充核心功能页截图；数量满足不等于审核通过，内容与第三方元素仍需人工核验。');
  if (unique.size !== spec.shots.length) add('ASSET-DUPLICATE-SHOT', '截图存在重复内容', '替换为不同核心功能页，不能靠重复文件凑数量。');
  if (!titleOk || !subtitleOk) add('ASSET-TEXT-LENGTH', '标题或副标题超过建议长度，可能换行或被裁切',
    '主标题 ≤8 字、副标题 ≤20 字；英文按词数控制。', 0.8);
  if (!layoutOk) add('ASSET-LAYOUT-OVERLAP', '文案区与设备簇重叠', '缩短文案或改用横版布局后重新生成。', 0.95);
  if (!contrastOk) add('ASSET-CONTRAST', '文案与背景对比度低于 4.5:1', '调整强调色或文字颜色后重新生成。', 0.95);
  if (!svgOk) add('ASSET-SVG-INVALID', 'SVG 含无效数值', '重新生成；不要手工编辑导出的 SVG。', 1);
  return { dimensions: variants.every(variant => variant.width === CANVAS[variant.device].width &&
      variant.height === CANVAS[variant.device].height) ? 'passed' : 'failed',
    shotFormat: spec.shots.every(shot => ['png', 'jpeg'].includes(shot.format)) ? 'passed' : 'failed',
    textLength: titleOk && subtitleOk ? 'passed' : 'failed', layout: layoutOk ? 'passed' : 'failed',
    contrast: contrastOk ? 'passed' : 'failed', variants: variants.length, perDevice, screenshotCoverage, missing };
}

function portableSpec(spec: PosterSpec) {
  return { ...spec, ...(spec.logo ? { logo: { ...spec.logo, dataUri: undefined } } : {}),
    ...(spec.logoLight ? { logoLight: { ...spec.logoLight, dataUri: undefined } } : {}),
    ...(spec.logoDark ? { logoDark: { ...spec.logoDark, dataUri: undefined } } : {}),
    shots: spec.shots.map(shot => ({ ...shot, dataUri: undefined })) };
}

async function projectAppName(root: string): Promise<string | undefined> {
  const app = await fs.readFile(path.join(root, 'AppScope/app.json5'), 'utf8').catch(() => undefined);
  if (!app) return undefined;
  let parsed: { app?: { label?: unknown } };
  try { parsed = JSON5.parse(app); } catch { return undefined; }
  const label = parsed.app?.label;
  if (typeof label !== 'string') return undefined;
  if (!label.startsWith('$string:')) return label;
  const key = label.slice(8);
  for (const relative of ['AppScope/resources/base/element/string.json', 'entry/src/main/resources/base/element/string.json']) {
    const file = await fs.readFile(path.join(root, relative), 'utf8').catch(() => undefined);
    if (!file) continue;
    let parsedStrings: { string?: { name?: unknown; value?: unknown }[] };
    try { parsedStrings = JSON5.parse(file); } catch { continue; }
    const item = (parsedStrings.string ?? []).find(entry => entry?.name === key && typeof entry.value === 'string');
    if (item) return String(item.value);
  }
  return undefined;
}

async function projectIcon(root: string): Promise<string | undefined> {
  const app = await fs.readFile(path.join(root, 'AppScope/app.json5'), 'utf8').catch(() => undefined);
  if (!app) return undefined;
  let parsed: { app?: { icon?: unknown } };
  try { parsed = JSON5.parse(app); } catch { return undefined; }
  const icon = parsed.app?.icon;
  if (typeof icon !== 'string' || !icon.startsWith('$media:')) return undefined;
  const name = icon.slice(7);
  for (const relative of ['AppScope/resources/base/media', 'entry/src/main/resources/base/media'])
    for (const extension of ['png', 'jpg', 'jpeg']) {
      const candidate = `${relative}/${name}.${extension}`;
      if (await fs.access(path.join(root, candidate)).then(() => true, () => false)) return candidate;
    }
  return undefined;
}

export async function assets(input: PosterInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const theme = validTheme(input.theme), devices = validDevices(input.devices);
  if (input.title !== undefined && (typeof input.title !== 'string' || Buffer.byteLength(input.title) > 400)) throw Error('ASSET_TITLE');
  if (input.subtitle !== undefined && (typeof input.subtitle !== 'string' || Buffer.byteLength(input.subtitle) > 1200)) throw Error('ASSET_SUBTITLE');
  if (input.annotations !== undefined && (!Array.isArray(input.annotations) || input.annotations.length > 10 ||
    input.annotations.some(value => typeof value !== 'string' || Buffer.byteLength(value) > 160))) throw Error('ASSET_ANNOTATIONS');
  if (input.shots !== undefined && (!Array.isArray(input.shots) || input.shots.length > 20 || input.shots.some(shot => typeof shot !== 'string' || !shot.trim()))) throw Error('ASSET_SHOTS');
  if (input.darkShots !== undefined && (!Array.isArray(input.darkShots) || input.darkShots.length > 20 ||
    input.darkShots.some(shot => typeof shot !== 'string' || !shot.trim()))) throw Error('ASSET_DARK_SHOTS');
  if (input.locale !== undefined && !['zh-CN', 'en'].includes(input.locale)) throw Error('ASSET_LOCALE');
  if (input.fontScale !== undefined && (typeof input.fontScale !== 'number' || !Number.isFinite(input.fontScale) ||
    input.fontScale < 0.8 || input.fontScale > 2)) throw Error('ASSET_FONT_SCALE');
  const root = await fs.realpath(input.projectRoot), startedAt = new Date().toISOString();
  const lightFiles = (input.shots ?? []).slice(0, MAX_PAGES);
  const darkFiles = (input.darkShots ?? []).slice(0, MAX_PAGES);
  const truncated = (input.shots?.length ?? 0) > MAX_PAGES || (input.darkShots?.length ?? 0) > MAX_PAGES;
  if (lightFiles.length && darkFiles.length && darkFiles.length !== lightFiles.length)
    throw Error('ASSET_DARK_SHOTS: 深色截图需与浅色截图一一对应');
  const shots: PosterShot[] = [];
  for (const [index, file] of lightFiles.entries()) shots.push(await readShot(root, file, index + 1, 'light', input.signal));
  for (const [index, file] of darkFiles.entries()) shots.push(await readShot(root, file, index + 1, 'dark', input.signal));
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
  const locale = input.locale ?? 'zh-CN';
  const icon = await projectIcon(root);
  const accent = await resolveAccent(root, input.brand?.accent ? validColor(input.brand.accent, '#4F7CFF') : undefined, icon);
  const appName = await projectAppName(root);
  const brand = { accent: validColor(accent.accent, '#4F7CFF'), surface: validColor(input.brand?.surface, '#F7F8FC'),
    text: validColor(input.brand?.text, '#17171F'), fontFamily: text(input.brand?.fontFamily, 'HarmonyOS Sans'),
    ...(logo ? { logo: logo.file } : {}), ...(logoLight ? { logoLight: logoLight.file } : {}),
    ...(logoDark ? { logoDark: logoDark.file } : {}) };
  const spec: PosterSpec = { schemaVersion: 'quallens.poster-spec/2.0',
    title: text(input.title, appName ?? (locale === 'en' ? 'Built for HarmonyOS' : '一页看清核心体验')),
    subtitle: text(input.subtitle, locale === 'en' ? 'Local-first quality evidence for AppGallery' : '本地优先 · 证据可追溯 · 一键出图'),
    cta: text(input.cta), annotations: (input.annotations ?? []).map(value => value.trim()),
    fontScale: input.fontScale ?? 1, theme, devices, brand,
    ...(logo ? { logo } : {}), ...(logoLight ? { logoLight } : {}), ...(logoDark ? { logoDark } : {}),
    locale, shots };
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'assets', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: shots.map(shot => shot.file), inputHash: '',
    environment: { coreVersion: CORE_VERSION, theme, devices, locale, accent: accent.source },
    status: 'completed', startedAt, finishedAt: '', findings: [],
    evidence: shots.map((shot, index) => ({ id: `asset-${index}`, source: shot.file, sourceVersion: 'workspace',
      contentHash: shot.contentHash, inputHash: '', createdAt: startedAt,
      environment: { format: shot.format, width: shot.width, height: shot.height, bytes: shot.bytes, page: shot.page, theme: shot.theme },
      result: 'read', missing: [] })), missing: [], errors: [] };
  const variants: PosterVariant[] = [];
  const boxes = new Map<string, { copy: { x: number; y: number; width: number; height: number };
    cluster: { x: number; y: number; width: number; height: number }; svg: string }>();
  const themes: ('light' | 'dark')[] = theme === 'both' ? ['light', 'dark'] : [theme];
  // A dark-only theme can be generated from dark shots alone. When both sets
  // exist they are paired above, so the larger count is also the paired count.
  const pages = Math.min(Math.max(lightFiles.length, darkFiles.length), MAX_PAGES);
  for (const device of devices) for (const colorTheme of themes) for (let page = 1; page <= pages; page++) {
    const id = `${device}-${page}-${colorTheme}`, size = CANVAS[device];
    const rendered = renderPoster(spec, { device, page, theme: colorTheme, id });
    variants.push({ id, kind: 'poster', device, page, theme: colorTheme, locale, width: size.width, height: size.height,
      fileName: `appgallery-${device}-${page}-${colorTheme}.svg` });
    boxes.set(id, { ...rendered });
  }
  const findings: Finding[] = [];
  const validation = validate(spec, variants, boxes, findings, run);
  if (truncated) validation.missing.push(`截图超过 ${MAX_PAGES} 页，已按前 ${MAX_PAGES} 页生成`);
  run.findings = findings;
  run.missing = validation.missing;
  run.status = validation.missing.length ? 'incomplete' : 'completed';
  const inputHash = stableHash({ spec: portableSpec(spec),
    variants: variants.map(variant => [variant.fileName, variant.width, variant.height, variant.theme]),
    validation, accent: accent.source });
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
    ...spec.shots.map((shot, index) => ({ name: `shot-${shot.page}-${shot.theme}.${shot.format === 'jpeg' ? 'jpg' : 'png'}`,
      role: 'screenshot' as const, contentType: `image/${shot.format}`, content: Buffer.from(shot.dataUri!.split(',')[1], 'base64') })),
    ...logoInputs,
    ...variants.flatMap(variant => [
      { name: variant.fileName, role: 'svg' as const, contentType: 'image/svg+xml', content: boxes.get(variant.id)!.svg, variantId: variant.id },
      { name: variant.fileName.replace(/\.svg$/, '.html'), role: 'html' as const, contentType: 'text/html',
        content: posterHtml(spec, [variant], boxes), variantId: variant.id }
    ]),
    { name: 'poster.html', role: 'html' as const, contentType: 'text/html', content: posterHtml(spec, variants, boxes) }
  ];
  const written = input.persistArtifacts === false ? { root: '', artifacts: [] as ManagedArtifact[] } :
    await writeManagedArtifacts(root, 'assets', run.runId, artifactInputs, input.signal);
  for (const variant of variants) {
    variant.artifact = written.artifacts.find(item => item.variantId === variant.id && item.role === 'svg');
    variant.htmlArtifact = written.artifacts.find(item => item.variantId === variant.id && item.role === 'html');
  }
  const manifest = JSON.stringify({ schemaVersion: 'quallens.poster-manifest/2.0', generatedAt: startedAt, inputHash,
    spec: portableSpec(spec),
    variants: variants.map(variant => ({ id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height,
      kind: variant.kind, device: variant.device, page: variant.page, theme: variant.theme, locale: variant.locale,
      contentType: 'image/svg+xml', contentHash: variant.artifact?.contentHash ?? contentHash(boxes.get(variant.id)!.svg) })),
    validation, accent, artifacts: written.artifacts, findings: findings.map(finding => finding.id) }, null, 2);
  run.finishedAt = new Date().toISOString();
  const json = JSON.stringify({ schema: 'quallens.poster-spec/2.0', generatedAt: startedAt, spec: portableSpec(spec),
    variants: variants.map(variant => ({ id: variant.id, fileName: variant.fileName, width: variant.width, height: variant.height,
      kind: variant.kind, device: variant.device, page: variant.page, theme: variant.theme, locale: variant.locale,
      contentType: 'image/svg+xml', contentHash: variant.artifact?.contentHash ?? contentHash(boxes.get(variant.id)!.svg) })),
    validation, accent, findings }, null, 2);
  const base = input.persistArtifacts === false ? { artifacts: [] as ManagedArtifact[] } : await writeManagedArtifacts(root, 'assets', run.runId, [
    { name: 'poster-manifest.json', role: 'manifest', contentType: 'application/json', content: manifest },
    { name: 'poster.md', role: 'markdown', contentType: 'text/markdown', content: markdown(spec, variants, validation, findings) },
    { name: 'upload-checklist.md', role: 'markdown', contentType: 'text/markdown', content: checklist(spec, variants, validation) },
    { name: 'poster-spec.json', role: 'json', contentType: 'application/json', content: json }
  ], input.signal);
  const artifacts = [...written.artifacts, ...base.artifacts];
  const data: AssetsData = { schemaVersion: 'quallens.assets/2.0',
    summary: `设备宣传海报 · ${variants.length} 张 · ${pages} 页 · ${devices.length} 种设备`,
    spec: portableSpec(spec), variants, artifactsRoot: written.root, artifacts, validation, findings, html: posterHtml(spec, variants),
    markdown: markdown(spec, variants, validation, findings), json, manifest,
    checklist: checklist(spec, variants, validation) };
  run.data = data;
  return run;
}
