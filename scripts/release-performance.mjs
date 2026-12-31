import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { evaluateHostSoak } from './host-soak-budget.mjs';

export const hash = value => createHash('sha256').update(value).digest('hex');
export function releaseConditions(sdk = process.env.DEVECO_SDK_HOME) {
  if (!sdk) return undefined;
  return {
    machineSha256: hash(JSON.stringify([os.platform(), os.arch(), os.release(), os.cpus()[0]?.model,
      os.cpus().length, os.totalmem(), 'en'])),
    sdkSha256: hash(readFileSync(path.join(sdk, 'default/openharmony/ets/oh-uni-package.json')))
  };
}
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const time = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const q = (samples, field, percentile) =>
  samples.map(row => row[field]).sort((a, b) => a - b)[Math.ceil(samples.length * percentile) - 1];
const scanFields = ['status', 'scopeCount', 'missingCount', 'errorCount', 'findingLimitReached'];
const complete = (row, count) => row.status === 'completed' && row.scopeCount === count &&
  row.missingCount === 0 && row.errorCount === 0 && row.findingLimitReached === false;
const cache = (row, hits, misses) => row.hits === hits && row.misses === misses;
/** 百分比与固定调度容差取较大者；各指标的绝对上限另行取严。 */
export function relativeTimeLimitMs(baselineMs, jitterMs = 0) {
  return Math.max(baselineMs * 1.1, baselineMs + jitterMs);
}
const metrics = {
  singleCold: { limits: [['ms', .95, 300]], fields: [...scanFields, 'cacheEnabled'], verify: r => complete(r, 1) && r.cacheEnabled === false },
  singleWarm: { limits: [['ms', .95, 100]], fields: [...scanFields, 'hits', 'misses'], verify: r => complete(r, 1) && cache(r, 1, 0) },
  incremental: { limits: [['ms', .5, 400]], fields: [...scanFields, 'hits', 'misses'], verify: r => complete(r, 5000) && cache(r, 4999, 1) },
  fullCoverage: { limits: [], fields: [...scanFields, 'cacheEnabled'], verify: r => complete(r, 5000) && r.cacheEnabled === false },
  snapshot: { limits: [['ms', 1, 1500]], fields: [...scanFields, 'bytes'], verify: r => complete(r, 1) && r.bytes === 2 ** 21 },
  sourceLimits: { limits: [], fields: ['discoveryAtBytes', 'discoveryOverBytes', 'discoveryGap', 'agentAtBytes', 'agentOverBytes', 'agentError'],
    verify: r => r.discoveryAtBytes === 2 ** 20 && r.discoveryOverBytes === 2 ** 20 + 1 &&
    r.discoveryGap === true && r.agentAtBytes === 2 ** 19 && r.agentOverBytes === 2 ** 19 + 1 && r.agentError === 'SOURCE_SIZE' },
  // EDT 峰值固定为 100 ms；首屏投影与取消仍按绝对和相对上限共同判定。
  hostReport: { limits: [['firstProjectionMs', 1, 200], ['maxEdtPulseGapMs', 1, 100, false], ['cancelMs', 1, 300]],
    jitterMs: {cancelMs: 3},
    fields: ['reportBytes', 'edtPulses', 'cancelled', 'lateResults', 'realHost', 'realBridge'],
    verify: r => r.reportBytes === 5 * 2 ** 20 && r.edtPulses > 0 && r.cancelled === true &&
      r.lateResults === 0 && r.realHost === true && r.realBridge === true },
  agent: { limits: [['localMs', 1, 30, false], ['dispatchMs', .95, 50]], fields: ['toolCalls', 'resultMatched', 'offline'], verify: r =>
    r.toolCalls === 1 && r.resultMatched === true && r.offline === true && r.localMs >= r.dispatchMs },
  // 比较相同的质量任务入口到返回；旧版仍会扫描，不能把其不同的内部阶段当成起点。
  hvigor: { limits: [['taskMs', 1, 100]], jitterMs: {taskMs: 2},
    fields: ['parserCalls', 'reportReused', 'inputCollectionMs', 'ms'],
    present: (r, candidate) => typeof r.reportReused === 'boolean' &&
      Number.isSafeInteger(r.parserCalls) && r.parserCalls >= 0 &&
      (!candidate || (time(r.inputCollectionMs) && time(r.ms))),
    verify: (r, candidate) => r.reportReused === true &&
      (!candidate || (r.parserCalls === 0 && r.inputCollectionMs + r.ms <= r.taskMs)) }
};
// 用户 2026-12-18 决策：2 小时宿主长测移出 0.8.0 验收阻塞，发行必交收据为 12 类（不含 host-soak）。
const reportKinds = ['startup', 'knowledge', 'scan-pressure', ...Object.keys(metrics)];
const runConditions = ['machineSha256', 'sdkSha256', 'fixtureSha256', 'validationSha256'];
const matched = (a, b, keys) => !!a && !!b && keys.every(key => a[key] !== undefined && a[key] === b[key]);
export const subjectArtifacts = ['plugin', 'core', 'knowledge', 'hvigor', 'nodeBenchmark'];
export function subjectIdentity(subject) {
  if (!subject?.version || typeof subject.version !== 'string' || !isHash(subject.sourceSha256) ||
    !subjectArtifacts.every(key => isHash(subject.artifacts?.[key]?.sha256))) throw Error('发行对象身份缺失');
  return hash(JSON.stringify([subject.version, subject.sourceSha256, ...subjectArtifacts.map(key => subject.artifacts[key].sha256)]));
}

