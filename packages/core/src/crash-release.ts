import type { CrashSymbolsResult } from './crash.js';

interface HstackFrame {
  raw: string;
  generated: { file: string; line: number; column: number };
  original?: { file: string; line: number; column: number };
  verified: boolean;
  reason?: string;
}

export interface HstackRestoration {
  status: 'completed' | 'incomplete';
  summary: string;
  frames: HstackFrame[];
  missing: string[];
  notes: string[];
}

const POSITION = /([A-Za-z0-9_@$./\\-]+\.(?:ets|ts|tsx|js|jsx)):(\d+):(\d+)/;

function position(text: string) {
  const match = POSITION.exec(text);
  const line = Number(match?.[2]), column = Number(match?.[3]);
  return match && validCoordinate(line) && validCoordinate(column) ?
    { file: match[1].replace(/\\/g, '/'), line, column } : undefined;
}
const validCoordinate = (value: number) => Number.isSafeInteger(value) && value > 0;

function rawFrame(text: string) {
  return /^\s*(?:#\d+|at\s+\S+|0x[0-9a-f]+|\d+\s+\d+\s+\S+)/i.test(text) || /\.so(?:\(|$)/.test(text);
}

/**
 * 解析 hstack 6.x 的文本还原结果。
 *
 * hstack 输出格式会随版本变化，这里只接受能核对的成对/单行结构：
 * - 同一行同时包含原始栈与 `entry/src/main/ets/...:line:column`；
 * - 原始栈下一行是缩进的源码位置；
 * - JSON `{ frames: [{ raw, original: { file, line, column } }] }`。
 * 缺少源码位置的行保留原始栈并标记无法还原，不猜测位置。
 */
export function parseHstackOutput(text: string): HstackRestoration {
  if (typeof text !== 'string' || !text.trim()) throw Error('HSTACK_OUTPUT: 结果为空');
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error('HSTACK_OUTPUT_SIZE');
  const missing: string[] = [], notes: string[] = [];
  const frames: HstackFrame[] = [];
  try {
    const value = JSON.parse(text);
    const list = Array.isArray(value) ? value : Array.isArray(value?.frames) ? value.frames : undefined;
    if (list) {
      for (const item of list.slice(0, 400)) {
        if (!item || typeof item !== 'object') continue;
        const raw = typeof item.raw === 'string' ? item.raw : typeof item.frame === 'string' ? item.frame : '';
        const original = item.original && typeof item.original === 'object' ?
          { file: typeof item.original.file === 'string' ? item.original.file.replace(/\\/g, '/') : '',
            line: Number(item.original.line), column: item.original.column === undefined ? 1 : Number(item.original.column) } : position(raw);
        if (!raw.trim()) continue;
        const valid = original && original.file && validCoordinate(original.line) && validCoordinate(original.column);
        frames.push({ raw: raw.trim().slice(0, 4000), generated: valid ? original! : { file: 'unknown', line: 0, column: 0 },
          ...(valid ? { original } : {}), verified: false, ...(valid ? {} : { reason: 'hstack 未返回可核对源码位置' }) });
      }
      if (!frames.length) missing.push('hstack JSON 结果没有可识别的栈帧');
    }
  } catch { /* 非 JSON 时按文本解析。 */ }
  if (!frames.length) {
    const lines = text.split(/\r?\n/);
    let pending: string | undefined;
    for (const line of lines) {
      if (!line.trim()) continue;
      const mapped = position(line);
      const hasRaw = rawFrame(line);
      if (hasRaw && mapped) {
        frames.push({ raw: line.trim().slice(0, 4000), generated: mapped, original: mapped, verified: false });
        pending = undefined;
      } else if (hasRaw) {
        if (pending) frames.push({ raw: pending, generated: { file: 'unknown', line: 0, column: 0 },
          verified: false, reason: 'hstack 未返回可核对源码位置' });
        pending = line.trim().slice(0, 4000);
      } else if (mapped && pending) {
        frames.push({ raw: pending, generated: mapped, original: mapped, verified: false });
        pending = undefined;
      }
    }
    if (pending) frames.push({ raw: pending, generated: { file: 'unknown', line: 0, column: 0 },
      verified: false, reason: 'hstack 未返回可核对源码位置' });
  }
  const restored = frames.filter(frame => frame.original);
  const unmanaged = frames.filter(frame => !frame.original);
  if (!frames.length) missing.push('未能从 hstack 输出中识别任何栈帧');
  if (unmanaged.length) missing.push(`${unmanaged.length} 帧没有可核对的源码位置；保留原始栈，未猜测位置`);
  notes.push('结果来自调用方提供的 hstack 输出与 mapping/symbol 文件；未附构建清单时身份保持未核对。');
  notes.push('公共分发函数或系统库帧不作为业务修改位置。');
  return { status: restored.length && frames.length === restored.length ? 'completed' : 'incomplete',
    summary: `还原 ${restored.length}/${frames.length} 帧；无法还原 ${unmanaged.length} 帧`,
    frames, missing, notes };
}

/** 把 hstack 结果投影为 CrashSymbolsResult；不伪造构建认证或验证状态。 */
export function hstackSymbols(restoration: HstackRestoration, inputs: CrashSymbolsResult['inputs'],
  identity?: { buildId?: string; verified?: boolean }): CrashSymbolsResult {
  return {
    status: restoration.status,
    summary: restoration.summary,
    missing: restoration.missing,
    identityBasis: identity?.verified && identity.buildId ? 'caller-manifest' : 'unverified',
    ...(identity?.verified && identity.buildId ? { manifestBuildId: identity.buildId } : {}),
    frames: restoration.frames,
    notes: restoration.notes,
    inputs
  };
}
