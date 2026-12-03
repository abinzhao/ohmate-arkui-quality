import { redact } from './crash.js';
import { watchdogPair } from './freeze-watchdog.js';

export interface FreezeLine { line: number; text: string }
export interface FreezeStack {
  tid: number; name?: string; target: boolean; line: number; frames: FreezeLine[];
}
export interface FreezeFacts {
  event: string; pid?: number; targetTid?: number; targetKind: 'business' | 'main' | 'unspecified';
  targetBasis: 'reported-tid' | 'main-pid' | 'missing'; at?: string;
  /** LIFECYCLE_TIMEOUT 等事件附带的生命周期阶段；仅来自日志字段。 */
  lifecycle?: { stage?: string; ability?: string };
  stacks: FreezeStack[]; observations: (FreezeLine & { kind: 'resource' | 'binder' | 'queue' })[];
  missing: string[];
}
const events = /\b(APP_?FREEZE|APP_INPUT_BLOCK|INPUT_BLOCK|LIFECYCLE_TIMEOUT|THREAD_BLOCK_6S|BUSSINESS_THREAD_BLOCK_6S|BUSINESS_THREAD_BLOCK_6S)\b/;
export const FREEZE_ROOT_CAUSE_GAP = '仅解析日志事实；根因与责任领域未确认，需要同时间采样栈及等待依赖核对';
/** Independent, bounded fact extraction. A mutex/Binder frame is not proof of deadlock or responsibility. */
export function parseFreeze(text: string): FreezeFacts | null {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw Error('FREEZE_SIZE');
  const lines = redact(text).split(/\r?\n/);
  const stackStart = lines.findIndex(line => /^\s*(?:Tid\s*:\s*\d+\s*,|".*"\s+sysTid=|Fault thread info|Stacktrace)/i.test(line));
  const header = lines.slice(0, Math.min(stackStart < 0 ? lines.length : stackStart, 100));
  const field = (label: string) => header.find(line => new RegExp(`^\\s*${label}\\s*[:：]`, 'i').test(line))
    ?.replace(new RegExp(`^\\s*${label}\\s*[:：]\\s*`, 'i'), '').trim();
  const reason = field('Reason') ?? '', named = [field('EventName'), field('Event name'), field('Name'), field('crash_type')].join(' ');
  if (/^(?:Signal|TypeError|Error|ReferenceError|RangeError|SyntaxError|BusinessError|OutOfMemoryError)\b/i.test(reason) ||
    /\b(?:JS_CRASH|CPP_CRASH|NativeCrash)\b/i.test(named)) return null;
  const event = events.exec(reason)?.[1] ?? events.exec(named)?.[1];
  if (!event) return null;
  const id = (value: string | undefined) => value && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : undefined;
  const pair = watchdogPair(lines);
  const pid = id(field('Pid')), reportedTid = id(field('Tid'));
  const targetKind = /BUSS?INESS_THREAD/.test(event) ? 'business' :
    /^(?:THREAD_BLOCK_6S|APP_INPUT_BLOCK|INPUT_BLOCK|LIFECYCLE_TIMEOUT)$/.test(event) ? 'main' : 'unspecified';
  const targetTid = reportedTid ?? (targetKind === 'main' ? pid : undefined);
  const facts: FreezeFacts = { event, pid, targetTid, targetKind,
    targetBasis: reportedTid ? 'reported-tid' : targetTid ? 'main-pid' : 'missing',
    at: pair?.at ?? field('Fault time') ?? field('Timestamp'), stacks: [], observations: [], missing: [] };
  const stage = field('LifecycleState') ?? field('Lifecycle state') ?? field('Lifecycle');
  const ability = field('AbilityName') ?? field('Ability name') ?? field('Ability');
  if (stage || ability) facts.lifecycle = { ...(stage ? { stage: stage.slice(0, 120) } : {}), ...(ability ? { ability: ability.slice(0, 200) } : {}) };
  if (event === 'LIFECYCLE_TIMEOUT' && !stage) facts.missing.push('生命周期阶段缺失；不能确定超时回调');
  let current: FreezeStack | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], native = /^\s*Tid\s*:\s*(\d+)\s*,\s*Name\s*:\s*(.*)/i.exec(line);
    const sample = /^\s*"([^"]+)"\s+sysTid=(\d+)/.exec(line);
    if (native || sample) {
      const tid = Number(native?.[1] ?? sample![2]);
      current = { tid, name: (native?.[2] ?? sample![1]).slice(0, 200), target: tid === targetTid,
        line: i + 1, frames: [] };
      if (facts.stacks.length < 128) facts.stacks.push(current);
      else { facts.missing.push('线程快照达到128项上限'); break; }
    } else if (/^\s*(?:#\d+\s+(?:pc|at|0x)|at\s+)/.test(line) && current) {
      if (current.frames.length < 200) current.frames.push({ line: i + 1, text: line.trim().slice(0, 4000) });
      else if (!facts.missing.includes('栈帧达到200项上限')) facts.missing.push('栈帧达到200项上限');
    } else if (line.trim()) current = undefined;
    const kind = /^\s*(?:MemAvailable|MemFree|Total memory|CPU usage|Load average|Thermal|Temperature)\s*[:=]/i.test(line) ? 'resource' :
      /^\s*(?:Binder|binder_transaction|transaction from|peer binder)/i.test(line) ? 'binder' :
      /^\s*(?:EventHandler|EventRunner|Event queue|Pending event|Current event|Running event)/i.test(line) ? 'queue' : null;
    if (kind && facts.observations.length < 200) facts.observations.push({ kind, line: i + 1, text: line.slice(0, 4000) });
  }
  if (!targetTid) facts.missing.push('故障目标 TID 缺失；不得用其他线程替代');
  if (!facts.stacks.some(s => s.target && s.frames.length)) facts.missing.push('故障目标线程栈缺失');
  if (!facts.at) facts.missing.push('故障时间缺失');
  if (!facts.observations.some(o => o.kind === 'resource')) facts.missing.push('整机资源信息缺失，尚未排除负载/内存/热状态');
  facts.missing.push(FREEZE_ROOT_CAUSE_GAP);
  return facts;
}
