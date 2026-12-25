import { HeaderEntry, RuntimeEvent } from './RuntimeTypes';

export class SafeBounds {
  width: number = 0;
  height: number = 0;
  left: number = 0;
  right: number = 0;
  top: number = 0;
  bottom: number = 0;
}
export interface Point { x: number; y: number }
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