export function evaluateReleasePair(kind, baseline, candidate) {
  const spec = Object.hasOwn(metrics, kind) ? metrics[kind] : null;
  if (!spec) return null;
  const valid = (r, candidate) => r?.schemaVersion === 'quallens.release-performance-run/1' && r.metric === kind &&
    isHash(r.subjectSha256) && isHash(r.resultSha256) && runConditions.every(key => isHash(r.conditions?.[key])) &&
    r.warmup === 1 && Array.isArray(r.samples) && r.samples.length >= (kind === 'sourceLimits' ? 1 : 30) &&
    r.samples.every((row, i) => row?.round === i + 1 && spec.limits.every(([key]) => time(row[key])) &&
      spec.fields.every(key => Object.hasOwn(row, key)) && (!spec.present || spec.present(row, candidate)));
  if (!valid(baseline, false) || !valid(candidate, true) || baseline.subjectSha256 === candidate.subjectSha256 ||
    !matched(baseline.conditions, candidate.conditions, runConditions)) return null;
  const results = spec.limits.map(([key, percentile, absolute, useRelativeLimit = true]) => {
    const before = q(baseline.samples, key, percentile), observed = q(candidate.samples, key, percentile);
    const limit = useRelativeLimit ? Math.min(absolute, relativeTimeLimitMs(before, spec.jitterMs?.[key])) : absolute;
    return { key, before, observed, absolute, limit, pass: observed <= limit };
  });
  const correct = baseline.resultSha256 === candidate.resultSha256 &&
    [baseline, candidate].every((r, side) => r.samples.every(row => spec.verify(row, side === 1)));
  return { code: correct && results.every(r => r.pass) ? 0 : 1, correct, results };
}

function readReference(file, entry) {
  if (!isHash(entry?.sha256) || typeof entry.path !== 'string' || !entry.path) throw Error('未登记原件摘要');
  const raw = readFileSync(path.resolve(path.dirname(file), entry.path));
  if (hash(raw) !== entry.sha256) throw Error('原件摘要不符');
  return raw;
}

function incomplete(reason) { console.error('REL01_INCOMPLETE:', reason); return 2; }

function physicalOrderIs(manifest, first, second) {
  return Array.isArray(manifest?.physicalOrder) && manifest.physicalOrder.length === 2 &&
    manifest.physicalOrder[0] === first && manifest.physicalOrder[1] === second;
}

