import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash, type QualityRun } from '@quallens/contracts';
import { redact } from '../crash.js';
import { AnalysisInputs } from './input.js';
import { analyzeSourceMap } from './sourcemap.js';
import { analyzeFreeze } from './freeze.js';
import { analyzeFd } from './fd.js';
import { analyzeHeap } from './heap.js';
import { analyzeTrace } from './trace.js';
import { analyzeNativeMem } from './native-mem.js';
import { compareCaptures, type CaptureComparison } from './comparison.js';
export { analyzeSourceMap, analyzeFreeze, analyzeFd, analyzeHeap, analyzeTrace, analyzeNativeMem };
export const deepOperations = ['sourcemap', 'freeze', 'fd', 'heap', 'trace', 'native-mem', 'memory-compare'] as const;
export type DeepOperation = typeof deepOperations[number];
export interface DeepInput {
  projectRoot: string; operation: DeepOperation; input: string; baseline?: string; map?: string;
  identity?: string; nameCache?: string; nodeIds?: number[]; pid?: number; frameBudgetMs?: number; signal?: AbortSignal;
}
export interface AnalysisSection { title: string; columns: string[]; rows: (string | number | boolean | null)[][] }
export interface DeepData {
  kind: DeepOperation; title: string; summary: string; sections: AnalysisSection[];
  details: unknown; inputs: AnalysisInputs['identities']; notes: string[]; markdown: string; comparison?: CaptureComparison;
}
const titles: Record<DeepOperation, string> = {
  sourcemap: '崩溃堆栈还原', freeze: '卡死等待链分析', fd: '文件句柄分析', heap: '内存强引用分析', trace: '帧耗时分析',
  'native-mem': 'Native 内存分布分析', 'memory-compare': '内存版本对比'
};
const safeCell = (v: unknown) => redact(String(v ?? '—')).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;');
export async function deep(input: DeepInput): Promise<QualityRun & { data: DeepData }> {
  if (!deepOperations.includes(input.operation)) throw Error('DEEP_OPERATION');
  const startedAt = new Date().toISOString(), files = new AnalysisInputs(input.projectRoot, input.signal);
  const memoryInput = input.operation === 'native-mem' || input.operation === 'memory-compare';
  const text = await files.text(input.input, (memoryInput || input.operation === 'heap' ? 128 : input.operation === 'trace' ? 64 : 8) * 1024 * 1024);
  const baseline = input.baseline ? await files.text(input.baseline,
    (memoryInput || input.operation === 'heap' ? 128 : 64) * 1024 * 1024) : undefined;
  if (input.operation === 'memory-compare' && baseline === undefined) throw Error('MEMORY_BASELINE_REQUIRED: 请提供旧版本 smaps 作为 --baseline');
  const comparison = baseline !== undefined && ['fd', 'heap', 'trace'].includes(input.operation) ?
    compareCaptures(input.operation as 'fd' | 'heap' | 'trace', text, baseline,
      input.identity ? await files.text(input.identity, 65536) : undefined) : undefined;
  const sections: AnalysisSection[] = [];
  let result: ReturnType<typeof analyzeSourceMap | typeof analyzeFreeze | typeof analyzeFd | typeof analyzeHeap |
    typeof analyzeTrace | typeof analyzeNativeMem>;
  switch (input.operation) {
    case 'sourcemap': {
      if (!input.map) throw Error('SOURCEMAP_REQUIRED: 请选择符号映射文件');
      const r = analyzeSourceMap(text, await files.text(input.map, 64 * 1024 * 1024), {
        identity: input.identity ? JSON.parse(await files.text(input.identity, 65536)) : undefined,
        nameCache: input.nameCache ? await files.text(input.nameCache) : undefined
      });
      sections.push({ title: '源码位置', columns: ['原始位置', '还原位置', '方法', '构建核对'], rows: r.frames.map(f =>
        [`${f.generated.file}:${f.generated.line}:${f.generated.column}`, f.original ? `${f.original.file}:${f.original.line}:${f.original.column}` : f.reason ?? '未还原',
          f.original?.name ?? '', f.verified ? '清单一致' : '未核对']) });
      result = r; break;
    }
    case 'freeze': {
      const r = analyzeFreeze(text);
      sections.push({ title: '等待依赖', columns: ['等待方', '被等待方', '等待秒数', '日志行'], rows: r.waitChain.map(e =>
        [e.from, e.to, e.waitSeconds ?? null, e.line]) },
      { title: '故障线程采样', columns: ['时间', '日志行', '执行栈', '提交来源'], rows: r.samples.map(s =>
        [s.at ?? '', s.line, s.frames.join(' → '), s.submitterFrames.join(' → ')]) },
      { title: '系统资源', columns: ['类别', '数值', '单位', '采集时间', '核对结果', '日志行'], rows: r.resources.map(v =>
        [v.kind, v.value, v.unit, v.at ?? '未记录', ({ normal: '未见压力', abnormal: '压力线索', stale: '时间过远', untimed: '时间未核对' })[v.state], v.line]) },
      { title: 'FFRT任务', columns: ['线程', '任务', '队列', '与故障线程关联', '日志行'], rows: r.ffrtTasks.map(t =>
        [t.tid, t.name ?? t.taskId, t.queue ?? '未记录', t.associated ? '同线程' : '未证明', t.line]) },
      { title: '任务队列', columns: ['线程', '执行毫秒', '与故障线程关联', '日志行'], rows: r.queues.map(q =>
        [q.tid ?? null, q.durationMs, q.associated ? '同线程' : '未证明', q.line]) },
      { title: 'EventHandler 任务', columns: ['序号', '任务', '状态', '耗时毫秒', '优先级', '与故障线程关联', '日志行'],
        rows: r.tasks.map(t => [t.index ?? null, t.name ?? '未记录', t.state, t.durationMs, t.priority ?? '未记录',
          t.associated ? '同线程' : '未证明', t.line]) },
      { title: '采样热点', columns: ['栈帧', '出现采样数'], rows: r.sampleHotspots.map(h => [h.frame, h.samples]) });
      result = r; break;
    }
    case 'fd': {
      const r = analyzeFd(text, baseline);
      sections.push({ title: '句柄存量', columns: ['资源', '数量', '日志行'], rows: r.types.map(t => [t.name, t.count, t.line]) },
        { title: '申请热点', columns: ['申请次数', '调用链', '日志行'], rows: r.hotspots.map(h => [h.allocations, h.frames.join(' → '), h.line]) });
      if (r.growth) sections.push({ title: '存量变化', columns: ['资源类型', '净变化'], rows: r.growth.byType.map(t => [t.type, t.delta]) });
      sections.push({ title: '资源持有与申请', columns: ['类型', '资源', '持有FD数', '申请记录数', '唯一资源字节', '日志行'],
        rows: r.resourceGroups.map(g => [g.type, g.key, g.holderFdCount, g.applicantRecords, g.uniqueBytes, g.lines.join(',')]) },
      { title: '文件目录', columns: ['目录', '句柄数', '日志行'], rows: r.directories.map(d => [d.name, d.count, d.line]) },
      { title: '待还原申请位置', columns: ['模块', '偏移', 'BuildID', '日志行'], rows: r.hotspots.flatMap(h =>
        h.locations.map(l => [l.module, l.offset, l.buildId ?? '未记录', h.line])) });
      result = r; break;
    }
    case 'heap': {
      const r = analyzeHeap(text, { baseline, nodeIds: input.nodeIds });
      sections.push({ title: '对象占用', columns: ['对象类型', '数量', '自身字节', 'Native字节', '字节变化'], rows: r.classes.map(c =>
        [c.name, c.count, c.selfBytes, r.metrics.nativeSizeAvailable ? c.nativeBytes : null, c.deltaBytes ?? null]) },
      { title: '最短强引用链', columns: ['目标对象', '状态', '持有路径', '引用来源'], rows: r.paths.map(p =>
        [p.id, p.status === 'found' ? '已找到' : p.status === 'unreachable' ? '无根强引用' : '未找到完整路径',
          p.nodes.map((n, i) => i ? `${p.edges[i - 1]} → ${n.name}` : n.name).join(' → '), p.rootKind ?? 'unknown']) });
      result = r; break;
    }
    case 'trace': {
      const r = analyzeTrace(text, { pid: input.pid, frameBudgetMs: input.frameBudgetMs });
      const budgetRows: AnalysisSection['rows'] = r.metrics.budgetDistribution.map(b => [b.budgetMs, b.frames, b.overBudgetFrames]);
      if (r.metrics.framesWithoutBudget) budgetRows.push(['未知', r.metrics.framesWithoutBudget, null]);
      if (r.metrics.omittedBudgetGroups) budgetRows.push([`另有 ${r.metrics.omittedBudgetGroups} 组`, null, null]);
      sections.push({ title: '帧统计', columns: ['完整帧', '超预算帧', 'P95 毫秒', '最长毫秒'],
        rows: [[r.metrics.frameCount, r.metrics.overBudgetFrames, r.metrics.p95Ms, r.metrics.maxMs]] },
      { title: r.metrics.budgetSource === 'manual' ? '手动指定帧预算分布' : '采集到的帧预算分布',
        columns: ['预算毫秒', '帧数', '超预算帧'], rows: budgetRows },
      { title: '耗时热点', columns: ['操作', '次数', '自身耗时毫秒', '最长毫秒', '日志行'], rows: r.hotspots.map(h =>
        [h.name, h.count, h.totalSelfMs, h.maxMs, h.line]) },
      { title: '异步操作', columns: ['操作', '墙钟耗时毫秒', '日志行'], rows: r.asyncOperations.map(a => [a.name, a.durationMs ?? null, a.line]) });
      if (baseline !== undefined) {
        const before = analyzeTrace(baseline, { pid: input.pid, frameBudgetMs: input.frameBudgetMs });
        if (comparison?.status === 'matched' && comparison.declaredRefreshRateHz !== undefined) {
          const declared = comparison.declaredRefreshRateHz;
          const measurements = [before.metrics, r.metrics];
          if (measurements.some(m => m.budgetSource === 'manual' || !m.budgetDistribution.length ||
            m.framesWithoutBudget || m.omittedBudgetGroups)) {
            comparison.status = 'unverified';
            comparison.reasons.push('缺少可核对的采集帧预算；手动预算不能证明刷新率');
          } else if (measurements.some(m => m.budgetDistribution.some(b =>
            Math.abs(1000 / b.budgetMs - declared) > Math.max(0.5, declared * 0.005)))) {
            // Approximate nominal rates such as 59.94 Hz are compatible with a 60 Hz declaration.
            comparison.status = 'mismatch';
            comparison.reasons.push('采集到的实际帧周期与清单的单一刷新率不一致');
          }
        }
        sections.push({ title: '前后对比', columns: ['指标', '基线', '当前'], rows: [
          ['完整帧', before.metrics.frameCount, r.metrics.frameCount],
          ['P95 毫秒', before.metrics.p95Ms, r.metrics.p95Ms],
          ['超预算比例', before.metrics.overBudgetRate, r.metrics.overBudgetRate]
        ] });
        r.notes.push('对比为两个输入的描述统计；同设备、刷新率、构建及场景条件需另行核对。');
        if (before.status !== 'completed') { r.status = 'incomplete'; r.missing.push(...before.missing.map(m => `基线：${m}`)); }
      }
      result = r; break;
    }
    case 'native-mem':
    case 'memory-compare': {
      const r = analyzeNativeMem(text, baseline);
      const kib = (value: number) => Math.round(value / 1024);
      sections.push({ title: '内存类别', columns: ['类别', `${r.metric} KiB`, '映射数'],
        rows: r.categories.map(item => [item.category, kib(item.valueBytes), item.mappings]) },
      { title: '映射占用', columns: ['映射', '类别', `${r.metric} KiB`, 'Rss KiB', '区域数'],
        rows: r.entries.slice(0, 40).map(item => [item.name, item.category, kib(item.pssBytes), kib(item.rssBytes), item.regions]) });
      if (r.comparison) sections.push(
        { title: '总量对比', columns: [`基线 ${r.metric} KiB`, `当前 ${r.metric} KiB`, '差值 KiB'],
          rows: [[kib(r.comparison.baselineTotalBytes), kib(r.totalPssBytes), kib(r.comparison.deltaBytes)]] },
        { title: '增长映射', columns: ['映射', '类别', '增长 KiB'],
          rows: r.comparison.growth.map(item => [item.name, item.category, kib(item.deltaBytes)]) });
      result = r; break;
    }
  }
  if (comparison) {
    if (comparison.status !== 'matched') { result.status = 'incomplete'; result.missing.push(...comparison.reasons); }
    result.notes.push('采集条件核对仅验证调用方清单与输入hash，不能证明实物设备身份或因果关系。');
    sections.push({ title: '采集条件', columns: ['清单核对', '范围'], rows: [[
      comparison.status === 'matched' ? '清单一致' : comparison.status === 'mismatch' ? '条件不一致' : '未核对',
      comparison.conditions.join(', ') || '未提供清单']] });
  }
  input.signal?.throwIfAborted();
  await files.verify();
  const inputHash = stableHash({ operation: input.operation, inputs: files.identities, nodeIds: input.nodeIds, pid: input.pid, frameBudgetMs: input.frameBudgetMs });
  const title = titles[input.operation], markdown = `# ${title}\n\n${result.summary}\n\n` + sections.map(s =>
    `## ${s.title}\n\n| ${s.columns.map(safeCell).join(' | ')} |\n| ${s.columns.map(() => '---').join(' | ')} |\n` +
    s.rows.map(row => `| ${row.map(safeCell).join(' | ')} |`).join('\n')).join('\n\n') +
    '\n\n## 证据边界\n\n' + [...result.missing, ...result.notes].map(n => `- ${safeCell(n)}`).join('\n');
  const data: DeepData = { kind: input.operation, title, summary: result.summary, sections, details: result,
    inputs: files.identities, notes: result.notes, markdown, comparison };
  return { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'deep', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(input.projectRoot), scope: files.identities.map(f => f.path), inputHash,
    environment: { coreVersion: CORE_VERSION, analyzerVersion: 'deep/1', origin: 'explicit-local-input' },
    status: result.status, startedAt, finishedAt: new Date().toISOString(), findings: [], errors: [], missing: result.missing,
    evidence: files.identities.map((f, i) => ({ id: `deep-input-${i}`, source: f.path, sourceVersion: 'imported',
      inputHash, contentHash: f.contentHash, createdAt: startedAt, environment: { bytes: f.bytes, origin: 'caller-supplied' },
      result: i ? '本次分析的对照或符号输入' : result.summary, missing: [] })), data };
}
