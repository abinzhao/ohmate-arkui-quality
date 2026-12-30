import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { contentHash } from '@quallens/contracts';
import { platformDesignDevice, type DesignEvidenceEntry, type DesignEvidenceFile } from './design-types.js';
import { MAX_EVIDENCE_BYTES, normalizeDesignEvidence } from './evidence.js';
export { mergeDesignEvidence } from './evidence.js';

export interface DesignLayoutIssue {
  id: 'outside-screen' | 'zero-size-clickable' | 'unlabeled-clickable' | 'small-touch-target' | 'system-bar-overlap';
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  bounds?: number[];
}

export interface DesignLayoutInsets { top: number; bottom: number; left: number; right: number }

export interface DesignLayoutAnalysis {
  nodes: number;
  clickable: number;
  labeled: number;
  /** True when the dump is a lock/keyguard screen, so no application UI was captured. */
  locked: boolean;
  insets: DesignLayoutInsets;
  issues: DesignLayoutIssue[];
  /** Evidence entries keyed by verification item; unlabeled items are left untouched. */
  evidence: DesignEvidenceEntry[];
  missing: string[];
}

const MIN_TOUCH_VP = 40;
const LOCK_SCREEN = /ScreenLock|Keyguard|LockScreen|MainPageView_Screen_Lock/i;

interface Bounds { x1: number; y1: number; x2: number; y2: number }

function toBounds(raw: unknown): Bounds | undefined {
  if (Array.isArray(raw) && raw.length >= 4) {
    const values = raw.slice(0, 4).map(Number);
    if (values.every(Number.isFinite)) return { x1: values[0]!, y1: values[1]!, x2: values[2]!, y2: values[3]! };
  }
  if (typeof raw === 'string') {
    const numbers = raw.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    if (numbers.length >= 4) return { x1: numbers[0]!, y1: numbers[1]!, x2: numbers[2]!, y2: numbers[3]! };
  }
  return undefined;
}

/**
 * `devecocli` appends upgrade notices to stdout, so a strict JSON.parse fails on
 * otherwise valid dumps. Reads the first JSON value and ignores trailing text.
 */
export function parseLayoutJson(text: string): unknown {
  const start = text.search(/[[{]/);
  if (start < 0) throw Error('LAYOUT_JSON: 未找到 JSON 起始符号');
  const opening = text[start], closing = opening === '[' ? ']' : '}';
  let depth = 0, inString = false, escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === opening) depth += 1;
    else if (char === closing) {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }
  throw Error('LAYOUT_JSON: JSON 未闭合');
}

function flatten(value: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 64 || out.length > 20000) return;
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out, depth + 1);
    return;
  }
  const node = value as Record<string, unknown>;
  out.push(node);
  for (const child of Object.values(node)) if (child && typeof child === 'object') flatten(child, out, depth + 1);
}

function attribute(node: Record<string, unknown>, key: string): unknown {
  const attributes = node.attributes;
  if (attributes && typeof attributes === 'object' && !Array.isArray(attributes)) {
    const value = (attributes as Record<string, unknown>)[key];
    if (value !== undefined) return value;
  }
  return node[key];
}