/** 单一实际采集顺序：从该清单所在目录解析并复算其原始收据。 */
function evaluateOrder(file, manifest, gateScript, expected, output, kinds) {
  const log = (...parts) => output.write(parts.join(' ') + '\n');
  const resolve = name => path.resolve(path.dirname(file), name);
  const ref = (entry, json = false) => {
    const raw = readReference(file, entry);
    return json ? JSON.parse(raw) : raw;
  };
  let ids;
  try {
    if (manifest.schemaVersion !== 'quallens.release-performance/1' || !manifest.reports ||
      !isHash(manifest.machineSha256) || !isHash(manifest.sdkSha256)) return incomplete('发行清单或环境身份缺失');
    ids = ['baseline', 'candidate'].map(side => {
      const subject = manifest[side];
      const id = subjectIdentity(subject);
      for (const key of subjectArtifacts) ref(subject.artifacts[key]);
      return id;
    });
    if (ids[0] === ids[1]) return incomplete('候选和基线相同');
    if (expected && (manifest.candidate.version !== expected.version ||
      manifest.candidate.sourceSha256 !== expected.sourceSha256 ||
      manifest.candidate.artifacts.plugin.sha256 !== expected.pluginSha256 ||
      manifest.candidate.artifacts.knowledge.sha256 !== expected.knowledgeSha256 ||
      manifest.candidate.artifacts.hvigor.sha256 !== expected.hvigorSha256))
      return incomplete('清单与当前发行产物身份不符');
  } catch (error) { return incomplete(error.message); }
  let missing = false, failed = false;
  for (const kind of kinds) {
    try {
      const entry = manifest.reports[kind];
      const receipt = ref(entry, true);
      if (receipt.schemaVersion !== 'quallens.release-performance-receipt/1' || receipt.metric !== kind ||
        receipt.baselineSubjectSha256 !== ids[0] || receipt.candidateSubjectSha256 !== ids[1] ||
        !matched(receipt, manifest, ['machineSha256', 'sdkSha256'])) throw Error('收据与发行或环境身份不符');
      let code;
      if (Object.hasOwn(metrics, kind)) {
        const runs = [ref(receipt.baseline, true), ref(receipt.candidate, true)];
        const [before, after] = runs.map((run, i) => {
          if (kind === 'hostReport') return run;
          const subject = manifest[i ? 'candidate' : 'baseline'];
          if (run.schemaVersion !== 'quallens.release-node-collection/1' || run.sourceProductSha256 !== subject.sourceSha256 ||
            run.bundleSha256 !== subject.artifacts.nodeBenchmark.sha256 || run.subjectSha256 !== ids[i])
            throw Error('Node 原始采集未绑定冻结源码及采集包');
          return run.reports?.[kind];
        });
        if (kind === 'hostReport') {
          if (![before, after].every((run, i) => run.schemaVersion === 'quallens.host-report-performance/1' &&
            isHash(run.projectFixtureSha256) &&
            run.conditions?.pluginSha256 === manifest[i ? 'candidate' : 'baseline'].artifacts.plugin.sha256) ||
            !matched(before.conditions, after.conditions, ['hostBuild']) || !matched(before, after, ['projectFixtureSha256']) ||
            before.conditions.hostBuild !== manifest.hostBuild) throw Error('宿主报告未绑定本次插件和相同工程');
          for (const [i, run] of [before, after].entries())
            Object.assign(run, {schemaVersion: 'quallens.release-performance-run/1', metric: kind, subjectSha256: ids[i],
              resultSha256: run.conditions.fixtureSha256});
        }
        if (before.subjectSha256 !== ids[0] || after.subjectSha256 !== ids[1] ||
          ![before, after].every(r => matched(r.conditions, manifest, ['machineSha256', 'sdkSha256'])))
          throw Error('样本未绑定当前候选及基线');
        const result = evaluateReleasePair(kind, before, after);
        if (!result) throw Error('样本或同条件身份缺失');
        log('REL01_SAMPLES:', kind, JSON.stringify(result));
        code = result.code;
      } else if (kind === 'host-soak') {
        const before = ref(receipt.baseline, true), after = ref(receipt.candidate, true);
        if (![before, after].every((r, i) => r.conditions?.pluginSha256 ===
          manifest[i ? 'candidate' : 'baseline'].artifacts.plugin.sha256 &&
          matched(r.conditions, manifest, ['machineSha256', 'sdkSha256'])) ||
          before.host?.build !== manifest.hostBuild || before.host?.build !== after.host?.build ||
          !matched(before.conditions, after.conditions, runConditions))
          throw Error('长测宿主、验证器或产物身份不匹配');
        const statuses = [before, after].map(evaluateHostSoak);
        log('REL01_SOAK:', JSON.stringify(statuses));
        code = statuses.some(r => r.code === 2) ? 2 : statuses.some(r => r.code === 1) ? 1 : 0;
        if (code === 0) {
          const peak = r => Math.max(...r.samples.map(s => s.treeRssBytes));
          if (peak(after) > 1.1 * peak(before)) code = 1;
        }
      } else {
        const report = ref(receipt.report, true);
        const [artifact, field] = { startup: ['plugin', 'pluginSha256'], knowledge: ['knowledge', 'packSha256'],
          'scan-pressure': ['core', 'bundleSha256'] }[kind];
        if (!['baseline', 'candidate'].every(side => report[side]?.[field] === manifest[side].artifacts[artifact].sha256))
          throw Error('专项产物与发行身份不符');
        if (kind === 'startup' ? !matched(report.candidate.conditions, manifest, ['hostBuild', 'machineSha256', 'sdkSha256']) :
          !matched(report.releaseConditions, manifest, ['machineSha256', 'sdkSha256']))
          throw Error('专项未在采集时绑定统一机器与 SDK 身份');
        if (kind === 'scan-pressure' && !['baseline', 'candidate'].every(side =>
          matched(report[side].releaseConditions, manifest, ['machineSha256', 'sdkSha256']) &&
          report[side].exclusiveFixture === true &&
          report[side].sourceProductSha256 === manifest[side].sourceSha256))
          throw Error('压力扫描未在冻结源码、独占夹具和统一环境下采集');
        const run = spawnSync(process.execPath, [gateScript, '--' + kind, resolve(receipt.report.path)], { encoding: 'utf8' });
        output.write(run.stdout ?? '');
        process.stderr.write(run.stderr ?? '');
        code = run.status;
      }
      if (code === 1) { failed = true; console.error('REL01_FAILED:', kind); }
      else if (code !== 0) throw Error('专项样本或同条件身份不完整');
      else log('REL01_PASS:', kind);
    } catch (error) { missing = true; incomplete(`${kind}：${error.message}`); }
  }
  return missing ? 2 : failed ? 1 : 0;
}

