import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import JSON5 from 'json5';

export interface BrandHint { accent?: string; source: string }

const HEX = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const PREFERRED = /^(brand|primary|accent|main|theme_color|color_primary|color_brand)/i;

/** 只读取工程内已提交的品牌色资源；不推断系统主题或运行时动态色。 */
export async function projectAccent(root: string): Promise<BrandHint | undefined> {
  for (const relative of ['AppScope/resources/base/element/color.json', 'entry/src/main/resources/base/element/color.json']) {
    const file = path.join(root, relative);
    const text = await fs.readFile(file, 'utf8').catch(() => undefined);
    if (!text) continue;
    let parsed: { color?: { name?: unknown; value?: unknown }[] };
    try { parsed = JSON5.parse(text); } catch { continue; }
    const entries = Array.isArray(parsed.color) ? parsed.color : [];
    const match = entries.find(item => typeof item?.name === 'string' && PREFERRED.test(item.name) &&
      typeof item.value === 'string' && HEX.test(item.value));
    if (match) return { accent: String(match!.value).slice(0, 7), source: relative };
  }
  return undefined;
}

interface PngInfo { width: number; height: number; colorType: number; bitDepth: number; interlace: number; idat: Buffer[] }
function parsePng(buffer: Buffer): PngInfo | undefined {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return undefined;
  let offset = 8, info: PngInfo | undefined;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR' && length >= 13) info = { width: data.readUInt32BE(0), height: data.readUInt32BE(4),
      bitDepth: data[8], colorType: data[9], interlace: data[12], idat: [] };
    else if (type === 'IDAT' && info) info.idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  return info && info.idat.length ? info : undefined;
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
/** 只支持 8bit RGB/RGBA 非隔行 PNG；其它编码返回 undefined，不猜测颜色。 */
export function pngAverageColor(buffer: Buffer): string | undefined {
  const info = parsePng(buffer);
  if (!info || info.bitDepth !== 8 || info.interlace !== 0 || ![2, 6].includes(info.colorType)) return undefined;
  const channels = info.colorType === 6 ? 4 : 3, stride = info.width * channels;
  let raw: Buffer;
  try { raw = zlib.inflateSync(Buffer.concat(info.idat)); } catch { return undefined; }
  if (raw.length < (stride + 1) * info.height) return undefined;
  const pixels = Buffer.alloc(stride * info.height);
  for (let row = 0; row < info.height; row++) {
    const filter = raw[row * (stride + 1)], source = row * (stride + 1) + 1, target = row * stride;
    for (let index = 0; index < stride; index++) {
      const value = raw[source + index], left = index >= channels ? pixels[target + index - channels] : 0;
      const up = row > 0 ? pixels[target - stride + index] : 0;
      const upLeft = row > 0 && index >= channels ? pixels[target - stride + index - channels] : 0;
      pixels[target + index] = filter === 1 ? (value + left) & 255 : filter === 2 ? (value + up) & 255 :
        filter === 3 ? (value + Math.floor((left + up) / 2)) & 255 : filter === 4 ? (value + paeth(left, up, upLeft)) & 255 : value;
    }
  }
  let r = 0, g = 0, b = 0, count = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((info.width * info.height) / 4096)));
  for (let y = 0; y < info.height; y += step) for (let x = 0; x < info.width; x += step) {
    const index = y * stride + x * channels;
    if (channels === 4 && pixels[index + 3] < 200) continue;
    r += pixels[index]; g += pixels[index + 1]; b += pixels[index + 2]; count++;
  }
  if (!count) return undefined;
  const hex = (value: number) => Math.round(value / count).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** 品牌色优先级：显式参数 > 工程 color.json > 应用图标平均色 > 默认值。 */
export async function resolveAccent(root: string, explicit: string | undefined,
  iconFile: string | undefined): Promise<BrandHint> {
  if (explicit) return { accent: explicit, source: 'input' };
  const fromResource = await projectAccent(root);
  if (fromResource) return fromResource;
  if (iconFile) {
    const buffer = await fs.readFile(path.join(root, iconFile)).catch(() => undefined);
    const sampled = buffer ? pngAverageColor(buffer) : undefined;
    if (sampled) return { accent: sampled, source: iconFile };
  }
  return { source: 'default' };
}
