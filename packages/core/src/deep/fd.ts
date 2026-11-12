import { redact } from '../crash.js';

interface Distribution { name: string; count: number; line: number }
interface Hotspot { allocations: number; frames: string[]; line: number; pid?: number; at?: string;
  locations: { module: string; offset: string; buildId?: string; symbol?: string }[] }
interface FdResource {
  type: string; holderPid?: number; applicantPid?: number; fd?: number; key?: string; bytes?: number;
  fields: Record<string, string>; line: number; relation: 'holder' | 'applicant' | 'both' | 'unrelated';
}
const numeric = (s?: string) => s !== undefined && /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : undefined;
const fdType = (name: string) => /ashmem/i.test(name) ? 'ashmem' : /dmabuf|dma_heap|ion/i.test(name) ? 'dmabuf' :
  /socket/i.test(name) ? 'socket' : /pipe/i.test(name) ? 'pipe' : /eventpoll/i.test(name) ? 'eventpoll' :
    /eventfd/i.test(name) ? 'eventfd' : /sync_file|fence/i.test(name) ? 'sync_file' : name.startsWith('/') ? 'file' : 'unknown';
function snapshot(text: string) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error('FD_LIMIT');
  const lines = redact(text).split(/\r?\n/);
  const boundary = lines.findIndex(l => /Leaked fd Top|LOGGER_MEMCHECK_FD_STACK_INFO|FdTrack Stack/.test(l));
  const header = lines.slice(0, boundary < 0 ? 100 : Math.min(boundary, 100)).join('\n');
  const field = (label: string) => new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'mi').exec(header)?.[1]?.trim();
  const pid = numeric(field('pid')), total = numeric(field('leaked fd nums')), time = field('time'), process = field('process');
  const types: Distribution[] = [], directories: Distribution[] = [], hotspots: Hotspot[] = [];
  const details: { section: string; line: number; text: string; associated: boolean }[] = [];
  const resources: FdResource[] = [], gaps: string[] = [];
  let section = '', stackPid: number | undefined, stackTime: string | undefined, tracking = false, columns: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^Leaked fd Top/i.test(line)) { section = 'types'; continue; }
    if (/^Dir Type Top/i.test(line)) { section = 'directories'; continue; }
    if (/^Process (?:ashmem|socket|pipe|fence|dma_heap)/i.test(line)) {
      section = line; columns = []; tracking = false; continue;
    }
    if (/LOGGER_MEMCHECK_FD_STACK_INFO/.test(line)) {
      tracking = true; stackPid = undefined; stackTime = undefined; section = ''; continue;
    }
    if (/FdTrack Stack/.test(line)) { tracking = true; section = ''; continue; }
    if (tracking && /^pid:\s*\d+$/i.test(line)) stackPid = numeric(line.split(':')[1].trim());
    if (tracking && /^get stack time:/i.test(line)) stackTime = line.replace(/^get stack time:\s*/i, '');
    const stack = /^num\s+(\d+)\s+bt\s+(.+)$/.exec(line);
    if (tracking && stack) {
      const frames = [...stack[2].matchAll(/\[([^\]]+)\]/g)].map(m => m[1]).reverse();
      const allocations = numeric(stack[1]);
      if (allocations !== undefined && hotspots.length < 200 && frames.length)
        hotspots.push({ allocations, frames: frames.slice(0, 128), line: i + 1, pid: stackPid, at: stackTime,
          locations: frames.slice(0, 128).flatMap(frame => {
            const match = /^(.+?)\+(0x[\da-f]+)(?:\s+\(BuildID:\s*([\da-f]+)\))?$/i.exec(frame);
            return match ? [{ module: match[1], offset: match[2].toLowerCase(), buildId: match[3]?.toLowerCase() }] : [];
          }) });
      if (hotspots.length >= 200 || frames.length > 128) gaps.push('申请栈达到200组/128帧上限');
      continue;
    }
    const distribution = /^(\d+)\s+(.+)$/.exec(line);
    if ((section === 'types' || section === 'directories') && distribution) {
      const count = numeric(distribution[1]);
      const entries = section === 'types' ? types : directories;
      if (count !== undefined && entries.length < 200) entries.push({ count, name: distribution[2], line: i + 1 });
      else gaps.push('存量分布超出200项上限');
    } else if (section.startsWith('Process') && line && !/^[-=*]+$/.test(line)) {
      const normalized = line.replace(/\bProcess\s+(name|ID)\b/gi, 'Process_$1');
      if (/Process_?ID/i.test(normalized) && /\bFd\b/i.test(normalized) && !/[:=]/.test(normalized)) {
        columns = normalized.split(/\s+/).map(c => c.replace(/_/g, '').toLowerCase());
        if (new Set(columns).size !== columns.length || columns.length > 32) columns = [];
        continue;
      }
      if (details.length >= 200) { gaps.push('专项明细超出200项上限'); continue; }
      const values = line.split(/\s+/), fields: Record<string, string> = {};
      if (columns.length && values.length === columns.length) columns.forEach((c, index) => { fields[c] = values[index].slice(0, 256); });
      else gaps.push(`${section} 表头或字段无法解析`);
      const holderPid = numeric(fields.processid), applicantPid = numeric(fields.applicantpid ?? fields['buf->pid']);
      const holder = pid !== undefined && holderPid === pid, applicant = pid !== undefined && applicantPid === pid;
      details.push({ section, line: i + 1, text: line.slice(0, 1000), associated: holder || applicant });
      if (Object.keys(fields).length) resources.push({ type: fdType(section), holderPid, applicantPid,
        fd: numeric(fields.fd), key: fields.magic ?? fields.cnodeidx ?? fields.inode,
        bytes: numeric(fields.size), fields, line: i + 1,
        relation: holder && applicant ? 'both' : holder ? 'holder' : applicant ? 'applicant' : 'unrelated' });
    } else if (line && !distribution) section = '';
  }
  return { pid, process, time, total, types, directories, hotspots, details, resources, gaps };
}
export function analyzeFd(text: string, baseline?: string) {
  const current = snapshot(text), missing: string[] = [...current.gaps];
  if (current.total === undefined) missing.push('句柄总数缺失');
  if (!current.pid || !current.process) missing.push('故障进程身份不完整');
  if (!current.types.length) missing.push('句柄存量类型分布缺失');
  if (!current.time) missing.push('快照采集时间缺失');
  const counts = new Map<string, number>();
  for (const entry of current.types) counts.set(fdType(entry.name), (counts.get(fdType(entry.name)) ?? 0) + entry.count);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (current.types.reduce((total, t) => total + t.count, 0) > (current.total ?? Infinity)) missing.push('Top分布合计超过快照总数，需核对日志区段');
  for (const [type, count] of counts) if (count > 1000 && ['ashmem', 'socket', 'pipe', 'sync_file', 'dmabuf'].includes(type) &&
    !current.resources.some(r => r.type === type && r.relation !== 'unrelated')) missing.push(`${type} 超过1000，但缺少可关联的专项明细`);
  let growth: { totalDelta: number; elapsedSeconds: number; perSecond: number; byType: { type: string; delta: number | null }[] } | undefined;
  if (baseline !== undefined) {
    const previous = snapshot(baseline);
    if (!current.pid || !current.process || previous.pid !== current.pid || previous.process !== current.process ||
      previous.total === undefined || current.total === undefined) throw Error('FD_IDENTITY: 快照不属于同一可核对进程');
    const elapsed = (Date.parse(current.time ?? '') - Date.parse(previous.time ?? '')) / 1000;
    if (!Number.isFinite(elapsed) || elapsed <= 0) throw Error('FD_TIME: 基线必须早于当前快照');
    const before = new Map<string, number>();
    for (const entry of previous.types) before.set(fdType(entry.name), (before.get(fdType(entry.name)) ?? 0) + entry.count);
    growth = { totalDelta: current.total - previous.total, elapsedSeconds: elapsed,
      perSecond: (current.total - previous.total) / elapsed,
      byType: [...new Set([...counts.keys(), ...before.keys()])].map(type => ({ type,
        delta: counts.has(type) && before.has(type) ? counts.get(type)! - before.get(type)! : null })) };
    if (growth.byType.some(t => t.delta === null)) missing.push('Top列表未出现的类型数量未知，不按0计算变化');
  }
  const hotspots = current.hotspots.filter(s => !!current.pid && s.pid === current.pid).sort((a, b) => b.allocations - a.allocations);
  if (!hotspots.length) missing.push('缺少同进程 FdTrack 申请栈；还不能定位申请代码');
  if (hotspots.some(h => h.locations.length)) missing.push('申请栈含未还原的模块偏移；需核对符号BuildID后使用Native符号还原');
  const groups = new Map<string, { type: string; key: string; holderFdCount: number; applicantRecords: number;
    uniqueBytes: number | null; lines: number[] }>();
  for (const resource of current.resources) {
    if (resource.relation === 'unrelated' || !resource.key) continue;
    const key = `${resource.type}:${resource.key}`, group = groups.get(key) ?? { type: resource.type, key: resource.key,
      holderFdCount: 0, applicantRecords: 0, uniqueBytes: resource.bytes ?? null, lines: [] };
    if (resource.relation === 'holder' || resource.relation === 'both') group.holderFdCount++;
    if (resource.relation === 'applicant' || resource.relation === 'both') group.applicantRecords++;
    if (resource.bytes !== group.uniqueBytes) group.uniqueBytes = null;
    group.lines.push(resource.line); groups.set(key, group);
  }
  const threshold = current.total !== undefined && current.total > 20000 ? '应用进程内句柄总数超过 20000' : undefined;
  return { status: missing.length ? 'incomplete' as const : 'completed' as const, missing: [...new Set(missing)], ...current,
    hotspots, growth, resourceGroups: [...groups.values()], threshold,
    diagnosis: { type: top?.[0] ?? 'unknown', leakProven: false, level1: '句柄占用',
      level2: threshold ?? (growth && growth.totalDelta > 0 ? '同进程存量增长' : '单次存量分布'),
      level3: top?.[0] ?? 'unknown' },
    summary: `主要句柄类型：${top?.[0] ?? '未知'}${growth ? `，净变化 ${growth.totalDelta}` : ''}`,
    notes: ['FdTrack num 为采样窗口内申请次数，包含已关闭 FD；不能直接作为泄漏数量。', '同 PID/进程名不能排除进程重启复用；增长与申请热点仍需释放路径复核。', '专项明细可能包含整机进程，未明确关联的记录仅作上下文。', '20000/25000 为 hmos-fdleak-analysis 的审查阈值；单次超限不单独证明泄漏，仍需增长、释放路径和申请栈证据。'] };
}