/** 发行准备要求双序；单项收据装配只复算正在写入的那一序。 */
export function releasePerformance(file, gateScript, expected, output = process.stdout, options = {}) {
  let primary;
  try { primary = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { return incomplete(error.message); }
  if (Array.isArray(options)) return evaluateOrder(file, primary, gateScript, expected, output, options);
  const forward = evaluateOrder(file, primary, gateScript, expected, output, reportKinds);
  if (primary?.companionOrder === undefined && !options.requireBothOrders) return forward;
  output.write(`REL01_ORDER_RESULT: forward ${forward}\n`);
  let reverse;
  try {
    if (primary?.order !== 'forward' || !physicalOrderIs(primary, 'baseline', 'candidate'))
      throw Error('正序清单需登记基线先于候选');
    const binding = primary.companionOrder;
    if (!binding || typeof binding !== 'object') throw Error('缺少绑定摘要的反序清单');
    const companion = JSON.parse(readReference(file, binding));
    if (companion?.order !== 'reverse' || !physicalOrderIs(companion, 'candidate', 'baseline') ||
      Object.hasOwn(companion, 'companionOrder')) throw Error('反序清单需登记候选先于基线');
    if (!matched(primary, companion, ['machineSha256', 'sdkSha256', 'hostBuild']) ||
      ['baseline', 'candidate'].some(side => subjectIdentity(primary[side]) !== subjectIdentity(companion[side])))
      throw Error('正反序的发行对象、SDK、机器或宿主不同');
    const companionFile = path.resolve(path.dirname(file), binding.path);
    reverse = evaluateOrder(companionFile, companion, gateScript, expected, output, reportKinds);
  } catch (error) { reverse = incomplete(error.message); }
  output.write(`REL01_ORDER_RESULT: reverse ${reverse}\n`);
  return Math.max(forward, reverse);
}

/** 本地装配复用正式校验器；原始样本只读，缺测或身份失配不登记收据。 */
export function assembleReleaseReceipt(file, kind, inputs, output) {
  const gate = path.join(import.meta.dirname, 'performance-gate.mjs');
  const quiet = {write() {}};
  if (!reportKinds.includes(kind) || inputs.length !== (Object.hasOwn(metrics, kind) || kind === 'host-soak' ? 2 : 1) ||
      existsSync(output) || releasePerformance(file, gate, undefined, quiet, []) !== 0) return 2;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const reference = filename => ({path: path.relative(path.dirname(file), path.resolve(filename)), sha256: hash(readFileSync(filename))});
  let receipt;
  try {
    receipt = {schemaVersion: 'quallens.release-performance-receipt/1', metric: kind,
      machineSha256: manifest.machineSha256, sdkSha256: manifest.sdkSha256,
      baselineSubjectSha256: subjectIdentity(manifest.baseline), candidateSubjectSha256: subjectIdentity(manifest.candidate),
      ...(inputs.length === 1 ? {report: reference(inputs[0])} : {baseline: reference(inputs[0]), candidate: reference(inputs[1])})};
  } catch { return 2; }
  const suffix = '.pending-' + randomUUID(), pending = output + suffix, proposed = file + suffix;
  try {
    writeFileSync(pending, JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx'});
    manifest.reports[kind] = reference(pending);
    writeFileSync(proposed, JSON.stringify(manifest), {flag: 'wx'});
    const code = releasePerformance(proposed, gate, undefined, quiet, [kind]);
    if (code === 2) return code;
    renameSync(pending, output);
    manifest.reports[kind] = reference(output);
    writeFileSync(proposed, JSON.stringify(manifest, null, 2) + '\n');
    renameSync(proposed, file);
    return code;
  } finally {
    for (const temporary of [pending, proposed]) if (existsSync(temporary)) unlinkSync(temporary);
  }
}

if (process.argv[1] && path.basename(process.argv[1]) === 'release-performance.mjs' &&
    path.resolve(process.argv[1]) === import.meta.filename) {
  const [mode, file, kind, output, ...inputs] = process.argv.slice(2);
  if (mode === '--precheck' && file && !kind)
    process.exitCode = releasePerformance(path.resolve(file), path.join(import.meta.dirname, 'performance-gate.mjs'), undefined, process.stdout, []);
  else if (mode === '--receipt' && file && kind && output)
    process.exitCode = assembleReleaseReceipt(path.resolve(file), kind, inputs.map(value => path.resolve(value)), path.resolve(output));
  else throw Error('用法：release-performance.mjs --precheck <清单> | --receipt <清单> <指标> <新收据> <原件...>');
}
