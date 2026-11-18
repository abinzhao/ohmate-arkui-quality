import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Mean luminance (0–255) of a screenshot, or undefined when the host has no
 * rasterizer we can rely on. `sips` ships with macOS; other hosts skip the check
 * instead of guessing, so a theme that never applied is never called dark.
 */
export async function meanLuminance(file: string): Promise<number | undefined> {
  if (process.platform !== 'darwin') return undefined;
  const target = path.join(os.tmpdir(), `quallens-luma-${randomUUID()}.bmp`);
  try {
    await execFileAsync('sips', ['-s', 'format', 'bmp', '--resampleWidth', '32', file, '--out', target],
      { timeout: 15000 });
    const data = await fs.readFile(target);
    return parseBmpLuminance(data);
  } catch {
    return undefined;
  } finally {
    await fs.rm(target, { force: true }).catch(() => undefined);
  }
}

/** Minimal BMP reader: 24/32 bpp, top-down or bottom-up, 4-byte row padding. */
export function parseBmpLuminance(data: Buffer): number | undefined {
  if (data.length < 54 || data.toString('latin1', 0, 2) !== 'BM') return undefined;
  const offset = data.readUInt32LE(10);
  const width = Math.abs(data.readInt32LE(18));
  const height = Math.abs(data.readInt32LE(22));
  const bpp = data.readUInt16LE(28);
  const bytes = bpp / 8;
  if (![3, 4].includes(bytes) || !width || !height || offset >= data.length) return undefined;
  const stride = Math.ceil((width * bytes) / 4) * 4;
  if (offset + stride * height > data.length) return undefined;
  let total = 0, count = 0;
  for (let row = 0; row < height; row += 1) {
    const start = offset + row * stride;
    for (let column = 0; column < width; column += 1) {
      const index = start + column * bytes;
      // BMP stores B, G, R.
      total += 0.0722 * data[index]! + 0.7152 * data[index + 1]! + 0.2126 * data[index + 2]!;
      count += 1;
    }
  }
  return count ? total / count : undefined;
}
