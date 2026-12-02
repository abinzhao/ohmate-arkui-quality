import { redact } from '../crash.js';

export type NativeMemCategory = 'ArkTS Heap' | 'Native Heap' | 'DMA' | 'GPU' | 'SO' | 'HAP' | 'Other';
export type NativeMemFormat = 'smaps' | 'hidumper-smaps' | 'simplified-smaps' | 'nmd' | 'sample' | 'unknown';
export type NativeMemMetric = 'Pss' | 'Rss' | 'Allocated';
export interface NativeMemEntry {
  name: string; category: NativeMemCategory; regions: number;
  sizeBytes: number; rssBytes: number; pssBytes: number;
}
export interface NativeMemCategorySummary { category: NativeMemCategory; valueBytes: number; mappings: number }
export interface NativeMemComparison {
  baselineTotalBytes: number; deltaBytes: number;
  growth: { name: string; category: NativeMemCategory; deltaBytes: number }[];
}
export interface NativeMemAnalysis {
  status: 'completed' | 'incomplete';
  format: NativeMemFormat;
  metric: NativeMemMetric;
  summary: string;
  totalPssBytes: number; totalRssBytes: number; totalSizeBytes: number;
  categories: NativeMemCategorySummary[];
  entries: NativeMemEntry[];
  comparison?: NativeMemComparison;
  missing: string[];
  notes: string[];
}

const KB = 1024;
const MAX_LINES = 200_000;
const MAX_ENTRIES = 2000;
const TABLE_CATEGORIES = ['AnonPage other', 'FilePage other', 'native heap', 'arkts-static heap',
  'ark ts heap', 'DMA', 'Ashmem', 'stack', 'ion', 'dev', '.so', '.hap', '.hsp', '.db', '.apk', '.ttf', '.json'];

function category(name: string): NativeMemCategory {
  const value = name.toLowerCase();
  if (/dma_heap|dmabuf|\bdma\b/.test(value)) return 'DMA';
  if (/gpu|gralloc|kgsl|mali|vulkan/.test(value)) return 'GPU';
  if (/ark\s*ts|arkts|jsvm/.test(value)) return 'ArkTS Heap';
  if (/native heap|\[heap\]|libc|malloc|native/.test(value)) return 'Native Heap';
  if (/\.so(?:$|\s)/.test(value)) return 'SO';
  if (/\.(?:hap|hsp)(?:$|\s)/.test(value)) return 'HAP';
  return 'Other';
}

function bytes(value: string, unit: string): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  const factor = unit.toLowerCase() === 'gb' ? KB * KB * KB : unit.toLowerCase() === 'mb' ? KB * KB : KB;
  const result = Math.round(number * factor);
  return Number.isSafeInteger(result) ? result : 0;
}

function finish(entries: Map<string, NativeMemEntry>, format: NativeMemFormat, metric: NativeMemMetric,
  extraMissing: string[], notes: string[], totalSizeBytes = 0, totalRssBytes = 0): NativeMemAnalysis {
  const all = [...entries.values()];
  if (!all.length) throw Error('NATIVE_MEM_EMPTY');
  const totalPssBytes = all.reduce((sum, item) => sum + item.pssBytes, 0);
  if (!Number.isSafeInteger(totalPssBytes)) throw Error('NATIVE_MEM_OVERFLOW');
  const categoryMap = new Map<NativeMemCategory, NativeMemCategorySummary>();
  for (const item of all) {
    const summary = categoryMap.get(item.category) ?? { category: item.category, valueBytes: 0, mappings: 0 };
    summary.valueBytes += item.pssBytes; summary.mappings += 1; categoryMap.set(item.category, summary);
  }
  const categories = [...categoryMap.values()].sort((a, b) => b.valueBytes - a.valueBytes);
  const missing = [...extraMissing];
  if (all.length > MAX_ENTRIES) missing.push(`映射条目超过 ${MAX_ENTRIES} 项；仅保留前 ${MAX_ENTRIES} 项`);
  return {
    status: missing.length ? 'incomplete' : 'completed',
    format, metric,
    summary: `总 ${metric} ${Math.round(totalPssBytes / KB)} KiB，${all.length} 个条目，${categories.length} 类`,
    totalPssBytes,
    totalRssBytes: totalRssBytes || all.reduce((sum, item) => sum + item.rssBytes, 0),
    totalSizeBytes: totalSizeBytes || all.reduce((sum, item) => sum + item.sizeBytes, 0),
    categories, entries: all.sort((a, b) => b.pssBytes - a.pssBytes).slice(0, MAX_ENTRIES),
    missing, notes
  };
}

