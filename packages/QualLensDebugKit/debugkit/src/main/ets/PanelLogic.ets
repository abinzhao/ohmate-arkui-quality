import { HeaderEntry, RuntimeEvent } from './RuntimeTypes';

export interface PanelListRow<T> { key: string; value: T }

export function clipboardFailureMessage(code: number, detail: string, english: boolean): string {
  if (code === 27787278) { return english ? 'Copying is prohibited by policy.' : '当前策略禁止复制'; }
  if (code === 201 || /permission denied|not permitted/i.test(detail)) {
    return english ? 'Clipboard permission was denied.' : '剪贴板权限被拒绝';
  }
  if (code === 27787277) { return english ? 'Clipboard is busy. Try again.' : '剪贴板正忙，请重试'; }
  if (code === 801 || /service unavailable|not supported/i.test(detail)) {
    return english ? 'Clipboard service unavailable.' : '剪贴板服务不可用';
  }
  return english ? 'Copy failed. Try again.' : '复制失败，请重试';
}

export function panelTouchTarget(xDpi: number, yDpi: number, pxPerVp: number): number {
  if (![xDpi, yDpi, pxPerVp].every((n: number) => Number.isFinite(n) && n > 0)) { return 48; }
  // Size for touch (7 mm) even when a mouse is attached to the same display.
  return Math.max(48, Math.ceil(7 * Math.max(xDpi, yDpi) / (25.4 * pxPerVp)));
}

export function panelTabLabel(label: string, count: number, english: boolean): string {
  if (!(count > 0)) { return label; }
  return english ? label + ', ' + count + (count === 1 ? ' item' : ' items') : label + '，' + count + ' 条';
}

export interface HomeLayout {
  groups: number;
  shortcuts: number;
  shortcutWidth: Length;
}

export function panelHomeLayout(width: number, scale: number, padding: number = 12): HomeLayout {
  const available = Math.max(0, width - 2 * padding);
  const fontScale = Math.max(1, scale);
  const minimum = 72 * fontScale;
  const shortcuts = available >= 4 * minimum + 24 ? 4 : available >= 2 * minimum + 8 ? 2 : 1;
  return { groups: width >= 840 && available >= 2 * 264 * fontScale + 12 ? 2 : 1,
    shortcuts: width > 0 ? shortcuts : 4,
    shortcutWidth: width > 0 ? Math.min(available, shortcuts * 144 + (shortcuts - 1) * 8) : '100%' };
}

/** An occurrence suffix distinguishes duplicate display keys without hashing their mutable values. */
export function panelListRows<T>(rows: T[], identity: (row: T) => string): PanelListRow<T>[] {
  const seen: Map<string, number> = new Map();
  return rows.map((value: T): PanelListRow<T> => {
    const id = identity(value);
    const occurrence = seen.get(id) ?? 0;
    seen.set(id, occurrence + 1);
    return { key: occurrence + ':' + id, value: value };
  });
}

export class SafeBounds {
  width: number = 0;
  height: number = 0;
  left: number = 0;
  right: number = 0;
  top: number = 0;
  bottom: number = 0;
}
export interface Point { x: number; y: number }
/** 只避让横贯可用窗口的折痕；采用较大的一侧，避免把窗口外的折痕当作内边距。 */
export function avoidCrease(bounds: SafeBounds, x: number, y: number, width: number, height: number): void {
  const left = bounds.left, right = bounds.width - bounds.right, top = bounds.top, bottom = bounds.height - bounds.bottom;
  if (width <= 0 || height <= 0 || x >= right || y >= bottom || x + width <= left || y + height <= top) { return; }
  if (x <= left && x + width >= right && height < bottom - top) {
    if (y - top >= bottom - y - height) { bounds.bottom = bounds.height - y; }
    else { bounds.top = y + height; }
  } else if (y <= top && y + height >= bottom && width < right - left) {
    if (x - left >= right - x - width) { bounds.right = bounds.width - x; }
    else { bounds.left = x + width; }
  }
}
export function localSafeBounds(windowBounds: SafeBounds, x: number, y: number, width: number, height: number): SafeBounds {
  const local = new SafeBounds();
  local.width = width; local.height = height;
  local.left = Math.max(0, windowBounds.left - x);
  local.top = Math.max(0, windowBounds.top - y);
  local.right = Math.max(0, x + width - windowBounds.width + windowBounds.right);
  local.bottom = Math.max(0, y + height - windowBounds.height + windowBounds.bottom);
  return local;
}
export function constrainEntry(x: number, y: number, bounds: SafeBounds, snap: boolean): Point {
  const left = bounds.left + 4, right = Math.max(left, bounds.width - bounds.right - 48);
  const top = bounds.top + 4, bottom = Math.max(top, bounds.height - bounds.bottom - 48);
  const result: Point = { x: Math.max(left, Math.min(right, x)), y: Math.max(top, Math.min(bottom, y)) };
  if (snap) { result.x = result.x < (left + right) / 2 ? left : right; }
  return result;
}
export function parseRequestHeaders(text: string, english: boolean = false): HeaderEntry[] {
  if (text.length > 16384) { throw new Error(english ? 'Request headers exceed 16 KiB' : '请求头超过16KiB'); }
  const result: HeaderEntry[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) { continue; }
    const colon = line.indexOf(':');
    const key = line.slice(0, colon).trim(), value = line.slice(colon + 1).trim();
    if (colon <= 0 || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(key) ||
      /[\r\n\0]/.test(value) || value.includes('[redacted]')) {
      throw new Error(english ? 'Invalid request header or redacted placeholder' : '请求头格式错误或含脱敏占位值');
    }
    if (result.some((item: HeaderEntry) => item.key.toLowerCase() === key.toLowerCase())) {
      throw new Error(english ? 'Duplicate request header name' : '请求头名称重复');
    }
    result.push({ key: key, value: value });
    if (result.length > 64) { throw new Error(english ? 'At most 64 request headers are allowed' : '最多64条请求头'); }
  }
  return result;
}
export function filterTimeline(events: RuntimeEvent[], query: string, kind: string): RuntimeEvent[] {
  const term = query.trim().toLowerCase();
  return events.filter((event: RuntimeEvent) => (!kind || event.kind === kind) &&
    (!term || [event.text, event.traceId, event.module, event.page, event.id].join(' ').toLowerCase().includes(term)));
}
export function sizeText(bytes: number): string {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MiB' :
    bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KiB' : bytes + ' B';
}
/** 未知状态显示为 —，不把 0 当成真实 HTTP 状态。 */
export function statusText(status: number): string {
  return Number.isInteger(status) && status >= 100 && status <= 599 ? String(status) : '—';
}
/** 未知耗时显示为 —；负数或非有限值不参与展示。 */
export function durationText(ms: number): string {
  return Number.isFinite(ms) && ms >= 0 ? ms + 'ms' : '—';
}
/** 字节数未知时显示 —，0 仍是有效的零字节。 */
export function bytesText(bytes: number): string {
  return Number.isFinite(bytes) && bytes >= 0 ? sizeText(bytes) : '—';
}
export function timeText(timestamp: number): string {
  if (!(timestamp > 0)) { return '尚无记录'; }
  const date = new Date(timestamp);
  const pad = (value: number): string => (value < 10 ? '0' : '') + value;
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}
