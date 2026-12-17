/**
 * Debug Kit 资源事件缓存：只记录可核对的应用侧申请/释放/持有事件，
 * 有界保存且不自行判定泄漏；输出字段与 quallens.resource-events/1 对齐。
 */
export interface ResourceEventSite { file: string; line: number; column: number }
export type ResourceAction = 'allocate' | 'release' | 'observe';
export interface ResourceEvent {
  sequence: number;
  at: string;
  allocationId: string;
  resourceId: string;
  kind: string;
  action: ResourceAction;
  site: ResourceEventSite;
}
export interface ResourceEventSnapshot {
  schema: 'quallens.resource-events/1';
  captureHash: string;
  events: ResourceEvent[];
  dropped: number;
}
export interface ResourceEventSummary {
  total: number;
  allocated: number;
  released: number;
  observed: number;
  activeAllocations: number;
  boundary: string;
}

function validId(value: string): string {
  if (typeof value !== 'string') { return ''; }
  const text = value.trim();
  return /^[A-Za-z0-9._:-]{1,80}$/.test(text) ? text : '';
}
function validKind(value: string): string {
  if (typeof value !== 'string') { return ''; }
  const text = value.trim();
  return /^[A-Za-z0-9._-]{1,40}$/.test(text) ? text : '';
}
function validSite(value: ResourceEventSite | undefined): ResourceEventSite | undefined {
  if (!value || typeof value.file !== 'string') { return undefined; }
  const file = value.file.trim();
  if (!file || file.length > 240 || file.startsWith('/') || file.includes('\\') || file.split('/').includes('..') ||
    file.split('/').includes('')) { return undefined; }
  if (!Number.isSafeInteger(value.line) || value.line < 1 || !Number.isSafeInteger(value.column) || value.column < 1) {
    return undefined;
  }
  return { file: file, line: value.line, column: value.column };
}

export class ResourceEventRecorder {
  private events: ResourceEvent[] = [];
  private next: number = 1;
  private dropped: number = 0;
  private readonly limit: number;

  constructor(limit: number = 500) {
    const normalized = Number.isFinite(limit) ? Math.floor(limit) : 500;
    this.limit = Math.max(1, Math.min(normalized, 2000));
  }

  record(action: ResourceAction, allocationId: string, resourceId: string, kind: string,
    site: ResourceEventSite, now: number = Date.now()): ResourceEvent | undefined {
    if (action !== 'allocate' && action !== 'release' && action !== 'observe') { return undefined; }
    const alloc = validId(allocationId);
    const resource = validId(resourceId);
    const name = validKind(kind);
    const checked = validSite(site);
    if (!alloc || !resource || !name || !checked || !Number.isFinite(now)) { return undefined; }
    if (this.events.length >= this.limit) { this.dropped++; return undefined; }
    const event: ResourceEvent = { sequence: this.next++, at: new Date(now).toISOString(),
      allocationId: alloc, resourceId: resource, kind: name, action: action,
      site: { file: checked.file, line: checked.line, column: checked.column } };
    this.events.push(event);
    return event;
  }

  snapshot(captureHash: string): ResourceEventSnapshot {
    return { schema: 'quallens.resource-events/1', captureHash: captureHash, events: this.events.slice(), dropped: this.dropped };
  }

  summary(): ResourceEventSummary {
    const allocated = this.events.filter((event: ResourceEvent) => event.action === 'allocate').length;
    const released = this.events.filter((event: ResourceEvent) => event.action === 'release').length;
    const observed = this.events.filter((event: ResourceEvent) => event.action === 'observe').length;
    const open: string[] = [];
    this.events.forEach((event: ResourceEvent) => {
      if (event.action === 'allocate' && open.indexOf(event.allocationId) < 0) { open.push(event.allocationId); }
      if (event.action === 'release') {
        const index = open.indexOf(event.allocationId);
        if (index >= 0) { open.splice(index, 1); }
      }
    });
    return { total: this.events.length, allocated: allocated, released: released, observed: observed,
      activeAllocations: open.length,
      boundary: '仅记录有界事件；未观测释放或仍持有不能单独证明泄漏，需结合等待/GC、Heap 或 FD 原件复核' };
  }
}
