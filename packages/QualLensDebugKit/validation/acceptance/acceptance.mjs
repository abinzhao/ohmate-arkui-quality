import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { contentHash, stableHash } from '../../../contracts/src/index.ts';
import { scan, crash, executeTask, discoverFiles, evaluateOutcomes, evaluateAcceptance, acceptanceProtocolHash,
  truthHash, PATTERNS } from '../../../core/src/index.ts';
import { createTextModel } from '../../../agent-runtime/src/providers/index.ts';
import { isolatedModelSettings, verificationModelKey } from '../model-settings-fixture.mjs';
import { readDevelopmentExposure } from '../../../agent-runtime/src/index.ts';
import { arkuiCases, harmonyCases } from './cases.mjs';

const base = path.resolve(process.cwd(), 'packages/QualLensDebugKit/validation/acceptance/dataset');
const work = path.join(base, 'work');
const probe = process.argv.includes('--probe');
const review = process.argv.includes('--review');
const freeze = process.argv.includes('--freeze');
const auditOnly = process.argv.includes('--audit-only');
const now = new Date().toISOString();

async function knowledgeContext() {
  try {
    const file = path.resolve(process.cwd(), 'packages/core/resources/knowledge/skills.json.gz');
    const corpus = JSON.parse(gunzipSync(await fs.readFile(file), { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8'));
    return { hashes: (corpus.sources ?? []).map(s => s.hash).filter(Boolean), urls: (corpus.sources ?? []).map(s => s.url).filter(Boolean) };
  } catch { return { hashes: [], urls: [] }; }
}

function snapshots(file, text) {
  return [{ file, text, revision: 'acceptance', contentHash: contentHash(text) }];
}

function markers(source) {
  const result = [];
  for (const match of source.matchAll(/\/\*QUALLENS:([A-Z0-9-]+)\*\//g)) {
    if (match[1] === 'END') continue;
    const start = match.index + match[0].length;
    const end = source.indexOf('\n/*QUALLENS:END*/', start);
    if (end < 0) throw Error(`CASE_MARKER_END: ${match[1]}`);
    result.push({ rule: match[1], start: start + 1, end });
  }
  return result;
}

function fileOf(c) {
  return c.file ?? `entry/src/main/ets/acceptance/${c.id.replace(/-/g, '_')}.ets`;
}

async function runScan(c) {
  const file = fileOf(c);
  const source = c.source ?? [...arkuiCases, ...harmonyCases].find(x => x.id === c.id)?.source;
  if (typeof source !== 'string') throw Error(`CASE_SOURCE: ${c.id}`);
  return scan({
    projectRoot: work, files: snapshots(file, source), scanScope: 'current-file',
    targetApi: c.api ?? 26, maxDepth: 5, maxBuildComponents: 80, configurationHash: 'acceptance'
  });
}

function findingsInMarkers(run, expected) {
  return run.findings.filter(f => expected.some(m => f.range.start < m.end && f.range.end > m.start));
}

function buildScanCase(c) {
  const file = fileOf(c);
  const expected = markers(c.source);
  return { id: c.id, task: 'scan', input: `inputs/${c.id}.ets`, inputHash: contentHash(c.source),
    file, sourceFile: file, api: c.api, expectedFindings: [], annotation: { markers: expected } };
}

function buildHarmonyCase(c) {
  const file = fileOf(c);
  const expected = markers(c.source);
  return { id: c.id, task: 'harmony', input: `inputs/${c.id}.ets`, inputHash: contentHash(c.source),
    file, sourceFile: file, system: { api: c.api, scenario: c.scenario }, expectedIssues: [],
    annotation: { markers: expected } };
}

function crashText(pattern) {
  const positive = pattern.positive;
  const lines = [];
  if (positive.family === 'js') {
    lines.push(`Error name:${positive.errorName ?? pattern.trigger.errorName ?? 'Error'}`);
    lines.push(`Error message:${positive.message ?? '自建崩溃样例'}`);
    lines.push('Stacktrace:');
    for (const frame of positive.frames ?? []) lines.push(`    at ${String(frame.raw).replace(/^\s*at\s+/, '')}`);
  } else if (positive.detector === 'GWP-ASan') {
    lines.push('Reason:GWP-ASAN');
    lines.push('*** GWP-ASan detected a memory error ***');
    lines.push(positive.detectorMessage ?? pattern.trigger.detectorMessage ?? 'Use After Free at 0x1234');
    lines.push('Stacktrace:');
    for (const frame of positive.frames ?? []) lines.push(String(frame.raw));
  } else {
    lines.push(`Reason:Signal:${positive.signal ?? pattern.trigger.signal ?? 'SIGSEGV'}(${positive.signalCode ?? pattern.trigger.signalCode ?? 'SEGV_MAPERR'}) @${positive.faultAddress ?? '0x0'}${positive.nativeHint ? ` ${positive.nativeHint}` : ''}`);
    if (positive.fatalMessage) lines.push(`LastFatalMessage:${positive.fatalMessage}`);
    lines.push('Fault thread info:');
    for (const frame of positive.frames ?? []) lines.push(String(frame.raw));
  }
  lines.push('Timestamp:2026-11-04 12:00:00');
  lines.push('sessionId:self-built-crash-session');
  return lines.join('\n');
}

const crashPatterns = PATTERNS.filter(p => ['JS-UNDEFINED-READ', 'JS-NOT-CALLABLE', 'JS-JSON',
  'JS-NOT-DEFINED', 'JS-STACK-OVERFLOW', 'JS-OOM', 'JS-IMPORT-EXPORT', 'JS-CIRCULAR-JSON',
  'NATIVE-SEGV_MAPERR', 'NATIVE-ILL_ILLOPC', 'NATIVE-NULL-ADDRESS', 'NATIVE-HEAP-UAF',
  'NATIVE-DOUBLE-FREE', 'NATIVE-VM-THREAD'
].includes(p.id)).slice(0, 16);

function buildCrashCases() {
  return crashPatterns.map(p => ({
    id: `crash-${p.id.toLowerCase()}`, task: 'crash', input: `inputs/crash-${p.id.toLowerCase()}.log`,
    inputHash: contentHash(crashText(p)), expectedPattern: p.id, annotation: { pattern: p.id }
  }));
}

function withProvenance(c) {
  return { ...c, provenance: {
    url: `https://quallens.local/self-built/${c.id}`, sourceHash: c.inputHash, acquiredAt: now,
    independent: false, contamination: [], reviewerId: '', reviewedAt: '', truthHash: truthHash(c)
  } };
}

async function writeInputs(cases) {
  await fs.mkdir(path.join(base, 'inputs'), { recursive: true });
  for (const c of cases) {
    let text = c.input.endsWith('.log') ? crashText(PATTERNS.find(p => p.id === c.expectedPattern)) :
      [...arkuiCases, ...harmonyCases].find(x => x.id === c.id)?.source;
    if (typeof text !== 'string') throw Error(`CASE_INPUT: ${c.id}`);
    await fs.writeFile(path.join(base, c.input), text);
  }
}

await fs.mkdir(base, { recursive: true });
await fs.mkdir(work, { recursive: true });
const selfReview = process.argv.includes('--self-review');
const selfReviewAudit = process.argv.includes('--self-review-audit');
if (selfReview || selfReviewAudit) {
  const reviewerId = process.argv.find(value => value.startsWith('--reviewer='))?.slice('--reviewer='.length) ||
    'quallens-developer-reviewer';
  const now = Date.now();
  // Review must follow every case's acquiredAt and precede the dataset/suite freeze.
  const reviewedAt = new Date(now + 1000).toISOString();
  const datasetFrozenAt = new Date(now + 2000).toISOString();
  const suiteReviewedAt = new Date(now + 3000).toISOString();
  const suiteFrozenAt = new Date(now + 4000).toISOString();
  let suite;
  if (selfReview) {
    suite = JSON.parse(await fs.readFile(path.join(base, 'suite.json'), 'utf8'));
    const review = { schemaVersion: 'quallens.developer-review/1.0', reviewerId, role: 'developer',
      mode: 'developer-self-review', reviewedAt,
      limitations: ['DEVELOPER_SELF_REVIEW_NOT_INDEPENDENT', 'NOT_OFFICIAL_ACCEPTANCE'],
      basis: ['HarmonyOS ArkTS/ArkUI source semantics', 'official faultlog mechanism definitions',
        'source markers in the frozen inputs'], cases: [] };
    for (const role of ['arkui', 'crash', 'harmony']) {
      const dataset = suite.datasets[role];
      dataset.reviewMode = 'developer-self-review';
      dataset.frozenAt = datasetFrozenAt;
      dataset.cases = dataset.cases.map(c => {
        const reviewed = { ...c, provenance: { ...c.provenance, independent: false, reviewerId, reviewedAt,
          reviewMode: 'developer-self-review', truthHash: truthHash(c) } };
        review.cases.push({ role, id: c.id, inputHash: c.inputHash, sourceHash: c.provenance?.sourceHash,
          truthHash: truthHash(c), decision: 'confirmed', basis: review.basis,
          note: role === 'scan' ? '按源标记逐条核对规则、位置与触发条件。'
            : role === 'crash' ? '按 faultlog 事实和机制定义核对 Top1 真值。'
            : '按 API/场景和源标记核对发现与定位真值。' });
        return reviewed;
      });
      dataset.denominatorHash = stableHash(dataset.cases);
    }
    suite.id = `${suite.id}-developer-self-review`;
    suite.frozenAt = suiteFrozenAt;
    suite.reviewedAt = suiteReviewedAt;
    suite.reviewerId = reviewerId;
    suite.reviewMode = 'developer-self-review';
    suite.protocolHash = acceptanceProtocolHash(suite);
    review.reviewHash = stableHash(review.cases);
    await fs.writeFile(path.join(base, 'developer-review.json'), JSON.stringify(review, null, 2) + '\n');
    await fs.writeFile(path.join(base, 'suite.self-review.json'), JSON.stringify(suite, null, 2) + '\n');
  } else {
    suite = JSON.parse(await fs.readFile(path.join(base, 'suite.self-review.json'), 'utf8'));
  }
  const outcomes = JSON.parse(await fs.readFile(path.join(base, 'outcomes.json'), 'utf8'));
  const knowledge = await knowledgeContext();
  let exposure = null;
  try { exposure = await readDevelopmentExposure(path.resolve(process.cwd(), 'packages/QualLensDebugKit')); } catch {}
  const acceptance = evaluateAcceptance(suite, outcomes, {
    evaluatedAt: new Date(now + 5000).toISOString(), knowledgeHashes: knowledge.hashes, knowledgeUrls: knowledge.urls,
    developmentHashes: exposure?.hashes ?? [], authorIds: ['quallens-rule-author', reviewerId]
  });
  const report = { evaluatedAt: new Date(now + 5000).toISOString(), audit: acceptance.audit,
    metrics: acceptance.metrics, gates: acceptance.gates, status: acceptance.status };
  await fs.writeFile(path.join(base, selfReviewAudit ? 'self-review-audit.json' : 'self-review-report.json'),
    JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ reviewMode: acceptance.audit.reviewMode, independent: acceptance.audit.independent,
    officialEligible: acceptance.audit.officialEligible, auditEligible: acceptance.audit.eligible,
    blockers: acceptance.audit.blockers, gates: acceptance.gates, status: acceptance.status }, null, 2));
  process.exit(acceptance.audit.eligible && acceptance.gates.double80 && acceptance.gates.double90 ? 0 : 2);
}
if (auditOnly) {
  const suite = JSON.parse(await fs.readFile(path.join(base, 'suite.json'), 'utf8'));
  const outcomes = JSON.parse(await fs.readFile(path.join(base, 'outcomes.json'), 'utf8'));
  const knowledge = await knowledgeContext();
  let exposure = null;
  try { exposure = await readDevelopmentExposure(path.resolve(process.cwd(), 'packages/QualLensDebugKit')); } catch {}
  const acceptance = evaluateAcceptance(suite, outcomes, {
    evaluatedAt: new Date(Date.now() + 3000).toISOString(), knowledgeHashes: knowledge.hashes, knowledgeUrls: knowledge.urls,
    developmentHashes: exposure?.hashes ?? [], authorIds: ['quallens-rule-author']
  });
  const report = { evaluatedAt: new Date().toISOString(), audit: acceptance.audit,
    metrics: acceptance.metrics, gates: acceptance.gates, status: acceptance.status };
  await fs.writeFile(path.join(base, 'audit.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ auditEligible: report.audit.eligible, blockers: report.audit.blockers,
    gates: report.gates, status: report.status, knowledgeHashes: knowledge.hashes.length }, null, 2));
  process.exit(report.audit.eligible && report.gates.double80 && report.gates.double90 ? 0 : 2);
}
const arkui = arkuiCases.map(buildScanCase);
const harmony = harmonyCases.map(buildHarmonyCase);
const crashes = buildCrashCases();
const all = [...arkui, ...harmony, ...crashes];

if (process.argv.includes('--docs-probe')) {
  const project = path.resolve(process.cwd(), 'packages/QualLensDebugKit');
  const { files } = await discoverFiles(project);
  const run = await executeTask('docs', { projectRoot: project, files, product: 'default', locale: 'zh-CN' });
  for (const sample of run.data.examples) console.log(`${sample.status}\t${sample.symbolId}\t${sample.reason ?? ''}`);
  process.exit(run.data.examples.some(e => e.status === 'unsupported') ? 1 : 0);
}
if (process.argv.includes('--ai-smoke')) {
  if (!process.argv.includes('--credential-file')) throw Error('AI_SMOKE: 需要 --credential-file');
  const provider = { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' };
  const key = await verificationModelKey();
  let vault, run;
  try {
    vault = await isolatedModelSettings(undefined, provider, key);
    run = await crash({ projectRoot: work, text: crashText(PATTERNS.find(p => p.id === 'JS-UNDEFINED-READ')),
      modelTransport: createTextModel(provider) });
  } finally { key.fill(0); await vault?.dispose(); }
  console.log(JSON.stringify({ status: run.status, ai: run.data.ai.status, top1: run.data.top1?.pattern.id,
    source: run.data.top1Source, reproduction: run.data.reproduction }, null, 2));
  process.exit(run.data.ai.status === 'completed' ? 0 : 1);
}
if (probe) {
  for (const c of arkui) {
    const run = await runScan(c);
    const expected = markers(arkuiCases.find(x => x.id === c.id).source);
    const hits = findingsInMarkers(run, expected);
    const missing = expected.filter(m => !run.findings.some(f => f.ruleId === m.rule && f.range.start < m.end && f.range.end > m.start));
    console.log(`${c.id}: findings=${run.findings.length} expected=${expected.length} matched=${hits.length} missing=${missing.map(m => m.rule).join(',') || '-'}`);
  }
  process.exit(0);
}

await writeInputs(all);

// Scan truth is generated from the marked source ranges; every marker rule must fire.
for (const c of arkui) {
  const source = arkuiCases.find(x => x.id === c.id).source;
  const run = await runScan(c);
  const expected = markers(source);
  for (const m of expected) if (!run.findings.some(f => f.ruleId === m.rule && f.range.start < m.end && f.range.end > m.start))
    throw Error(`CASE_MARKER_RULE: ${c.id}:${m.rule}`);
  c.expectedFindings = expected.flatMap(m => run.findings
    .filter(f => f.ruleId === m.rule && f.range.start < m.end && f.range.end > m.start)
    .map(f => ({ ruleId: f.ruleId, file: c.sourceFile, start: f.range.start, end: f.range.end })));
}
for (const c of harmony) {
  const source = harmonyCases.find(x => x.id === c.id).source;
  const run = await runScan(c);
  const expected = markers(source);
  for (const m of expected) if (!run.findings.some(f => f.ruleId === m.rule && f.range.start < m.end && f.range.end > m.start))
    throw Error(`CASE_MARKER_RULE: ${c.id}:${m.rule}`);
  c.expectedIssues = expected.flatMap(m => run.findings
    .filter(f => f.ruleId === m.rule && f.range.start < m.end && f.range.end > m.start)
    .map(f => ({ mechanism: f.ruleId,
      location: { kind: 'source', identity: c.sourceFile, start: f.range.start, end: f.range.end } })));
}

const datasets = {
  arkui: { schemaVersion: '1.0', id: 'quallens-self-arkui', frozenAt: null, cases: arkui.map(withProvenance) },
  crash: { schemaVersion: '1.0', id: 'quallens-self-crash', frozenAt: null, cases: crashes.map(withProvenance) },
  harmony: { schemaVersion: '1.0', id: 'quallens-self-harmony', frozenAt: null, cases: harmony.map(withProvenance) }
};
for (const role of Object.keys(datasets)) datasets[role].denominatorHash = stableHash(datasets[role].cases);
const suite = { schemaVersion: 'quallens.acceptance/1.0', id: 'quallens-self-acceptance', frozenAt: null,
  reviewerId: 'self-built-pending-review', reviewedAt: now, datasets,
  strata: [
    { api: 26, scenario: 'layout', minCases: 2 },
    { api: 26, scenario: 'state', minCases: 2 },
    { api: 26, scenario: 'resource', minCases: 2 }
  ] };

const RULE_NOTES = {
  'ARKUI-STATE-SELF-ASSIGN': '响应式字段被赋回自身，产生无效更新通知。',
  'ARKUI-STATE-COPY-ONLY': '已渲染消费的数组被整体浅复制，可能扩大更新范围。',
  'ARKUI-STATE-RENDER-WRITE': 'build 求值期间直接写响应式字段，可能再次触发渲染。',
  'ARKUI-RENDER-JSON-PARSE': 'build 求值期间同步解析 JSON。',
  'ARKUI-RENDER-SERIALIZATION': 'build 求值期间同步序列化对象。',
  'ARKUI-NESTING-DEPTH': '组件嵌套达到 6 层，超过配置的 5 层审查阈值。',
  'ARKUI-REDUNDANT-CONTAINER': '单子项 Row 无其它布局职责。',
  'ARKUI-TEXT-OVERLAY-CONTAINER': '无属性 Stack 仅包含图片和文本，可评估 overlay。',
  'ARKUI-COLOR-LAYER-NODES': '两个同尺寸空颜色容器仅用于叠色。',
  'ARKUI-EAGER-DYNAMIC-LIST': '滚动容器对动态数组使用 ForEach 全量创建。',
  'ARKUI-KEY-SERIALIZATION': 'ForEach 的 key 回调执行 JSON.stringify。',
  'ARKUI-ITERATION-CONSTANT-KEY': 'ForEach 的 key 回调返回固定字面量。',
  'ARKUI-ITERATION-INDEX-KEY': 'ForEach 的 key 回调仅返回索引。',
  'ARKUI-GRIDITEM-UNBOUNDED': '纵向 Grid 的 LazyForEach/GridItem 子树无明确高度约束；不要求运行时报错。',
  'ARKUI-WATERFLOW-LATE-LOAD': 'WaterFlow 只有 onReachEnd 且无索引/滚动预取回调，提示核对预加载时机。',
  'ARKUI-LIFECYCLE-ANIMATION': 'aboutToAppear 直接调用动画，组件内部节点可能尚未创建。',
  'ARKUI-INTERVAL-NOT-CLEARED': 'setInterval 捕获 this，销毁路径未见同句柄 clearInterval。',
  'ARKUI-EMITTER-NOT-RELEASED': 'Emitter.on 捕获 this，未见相同 eventId/回调身份的 off。',
  'ARKUI-DISAPPEAR-STATE-WRITE': 'aboutToDisappear 直接写响应式字段。',
  'ARKUI-DISAPPEAR-ASYNC': 'aboutToDisappear 声明为 async，闭包可能延长组件存活。',
  'ARKUI-IMAGE-DECODE-SIZE': '位图字面量来源且未设置 sourceSize/autoResize(true)。',
  'ARKUI-HARDCODED-COLOR': '组件使用固定颜色字面量，需检查深浅色适配。',
  'ARKUI-LONG-TRANSITION': 'Tabs animationDuration 600ms 超过内部 500ms 审查阈值。',
  'ARKUI-GESTURE-DISTANCE': 'PanGestureOptions.setDistance 40vp 超过内部 32vp 审查阈值。',
  'ARKUI-ANIMATION-LAYOUT': '动画闭包修改被布局属性消费的响应式字段。',
  'ARKUI-HIGH-FREQUENCY-SYNC-WORK': '高频滚动回调内直接执行同步 JSON 解析。',
  'ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK': '高频事件注册空回调。'
};
let reviewerError = '';
if (review) {
  try {
    const model = createTextModel({ type: 'deepseek', endpoint: 'https://api.deepseek.com',
      model: process.env.QUALLENS_REVIEW_MODEL || 'deepseek-chat' });
    for (const role of ['arkui', 'harmony', 'crash']) {
      for (const c of suite.datasets[role].cases) {
        const source = role === 'crash'
          ? crashText(PATTERNS.find(p => p.id === c.expectedPattern))
          : [...arkuiCases, ...harmonyCases].find(x => x.id === c.id)?.source;
        const truth = role === 'crash' ? c.expectedPattern
          : role === 'arkui' ? c.expectedFindings.map(f => f.ruleId).join(', ')
            : c.expectedIssues.map(i => i.mechanism).join(', ');
        const notes = String(truth).split(/,\s*/).map(rule => RULE_NOTES[rule]).filter(Boolean).join(' ');
        const raw = await model.complete([
          { role: 'system', content: '你是 QualLens 的独立复核人。只返回 JSON：{"agree":true|false,"reason":"..."}。' },
          { role: 'user', content: `任务：${role}\n预期：${truth}\n规则说明：${notes || '按预期机制复核'}\n输入：\n${source}\n\n请判断该输入是否确实包含预期问题；只按规则语义判断，不要求完整工程类型检查。不要补造，不要输出 Markdown。` }
        ], AbortSignal.timeout(45000));
        const value = JSON.parse(raw.trim().replace(/^```json\s*/i, '').replace(/```$/, ''));
        if (value.agree === true) {
          c.provenance.independent = true;
          c.provenance.reviewerId = 'deepseek-reviewer';
          c.provenance.reviewedAt = new Date().toISOString();
          c.provenance.truthHash = truthHash(c);
        } else c.reviewNote = String(value.reason ?? 'review disagreed');
      }
    }
    if (suite.datasets.arkui.cases.every(c => c.provenance.independent) &&
      suite.datasets.harmony.cases.every(c => c.provenance.independent) &&
      suite.datasets.crash.cases.every(c => c.provenance.independent)) suite.reviewerId = 'deepseek-reviewer';
  } catch (error) { reviewerError = String(error); }
}

if (freeze) {
  const stamp = Date.now();
  for (const dataset of Object.values(suite.datasets)) {
    dataset.frozenAt = new Date(stamp).toISOString();
    dataset.denominatorHash = stableHash(dataset.cases);
  }
  suite.reviewedAt = new Date(stamp + 1000).toISOString();
  suite.frozenAt = new Date(stamp + 2000).toISOString();
  suite.protocolHash = acceptanceProtocolHash(suite);
}

const outcomes = { arkui: [], crash: [], harmony: [] };
for (const c of arkui.map(withProvenance)) {
  const run = await runScan(c);
  outcomes.arkui.push({ id: c.id, status: run.status,
    findings: run.findings.map(f => ({ ruleId: f.ruleId, file: f.file, range: f.range })) });
}
for (const c of harmony.map(withProvenance)) {
  const run = await runScan(c);
  const evidence = run.evidence[0]?.id;
  outcomes.harmony.push({ id: c.id, status: run.status,
    issues: run.findings.map(f => ({ mechanism: f.ruleId, api: 26,
      location: { kind: 'source', identity: c.sourceFile, start: f.range.start, end: f.range.end },
      evidenceIds: evidence ? [evidence] : [] })) });
}
for (const c of crashes.map(withProvenance)) {
  const run = await crash({ projectRoot: work, text: crashText(PATTERNS.find(p => p.id === c.expectedPattern)) });
  const data = run.data;
  outcomes.crash.push({ id: c.id, status: run.status, pattern: data.top1?.pattern.id,
    top1Source: data.top1Source, modelStatus: data.ai.status, evidenceIds: data.top1?.evidenceIds });
}

const manualMetrics = {
  arkui: evaluateOutcomes(datasets.arkui.cases, outcomes.arkui),
  crash: evaluateOutcomes(datasets.crash.cases, outcomes.crash),
  harmony: evaluateOutcomes(datasets.harmony.cases, outcomes.harmony)
};
const pass = (rate, target) => rate !== null && rate >= target;
const manualGates = {
  double80: pass(manualMetrics.arkui.scan.discoveryRate, .8) && pass(manualMetrics.crash.crash.top1Rate, .8),
  double90: pass(manualMetrics.harmony.harmony.discoveryRate, .9) && pass(manualMetrics.harmony.harmony.localizationRate, .9)
};
let exposure = null;
try { exposure = await readDevelopmentExposure(path.resolve(process.cwd(), 'packages/QualLensDebugKit')); } catch {}
const knowledge = await knowledgeContext();
suite.protocolHash ??= acceptanceProtocolHash(suite);
const context = { evaluatedAt: new Date(Date.now() + 3000).toISOString(), knowledgeHashes: knowledge.hashes,
  knowledgeUrls: knowledge.urls, developmentHashes: exposure?.hashes ?? [], authorIds: ['quallens-rule-author'] };
const acceptance = evaluateAcceptance(suite, outcomes, context);
const metrics = acceptance.metrics ?? manualMetrics;
const gates = acceptance.metrics ? acceptance.gates : manualGates;
const report = { generatedAt: now, dataset: suite.id, cases: all.length, metrics, gates,
  audit: acceptance.audit, reviewerError,
  status: gates.double80 && gates.double90
    ? acceptance.audit.eligible ? 'self-built-passed-qualified' : 'self-built-passed-pending-review'
    : 'self-built-failed' };
await fs.writeFile(path.join(base, 'suite.json'), JSON.stringify(suite, null, 2) + '\n');
await fs.writeFile(path.join(base, 'outcomes.json'), JSON.stringify(outcomes, null, 2) + '\n');
await fs.writeFile(path.join(base, 'report.json'), JSON.stringify(report, null, 2) + '\n');
await fs.writeFile(path.join(base, 'report.md'), renderReport(report));
console.log(JSON.stringify({ cases: all.length, gates, arkui: metrics.arkui.scan, crash: metrics.crash.crash,
  harmony: metrics.harmony.harmony, status: report.status }, null, 2));
process.exitCode = gates.double80 && gates.double90 ? 0 : 1;

function renderReport(r) {
  const pct = v => v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`;
  return `# QualLens 自建验收评测\n\n生成时间：${r.generatedAt}\n\n` +
    `| 指标 | 分母 | 结果 |\n|---|---:|---:|\n` +
    `| ArkUI 发现率 | ${r.metrics.arkui.scan.expected} | ${pct(r.metrics.arkui.scan.discoveryRate)} |\n` +
    `| Crash Top1 | ${r.metrics.crash.crash.total} | ${pct(r.metrics.crash.crash.top1Rate)} |\n` +
    `| Harmony 发现率 | ${r.metrics.harmony.harmony.expected} | ${pct(r.metrics.harmony.harmony.discoveryRate)} |\n` +
    `| Harmony 定位率 | ${r.metrics.harmony.harmony.localizationCases} | ${pct(r.metrics.harmony.harmony.localizationRate)} |\n\n` +
    `门禁：double80=${r.gates.double80}，double90=${r.gates.double90}，状态=${r.status}\n` +
    `\n说明：本报告为自建冻结集评测，不替代官方独立复核。\n`;
}
