import { redact } from '../crash.js';
import { parseFreeze } from '../freeze.js';
import { freezeIdentity, freezeInstant, isContemporaryFreezeSample, watchdogPair } from '../freeze-watchdog.js';

interface StackSample { tid: number; pid?: number; at?: string; line: number; frames: string[]; submitterFrames: string[] }
interface WaitEdge { from: string; to: string; waitSeconds?: number; line: number; kind: 'binder' | 'lock'; resource?: string }
interface FreezeTask { index?: number; name?: string; durationMs: number | null; priority?: string;
  state: 'running' | 'history' | 'pending'; at?: string; line: number; associated: boolean }
interface Resource {
  kind: 'memory' | 'cpu' | 'thermal'; value: number; unit: string; line: number; at?: string;
  state: 'normal' | 'abnormal' | 'stale' | 'untimed';
}
const dateMs = (text?: string): number => freezeInstant(text);
export const freezeFrameKey = (frame: string) => frame.replace(/^#\d+\s+/, '')
  .replace(/^pc\s+[\da-f]+\s+(.+\([^)]*[G-Zg-z_:][^)]*\).*)$/i, '$1');
export function uniqueFreezeSamples<T extends { time: number; frames: string[] }>(samples: T[]) {
  const byTime = new Map<number, { sample: T; stack: string }>();
  let conflict = false;
  for (const sample of samples) {
    const stack = sample.frames.map(freezeFrameKey).join('\n');
    const previous = byTime.get(sample.time);
    if (previous && previous.stack !== stack) conflict = true;
    else if (!previous) byTime.set(sample.time, { sample, stack });
  }
  const unique = [...byTime.values()].sort((a, b) => a.sample.time - b.sample.time);
  const comparison = conflict || unique.length < 2 ? 'unavailable' as const :
    unique.every(({ stack }) => stack === unique[0].stack) ? 'stable' as const : 'changed' as const;
  return { samples: unique.map(({ sample }) => sample), conflict, comparison };
}
function resourceEvidence(lines: string[], faultAt?: string): Resource[] {
  const result: Resource[] = [];
  let at: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const start = /^(?:MemoryCatcher|CpuUsageCatcher|ThermalCatcher)\s*--\s*start time:\s*(.+)$/i.exec(line) ??
      /^(?:cpuusage|memory|thermal)\s+start time:\s*(.+)$/i.exec(line);
    if (start) at = start[1];
    else if (/(?:Catcher\s*--|cpuusage|memory|thermal)\s*end time:/i.test(line)) at = undefined;
    const memory = /^(?:MemAvailable|ReclaimAvailBuffer):\s*(\d+(?:\.\d+)?)\s*(kB|MB)\b/i.exec(line);
    const cpu = /^Total:\s*(\d+(?:\.\d+)?)%/.exec(line), thermal = /^ThermalLevel:\s*(\d+)\s*$/.exec(line);
    if ((!memory && !cpu && !thermal) || result.length >= 100) continue;
    const kind = memory ? 'memory' : cpu ? 'cpu' : 'thermal';
    const value = memory ? Number(memory[1]) * (memory[2].toLowerCase() === 'mb' ? 1024 : 1) : Number((cpu ?? thermal)![1]);
    if (!Number.isFinite(value) || kind === 'cpu' && value > 100) continue;
    const elapsed = Math.abs(dateMs(at) - dateMs(faultAt));
    const state = !Number.isFinite(elapsed) ? 'untimed' : elapsed > (kind === 'memory' ? 120000 : 10000) ? 'stale' :
      (kind === 'memory' ? value < 800 * 1024 : kind === 'cpu' ? value > 85 : value >= 4) ? 'abnormal' : 'normal';
    result.push({ kind, value, unit: kind === 'memory' ? 'KiB' : kind === 'cpu' ? '%' : 'level', line: i + 1, at, state });
  }
  return result;
}
/** Fault-thread reachability only. Peer tid=0 is not an edge to every thread in that process. */
function reachable(edges: WaitEdge[], target?: string): WaitEdge[] {
  if (!target) return [];
  const reached = new Set([target]), queue = [target], result: WaitEdge[] = [];
  const adjacency = new Map<string, WaitEdge[]>();
  for (const edge of edges) { const list = adjacency.get(edge.from) ?? []; list.push(edge); adjacency.set(edge.from, list); }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    for (const edge of adjacency.get(queue[cursor]) ?? []) {
      result.push(edge);
      if (!reached.has(edge.to)) { reached.add(edge.to); queue.push(edge.to); }
    }
  }
  return result;
}
function waitCycles(edges: WaitEdge[], target?: string): string[][] {
  if (!target) return [];
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) { const next = adjacency.get(edge.from) ?? []; next.push(edge.to); adjacency.set(edge.from, next); }
  const visited = new Set<string>(), active = new Map<string, number>(), cycles: string[][] = [];
  const stack: { node: string; cursor: number }[] = [{ node: target, cursor: 0 }];
  active.set(target, 0);
  while (stack.length) {
    const current = stack.at(-1)!, next = adjacency.get(current.node) ?? [];
    if (current.cursor >= next.length) { visited.add(current.node); active.delete(current.node); stack.pop(); continue; }
    const to = next[current.cursor++];
    if (active.has(to)) {
      if (cycles.length < 32) cycles.push(stack.slice(active.get(to)).map(s => s.node).concat(to));
    } else if (!visited.has(to)) { active.set(to, stack.length); stack.push({ node: to, cursor: 0 }); }
  }
  return cycles;
}
export function analyzeFreeze(text: string) {
  const { samples, ...result } = analyzeFreezeEvidence(text);
  return { ...result, samples: samples.slice(0, 32), notes: samples.length > 32
    ? [...result.notes, '采样明细仅展示前 32 份；比较不受此展示上限影响。']
    : result.notes };
}

