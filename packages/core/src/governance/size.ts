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

function archiveReport(bytes: Buffer, file?: string) {
  if (file?.endsWith('.har') && bytes[0] === 0x1f && bytes[1] === 0x8b) return {
    archiveBytes: bytes.length, expandedBytes: null, hash: createHash('sha256').update(bytes).digest('hex'), files: [], duplicates: [], categories: [],
    format: 'har-gzip'
  };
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
    hash: createHash('sha256').update(bytes).digest('hex'), format: 'zip', files: files.sort((a, b) => b.bytes - a.bytes), duplicates,
    categories: [...new Set(files.map(f => f.category))].map(category => ({
      category, expandedBytes: files.filter(f => f.category === category).reduce((sum, f) => sum + f.bytes, 0)
    })) };
}
export function analyzeSize(a: GovernanceAnalysis) {
  const archive = a.input.archive ? archiveReport(a.input.archive, a.input.archivePath) : undefined;
  a.result.details = { archive };
  if (!archive) a.missing('未明确选择实际 HAP/HAR/HSP，无法分析包内内容');
  else if (archive.format === 'har-gzip') a.missing('当前 gzip HAR 已核对归档字节及哈希，未解析包内展开内容');
  else {
    a.section('包内大文件', ['文件', '类型', '展开字节'], archive.files.map(f => [f.file, f.category, f.bytes]));
    a.section('重复内容', ['文件', '重复展开字节'], archive.duplicates.map(d => [d.files.join(' / '), d.expandedDuplicateBytes]));
    a.result.notes.push(`归档文件 ${archive.archiveBytes} 字节，展开内容 ${archive.expandedBytes} 字节；展开重复字节不是压缩包或设备占用收益。`);
  }
  const report = a.input.report === undefined ? undefined : record(a.input.report);
  const receipt = (raw: unknown) => {
    const r = record(raw);
    const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    if (r.schema !== 'quallens.build-artifacts/1' || !a.input.projectRoot || r.projectId !== contentHash(a.input.projectRoot) ||
      !hash(r.planIdentity) || !hash(r.toolchainIdentity) || !['debug', 'release'].includes(String(r.mode)) ||
      r.product !== a.input.artifactProduct) throw Error('GOVERNANCE_ARTIFACT_RECEIPT_IDENTITY');
    const rows = list(r.artifacts, 'ARTIFACT_RECEIPT', 128).map(value => {
      const row = record(value), file = string(row.path), kind = string(row.kind);
      const directory = string(row.directory), target = string(row.target), module = string(row.module);
      const token = (s: string) => /^[\w.-]{1,128}$/.test(s) && s !== '.' && s !== '..';
      const start = `${directory}/build/${r.product}/outputs/${target}/`;
      if (!['hap', 'har', 'hsp'].includes(kind) || !hash(row.hash) || !Number.isSafeInteger(row.bytes) || Number(row.bytes) <= 0 ||
        !['current', 'historical'].includes(String(row.state)) ||
        !directory.split('/').every(token) || !token(target) || !token(module) || !file.startsWith(start) ||
        !file.endsWith('.' + kind) || !token(file.slice(start.length).replace(kind === 'hap' ? /^app\// : /^$/, '')))
        throw Error('GOVERNANCE_ARTIFACT_RECEIPT_ROW');
      return { path: file, kind, module, target, hash: row.hash, bytes: Number(row.bytes), state: row.state };
    });
    if (new Set(rows.map(row => row.path)).size !== rows.length) throw Error('GOVERNANCE_ARTIFACT_RECEIPT_ROW');
    return { rows, product: String(r.product), mode: String(r.mode), planIdentity: r.planIdentity, toolchainIdentity: r.toolchainIdentity };
  };
  const currentReceipt = report?.schema === 'quallens.build-artifacts/1' ? receipt(report) : undefined;
  if (a.input.artifactIndex) {
    const prior = new Map(currentReceipt?.rows.map(row => [row.path, row]));
    const rows = a.input.artifactIndex.files.map(file => {
      const binding = prior.get(file.path);
      return { ...file, product: a.input.artifactProduct, mode: binding?.hash === file.hash && binding.state === 'current' ?
        currentReceipt?.mode : null, state: !binding ? 'historical' : binding.hash !== file.hash ? 'changed' : binding.state };
    });
    a.result.details.artifacts = rows;
    a.section('可选工件', ['时效', '产品 / 模块 / Target', '模式', '工件', '归档字节'],
      rows.map(row => [row.state === 'current' ? '本次构建回执' : row.state === 'changed' ? '哈希变化' : '历史或未绑定',
        [row.product, row.module, row.target].join(' / '), row.mode ?? '未知', row.path, row.bytes]));
    for (const gap of a.input.artifactIndex.gaps) a.missing(gap);
    if (!rows.length) a.missing('未在已选产品和 target 目录发现可核验工件');
  }
  const selected = (bound: ReturnType<typeof receipt>, expected?: ReturnType<typeof archiveReport>, file?: string) => {
    if (!expected || !file) return;
    const byPath = bound.rows.find(row => row.path === file);
    const byBytes = bound.rows.filter(row => row.hash === expected.hash && file.endsWith('.' + row.kind));
    const row = byPath ?? (byBytes.length === 1 ? byBytes[0] : undefined);
    if (row?.hash === expected.hash && row.bytes === expected.archiveBytes) return row;
  };
  if (currentReceipt) {
    const current = selected(currentReceipt, archive, a.input.archivePath);
    a.result.details.artifactBinding = { ...(current ?? {}),
      state: archive ? current?.state ?? 'changed-or-unknown' : 'not-selected',
      product: currentReceipt.product, mode: current?.state === 'current' ? currentReceipt.mode : null,
      planIdentity: currentReceipt.planIdentity };
    if (archive && current?.state !== 'current') a.missing('所选档案无法绑定为回执中的当前工件');
    if (a.input.baseline !== undefined) {
      const priorReceipt = receipt(a.input.baseline);
      const priorArchive = a.input.baselineArchive ? archiveReport(a.input.baselineArchive, a.input.baselineArchivePath) : undefined;
      const prior = selected(priorReceipt, priorArchive, a.input.baselineArchivePath);
      const comparable = !!current && !!prior && current.state === 'current' && prior.state === 'current' &&
        current.module === prior.module && current.target === prior.target && current.kind === prior.kind &&
        currentReceipt.mode === priorReceipt.mode && currentReceipt.toolchainIdentity === priorReceipt.toolchainIdentity;
      a.result.details.comparison = { comparable, ...(comparable && archive && priorArchive ? {
        archiveDeltaBytes: archive.archiveBytes - priorArchive.archiveBytes,
        ...(archive.expandedBytes !== null && priorArchive.expandedBytes !== null ?
          { expandedDeltaBytes: archive.expandedBytes - priorArchive.expandedBytes } : {}) } : {}) };
      if (!comparable) a.missing('构建回执、档案哈希、模块、target、模式或工具链不一致；不作可比结论');
    }
    a.result.notes.push('构建回执绑定归档字节，不是签名、设备安装或生产发布凭据。');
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
  else if (!currentReceipt) {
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
        { archiveDeltaBytes: archive.archiveBytes - priorArchive.archiveBytes,
          ...(archive.expandedBytes !== null && priorArchive.expandedBytes !== null ?
            { expandedDeltaBytes: archive.expandedBytes - priorArchive.expandedBytes } : {}) } : {}) };
      if (!comparable) a.missing('构建基线的 product、mode、API、工具版本或归档身份不一致，仅提供描述性差值');
    }
  }
  a.missing('尚未确认产物签名、设备安装占用和生产排除行为；不绕过 ReleaseGuard');
}
