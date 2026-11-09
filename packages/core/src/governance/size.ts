import { createHash } from 'node:crypto';
import { stableHash, contentHash } from '@quallens/contracts';
import { readZipEntries } from '../crash-import.js';
import { GovernanceAnalysis, record, list, string, count } from './model.js';

function hvigorPhases(value: unknown) {
  const source = record(value);
  if (source.format !== 'hvigor' || typeof source.text !== 'string' || Buffer.byteLength(source.text) > 8 * 1024 * 1024 ||
    source.contentHash !== contentHash(source.text)) throw Error('GOVERNANCE_HVIGOR_IDENTITY');
  const report = record(JSON.parse(source.text));
  if (report.version !== '2.0') throw Error('GOVERNANCE_HVIGOR_VERSION');
  const seen = new Set<string>();
  return list(report.events, 'HVIGOR_EVENTS', 50000).flatMap(raw => {
    const event = record(raw), head = record(event.head);
    if (head.type !== 'duration') return [];
    const id = string(head.id);
    if (seen.has(id)) throw Error('GOVERNANCE_HVIGOR_DUPLICATE');
    seen.add(id);
    const body = record(event.body), additional = record(event.additional), state = string(additional.state);
    const start = count(body.startTime), end = body.endTime === undefined ? null : count(body.endTime);
    if (!Number.isSafeInteger(start) || end !== null && (!Number.isSafeInteger(end) || end < start))
      throw Error('GOVERNANCE_HVIGOR_TIME');
    // WARN means a finished event with a warning, not failure and not skipped.
    const status = state === 'failed' ? 'failed' : end !== null && ['success', 'warn'].includes(state) ? 'completed' : 'incomplete';
    return [{ id, name: string(head.name), durationMs: end === null ? null : (end - start) / 1000000, status,
      warning: state === 'warn', parent: typeof additional.parent === 'string' ? additional.parent : null }];
  });
}

function archiveReport(bytes: Buffer) {
  const entries = readZipEntries(bytes, { count: 20000, entryBytes: 128 * 1024 * 1024, totalBytes: 256 * 1024 * 1024,
    zipBytes: 128 * 1024 * 1024, ratio: 1000, dataOnly: false });
  const files = entries.map(entry => ({ file: entry.name, bytes: entry.data.length,
    hash: createHash('sha256').update(entry.data).digest('hex'),
    category: entry.name.startsWith('libs/') ? 'Native库' : entry.name.startsWith('resources/') ? '资源' :
      entry.name.endsWith('.abc') ? '字节码' : '配置及其它' }));
  const grouped = new Map<string, typeof files>();
  for (const file of files.filter(f => f.bytes > 0)) {
    const group = grouped.get(file.hash) ?? []; group.push(file); grouped.set(file.hash, group);
  }
  const duplicates = [...grouped.values()].filter(group => group.length > 1)
    .map(group => ({ hash: group[0].hash, files: group.map(f => f.file), expandedDuplicateBytes: group[0].bytes * (group.length - 1) }));
  return { archiveBytes: bytes.length, expandedBytes: files.reduce((sum, f) => sum + f.bytes, 0),
    hash: createHash('sha256').update(bytes).digest('hex'), files: files.sort((a, b) => b.bytes - a.bytes), duplicates,
    categories: [...new Set(files.map(f => f.category))].map(category => ({
      category, expandedBytes: files.filter(f => f.category === category).reduce((sum, f) => sum + f.bytes, 0)
    })) };
}
export function analyzeSize(a: GovernanceAnalysis) {
  const archive = a.input.archive ? archiveReport(a.input.archive) : undefined;
  a.result.details = { archive };
  if (!archive) a.missing('未提供实际 HAP/HSP，无法分析包内归因与重复内容');
  else {
    a.section('包内大文件', ['文件', '类型', '展开字节'], archive.files.map(f => [f.file, f.category, f.bytes]));
    a.section('重复内容', ['文件', '重复展开字节'], archive.duplicates.map(d => [d.files.join(' / '), d.expandedDuplicateBytes]));
    a.result.notes.push(`归档文件 ${archive.archiveBytes} 字节，展开内容 ${archive.expandedBytes} 字节；展开重复字节不是压缩包或设备占用收益。`);
  }
  const parse = (raw: unknown, expected?: ReturnType<typeof archiveReport>) => {
    const r = record(raw);
    if (r.schema !== 'quallens.build/1') throw Error('GOVERNANCE_BUILD_SCHEMA');
    const identity = { product: string(r.product), mode: string(r.mode), targetApi: count(r.targetApi), tools: record(r.tools) };
    if (!['debug', 'release'].includes(identity.mode) || !Object.keys(identity.tools).length ||
      Object.values(identity.tools).some(v => typeof v !== 'string' || !v)) throw Error('GOVERNANCE_BUILD_IDENTITY');
    if (!expected || r.archiveHash !== expected.hash) a.missing('构建报告缺对应归档或归档哈希不一致，耗时不能归属于当前包');
    if (r.native !== undefined && r.phases !== undefined) throw Error('GOVERNANCE_BUILD_AMBIGUOUS');
    const phases = r.native !== undefined ? hvigorPhases(r.native) : list(r.phases).map(raw => {
      const p = record(raw), name = string(p.name), durationMs = count(p.durationMs), status = string(p.status);
      if (!['completed', 'failed', 'skipped'].includes(status)) throw Error('GOVERNANCE_BUILD_STATUS');
      return { name, durationMs, status };
    });
    if (!phases.length || phases.some(p => p.status === 'incomplete')) a.missing('构建报告没有完整阶段或包含未结束事件');
    if (phases.some(p => p.status === 'failed')) a.missing('构建报告包含失败阶段；已有归档不代表本次完整构建成功');
    return { identity, phases, bound: !!expected && r.archiveHash === expected.hash };
  };
  if (a.input.report === undefined) a.missing('未导入构建阶段报告；无法判断耗时和失败节点');
  else {
    const current = parse(a.input.report, archive);
    a.result.details.phases = current.phases;
    if (record(a.input.report).native !== undefined) {
      const source = record(record(a.input.report).native);
      a.result.details.reportOrigin = { format: 'hvigor/2.0', contentHash: source.contentHash, file: source.file ?? null };
      a.result.notes.push('Hvigor耗时由单调时钟纳秒换算；阶段可能嵌套或并行，不累加为总构建时长。成功子阶段不证明整个构建成功。');
    }
    a.section('构建阶段', ['阶段', '耗时毫秒', '状态'], current.phases.map(p => [p.name, p.durationMs, p.status]));
    if (a.input.baseline !== undefined) {
      const priorArchive = a.input.baselineArchive ? archiveReport(a.input.baselineArchive) : undefined;
      const prior = parse(a.input.baseline, priorArchive);
      const comparable = current.bound && prior.bound && stableHash(current.identity) === stableHash(prior.identity);
      a.result.details.comparison = { comparable, ...(archive && priorArchive ?
        { archiveDeltaBytes: archive.archiveBytes - priorArchive.archiveBytes, expandedDeltaBytes: archive.expandedBytes - priorArchive.expandedBytes } : {}) };
      if (!comparable) a.missing('构建基线的 product、mode、API、工具版本或归档身份不一致，仅提供描述性差值');
    }
  }
  a.missing('尚未确认产物签名、设备安装占用和生产排除行为；不绕过 ReleaseGuard');
}