function labelOf(node: Record<string, unknown>): string {
  for (const key of ['text', 'label', 'desc', 'content', 'description']) {
    const value = attribute(node, key);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function isClickable(node: Record<string, unknown>): boolean {
  const value = attribute(node, 'clickable');
  return value === true || value === 'true';
}

function marker(node: Record<string, unknown>): string {
  return [node.type, node.id, node.name].filter((value): value is string => typeof value === 'string').join(' ');
}

/**
 * Analyses a `devecocli ui layout --format json` dump for design evidence.
 * Only unit-free facts are asserted: screen bounds, window insets, labels and
 * (with a supplied density) touch-target sizes.
 */
export function analyzeLayoutDump(dump: unknown,
  options: { density?: number; device?: string; deviceType?: string; state?: string; theme?: 'light' | 'dark';
    recordedAt?: string } = {}): DesignLayoutAnalysis {
  const nodes: Record<string, unknown>[] = [];
  flatten(dump, nodes);
  const locked = nodes.some(node => LOCK_SCREEN.test(marker(node)));
  const density = options.density && options.density > 0 ? options.density : undefined;
  const measured: { node: Record<string, unknown>; bounds: Bounds }[] = [];
  for (const node of nodes) {
    const bounds = toBounds(node.bounds ?? attribute(node, 'bounds') ?? attribute(node, 'boundsRect') ?? attribute(node, 'rect'));
    if (bounds) measured.push({ node, bounds });
  }
  // 根节点界定屏幕；越界节点不能反过来抬高屏幕尺寸。
  const root = measured[0]?.bounds;
  const width = root ? root.x2 - root.x1 : 0;
  const height = root ? root.y2 - root.y1 : 0;
  // 系统窗口（WindowScene）相对根节点的内缩就是状态栏/导航条区域。
  const scene = measured.find(item => item.node.type === 'WindowScene')?.bounds;
  const insets: DesignLayoutInsets = scene && root
    ? { top: Math.max(0, scene.y1 - root.y1), bottom: Math.max(0, root.y2 - scene.y2),
      left: Math.max(0, scene.x1 - root.x1), right: Math.max(0, root.x2 - scene.x2) }
    : { top: 0, bottom: 0, left: 0, right: 0 };
  const issues: DesignLayoutIssue[] = [];
  let clickable = 0, labeled = 0;
  for (const { node, bounds } of measured) {
    const w = bounds.x2 - bounds.x1, h = bounds.y2 - bounds.y1;
    const label = labelOf(node);
    if (label) labeled += 1;
    if (!isClickable(node)) continue;
    clickable += 1;
    if (w <= 0 || h <= 0) {
      issues.push({ id: 'zero-size-clickable', severity: 'high', title: '可点击节点没有有效热区',
        detail: `可点击节点尺寸为 ${w}×${h}px`, bounds: [bounds.x1, bounds.y1, bounds.x2, bounds.y2] });
      continue;
    }
    if (root && (bounds.x1 < root.x1 || bounds.y1 < root.y1 ||
        (width > 0 && bounds.x2 > root.x2) || (height > 0 && bounds.y2 > root.y2)))
      issues.push({ id: 'outside-screen', severity: 'high', title: '可点击节点超出屏幕范围',
        detail: `节点 ${[bounds.x1, bounds.y1, bounds.x2, bounds.y2].join(',')} 超出 ${width}×${height}px 屏幕`,
        bounds: [bounds.x1, bounds.y1, bounds.x2, bounds.y2] });
    if (!label)
      issues.push({ id: 'unlabeled-clickable', severity: 'medium', title: '可点击节点缺少可读名称',
        detail: `节点 ${[bounds.x1, bounds.y1, bounds.x2, bounds.y2].join(',')} 没有 text/label/description`,
        bounds: [bounds.x1, bounds.y1, bounds.x2, bounds.y2] });
    if (scene) {
      const edges = [
        insets.top > 0 && bounds.y1 < scene.y1 ? '上' : '',
        insets.bottom > 0 && bounds.y2 > scene.y2 ? '下' : '',
        insets.left > 0 && bounds.x1 < scene.x1 ? '左' : '',
        insets.right > 0 && bounds.x2 > scene.x2 ? '右' : '',
      ].filter(Boolean);
      if (edges.length) issues.push({ id: 'system-bar-overlap', severity: 'high', title: '可点击节点与系统避让区重叠',
        detail: `${edges.join('、')}侧避让区内的可点击节点 ${[bounds.x1, bounds.y1, bounds.x2, bounds.y2].join(',')}`,
        bounds: [bounds.x1, bounds.y1, bounds.x2, bounds.y2] });
    }
    if (density) {
      const vpW = w * 160 / density, vpH = h * 160 / density;
      if (vpW < MIN_TOUCH_VP || vpH < MIN_TOUCH_VP)
        issues.push({ id: 'small-touch-target', severity: 'medium', title: '真机热区小于 40vp',
          detail: `节点约 ${vpW.toFixed(1)}×${vpH.toFixed(1)}vp（密度 ${density}）`, bounds: [bounds.x1, bounds.y1, bounds.x2, bounds.y2] });
    }
  }
  const missing: string[] = [];
  if (locked) missing.push('设备处于锁屏，未取得应用界面；解锁后重试或改用 --no-launch');
  if (!measured.length) missing.push('布局 dump 未包含 bounds，未生成真机证据');
  if (clickable && !density) missing.push('缺少设备密度，热区尺寸未判定');
  const at = options.recordedAt ?? new Date().toISOString();
  const deviceType = platformDesignDevice(options.deviceType);
  const entry = (id: string, conclusion: DesignEvidenceEntry['conclusion'], note: string): DesignEvidenceEntry => ({
    id, level: 'device', conclusion, ...(options.device ? { device: options.device } : {}),
    ...(deviceType ? { deviceType } : {}),
    ...(options.state ? { state: options.state } : {}),
    ...(options.theme ? { theme: options.theme } : {}),
    command: 'devecocli ui layout --format json', note, recordedAt: at
  });
  const evidence: DesignEvidenceEntry[] = [];
  if (measured.length && !locked) {
    const outside = issues.filter(item => item.id === 'outside-screen').length;
    evidence.push(entry('VERIFY-WINDOW', outside ? 'failed' : 'passed', outside ? `${outside} 个可点击节点超出屏幕` : '未发现节点超出屏幕'));
    if (Object.values(insets).some(inset => inset > 0)) {
      const overlap = issues.filter(item => item.id === 'system-bar-overlap');
      const geometry = `窗口 ${width}×${height}px；避让上 ${insets.top}px / 下 ${insets.bottom}px / 左 ${insets.left}px / 右 ${insets.right}px`;
      evidence.push(entry('VERIFY-SAFE-AREA', overlap.length ? 'failed' : 'passed',
        overlap.length ? `${overlap.length} 个可点击节点落在避让区；${geometry}；${overlap[0].detail}` :
          `${geometry}；避让区内无操作控件`));
    }
    if (clickable) {
      const unlabeled = issues.filter(item => item.id === 'unlabeled-clickable').length;
      evidence.push(entry('VERIFY-SCREEN-READER', unlabeled ? 'failed' : 'unverified',
        unlabeled ? `${unlabeled}/${clickable} 个可点击节点缺少可读名称` : '布局快照未验证实际播报及焦点顺序'));
    }
    if (clickable) {
      const small = issues.filter(item => item.id === 'small-touch-target' || item.id === 'zero-size-clickable').length;
      if (small || density) evidence.push(entry('VERIFY-TOUCH', small ? 'failed' : 'passed',
        small ? `${small} 个热区小于 40vp` : '热区均不小于 40vp'));
    }
  }
  return { nodes: measured.length, clickable, labeled, locked, insets, issues, evidence, missing };
}

/** A capture is trustworthy only when an app is foreground and the screen is not locked. */
export function isTrustedDeviceCapture(analysis: Pick<DesignLayoutAnalysis, 'locked'>, foreground: string[]): boolean {
  return !analysis.locked && foreground.length > 0;
}

export interface DesignScreenEvidence { label: string; evidence: DesignEvidenceEntry[] }

/**
 * Combines per-screen evidence: a failure on any screen wins, and a check only
 * passes when every screen that produced it passed. Screens that did not
 * produce an entry never turn a check into a pass.
 */
export function mergeScreenEvidence(screens: DesignScreenEvidence[], recordedAt?: string): DesignEvidenceEntry[] {
  const merged = new Map<string, DesignEvidenceEntry>();
  const failedLabels = new Map<string, string[]>();
  const passedLabels = new Map<string, string[]>();
  const unverifiedLabels = new Map<string, string[]>();
  for (const screen of screens) {
    for (const entry of screen.evidence) {
      if (entry.conclusion === 'failed') failedLabels.set(entry.id, [...(failedLabels.get(entry.id) ?? []), screen.label]);
      else if (entry.conclusion === 'passed') passedLabels.set(entry.id, [...(passedLabels.get(entry.id) ?? []), screen.label]);
      else unverifiedLabels.set(entry.id, [...(unverifiedLabels.get(entry.id) ?? []), screen.label]);
      const previous = merged.get(entry.id);
      if (!previous || entry.conclusion === 'failed' ||
          (entry.conclusion === 'unverified' && previous.conclusion === 'passed')) merged.set(entry.id, entry);
    }
  }
  const at = recordedAt ?? new Date().toISOString();
  const pageScopeHash = contentHash(JSON.stringify([...new Set(screens.map(s => s.label))].sort()));
  const result: DesignEvidenceEntry[] = [];
  for (const [id, original] of merged) {
    const entry = { ...original, pageScopeHash };
    const failed = failedLabels.get(id) ?? [];
    const passed = passedLabels.get(id) ?? [];
    const unverified = unverifiedLabels.get(id) ?? [];
    if (failed.length) {
      result.push({ ...entry, conclusion: 'failed', recordedAt: at,
        note: `${failed.join('、')}：${entry.note}` });
    } else if (screens.some(screen => !screen.evidence.some(row => row.id === id))) {
      result.push({ ...entry, conclusion: 'unverified', recordedAt: at, note: '部分已采页面没有该检查的观察，不能判为整组通过。' });
    } else if (unverified.length) {
      result.push({ ...entry, conclusion: 'unverified', recordedAt: at, note: `${unverified.join('、')}：${entry.note}` });
    } else if (passed.length) {
      result.push({ ...entry, conclusion: 'passed', recordedAt: at,
        note: passed.length > 1 ? `${passed.length} 个页面通过（${passed.join('、')}）` : entry.note });
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

export const DESIGN_EVIDENCE_RELATIVE_PATH = '.quallens/design-evidence.json';

async function existingEvidence(actualRoot: string): Promise<DesignEvidenceFile | undefined> {
  const file = path.join(actualRoot, DESIGN_EVIDENCE_RELATIVE_PATH);
  const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!stat) return;
  if (!stat.isFile() || await fs.realpath(file) !== file || stat.size > MAX_EVIDENCE_BYTES)
    throw Error('DESIGN_EVIDENCE: 已有证据不是工程内普通文件或超过 512 KiB，未覆盖');
  const raw = await fs.readFile(file, 'utf8');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw Error('DESIGN_EVIDENCE: 已有文件不是合法 JSON，未覆盖'); }
  const evidence = normalizeDesignEvidence(parsed);
  if (evidence.projectId && evidence.projectId !== contentHash(actualRoot))
    throw Error('DESIGN_EVIDENCE: projectId 与当前工程不匹配');
  return evidence;
}

export async function readDesignEvidence(root: string): Promise<DesignEvidenceEntry[]> {
  return (await existingEvidence(await fs.realpath(root)))?.entries ?? [];
}

export async function writeDesignEvidence(root: string, entries: DesignEvidenceEntry[]): Promise<string> {
  const actualRoot = await fs.realpath(root);
  const previous = await existingEvidence(actualRoot);
  const evidence = normalizeDesignEvidence({ schema: 'quallens.design-evidence/1.0', projectId: previous?.projectId, entries });
  const body = `${JSON.stringify(evidence, null, 2)}\n`;
  if (Buffer.byteLength(body) > MAX_EVIDENCE_BYTES) throw Error('DESIGN_EVIDENCE: 合并后超过 512 KiB，未覆盖');
  const file = path.join(actualRoot, DESIGN_EVIDENCE_RELATIVE_PATH), directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (await fs.realpath(directory) !== directory) throw Error('DESIGN_EVIDENCE: 证据目录必须位于工程内');
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, body, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
  return DESIGN_EVIDENCE_RELATIVE_PATH;
}
