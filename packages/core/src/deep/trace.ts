import { redact } from '../crash.js';

type Phase = 'layout' | 'render' | 'state' | 'input' | 'gc' | 'other';
interface Slice {
  name: string; pid: number; tid: number; line: number; endLine?: number;
  startMs: number; durationMs?: number; selfMs?: number; childMs: number; phase: Phase;
  frame?: Slice; periodMs?: number; phases?: Record<Phase, number>;
  asynchronous?: boolean; invalid?: boolean;
}
interface Frame {
  name: string; pid: number; tid: number; line: number; endLine: number;
  startMs: number; durationMs: number; budgetMs: number | null; overBudget: boolean | null; phases: Record<Phase, number>;
}
const phaseOf = (name: string, parent?: Slice): Phase => /Layout|Measure/.test(name) ? 'layout' :
  /Render|Draw|Paint/.test(name) ? 'render' : /DirtyNode|State|Build/.test(name) ? 'state' :
    /Touch|Input|Pointer|Gesture/.test(name) ? 'input' : /\bGC\b|CollectGarbage|MarkGC/.test(name) ? 'gc' : parent?.phase ?? 'other';
const frameName = (name: string) => /^H:ReceiveVsync name:WM_/.test(name) || /^H:UIVsyncTask\[.*\[instanceID:/.test(name);
/** Native hitrace text B/E, S/F and C markers. All durations use ftrace's single clock. */
export function analyzeTrace(text: string, options: { pid?: number; frameBudgetMs?: number } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 64 * 1024 * 1024) throw Error('TRACE_LIMIT');
  if (options.pid !== undefined && (!Number.isSafeInteger(options.pid) || options.pid < 1) ||
    options.frameBudgetMs !== undefined && (!Number.isFinite(options.frameBudgetMs) || options.frameBudgetMs < 1 || options.frameBudgetMs > 1000))
    throw Error('TRACE_OPTIONS');
  const stacks = new Map<number, Slice[]>(), async = new Map<string, Slice>();
  const slices: Slice[] = [], frames: Frame[] = [], counters: { pid: number; name: string; value: number; atMs: number; line: number }[] = [];
  const issues: { pid?: number; text: string }[] = [], processes = new Set<number>();
  let lineNumber = 0, parsed = 0, malformed = 0;
  const close = (slice: Slice, at: number, endLine: number, parent?: Slice) => {
    const durationMs = at - slice.startMs;
    if (durationMs < 0 || slice.invalid || slice.childMs > durationMs + 0.00001) {
      issues.push({ pid: slice.pid, text: '切片时间倒退或子切片超出父切片' });
      if (parent) parent.invalid = true;
      return;
    }
    slice.durationMs = durationMs; slice.endLine = endLine; slice.selfMs = Math.max(0, durationMs - slice.childMs);
    if (parent) parent.childMs += durationMs;
    if (slice.frame?.phases) slice.frame.phases[slice.phase] += slice.selfMs;
    if (slice.frame === slice) {
      const budgetMs = options.frameBudgetMs ?? slice.periodMs ?? null;
      frames.push({ name: slice.name, pid: slice.pid, tid: slice.tid, line: slice.line, endLine,
        startMs: slice.startMs, durationMs, budgetMs, overBudget: budgetMs === null ? null : durationMs > budgetMs, phases: slice.phases! });
    }
  };
  for (const line of text.split(/\r?\n/)) {
    lineNumber++;
    if (/LOST\s+\d+\s+EVENTS|events lost/i.test(line)) issues.push({ text: 'Trace 含丢失事件标记' });
    if (!/tracing_mark_write:|trace_marker:|print:/.test(line)) continue;
    const match = /-(\d+)\s+(?:\([^)]*\)\s+)?\[\d+\]\s+(?:[dX.][^\s]*\s+)?(\d+(?:\.\d+)?):\s+(?:tracing_mark_write|trace_marker|print):\s*(.*)$/.exec(line);
    if (!match) { malformed++; continue; }
    if (++parsed > 600000) throw Error('TRACE_EVENT_LIMIT');
    const tid = Number(match[1]), at = Number(match[2]) * 1000;
    const fields = match[3].replace(/\|[IM]\d+\s*$/, '').split('|'), type = fields[0];
    const stack = stacks.get(tid) ?? [], parent = stack.at(-1);
    const pid = /^\d+$/.test(fields[1] ?? '') ? Number(fields[1]) : parent?.pid;
    if (!pid) { malformed++; continue; }
    processes.add(pid);
    if (type === 'E') {
      const current = stack.pop();
      if (!current || current.pid !== pid) issues.push({ pid, text: '切片结束缺少配对起点' });
      else close(current, at, lineNumber, stack.at(-1));
      continue;
    }
    const name = redact(fields[2] ?? '').slice(0, 500);
    if (type === 'C') {
      const value = Number(fields[3]);
      if (Number.isFinite(value) && counters.length < 20000) counters.push({ pid, name, value, atMs: at, line: lineNumber });
      continue;
    }
    if (type === 'F') {
      const key = `${pid}:${name}:${fields[3]}`, slice = async.get(key);
      if (slice) { close(slice, at, lineNumber); async.delete(key); }
      else issues.push({ pid, text: '异步切片结束缺少起点' });
      continue;
    }
    if (type !== 'B' && type !== 'S') continue;
    if (slices.length >= 300000 || stack.length >= 256) throw Error('TRACE_SLICE_LIMIT');
    const slice: Slice = { name, pid, tid, line: lineNumber, startMs: at, phase: phaseOf(name, parent), childMs: 0 };
    slices.push(slice);
    if (type === 'S') {
      slice.asynchronous = true;
      const key = `${pid}:${name}:${fields[3]}`;
      if (async.has(key)) issues.push({ pid, text: '异步切片起点重复' });
      async.set(key, slice); continue;
    }
    slice.frame = parent?.frame;
    if (!slice.frame && frameName(name)) {
      slice.frame = slice; slice.phases = { layout: 0, render: 0, state: 0, input: 0, gc: 0, other: 0 };
    }
    const period = /VSyncReceiver:period:(\d+)/.exec(name);
    if (period && slice.frame && Number(period[1]) > 0) slice.frame.periodMs = Number(period[1]) / 1000000;
    stack.push(slice); stacks.set(tid, stack);
  }
  for (const stack of stacks.values()) for (const slice of stack) issues.push({ pid: slice.pid, text: '采集结束时有未闭合切片' });
  for (const slice of async.values()) issues.push({ pid: slice.pid, text: '采集结束时有未闭合异步切片' });
  const framePids = [...new Set(frames.map(f => f.pid))];
  const pid = options.pid ?? (framePids.length === 1 ? framePids[0] : undefined);
  const selected = frames.filter(f => f.pid === pid).sort((a, b) => a.startMs - b.startMs);
  const missing = [...new Set(issues.filter(i => i.pid === undefined || i.pid === pid).map(i => i.text))];
  if (!parsed) missing.push('没有可识别的 hitrace 文本事件');
  if (malformed) missing.push(`${malformed} 条 Trace 事件格式无法解析`);
  if (pid === undefined) missing.push('需要选择应用 PID，不能合并不同进程的帧');
  if (!selected.length) missing.push('没有完整应用帧，无法评价帧预算');
  const durations = selected.map(f => f.durationMs).sort((a, b) => a - b);
  const budgets = new Map<number, { budgetMs: number; frames: number; overBudgetFrames: number }>();
  let framesWithoutBudget = 0, knownOverBudget = 0;
  for (const frame of selected) {
    if (frame.budgetMs === null) { framesWithoutBudget++; continue; }
    let group = budgets.get(frame.budgetMs);
    if (!group) {
      group = { budgetMs: frame.budgetMs, frames: 0, overBudgetFrames: 0 };
      budgets.set(frame.budgetMs, group);
    }
    group.frames++;
    if (frame.overBudget) { group.overBudgetFrames++; knownOverBudget++; }
  }
  if (framesWithoutBudget) missing.push('部分帧缺少刷新周期；请显式提供帧预算');
  const hasFrameBudget = selected.length > 0 && framesWithoutBudget === 0;
  const periodMs = hasFrameBudget && budgets.size === 1 ? budgets.keys().next().value ?? null : null;
  const overBudgetFrames = hasFrameBudget ? knownOverBudget : null;
  const budgetDistribution = [...budgets.values()].sort((a, b) => b.frames - a.frames || a.budgetMs - b.budgetMs)
    .slice(0, 64).sort((a, b) => a.budgetMs - b.budgetMs);
  const omittedBudgetGroups = budgets.size - budgetDistribution.length;
  const hotspots = new Map<string, { name: string; count: number; totalSelfMs: number; maxMs: number; line: number }>();
  for (const s of slices) if (s.pid === pid && s.durationMs !== undefined && !s.asynchronous) {
    const key = s.name.replace(/:\d{8,}|\[\d{8,}\]/g, ':…'), h = hotspots.get(key) ??
      { name: key, count: 0, totalSelfMs: 0, maxMs: 0, line: s.line };
    h.count++; h.totalSelfMs += s.selfMs ?? 0; h.maxMs = Math.max(h.maxMs, s.durationMs); hotspots.set(key, h);
  }
  return { status: missing.length ? 'incomplete' as const : 'completed' as const, missing,
    summary: `解析 ${selected.length} 个应用帧，${overBudgetFrames === null ?
      '无法评价帧预算' : `${overBudgetFrames} 个超过帧预算`}`, pid, processes: [...processes],
    metrics: { frameCount: selected.length, overBudgetFrames,
      overBudgetRate: overBudgetFrames === null ? null : overBudgetFrames / selected.length,
      periodMs, budgetDistribution, framesWithoutBudget, omittedBudgetGroups,
      budgetSource: options.frameBudgetMs === undefined ? 'trace' as const : 'manual' as const,
      p95Ms: durations.length ? durations[Math.ceil(durations.length * 0.95) - 1] : null,
      maxMs: durations.at(-1) ?? null, parsedEvents: parsed },
    frames: selected.slice(0, 2000), totalFrames: selected.length,
    hotspots: [...hotspots.values()].sort((a, b) => b.totalSelfMs - a.totalSelfMs).slice(0, 40),
    counters: counters.filter(c => c.pid === pid).slice(0, 100),
    asyncOperations: slices.filter(s => s.pid === pid && s.asynchronous && s.durationMs !== undefined).slice(0, 100)
      .map(s => ({ name: s.name, tid: s.tid, line: s.line, endLine: s.endLine, startMs: s.startMs, durationMs: s.durationMs })),
    notes: ['应用帧耗时不是屏幕呈现丢帧率；RenderService 的全局计数不会归入应用。',
      '阶段时间使用互斥 self time，嵌套切片不重复相加；未闭合切片不计为完整帧。',
      '异步操作单列墙钟耗时，不能与线程互斥耗时相加或解释为CPU消耗。',
      '最多展示2000帧、40个热点、100个计数点；统计指标使用全部完整帧。'] };
}