/** Keep all parsed target stacks for comparison across the original and attachment. */
export function analyzeFreezeEvidence(text: string) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw Error('FREEZE_LIMIT');
  const rawLines = text.split(/\r?\n/);
  const lines = redact(text).split(/\r?\n/);
  const pair = watchdogPair(rawLines);
  const incident = freezeIdentity(rawLines, pair);
  const beforeStack = lines.findIndex(l => /^\s*(?:Tid:\s*\d+\s*,|#ThreadInfos)/.test(l));
  const headerLines = lines.slice(0, beforeStack < 0 ? 100 : beforeStack);
  const header = headerLines.join('\n');
  const faultTimeLine = headerLines.findIndex(line => /^\s*Fault time\s*:/i.test(line));
  const faultTime = headerLines[faultTimeLine]?.replace(/^\s*Fault time\s*:\s*/i, '').trim();
  if (/^Reason:\s*(?:Signal|GWP-ASAN|[A-Za-z]*Error)\b/m.test(header) || /^Error (?:name|message):/m.test(header))
    throw Error('FREEZE_INPUT: 输入是 Crash 日志');
  const facts = parseFreeze(text);
  const event = facts?.event ?? /(?:Reason\s*:|EVENTNAME\s*=)\s*(APP_?FREEZE|THREAD_BLOCK_6S|APP_INPUT_BLOCK|INPUT_BLOCK|LIFECYCLE_TIMEOUT|BUSS?INESS_THREAD_BLOCK_6S)\b/.exec(header)?.[1];
  if (!event) throw Error('FREEZE_INPUT: 没有可识别的故障事件');
  const number = (field: string) => {
    const match = new RegExp(`^\\s*${field}\\s*[:=]\\s*(\\d+)\\s*$`, 'im').exec(header);
    return match ? Number(match[1]) : undefined;
  };
  const pid = number('pid'), business = /BUSS?INESS_THREAD/.test(event);
  const tid = number('tid') ?? (!business && /THREAD_BLOCK|INPUT_BLOCK|LIFECYCLE/.test(event) ? pid : undefined);
  const target = pid && tid ? `${pid}:${tid}` : undefined;
  const samples: StackSample[] = [], edges: WaitEdge[] = [], observations: { line: number; text: string }[] = [];
  const missing: string[] = [];
  let sampleLimitExceeded = false;
  let current: StackSample | undefined, currentPid = pid, at: string | undefined, binder = false, epoch = 0, submitter = false, lastBinderEpoch = -1;
  const epochEdges = new Map<number, WaitEdge[]>();
  const ffrtTasks: { tid: number; taskId: number; name?: string; queue?: string; at?: string; line: number; associated: boolean }[] = [];
  const queues: { tid?: number; at: string; start: string; line: number; durationMs: number | null; associated: boolean }[] = [];
  const tasks: FreezeTask[] = [];
  let ffrtAt: string | undefined, ffrt = false, taskName: string | undefined, queueName: string | undefined;
  let queue: { tid?: number; at: string } | undefined;
  let taskState: FreezeTask['state'] = 'history';
  const addEdge = (edge: WaitEdge) => {
    if (edges.length >= 2048) { missing.push('等待依赖超过2048条'); return; }
    edges.push(edge); const list = epochEdges.get(epoch) ?? []; list.push(edge); epochEdges.set(epoch, list);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], time = /^(Catche stack trace start time|SnapshotTime|Timestamp):\s*(.+)$/.exec(line.trim());
    if (time) {
      const sampleTime = time[2].trim();
      // A bare Timestamp in the incident header does not date a stack. Keep
      // the legacy alias only after a distinct, explicit incident time.
      at = time[1] !== 'Timestamp' || (faultTimeLine >= 0 && i > faultTimeLine &&
        sampleTime !== faultTime && dateMs(sampleTime) !== dateMs(faultTime)) ? sampleTime : undefined;
      current = undefined; epoch++; epochEdges.set(epoch, []); binder = false;
    }
    if (/^(?:EVENTNAME|end time:|Catche stack trace end time:|SnapshotEnd|EndSnapshot)/.test(line.trim())) {
      current = undefined; at = undefined; currentPid = pid;
    }
    if (/^[=\s]*SubmitterStacktrace[=:\s]*$/.test(line)) { submitter = true; continue; }
    const binderStart = /^BinderCatcher -- start time:\s*(.+)/.exec(line.trim());
    if (binderStart) {
      // Only merge explicitly equal-time lock and Binder evidence. A missing timestamp never joins dumps.
      if (lastBinderEpoch === epoch || !at || dateMs(at) !== dateMs(binderStart[1])) {
        epoch++; epochEdges.set(epoch, []);
      }
      lastBinderEpoch = epoch;
      binder = true; current = undefined;
    }
    if (/^BinderCatcher -- end time:/.test(line.trim())) binder = false;
    const peer = /(?:catcher stacktrace for |Binder catcher stacktrace, type is \w+, )pid\s*:\s*(\d+)/.exec(line);
    if (peer) { currentPid = Number(peer[1]); binder = false; current = undefined; }
    const ffrtStart = /^FfrtCatcher -- start time:\s*(.+)/.exec(line.trim());
    if (ffrtStart) { ffrt = true; ffrtAt = ffrtStart[1]; taskName = undefined; queueName = undefined; current = undefined; }
    if (/^FfrtCatcher -- end time:/.test(line.trim())) ffrt = false;
    if (ffrt) {
      const task = /tskname\[([^\]]+)\],\s*qname=\[([^\]]+)\]/.exec(line);
      if (task) { taskName = task[1]; queueName = task[2]; }
      const worker = /worker tid (\d+)\s+(?:queue task is running|is running),\s*task id (\d+)/.exec(line);
      if (worker && ffrtTasks.length < 128) {
        ffrtTasks.push({ tid: Number(worker[1]), taskId: Number(worker[2]), name: taskName, queue: queueName,
          at: ffrtAt, line: i + 1, associated: currentPid === pid && Number(worker[1]) === tid });
        taskName = undefined; queueName = undefined;
      }
    }
    const queueStart = /EventHandler dump begin curTime:\s*([\d-]+ [\d:.]+)(?:\s+tid[:=](\d+))?/.exec(line);
    if (queueStart) { queue = { at: queueStart[1], tid: queueStart[2] ? Number(queueStart[2]) : undefined }; current = undefined; }
    const running = /Current Running: start at ([\d-]+ [\d:.]+)/.exec(line);
    if (queue && running && queues.length < 100) {
      const duration = dateMs(queue.at) - dateMs(running[1]);
      queues.push({ ...queue, start: running[1], line: i + 1,
        durationMs: Number.isFinite(duration) && duration >= 0 ? duration : null,
        associated: currentPid === pid && queue.tid === tid });
      taskState = 'running';
    }
    const section = /^(History|Pending) (?:event )?queue information/i.exec(line.trim());
    if (section) taskState = section[1]!.toLowerCase() === 'pending' ? 'pending' : 'history';
    const task = /^\s*(?:No\.|Index)\s*(\d+)\s*[:：]\s*(.+)$/i.exec(line);
    if (queue && task && tasks.length < 200) {
      const body = task[2]!;
      const name = /(?:event name|task name|name)\s*[:=]\s*([^,，;；]+)/i.exec(body)?.[1]?.trim();
      const duration = /(?:duration|cost|execute time)\s*[:=]\s*(\d+(?:\.\d+)?)\s*(ms|us|s)?/i.exec(body);
      const priority = /priority\s*[:=]\s*([^,，;；]+)/i.exec(body)?.[1]?.trim();
      const at = /(?:event time|time|start time)\s*[:=]\s*([\d-]+ [\d:.]+)/i.exec(body)?.[1]?.trim();
      const raw = duration ? Number(duration[1]) * (duration[2]?.toLowerCase() === 's' ? 1000 :
        duration[2]?.toLowerCase() === 'us' ? 0.001 : 1) : NaN;
      tasks.push({ index: Number(task[1]), ...(name ? { name: name.slice(0, 200) } : {}),
        durationMs: Number.isFinite(raw) ? raw : null, ...(priority ? { priority: priority.slice(0, 80) } : {}),
        state: taskState, ...(at ? { at } : {}), line: i + 1,
        associated: currentPid === pid && queue.tid === tid });
    }
    if (/Total event size/.test(line)) { queue = undefined; taskState = 'history'; }
    const thread = /^\s*(?:Tid:\s*(\d+)\s*,\s*Name:|#ThreadInfos\s+Tid:\s*(\d+))/.exec(line);
    if (thread) {
      current = { tid: Number(thread[1] ?? thread[2]), pid: currentPid, at, line: i + 1, frames: [], submitterFrames: [] };
      submitter = false;
      if (samples.length >= 512) { sampleLimitExceeded = true; missing.push('线程采样超过512份'); break; }
      samples.push(current);
    } else if (current && /^\s*(?:#\d+\s+(?:pc|at|0x)|at\s+)/.test(line)) {
      const frames = submitter ? current.submitterFrames : current.frames;
      if (frames.length < 128) frames.push(line.trim().slice(0, 1000));
      else if (!submitter && current.pid === pid && current.tid === tid) {
        sampleLimitExceeded = true;
        missing.push('目标线程栈帧超过128层');
      }
    }
    const lock = /^\s*-\s*waiting to lock <(0x[\da-f]+)> held by thread (\d+)\s*$/i.exec(line);
    if (lock && current?.pid && !submitter) addEdge({ from: `${current.pid}:${current.tid}`,
      to: `${current.pid}:${Number(lock[2])}`, resource: lock[1].toLowerCase(), line: i + 1, kind: 'lock' });
    const transaction = /^\s*(?:sync\s+)?(\d+):(\d+)\s+to\s+(\d+):(\d+)\s+code\s+\S+\s+wait:([\d.]+)\s+s/.exec(line);
    if (binder && transaction && edges.length < 2048) {
      const edge: WaitEdge = { from: `${transaction[1]}:${transaction[2]}`, to: `${transaction[3]}:${transaction[4]}`,
        waitSeconds: Number(transaction[5]), line: i + 1, kind: 'binder' };
      if (Number.isFinite(edge.waitSeconds)) addEdge(edge);
    }
    if (/^\s*(?:MemAvailable|ReclaimAvailBuffer|ThermalLevel|Total:|CPU usage|Ffrt|worker tid|Current Running|Total event size)/i.test(line) &&
      observations.length < 100) observations.push({ line: i + 1, text: line.slice(0, 1000) });
  }
  // Edges from separate dumps must not form a fabricated simultaneous cycle.
  const candidates = samples.filter(s => s.pid === pid && s.tid === tid && s.frames.length);
  const byCatcher = pair?.catchers.map(catcher => {
    const captured = samples.filter(sample => sample.line > catcher.start && sample.line < catcher.end);
    const owned = captured.filter(sample => sample.pid === pid && sample.tid === tid &&
      dateMs(sample.at) === catcher.time);
    return { frames: owned.filter(sample => sample.frames.length),
      conflict: owned.length > 1 || captured.length > 0 && owned.length === 0 };
  });
  const watchdogIdentityConflict = pair === null || !!pair && (tid !== pair.pid || pid !== pair.pid ||
    !!byCatcher?.some(group => group.conflict));
  if (watchdogIdentityConflict) missing.push('3 秒与 6 秒事件的事故身份或采样归属未能核对');
  const identityConflict = incident.conflict || watchdogIdentityConflict;
  if (incident.conflict && !watchdogIdentityConflict) missing.push('日志包含冲突的事故身份，无法比较采样');
  const targets = identityConflict ? [] : byCatcher?.flatMap(group => group.frames) ?? candidates;
  const waitChain = reachable(epochEdges.get(epoch) ?? [], identityConflict ? undefined : target);
  const cycles = waitCycles(waitChain, watchdogIdentityConflict ? undefined : target);
  const incidentTime = dateMs(facts?.at);
  const dated = targets.flatMap(sample => {
    const time = dateMs(sample.at);
    return Number.isFinite(time) ? [{ time, frames: sample.frames }] : [];
  });
  const nearby = dated.filter(sample => isContemporaryFreezeSample(sample.time, incidentTime));
  const timed = uniqueFreezeSamples(nearby);
  const stackComparison = sampleLimitExceeded ? 'unavailable' : timed.comparison;
  const elapsedMs = stackComparison === 'unavailable' ? 0 : timed.samples.at(-1)!.time - timed.samples[0].time;
  const hot = new Map<string, { frame: string; samples: number; lines: number[] }>();
  for (const s of targets) for (const frame of new Set(s.frames.map(freezeFrameKey))) {
    const item = hot.get(frame) ?? { frame, samples: 0, lines: [] };
    item.samples++; item.lines.push(s.line); hot.set(frame, item);
  }
  const sampleHotspots = [...hot.values()].sort((a, b) => b.samples - a.samples).slice(0, 40);
  const resources = resourceEvidence(lines, facts?.at);
  const systemNote = /^\s*NOTE:.*system's low memory and thermal throttling.*$/im.exec(header);
  const systemAssessment = systemNote ? 'reported-pressure' :
    ['memory', 'cpu', 'thermal'].every(kind => resources.some(r => r.kind === kind && r.state === 'normal')) &&
    !resources.some(r => r.state === 'abnormal') ? 'no-pressure-observed' : 'not-excluded';
  const stack = (timed.samples.at(-1) ?? targets.at(-1))?.frames.join('\n') ?? '';
  let code = 'FREEZE-UNDETERMINED', title = '根因证据不足', certainty = 'candidate';
  if (systemNote) { code = 'FREEZE-SYSTEM-PRESSURE'; title = '故障报告提示整机内存与热状态压力'; certainty = 'reported'; }
  else if (cycles.length) { code = 'FREEZE-WAIT-CYCLE'; title = '故障线程下游存在同步等待环'; certainty = 'observed'; }
  else if (/WaitForCompletion|TransactWithDriver/.test(stack) && waitChain.length) {
    code = waitChain.some(e => e.to.endsWith(':0')) ? 'FREEZE-IPC-PEER-UNASSIGNED' : 'FREEZE-IPC-WAIT';
    title = code.endsWith('UNASSIGNED') ? '同步调用等待未分配的对端线程' : '同步调用等待对端返回'; certainty = 'observed';
  } else {
    const patterns: [RegExp, string, string][] = [
      [/ffrt_wait|ffrt_mutex_lock_wait|ffrt_cond_wait|ffrt::.*Wait/, 'FREEZE-FFRT-WAIT', 'FFRT 同步等待'],
      [/pthread_mutex_(?:timed)?lock|mutex_lock|pthread_cond_(?:timed)?wait/, 'FREEZE-LOCK-WAIT', '锁或条件变量等待'],
      [/\b(?:read|write|pread|pwrite|fsync|fdatasync|open|mkdir|rename|recv|send)\b/, 'FREEZE-IO-WAIT', '同步 I/O 调用未返回'],
      [/FullGC|ConcurrentMark|CollectGarbage/, 'FREEZE-GC', '垃圾回收执行热点'],
      [/DumpHeapSnapshot/, 'FREEZE-HEAP-DUMP', '堆快照采集执行热点']
    ];
    const found = patterns.find(([pattern]) => pattern.test(stack));
    if (found) { [, code, title] = found; certainty = stackComparison === 'stable' ? 'observed' : 'candidate'; }
  }
  if (!target) missing.push('故障目标 PID/TID 不完整；不使用其他线程替代');
  if (!targets.length) missing.push('故障目标线程栈缺失');
  if (sampleLimitExceeded) missing.push('采样解析达到上限，无法比较同期栈');
  else if (timed.conflict) missing.push('同一采样时刻的目标线程栈存在冲突，无法比较');
  else if (stackComparison === 'unavailable') missing.push(!Number.isFinite(incidentTime) ?
    '故障时间缺失或无效，无法比较同期采样' : dated.length > nearby.length ?
      '部分目标线程采样超出故障前后 30 秒，窗口内缺少可比较采样' : '缺少不同时间的同线程采样，无法核对持续阻塞');
  if (!observations.length) missing.push('整机资源与队列信息缺失');
  if (systemAssessment === 'not-excluded') missing.push('整机内存/CPU/热状态未全部核对；过期或无采集时间的测量不用于排除系统压力');
  if (/LOCK|FFRT/.test(code) && !waitChain.some(e => e.kind === 'lock'))
    missing.push('缺少锁所有者或任务依赖记录；同库线程栈不能证明持锁关系');
  if (certainty === 'candidate') missing.push('只有参考线索，尚未确认阻塞机制');
  return { status: missing.length ? 'incomplete' as const : 'completed' as const, missing: [...new Set(missing)], summary: title,
    event, target, diagnosis: { code, title, certainty }, stackComparison, elapsedMs, watchdogIdentityConflict, sampleLimitExceeded,
    waitChain, cycles, lockOwners: waitChain.filter(e => e.kind === 'lock'), samples: targets, observations,
    sampleHotspots, ffrtTasks, queues, tasks, resources, systemAssessment,
    notes: ['等待环仅来自同次转储的显式依赖；持锁注释是报告事实，业务责任仍须源码/对端栈核对。',
      '对端 TID=0 仅表示未分配线程；不据此证明线程池永久耗尽。', '采样频率与整机资源缺失时，不从栈差异推断 CPU 繁忙或系统根因。'] };
}
