import { stableHash, contentHash } from '@quallens/contracts';
import { relativePath } from '../quality-inputs.js';
import { GovernanceAnalysis, record, list, string, count } from './model.js';
import type { FlowSite } from './static-flow.js';

interface ResourceSite extends FlowSite { kind: string; releaseLocations: FlowSite[] }
interface Association {
  allocationId: string; resourceId: string; kind: string; site: FlowSite;
  sourceMatched: boolean; releaseSourceMatched?: boolean;
  allocatedAt: string; lastAt: string; state: 'release-not-observed' | 'observed-live' | 'released';
  allocationPointer: string; lastPointer: string;
}
function positive(value: unknown): number {
  const n = count(value, 'RESOURCE_INTEGER');
  if (!Number.isSafeInteger(n) || n < 1) throw Error('GOVERNANCE_RESOURCE_INTEGER');
  return n;
}
function timestamp(value: unknown): number {
  const text = string(value), time = Date.parse(text);
  if (!Number.isFinite(time) || !/(Z|[+-]\d\d:\d\d)$/.test(text)) throw Error('GOVERNANCE_RESOURCE_TIME');
  return time;
}
function sameSite(a: FlowSite, b: FlowSite) {
  return a.file === b.file && a.line === b.line && a.column === b.column;
}

/** Raw event identity is checked independently of the importer's source association. */
export function resourceEvents(a: GovernanceAnalysis, r: Record<string, unknown>, resources: ResourceSite[]) {
  const capture = record(r.capture), hashes = record(r.sourceHashes);
  for (const key of ['sessionId', 'bundle', 'scenario', 'gc']) string(capture[key]);
  positive(capture.pid); positive(capture.iterations); count(capture.waitMs);
  const start = timestamp(capture.startedAt), end = timestamp(capture.endedAt);
  if (end <= start) throw Error('GOVERNANCE_RESOURCE_TIME');
  const native = record(r.native);
  if (native.format !== 'resource-events' || typeof native.text !== 'string' ||
    Buffer.byteLength(native.text) > 8 * 1024 * 1024 || contentHash(native.text) !== native.contentHash)
    throw Error('GOVERNANCE_RESOURCE_ORIGIN');
  const raw = record(JSON.parse(native.text));
  if (raw.schema !== 'quallens.resource-events/1' || raw.captureHash !== stableHash(capture))
    throw Error('GOVERNANCE_RESOURCE_CAPTURE');
  const allocations = new Map<string, Association>(), active = new Map<string, string>();
  let sequence = 0, time = start;
  const sourceSite = (value: unknown): FlowSite => {
    const site = record(value), file = relativePath(string(site.file)), source = a.files.find(f => f.file === file);
    if (!source || hashes[file] !== source.contentHash) throw Error('GOVERNANCE_RESOURCE_STALE');
    const line = positive(site.line), column = positive(site.column);
    const lines = source.text.split(/\r?\n/);
    if (line > lines.length || column > lines[line - 1].length + 1) throw Error('GOVERNANCE_RESOURCE_SITE');
    return { file, line, column };
  };
  const events = list(raw.events, 'RESOURCE_EVENTS');
  for (const [index, value] of events.entries()) {
    a.input.signal?.throwIfAborted();
    const event = record(value), next = positive(event.sequence), at = timestamp(event.at);
    if (next <= sequence) throw Error('GOVERNANCE_RESOURCE_SEQUENCE');
    if (at < time || at < start || at > end) throw Error('GOVERNANCE_RESOURCE_TIME');
    sequence = next; time = at;
    const allocationId = string(event.allocationId), resourceId = string(event.resourceId), kind = string(event.kind);
    const action = string(event.action), site = sourceSite(event.site), key = JSON.stringify([kind, resourceId]);
    const pointer = `/events/${index}`;
    if (action === 'allocate') {
      if (allocations.has(allocationId) || active.has(key)) throw Error('GOVERNANCE_RESOURCE_REUSE');
      if (allocations.size >= 1000) throw Error('GOVERNANCE_RESOURCE_LIMIT');
      const sourceMatched = resources.some(s => sameSite(s, site) && s.kind === kind);
      if (!sourceMatched) a.missing(`${site.file}:${site.line}:${site.column}：事件未匹配已识别的资源申请位置`);
      allocations.set(allocationId, { allocationId, resourceId, kind, site, sourceMatched,
        allocatedAt: String(event.at), lastAt: String(event.at), state: 'release-not-observed', allocationPointer: pointer, lastPointer: pointer });
      active.set(key, allocationId);
    } else if (action === 'release' || action === 'observe') {
      const allocation = allocations.get(allocationId);
      if (!allocation || allocation.state === 'released' || allocation.resourceId !== resourceId ||
        allocation.kind !== kind || active.get(key) !== allocationId) throw Error('GOVERNANCE_RESOURCE_SEQUENCE');
      allocation.lastAt = String(event.at); allocation.lastPointer = pointer;
      allocation.state = action === 'release' ? 'released' : 'observed-live';
      if (action === 'release') {
        const source = resources.find(s => sameSite(s, allocation.site) && s.kind === kind);
        allocation.releaseSourceMatched = source?.releaseLocations.some(s => sameSite(s, site)) ?? false;
        if (!allocation.releaseSourceMatched) a.missing(`${site.file}:${site.line}:${site.column}：释放事件未匹配已识别的静态释放位置`);
        active.delete(key);
      }
    } else throw Error('GOVERNANCE_RESOURCE_ACTION');
  }
  const associations = [...allocations.values()];
  a.result.details.dynamicResources = associations;
  a.result.details.resourceCapture = capture;
  a.result.details.resourceOrigin = { format: native.format, contentHash: native.contentHash, captureHash: raw.captureHash, events: events.length };
  a.section('资源实例与源码关联', ['资源实例', '资源', '申请位置', '最后观察', '状态', '原件位置'], associations.map(item => [
    item.allocationId, item.kind, `${item.site.file}:${item.site.line}:${item.site.column}`, item.lastAt,
    item.state === 'released' ? '记录已释放' : item.state === 'observed-live' ? '记录仍持有' : '未观测释放', item.lastPointer
  ]));
  a.missing('运行事件与源码位置由采集方关联；hash核对不认证采集者。缺少释放记录或观察到持有均不能单独证明泄漏，需复核等待/GC与Heap或FD原件');
}