/** Raw per-region smaps: header + Size/Rss/Pss counters. */
function parseRawSmaps(text: string): NativeMemAnalysis | undefined {
  const lines = text.split(/\r?\n/);
  if (lines.length > MAX_LINES) return undefined;
  const header = /^([0-9a-f]{8,16})-([0-9a-f]{8,16})\s+\S+\s+\S+\s+\S+\s+\d+\s*(.*)$/i;
  const entries = new Map<string, NativeMemEntry>();
  let current: NativeMemEntry | undefined, pssSeen = 0;
  const flush = () => { if (current) entries.set(current.name, current); };
  for (const line of lines) {
    const region = header.exec(line);
    if (region) {
      flush();
      const name = redact((region[3] ?? '').trim()).slice(0, 300) || '(anonymous)';
      current = entries.get(name) ?? { name, category: category(name), regions: 0, sizeBytes: 0, rssBytes: 0, pssBytes: 0 };
      current.regions += 1;
      continue;
    }
    if (!current) continue;
    const counter = /^\s*(Size|Rss|Pss):\s*([\d.]+)\s*kB\s*$/i.exec(line);
    if (!counter) continue;
    const value = bytes(counter[2]!, 'kB');
    if (counter[1]!.toLowerCase() === 'size') current.sizeBytes += value;
    else if (counter[1]!.toLowerCase() === 'rss') current.rssBytes += value;
    else { current.pssBytes += value; pssSeen += 1; }
  }
  flush();
  if (!pssSeen || !entries.size) return undefined;
  return finish(entries, 'smaps', 'Pss', [], [
    'Pss 是内核按共享页比例分摊的驻留内存，不等于泄漏或 retained size。',
    'DMA/GPU/SO/HAP 分类按映射名判定，不是调用栈归因；未提供采样栈时不定位分配方。'
  ]);
}

/** `hidumper --mem-smaps <pid>` table: 10 numeric columns + Category + Name. */
function parseHidumperSmaps(text: string): NativeMemAnalysis | undefined {
  if (!/Category\s+Name/.test(text) || !/Shared\s+Shared\s+Private/.test(text)) return undefined;
  const lines = text.split(/\r?\n/), entries = new Map<string, NativeMemEntry>();
  let seen = 0;
  for (const line of lines) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!row) continue;
    const size = Number(row[1]) * KB, rss = Number(row[2]) * KB, pss = Number(row[3]) * KB;
    const tail = row[11]!.trim();
    const cat = TABLE_CATEGORIES.find(item => tail === item || tail.startsWith(`${item} `)) ?? tail.split(/\s+/)[0]!;
    const name = redact(tail.slice(cat.length).trim() || cat).slice(0, 300);
    const item = entries.get(name) ?? { name, category: category(`${cat} ${name}`), regions: 0, sizeBytes: 0, rssBytes: 0, pssBytes: 0 };
    item.regions += 1; item.sizeBytes += size; item.rssBytes += rss; item.pssBytes += pss;
    entries.set(name, item); seen += 1;
  }
  if (!seen) return undefined;
  return finish(entries, 'hidumper-smaps', 'Pss', [], [
    'hidumper --mem-smaps 已按映射聚合；Pss 不等于泄漏或 retained size。',
    '分类按 Category/Name 文本判定，不是调用栈归因。'
  ]);
}

/** `LOGGER_MEMCHECK_SAMPLIFY_SMAPS_INFO`: Size/Rss/Swap/Category/Counts/Name. No Pss column. */
function parseSimplifiedSmaps(text: string): NativeMemAnalysis | undefined {
  if (!/LOGGER_MEMCHECK_SAMPLIFY_SMAPS_INFO/.test(text) && !/Size\s+Rss\s+Swap\s+Category\s+Counts\s+Name/.test(text)) return undefined;
  const entries = new Map<string, NativeMemEntry>();
  let seen = 0;
  for (const line of text.split(/\r?\n/)) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s+(\d+)\s+(.+)$/.exec(line);
    if (!row) continue;
    const size = Number(row[1]) * KB, rss = Number(row[2]) * KB;
    const cat = row[4]!.trim(), name = redact(row[6]!.trim()).slice(0, 300);
    const item = entries.get(name) ?? { name, category: category(`${cat} ${name}`), regions: 0, sizeBytes: 0, rssBytes: 0, pssBytes: 0 };
    item.regions += 1; item.sizeBytes += size; item.rssBytes += rss; item.pssBytes += rss;
    entries.set(name, item); seen += 1;
  }
  if (!seen) return undefined;
  return finish(entries, 'simplified-smaps', 'Rss', [], [
    '轻量化 smaps 没有 Pss 列；此处用 Rss 展示，不能与 Pss 总量或另一格式直接比较。',
    '分类按 Category/Name 文本判定，不是调用栈归因。'
  ]);
}

