import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function svgSize(svg: string): { width: number; height: number } | undefined {
  const text = svg.slice(0, 4096);
  const width = Number(/\bwidth="(\d+)"/.exec(text)?.[1]), height = Number(/\bheight="(\d+)"/.exec(text)?.[1]);
  return Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 ? { width, height } : undefined;
}
function browserCandidates(): string[][] {
  const candidates: string[][] = [];
  if (process.platform === 'darwin') candidates.push(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);
  if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      candidates.push([path.join(root!, 'Microsoft/Edge/Application/msedge.exe')]);
      candidates.push([path.join(root!, 'Google/Chrome/Application/chrome.exe')]);
    }
    candidates.push(['msedge.exe'], ['chrome.exe']);
  }
  if (process.platform === 'linux') candidates.push(['google-chrome'], ['chromium'], ['chromium-browser']);
  return candidates;
}
async function validPng(png: string, expected?: { width: number; height: number }): Promise<boolean> {
  const bytes = await fs.readFile(png).catch(() => undefined);
  if (!bytes || bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  return !expected || bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height;
}
/** 浏览器优先保证中文、透明度和字体一致；原生转换器保留为回退。 */
export async function rasterizeSvg(svg: string, png: string, signal: AbortSignal): Promise<boolean> {
  // 显式禁用用于验证缺少栅格器时的不完整报告与 SVG/HTML 保留；不影响默认转换链。
  if (process.env.QUALLENS_SVG_RASTERIZER === 'disabled') return false;
  const source = await fs.readFile(svg, 'utf8'), size = svgSize(source);
  const commands: { name: string; file: string; args: string[]; cleanup?: string }[] = [];
  const preferred = process.env.QUALLENS_SVG_RASTERIZER;
  if (size && preferred !== 'sips') for (const [file] of browserCandidates()) {
    const profile = path.join(os.tmpdir(), `quallens-raster-${randomUUID()}`);
    commands.push({ name: 'browser', file, cleanup: profile, args: ['--headless=new', '--disable-gpu', '--hide-scrollbars',
      '--run-all-compositor-stages-before-draw', '--force-device-scale-factor=1', '--default-background-color=00000000',
      `--user-data-dir=${profile}`, `--window-size=${size.width},${size.height}`, `--screenshot=${png}`, pathToFileURL(svg).href] });
  }
  if (process.platform === 'darwin' && preferred !== 'browser') commands.push({ name: 'sips', file: '/usr/bin/sips',
    args: ['-s', 'format', 'png', svg, '--out', png] });
  if (process.platform === 'linux') {
    commands.push({ name: 'rsvg', file: 'rsvg-convert', args: ['-o', png, svg] });
    commands.push({ name: 'magick', file: 'magick', args: [svg, png] });
  }
  if (process.platform === 'win32') commands.push({ name: 'magick', file: 'magick', args: [svg, png] });
  for (const command of commands) {
    await fs.rm(png, { force: true }).catch(() => {});
    try {
      await execFileAsync(command.file, command.args, { signal, maxBuffer: 16 * 1024 * 1024, timeout: 45000 });
      if (await validPng(png, size)) return true;
    } catch { /* 继续尝试下一个栅格器；失败由调用方标记缺口。 */ }
    finally { if (command.cleanup) await fs.rm(command.cleanup, { recursive: true, force: true }).catch(() => {}); }
  }
  return false;
}
