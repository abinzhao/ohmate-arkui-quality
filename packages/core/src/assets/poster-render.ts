import type { PosterDevice, PosterShot, PosterSpec } from './assets-types.js';

export const CANVAS: Record<PosterDevice, { width: number; height: number }> = {
  phone: { width: 1080, height: 1920 }, tablet: { width: 1920, height: 1280 }, pc: { width: 1920, height: 1080 }
};
/** 商店规格：手机 9:16、平板 3:2、电脑 16:9；海报只按这三种画布出图。 */
export const MIN_PIXELS: Record<PosterDevice, { width: number; height: number }> = {
  phone: { width: 1080, height: 1920 }, tablet: { width: 1920, height: 1280 }, pc: { width: 1920, height: 1080 }
};

export interface Box { x: number; y: number; width: number; height: number }
export interface RenderResult { svg: string; copy: Box; cluster: Box }

const FONT = "'HarmonyOS Sans SC', 'HarmonyOS Sans', 'PingFang SC', system-ui, -apple-system, sans-serif";
const DEVICE_ASPECT = 0.468;
const BEZEL_RADIUS = 0.132;
const BACK_SCALE = 0.835;
const OFFSET_X = 0.135;
const OFFSET_Y = 0.125;

export function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function wrapAll(value: string, limit: number): string[] {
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
export function wrap(value: string, limit: number, maxLines: number): string[] {
  const lines = wrapAll(value, limit);
  if (lines.length <= maxLines) return lines;
  const visible = lines.slice(0, maxLines);
  visible[maxLines - 1] = visible[maxLines - 1].slice(0, Math.max(1, limit - 1)) + '…';
  return visible;
}
function charWidth(char: string, size: number): number {
  return /[\u3400-\u9fff]/.test(char) ? size : size * 0.56;
}
function lineWidth(line: string, size: number): number {
  return [...line].reduce((total, char) => total + charWidth(char, size), 0);
}
/** 先按宽度求行，再按行数收缩字号；返回实际使用的字号与行。 */
export function fitCopy(value: string, maxWidth: number, maxLines: number, startSize: number, minSize: number) {
  for (let size = startSize; size >= minSize; size -= 2) {
    const average = /[\u3400-\u9fff]/.test(value) ? size : size * 0.56;
    const lines = wrapAll(value, Math.max(2, Math.floor(maxWidth / average)));
    if (lines.length <= maxLines && lines.every(line => lineWidth(line, size) <= maxWidth)) return { lines, size };
  }
  const average = /[\u3400-\u9fff]/.test(value) ? minSize : minSize * 0.56;
  return { lines: wrap(value, Math.max(2, Math.floor(maxWidth / average)), maxLines), size: minSize };
}
function textBlock(lines: string[], x: number, y: number, size: number, lineHeight: number, fill: string,
  weight: number, anchor: 'start' | 'middle', font: string): string {
  return lines.map((line, index) => `<text x="${x}" y="${y + index * lineHeight}" fill="${xml(fill)}" font-family="${xml(font)}" ` +
    `font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${xml(line)}</text>`).join('');
}
function luminance(hex: string): number {
  const value = hex.replace('#', '').slice(0, 6);
  const channels = [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
export function contrastRatio(a: string, b: string): number {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function channels(hex: string): [number, number, number] {
  const value = hex.replace('#', '').slice(0, 6);
  return [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}
/** Blend a validated hex color toward another; keeps the poster palette readable. */
function mixHex(base: string, mix: string, amount: number): string {
  const a = channels(base), b = channels(mix), t = Math.min(1, Math.max(0, amount));
  return '#' + a.map((value, index) => Math.round(value * (1 - t) + b[index]! * t)
    .toString(16).padStart(2, '0')).join('');
}
export function posterColors(theme: 'light' | 'dark', brand: PosterSpec['brand']) {
  // `surface` was previously accepted but ignored; blend it into the existing
  // store palette instead of replacing the carefully tuned gradient outright.
  return theme === 'light'
    ? { bg1: mixHex('#EFEDFC', brand.surface, 0.35), bg2: mixHex('#FBFAFF', brand.surface, 0.2),
        ink: brand.text, sub: '#6B6B7B', body1: '#FCFCFF', body2: '#D8D8E6',
        edge: '#FFFFFF', screen: '#0A0A10', key: '#C6C6D4', shadow: 0.22, veil: 0.16, glow: 76 }
    : { bg1: mixHex('#2C2C36', brand.surface, 0.12), bg2: '#111116', ink: '#FFFFFF', sub: '#A8A8BC',
        body1: '#2E2E39', body2: '#14141B', edge: '#7C7C96', screen: '#05050A', key: '#2A2A36',
        shadow: 0.5, veil: 0.27, glow: 84 };
}

interface Layout {
  safe: number; landscape: boolean; copyX: number; copyWidth: number; titleY: number; titleSize: number;
  subSize: number; cluster: Box; anchor: 'start' | 'middle';
}
export function layoutFor(device: PosterDevice): Layout {
  if (device === 'phone') return { safe: 64, landscape: false, copyX: 540, copyWidth: 952, titleY: 300,
    titleSize: 72, subSize: 30, cluster: { x: 0, y: 720, width: 1080, height: 1136 }, anchor: 'middle' };
  if (device === 'tablet') return { safe: 100, landscape: true, copyX: 100, copyWidth: 760, titleY: 380,
    titleSize: 80, subSize: 32, cluster: { x: 980, y: 180, width: 860, height: 1000 }, anchor: 'start' };
  return { safe: 96, landscape: true, copyX: 96, copyWidth: 760, titleY: 330,
    titleSize: 72, subSize: 30, cluster: { x: 1000, y: 150, width: 830, height: 780 }, anchor: 'start' };
}

function clusterGeometry(device: PosterDevice, area: Box) {
  const frontHeight = Math.min(area.height, area.width / (DEVICE_ASPECT * (1 + OFFSET_X)));
  const frontWidth = frontHeight * DEVICE_ASPECT;
  const backWidth = frontWidth * BACK_SCALE, backHeight = frontHeight * BACK_SCALE;
  const totalWidth = frontWidth + frontWidth * OFFSET_X;
  const frontX = area.x + (area.width - totalWidth) / 2 + frontWidth * OFFSET_X;
  const frontY = area.y + area.height - frontHeight;
  return {
    front: { x: frontX, y: frontY, width: frontWidth, height: frontHeight },
    back: { x: frontX - frontWidth * OFFSET_X, y: frontY - frontHeight * OFFSET_Y, width: backWidth, height: backHeight },
    box: { x: frontX - frontWidth * OFFSET_X, y: frontY - frontHeight * OFFSET_Y,
      width: totalWidth, height: frontHeight + frontHeight * OFFSET_Y }
  };
}

function deviceMarkup(id: string, device: PosterDevice, shot: PosterShot | undefined, box: Box,
  theme: 'light' | 'dark', accent: string, veil: number): string {
  const colors = posterColors(theme, { accent, surface: '#F7F8FC', text: '#17171F', fontFamily: 'HarmonyOS Sans' });
  const radius = box.width * BEZEL_RADIUS, inset = Math.max(6, box.width * 0.022);
  const screen = { x: box.x + inset, y: box.y + inset, width: box.width - inset * 2, height: box.height - inset * 2 };
  const screenRadius = radius - inset;
  const image = shot?.dataUri
    ? `<image href="${shot.dataUri}" x="${screen.x}" y="${screen.y}" width="${screen.width}" height="${screen.height}" ` +
      `preserveAspectRatio="xMidYMid slice" clip-path="url(#screen-${id})"/>`
    : `<rect x="${screen.x}" y="${screen.y}" width="${screen.width}" height="${screen.height}" rx="${screenRadius}" fill="${colors.body2}" opacity=".9"/>`;
  const notch = { width: box.width * 0.26, height: Math.max(8, box.height * 0.011), x: box.x + (box.width - box.width * 0.26) / 2,
    y: box.y + inset * 0.9 };
  const power = { x: box.x + box.width + 2, y: box.y + box.height * 0.24, width: Math.max(3, box.width * 0.008), height: box.height * 0.1 };
  const volume = { x: box.x - Math.max(3, box.width * 0.008) - 2, y: box.y + box.height * 0.2,
    width: Math.max(3, box.width * 0.008), height: box.height * 0.06 };
  const veilRect = veil > 0
    ? `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${radius}" fill="${colors.bg2}" opacity="${veil}"/>`
    : '';
  return `<g filter="url(#shadow-${id})">` +
    `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${radius}" fill="url(#body-${id})" ` +
    `stroke="${colors.edge}" stroke-width="${Math.max(1.5, box.width * 0.004)}"/>` +
    `<rect x="${screen.x}" y="${screen.y}" width="${screen.width}" height="${screen.height}" rx="${screenRadius}" fill="${colors.screen}"/>` +
    `<defs><clipPath id="screen-${id}"><rect x="${screen.x}" y="${screen.y}" width="${screen.width}" height="${screen.height}" rx="${screenRadius}"/></clipPath></defs>` +
    `${image}<rect x="${screen.x}" y="${screen.y}" width="${screen.width}" height="${screen.height}" rx="${screenRadius}" fill="none" ` +
    `stroke="#FFFFFF" stroke-opacity=".18" stroke-width="2"/>` +
    `<rect x="${notch.x}" y="${notch.y}" width="${notch.width}" height="${notch.height}" rx="${notch.height / 2}" fill="#05050A" opacity=".92"/>` +
    `<rect x="${power.x}" y="${power.y}" width="${power.width}" height="${power.height}" rx="${power.width / 2}" fill="${colors.key}"/>` +
    `<rect x="${volume.x}" y="${volume.y}" width="${volume.width}" height="${volume.height}" rx="${volume.width / 2}" fill="${colors.key}"/>` +
    veilRect + `</g>`;
}

export function renderPoster(spec: PosterSpec, variant: { device: PosterDevice; page: number; theme: 'light' | 'dark'; id: string }): RenderResult {
  const size = CANVAS[variant.device], layout = layoutFor(variant.device), colors = posterColors(variant.theme, spec.brand);
  const shot = spec.shots.find(item => item.page === variant.page && item.theme === variant.theme)
    ?? spec.shots.find(item => item.page === variant.page);
  const back = spec.shots.find(item => item.page === variant.page && item.theme !== variant.theme)
    ?? spec.shots.find(item => item.page === variant.page + 1)
    ?? spec.shots.find(item => item.page === variant.page - 1);
  const geometry = clusterGeometry(variant.device, layout.cluster);
  const titleFit = fitCopy(spec.title, layout.copyWidth, 2, Math.round(layout.titleSize * spec.fontScale),
    Math.round(layout.titleSize * 0.62));
  const titleLine = titleFit.size + Math.round(titleFit.size * 0.22);
  const subFit = fitCopy(spec.subtitle, layout.copyWidth, 2, Math.round(layout.subSize * spec.fontScale),
    Math.round(layout.subSize * 0.7));
  const subLine = subFit.size + Math.round(subFit.size * 0.35);
  const titleY = layout.titleY;
  const subY = titleY + titleFit.lines.length * titleLine + Math.round(subFit.size * 0.9);
  const copyBottom = subY + (subFit.lines.length - 1) * subLine + subFit.size * 0.3;
  const copy: Box = { x: layout.anchor === 'middle' ? layout.copyX - layout.copyWidth / 2 : layout.copyX,
    y: titleY - titleFit.size, width: layout.copyWidth, height: copyBottom - (titleY - titleFit.size) };
  const font = spec.brand.fontFamily?.trim() || FONT;
  const title = textBlock(titleFit.lines, layout.copyX, titleY, titleFit.size, titleLine, colors.ink, 800, layout.anchor, font);
  const subtitle = textBlock(subFit.lines, layout.copyX, subY, subFit.size, subLine, colors.sub, 400, layout.anchor, font);
  const label = spec.locale === 'en' ? 'AppGallery · HarmonyOS' : 'HarmonyOS 应用市场';
  // The theme-specific logo wins; a shared logo is the fallback.
  const logo = variant.theme === 'dark'
    ? spec.logoDark?.dataUri ?? spec.logo?.dataUri ?? spec.logoLight?.dataUri
    : spec.logoLight?.dataUri ?? spec.logo?.dataUri ?? spec.logoDark?.dataUri;
  const logoMarkup = logo
    ? `<image href="${logo}" x="${layout.safe}" y="${layout.safe - 28}" width="180" height="56" preserveAspectRatio="xMinYMid meet"/>`
    : `<circle cx="${layout.safe + 10}" cy="${layout.safe}" r="10" fill="${spec.brand.accent}"/>` +
      `<text x="${layout.safe + 30}" y="${layout.safe + 8}" fill="${colors.sub}" font-family="${xml(font)}" font-size="20" ` +
      `letter-spacing="3">${xml(label)}</text>`;
  const ctaHeight = Math.round(56 * spec.fontScale);
  const cta = spec.cta && !layout.landscape
    ? `<rect x="${layout.copyX - 190}" y="${Math.min(copyBottom + 40, geometry.box.y - ctaHeight - 24)}" width="380" ` +
      `height="${ctaHeight}" rx="${ctaHeight / 2}" fill="${spec.brand.accent}"/>` +
      `<text x="${layout.copyX}" y="${Math.min(copyBottom + 40, geometry.box.y - ctaHeight - 24) + ctaHeight * 0.63}" ` +
      `fill="#FFFFFF" font-family="${xml(font)}" font-size="${Math.round(24 * spec.fontScale)}" font-weight="700" text-anchor="middle">` +
      `${xml(spec.cta)}</text>`
    : '';
  const annotation = spec.annotations[variant.page - 1];
  const note = annotation && !layout.landscape
    ? `<rect x="${layout.copyX - 120}" y="${geometry.box.y - 74}" width="240" height="44" rx="22" fill="${spec.brand.accent}"/>` +
      `<text x="${layout.copyX}" y="${geometry.box.y - 44}" fill="#FFFFFF" font-family="${xml(font)}" font-size="22" ` +
      `font-weight="600" text-anchor="middle">${xml(annotation.slice(0, 12))}</text>`
    : '';
  const themePages = spec.shots.filter(item => item.theme === variant.theme).length || spec.shots.length;
  const footer = `${spec.locale === 'en' ? 'Page' : '第'} ${variant.page} / ${themePages} · ` +
    `${size.width} × ${size.height}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" ` +
    `viewBox="0 0 ${size.width} ${size.height}" role="img" aria-label="${xml(spec.title)}">` +
    `<defs>` +
    `<linearGradient id="bg-${variant.id}" x1="0" y1="0" x2="0.4" y2="1"><stop stop-color="${colors.bg1}"/><stop offset="1" stop-color="${colors.bg2}"/></linearGradient>` +
    `<radialGradient id="glow-a-${variant.id}" cx="0.82" cy="0.14" r="0.55"><stop stop-color="${spec.brand.accent}" stop-opacity="${colors.glow / 255}"/><stop offset="1" stop-color="${spec.brand.accent}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="glow-b-${variant.id}" cx="0.14" cy="0.82" r="0.5"><stop stop-color="${spec.brand.accent}" stop-opacity="${colors.glow / 255 * 0.7}"/><stop offset="1" stop-color="${spec.brand.accent}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="glow-c-${variant.id}" cx="0.5" cy="1.02" r="0.6"><stop stop-color="#FFFFFF" stop-opacity="${variant.theme === 'light' ? 0.5 : 0.12}"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="body-${variant.id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${colors.body1}"/><stop offset="1" stop-color="${colors.body2}"/></linearGradient>` +
    `<filter id="shadow-${variant.id}" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="${Math.round(geometry.front.height * 0.016)}" stdDeviation="${Math.round(geometry.front.width * 0.05)}" flood-color="#0B1020" flood-opacity="${colors.shadow}"/></filter>` +
    `</defs>` +
    `<rect width="${size.width}" height="${size.height}" fill="url(#bg-${variant.id})"/>` +
    `<rect width="${size.width}" height="${size.height}" fill="url(#glow-a-${variant.id})"/>` +
    `<rect width="${size.width}" height="${size.height}" fill="url(#glow-b-${variant.id})"/>` +
    `<rect width="${size.width}" height="${size.height}" fill="url(#glow-c-${variant.id})"/>` +
    logoMarkup + title + subtitle + cta + note +
    deviceMarkup(`${variant.id}-back`, variant.device, back, geometry.back, variant.theme, spec.brand.accent, colors.veil) +
    deviceMarkup(`${variant.id}-front`, variant.device, shot, geometry.front, variant.theme, spec.brand.accent, 0) +
    `<text x="${layout.safe}" y="${size.height - 40}" fill="${colors.sub}" font-family="${xml(font)}" font-size="18" letter-spacing="2">` +
    `${xml(footer)}</text>` +
    `</svg>`;
  return { svg, copy, cluster: geometry.box };
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