/** NMD allocation buckets: size/allocated/nmalloc/ndalloc. */
function parseNmd(text: string): NativeMemAnalysis | undefined {
  if (!/LOGGER_MEMCHECK_SAMPLE_NMD_INFO/.test(text) && !/size\s+allocated\s+nmalloc\s+ndalloc/.test(text)) return undefined;
  const entries = new Map<string, NativeMemEntry>();
  for (const line of text.split(/\r?\n/)) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (!row) continue;
    const size = Number(row[1]), allocated = Number(row[2]);
    if (!Number.isSafeInteger(size) || !Number.isSafeInteger(allocated)) continue;
    const name = `size ${size}B`;
    entries.set(name, { name, category: 'Native Heap', regions: 1, sizeBytes: 0, rssBytes: 0, pssBytes: allocated });
  }
  if (!entries.size) return undefined;
  return finish(entries, 'nmd', 'Allocated', [], [
    'NMD 是 malloc 尺寸桶的分配统计，不是 Pss/Rss，也不能直接证明泄漏。',
    '需要与同场景 NMD 基线或调用栈配合，才能缩小可疑尺寸区间。'
  ]);
}

function parseSample(text: string): NativeMemAnalysis {
  const total = /Total\s+Pss\s*[:=]?\s*([\d.]+)\s*(KB|MB|GB)/i.exec(text) ??
    /Pss\s*[:=]?\s*([\d.]+)\s*(KB|MB|GB)/i.exec(text);
  const value = total ? bytes(total[1]!, total[2]!) : 0;
  const missing = ['sample 文件只提取 PSS 摘要；未按 SO、映射或调用栈归因，无法确认泄漏源'];
  if (!value) missing.push('未识别到 PSS 总值');
  return {
    status: 'incomplete', format: 'sample', metric: 'Pss',
    summary: value ? `sample Pss ${Math.round(value / KB)} KiB；未按映射归因` : 'sample 未识别到 PSS 总值',
    totalPssBytes: value, totalRssBytes: 0, totalSizeBytes: 0, categories: [], entries: [],
    missing, notes: ['sample 汇总不能替代 smaps 或 profiler 分配栈；不据此认定泄漏类型。']
  };
}

export function analyzeNativeMem(text: string, baseline?: string): NativeMemAnalysis {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 128 * 1024 * 1024) throw Error('NATIVE_MEM_LIMIT');
  const analysis = parseRawSmaps(text) ?? parseHidumperSmaps(text) ?? parseSimplifiedSmaps(text) ??
    parseNmd(text) ?? parseSample(text);
  if (!baseline) return analysis;
  if (typeof baseline !== 'string' || Buffer.byteLength(baseline) > 128 * 1024 * 1024) throw Error('NATIVE_MEM_LIMIT');
  const before = parseRawSmaps(baseline) ?? parseHidumperSmaps(baseline) ?? parseSimplifiedSmaps(baseline) ?? parseNmd(baseline);
  if (!before || before.format === 'sample' || before.metric !== analysis.metric) {
    analysis.missing.push('基线与当前输入的格式/指标不一致，未执行同名条目差值');
    if (analysis.status === 'completed') analysis.status = 'incomplete';
    return analysis;
  }
  const baselineByName = new Map(before.entries.map(item => [item.name, item]));
  const growth: NativeMemComparison['growth'] = [];
  for (const item of analysis.entries) {
    const old = baselineByName.get(item.name);
    const delta = item.pssBytes - (old?.pssBytes ?? 0);
    if (delta > 0) growth.push({ name: item.name, category: item.category, deltaBytes: delta });
  }
  analysis.comparison = {
    baselineTotalBytes: before.totalPssBytes,
    deltaBytes: analysis.totalPssBytes - before.totalPssBytes,
    growth: growth.sort((a, b) => b.deltaBytes - a.deltaBytes).slice(0, 50)
  };
  analysis.notes.push(`对比仅为两份 ${analysis.metric} 的描述差值；设备、构建、场景与采集时间必须另行核对。`);
  return analysis;
}
