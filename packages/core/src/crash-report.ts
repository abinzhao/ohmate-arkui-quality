import type { QualityRun } from '@quallens/contracts';
import type { CrashData } from './crash.js';
import type { CrashFrame } from './crash-patterns.js';
import type { FaultRepairPlan } from './crash-guidance.js';
import type { FreezeSupplement } from './freeze-supplement.js';
import type { DeviceRetest } from './crash-retest.js';
import type { StaticRescan } from './crash-static-rescan.js';
import { escapeHtml } from './reports.js';

type CrashEvidenceSupplement = NonNullable<CrashData['evidenceSupplement']>;

export function supplementNote(receipt: CrashEvidenceSupplement): string {
  if (receipt.kind === 'native-fault-thread') {
    if (receipt.status === 'accepted') return '已采用同一事故的故障线程栈；业务根因仍需复现确认。';
    if (receipt.status === 'insufficient') return '附件未提供故障线程栈；其他线程不能补位。';
    if (receipt.reason === 'identity-mismatch') return '未采用附件：进程、应用构建、故障时间、线程或故障原因不一致。';
    if (receipt.reason === 'identity-missing') return '未采用附件：缺少可核对的事故或应用构建标识。';
    if (receipt.reason === 'unreadable') return '未采用附件：无法读取或校验附件。';
    return '请选择同一事故的完整系统 faultlog，须包含故障线程栈；其他线程不能补位。';
  }
  switch (receipt.status) {
    case 'missing': return '请选择同一故障构建的 SourceMap 与身份清单。';
    case 'rejected': return '映射未采用，请核对映射文件、日志哈希及构建身份。';
    case 'insufficient': return '映射未提供可核对的业务调用位置；请补齐同构建映射与工程源码。';
    case 'accepted': return '映射提供了业务调用线索，业务根因仍需复现确认。';
  }
}
const supplementTitle = (receipt: CrashEvidenceSupplement) =>
  receipt.kind === 'js-source-map' ? '源码映射补证' : 'Native 故障线程补证';
const supplementSiteLabel = (receipt: CrashEvidenceSupplement) =>
  receipt.kind === 'js-source-map' ? '补证后调用线索' : '补证后故障线程参考';

const detectorStackRoles = { access: '违规操作栈', allocation: '分配栈', release: '释放栈', previousRelease: '先前释放栈' } as const;
const detectorTermination = {
  'reported-abort': '检测器报告 ABORTING；未关联同一事故的系统记录。',
  'faultlog-signal': '同报告的系统信号与故障线程已关联。',
  'not-established': '未证实进程因本报告终止。'
} as const;

export function renderCrashMarkdown(data: CrashData, run: QualityRun, knowledgeVersion: string, knowledgeHash: string, freezeNote?: string): string {
  const { triage, buildIdentity, symbols, restoration, evidenceSupplement, facts, sourceContext, candidates,
    location, repairPlan, problemReferences, articleReferences, freezeSupplement, freezeLink, errorCodeChains } = data;
  const { inputHash } = run;
  const associationMissing = data.association.missing;
  return `# QualLens Crash\n\n状态：${run.status}\n\n输入：${inputHash}\n\n# 故障分诊\n\n` +
    `类型：${triage.type}${triage.subtype ? ` / ${triage.subtype}` : ''} · 置信度：${triage.confidence} · 路由：${triage.route}\n\n` +
    `完整度：${triage.completeness.matched}/${triage.completeness.required}` +
    (triage.completeness.missing.length ? ` · 缺少：${triage.completeness.missing.join('、')}` : '') + '\n\n' +
    (triage.evidence.length ? `结构证据：\n${triage.evidence.map(item => `- ${item}`).join('\n')}\n\n` : '') +
    (triage.candidates.length > 1 ? `候选：\n${triage.candidates.map(item =>
      `- ${item.type}${item.subtype ? ` / ${item.subtype}` : ''} · ${item.confidence} · ${item.reason}`).join('\n')}\n\n` : '') +
    (triage.excluded.length ? `排除：\n${triage.excluded.map(item => `- ${item}`).join('\n')}\n\n` : '') +
    `说明：${triage.notes.join(' ')}\n\n# 复现报告\n\n` +
    `- 环境：${data.reproduction.environment}\n- 构建：${data.reproduction.build}\n- 会话：${data.reproduction.session}\n` +
    `- 触发路径：${data.reproduction.triggerPath}\n- 预期：${data.reproduction.expected}\n- 实际：${data.reproduction.actual}\n` +
    `- 证据：${data.reproduction.evidence}\n- 下一步：${data.reproduction.next}\n` +
    `- 前置条件：${data.reproduction.preconditions ?? '缺失'}\n` +
    `- 步骤：${(data.reproduction.steps ?? []).join(' → ') || '缺失'}\n` +
    `- 置信度：${data.reproduction.confidence ?? 0}\n` +
    `- 采集来源：${data.reproduction.captureSource ?? 'inline'}\n` +
    (data.reproduction.sampleClass ? `- 样例类别：${data.reproduction.sampleClass}\n` : '') +
    `- 证据引用：${(data.reproduction.evidenceRefs ?? []).join(', ') || '缺失'}\n` +
    `- 复现缺失：${(data.reproduction.missing ?? []).join('；') || '无'}\n\n# 构建身份\n\n` +
    (buildIdentity.status === 'verified'
      ? `状态：已验证（用户提供清单）\n\nBuildId：${buildIdentity.buildId}\n模块：${buildIdentity.module}\n源码 hash：${buildIdentity.sourceHash}\n\n清单核对不证明故障构建认证，也不生成源码行号映射。`
      : `状态：未验证\n\n${buildIdentity.reason}`) +
    `\n\n# 符号还原\n\n` +
    (symbols ? `状态：${symbols.status}\n\n${symbols.summary}\n\n身份依据：${symbols.identityBasis === 'caller-manifest' ? '调用方清单一致' : '未核对构建清单'}\n\n` +
      (symbols.frames.length ? symbols.frames.map(f => `- ${f.raw}\n  → ${f.original ? `${f.original.file}:${f.original.line}:${f.original.column}` : f.reason ?? '未还原'}${f.verified ? ' · 清单一致' : ''}`).join('\n') : '没有可还原的栈帧') +
      (symbols.missing.length ? `\n\n缺口：\n${symbols.missing.map(m => `- ${m}`).join('\n')}` : '') :
      '未提供 SourceMap 与构建清单；源码位置未还原。') +
    `\n\n# 发布态还原\n\n模式：${restoration.mode}\n\n状态：${restoration.status}\n\n` +
    `还原位置：${restoration.restoredFrames} 帧 · 原始栈：${restoration.rawFrames} 帧 · 无法还原：${restoration.unavailableFrames} 帧\n\n` +
    `${restoration.summary}\n\n` +
    (restoration.missing.length ? `缺口：\n${restoration.missing.map(item => `- ${item}`).join('\n')}` : '无额外汇总缺口。') +
    (evidenceSupplement ? `\n\n# ${supplementTitle(evidenceSupplement)}\n\n${supplementNote(evidenceSupplement)}` +
      (evidenceSupplement.inputs.length ? `\n\n输入附件：${evidenceSupplement.inputs.map(item => item.path).join('、')}` : '') +
      (evidenceSupplement.afterSite ? `\n\n${supplementSiteLabel(evidenceSupplement)}：${formatSite(evidenceSupplement.afterSite)}` : '') : '') +
    `\n\n# 日志事实\n\n` +
    `知识版本：${knowledgeVersion}\n\n知识内容：${knowledgeHash}\n\n模型身份：${data.ai.identity ? JSON.stringify(data.ai.identity) : '未配置或未调用'}\n\n` +
    `类型：${facts.family}\n\n错误：${facts.errorName ?? facts.signal ?? '缺失'}\n\n消息：${facts.message ?? facts.signalCode ?? '缺失'}\n\n` +
    (facts.code ? `错误码：${facts.code}\n\n` : '') +
    (facts.sanitizer?.association === 'standalone' ? '' : facts.frames.map(f => `- ${f.raw}`).join('\n')) +
    (facts.sanitizer ? `\n\n# 检测器证据\n\n${facts.sanitizer.detector} · ${facts.sanitizer.kind} · 日志第 ${facts.sanitizer.headerLine} / ${facts.sanitizer.summaryLine} 行\n\n` +
      detectorTermination[facts.sanitizer.termination] + '\n\n' +
      Object.entries(facts.sanitizer.frames).filter(([, frames]) => frames.length).map(([role, frames]) =>
        `## ${detectorStackRoles[role as keyof typeof detectorStackRoles]}\n\n` + frames.map(frame => `- ${frame.raw}`).join('\n')).join('\n\n') : '') +
    (facts.nativeModuleErrors?.length ? `\n\n# Native 模块加载失败（NativeModuleErrorInfo）\n\n` +
      facts.nativeModuleErrors.map(item => `- ${item.module ?? '未知模块'}${item.code ? ` · ${item.code}` : ''} · ${item.message}`).join('\n') +
      `\n\n共 ${facts.nativeModuleErrors.length} 条（最多 20 条）；这些条目不是崩溃调用栈，不能把全部加载失败归因为根因。` : '') +
    (sourceContext.length ? '\n\n# 显式关联源码 · 故障构建对应关系未验证\n\n' + sourceContext.map(s =>
      `帧 ${s.frameIndex} → ${s.file}:${s.line} · revision ${s.revision} · hash ${s.contentHash}\n\n${s.excerpt}`).join('\n\n') : '') +
    (facts.freeze ? `\n\n# Freeze 事实\n\n事件：${facts.freeze.event}\n\n目标：${facts.freeze.targetKind} / TID ${facts.freeze.targetTid ?? '缺失'}（${facts.freeze.targetBasis}）\n\n` +
      (facts.freeze.lifecycle ? `生命周期：${facts.freeze.lifecycle.stage ?? '阶段缺失'}${facts.freeze.lifecycle.ability ? ` · ${facts.freeze.lifecycle.ability}` : ''}\n\n` : '') +
      facts.freeze.stacks.map(s => `线程 ${s.tid} ${s.name ?? ''}${s.target ? ' · 故障目标' : ' · 上下文'}\n` +
        s.frames.map(f => `L${f.line} ${f.text}`).join('\n')).join('\n\n') + '\n\n' +
      facts.freeze.observations.map(o => `L${o.line} [${o.kind}] ${o.text}`).join('\n') : '') +
    (data.issue ? `\n\n# Debug Kit 问题包\n\n包：${data.issue.id}\n\n会话：${data.issue.session}\n\n` +
      `应用：${data.issue.bundle} · ${data.issue.module}\n\n构建：${data.issue.build}\n\n最后落盘：${data.issue.flushedAt}\n\n` +
      `附件校验通过（仅数据）：\n\n${data.issue.attachments.map(a => `- ${a.name} · ${a.bytes} bytes · ${a.sha256}`).join('\n')}` : '') +
    (facts.timeline.length ? `\n\n# 崩溃前时间线\n\n${facts.timeline.map(e => `- ${e.at} ${e.event}`).join('\n')}` : '') +
    `\n\n# 知识匹配\n\n首选来源：${data.top1Source === 'model' ? '模型选择（已校验证据）' : data.top1Source === 'rule' ? '确定性规则' : '无匹配'}\n\n` +
    [...candidates].sort((a, b) => Number(b === data.top1) - Number(a === data.top1)).map((c, i) => `# ${i === 0 ? '首选故障模式' : '备选模式'} ${c.pattern.name}\n\n规则证据：${c.evidenceCompleteness.matched}/${c.evidenceCompleteness.required}\n\n` +
      `原因：${c.pattern.cause}\n\n证据：${c.evidenceIds.join(', ')}\n\n` +
      (location.buildMatch === 'conflict' ? '' : `模式排查参考（非修复方案）：${c.pattern.fix}\n\n`) +
      `参考验证：${c.pattern.verify}\n\n来源：${c.pattern.source.name} · ${c.pattern.source.section}`).join('\n\n') +
    (location.sourceReference ? `\n\n故障线程源码参考（仅来自日志）：${formatSite(location.sourceReference)}` : '') +
    (location.callerContext ? `\n\n调用上下文（更早应用帧待还原）：${formatSite(location.callerContext)}` : '') +
    `\n\n# ${repairTitle(repairPlan)}\n\n${staticRescanText(data.staticRescan)}\n\n${retestText(data.deviceRetest)}\n\n` +
    (location.triggerSite ? `待核对位置：${formatSite(location.triggerSite)}\n\n` : '') +
    repairPlan.options.map(option => `- 条件：${option.when}\n  改法：${option.action}\n  复验：${option.verify}`).join('\n') +
    `\n\n${repairPlan.missing.join('；')}\n\n# 模型候选复核（修复建议仍由证据规则生成）\n\n状态：${data.ai.status}\n\n诊断范围：${data.diagnosisScope}（完成不表示深层业务根因已证实）\n\n${data.ai.output?.explanation ?? data.ai.reason ?? ''}\n\n` +
    (data.ai.verificationSteps?.map(item => `- ${item.step} · 前提：${item.premise} · 证据：${item.evidenceIds.join(', ')}`).join('\n') ?? '') +
    (data.diagnosis ? `\n\n责任领域：${data.diagnosis.responsibility}\n\n缺失证据：\n${data.diagnosis.missingEvidence.map(s => `- ${s}`).join('\n') || '- 无'}\n\n验证建议：\n${(Array.isArray(data.diagnosis.verification) ? data.diagnosis.verification : [data.diagnosis.verification]).map(s => `- ${s}`).join('\n') || '- 无'}` : '') +
    `\n\n# 问题资料（仅供参考，非当前故障事实）\n\n` +
    problemReferences.map(r => `- ${r.heading} · ${r.module}\n  ${r.cause ?? r.excerpt.slice(0, 1000)}\n  来源：${r.source} ${r.pointer ?? `L${r.startLine}-L${r.endLine}`} · ${r.sourceHash}` +
      (r.versionScope ? `\n  版本范围：${r.versionScope}` : '')).join('\n') +
    articleReferences.map(r => `\n- ${r.heading} · ${r.source}:L${r.startLine}-L${r.endLine} · ${r.sourceHash}` +
      (r.versionScope ? `\n  版本范围：${r.versionScope}` : '') +
      (r.sourceWarning ? `\n  资料完整性：${r.sourceWarning}` : '')).join('') +
    (freezeSupplement ? `\n\n# 同期采样补证\n\n${freezeNote}\n\n${freezeComparisonText(freezeSupplement)}` +
      (freezeSupplement.status === 'accepted' && freezeSupplement.input
        ? `\n\n采用的采样附件：${freezeSupplement.input.path}\n\n${FREEZE_SUPPLEMENT_SCOPE}` : '') +
      (freezeSupplement.buildId ? `\n\n${freezeBuildLabel(freezeSupplement)}：${freezeSupplement.buildId}` +
        (captureProofPath(freezeSupplement) ? `；凭据：${captureProofPath(freezeSupplement)}` : '') : '') +
      freezeSampleGroups(freezeSupplement).map(([label, samples]) => `\n\n## ${label}\n` +
        samples.map(sample => `\n- ${sample.sourceAt ?? sample.at} · L${sample.line} · ${sample.topFrame}`).join('')).join('') : '') +
    (freezeLink ? `\n\n# 原日志等待链\n\n状态：${freezeLink.status}\n\n${freezeLink.summary}\n\n` +
      (freezeLink.waitChain.length ? freezeLink.waitChain.map(edge => `- ${edge.from} → ${edge.to}` +
        (edge.waitSeconds !== undefined ? ` · 等待 ${edge.waitSeconds}s` : '') + ` · L${edge.line}`).join('\n') : '未见显式等待依赖') +
      (freezeLink.cycles.length ? `\n\n等待环：\n${freezeLink.cycles.map(cycle => `- ${cycle.join(' → ')}`).join('\n')}` : '') +
      (freezeLink.resources.length ? `\n\n整机资源：\n${freezeLink.resources.map(r => `- ${r.kind} ${r.value}${r.unit} · ${r.state} · L${r.line}`).join('\n')}` : '') +
      `\n\n采样 ${freezeLink.sampleCount} 份，热点 ${freezeLink.hotspotCount} 项` +
      (freezeLink.missing.length ? `\n\n缺口：\n${freezeLink.missing.map(m => `- ${m}`).join('\n')}` : '') : '') +
    `\n\n# 错误码定位（资料匹配，不证明根因）\n\n` +
    (errorCodeChains.length ? errorCodeChains.map(chain => `## ${chain.code}\n\n` +
      chain.modules.map(m => `- ${m.module} · ${m.heading}\n  来源：${m.source}:L${m.startLine}-L${m.endLine} · ${m.sourceHash}` +
        (m.cause ? `\n  原因：${m.cause}` : '') + `\n  需核对：${m.requiredEvidence.join('；') || '—'}` +
        (m.exclusions.length ? `\n  排除：${m.exclusions.join('；')}` : '')).join('\n')).join('\n\n') :
      '未匹配到可归组的错误码资料。') +
    `\n\n# 上下文关联\n\n状态：${data.association.status}\n\n${associationMissing.join('\n')}` +
    `\n\n# 缺失与限制\n\n${run.missing.join('\n')}\n\nNative 信号只确定故障类别；原始业务责任仍需现场证据。` +
    (symbols ? (symbols.status === 'completed'
      ? '已按显式清单执行 SourceMap 反解；源码位置不等于业务根因。'
      : '符号还原未完成，缺口见上；未使用猜测位置。') : '未提供映射，未执行 SourceMap 反解。') +
    'BuildId 仅按显式清单核对，不从日志或文件名推断关联。';
}

const FREEZE_SUPPLEMENT_SCOPE = '仅更新采样对比；未改变故障模式或根因结论。';

function freezeComparisonText(supplement: FreezeSupplement): string {
  const labels = { stable: '栈一致', changed: '栈有变化', unavailable: '无法比较' };
  const view = (item: FreezeSupplement['before']) => `${item.sampleCount} 份 · ${labels[item.comparison]}`;
  return `补证前：${view(supplement.before)} → 补证后：${view(supplement.after)}`;
}

function freezeBuildLabel(supplement: FreezeSupplement): string {
  return supplement.buildOrigin === 'original-log' ? '原日志记录的构建标识' :
    supplement.buildOrigin === 'issue-package' ? '问题包记录的构建标识' : '采集方构建标识';
}

function captureProofPath(supplement: FreezeSupplement): string | undefined {
  return !supplement.buildOrigin || supplement.buildOrigin === 'capture-proof' ? supplement.buildProof?.path : undefined;
}

function freezeSampleGroups(supplement: FreezeSupplement) {
  const groups = [['原件采样', supplement.originalSamples ?? []], ['附件采样', supplement.samples ?? []]] as const;
  return groups.filter(([, samples]) => samples.length);
}

function formatSite(site: CrashFrame): string {
  return site.file && site.line ? `${site.file}:${site.line}${site.column == null ? '' : `:${site.column}`}` : site.raw;
}
function repairTitle(plan: FaultRepairPlan): string {
  return plan.status === 'conditional' ? '修复方案（需核对条件）' : '暂不能给出修复方案';
}
export function staticRescanText(value: StaticRescan | undefined): string {
  if (!value) return '静态规则复扫：未执行。复扫需记录目标文件、规则、修复前后发现数和当前源码哈希。';
  if (value.status === 'rejected') {
    const reason = value.reason === 'unsupported' ? '当前故障没有可核对的候选文件' :
      value.reason === 'stale' ? '回执对应源码与当前文件不一致' :
      value.reason === 'identity-mismatch' ? '回执目标文件与候选文件不一致' : '回执字段不完整';
    return `静态规则复扫：回执未采用（${reason}）。`;
  }
  return `静态规则复扫：已关联回执（规则 ${value.ruleId}，${value.file}；修复前 ${value.beforeRuleCount} → 修复后 ${value.afterRuleCount}，` +
    `记录${value.outcome === 'reported-cleared' ? '已消除' : '仍存在'}，未独立验证）。`;
}
export function retestText(value: DeviceRetest | undefined): string {
  if (!value) return '设备复测：未执行。复测需记录原触发输入、正常与错误边界、观察窗口及新增故障日志。';
  if (value.status === 'rejected') return '设备复测：回执未采用。请核对故障原件、复测输入、三类用例和附件。';
  return `设备复测：已关联回执（记录${value.outcome === 'reported-pass' ? '通过' : '失败'}，未独立验证）。` +
    `构建：${value.candidateBuildId}；观察窗口：${value.window.start} 至 ${value.window.end}；新增故障：${value.newFaults}。` +
    `附件：${value.inputs.map(input => input.path).join('、')}。`;
}
export function renderCrashHtml(data: CrashData, run: QualityRun, freezeNote?: string): string {
  const { facts, top1, location, repairPlan } = data;
  const gaps = [...new Set([...run.missing, ...data.association.missing, ...repairPlan.missing, ...(data.symbols?.missing ?? [])])];
  const status = run.status === 'completed' ? '分析完成' : run.status === 'incomplete' ? '证据不完整' : run.status;
  const esc = escapeHtml;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">` +
    `<title>QualLens 故障报告</title><style>
    :root{color-scheme:light dark;--bg:#f4f6fa;--panel:#fff;--text:#172033;--muted:#49556b;--line:#dbe1eb;--note:#785000;--code:#f4f6fa}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:1rem/1.6 system-ui,sans-serif}
    main{max-width:66rem;margin:auto;padding:clamp(.75rem,3vw,2rem);overflow-wrap:anywhere}
    header,section,details{border:1px solid var(--line);border-radius:.65rem;background:var(--panel);padding:clamp(.75rem,2.5vw,1.5rem);margin-bottom:.75rem}
    h1,h2,p{margin:0}h1{font-size:1.45rem}h2{font-size:1.1rem}h2+p,h1+p,p+p{margin-top:.4rem}
    .status{color:var(--note);font-weight:650}.meta{color:var(--muted)}ul{padding-inline-start:1.4em;margin:.35rem 0 0}
    pre{margin:.55rem 0 0;padding:.65rem;background:var(--code);white-space:pre-wrap;overflow-wrap:anywhere}
    code,pre{font-family:ui-monospace,monospace}summary{cursor:pointer;font-weight:650}
    @media(prefers-color-scheme:dark){:root{--bg:#0d1117;--panel:#141a24;--text:#e6e9f0;--muted:#b2bdd0;--line:#303b4e;--note:#ffd180;--code:#10151e}}
    </style></head><body><main><header><h1>QualLens 故障报告</h1><p class="${run.status === 'completed' ? 'meta' : 'status'}">${esc(status)} · ${esc(facts.family)}</p>` +
    `<p class="meta">${data.assurance === 'trigger-located' ? '业务调用位置有符号证据' :
      data.assurance === 'classified' ? '已识别故障模式' : '尚未识别故障模式'}；业务根因尚未复现确认。</p></header>` +
    `<section><h2>故障分诊</h2><p>类型：<code>${esc(data.triage.type)}${data.triage.subtype ? ` / ${esc(data.triage.subtype)}` : ''}</code>` +
    ` · 置信度 ${data.triage.confidence} · 路由 ${esc(data.triage.route)}</p>` +
    `<p>完整度：${data.triage.completeness.matched}/${data.triage.completeness.required}` +
    (data.triage.completeness.missing.length ? `；缺少：${esc(data.triage.completeness.missing.join('、'))}` : '') + `</p>` +
    (data.triage.evidence.length ? `<ul>${data.triage.evidence.map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : '') +
    (data.triage.candidates.length > 1 ? `<p>候选：${esc(data.triage.candidates.map(item =>
      `${item.type}${item.subtype ? ` / ${item.subtype}` : ''}（${item.confidence}）`).join('；'))}</p>` : '') +
    `<p>${esc(data.triage.notes.join(' '))}</p></section>` +
    `<section><h2>分析结论</h2><p>${esc(top1?.pattern.name ?? '暂无可确认的故障模式')}</p>` +
    `<p>${esc(facts.message ?? facts.signalCode ?? facts.fatalMessage ?? facts.errorName ?? facts.signal ?? facts.freeze?.event ?? '日志缺少错误消息')}</p>` +
    (facts.code ? `<p>错误码：<code>${esc(facts.code)}</code></p>` : '') +
    `<p>报错帧：${location.observedFrame ? `<code>${esc(formatSite(location.observedFrame))}</code>` : '未取得故障栈'}</p>` +
    (location.sourceReference ? `<p>故障线程源码参考（仅来自日志）：<code>${esc(formatSite(location.sourceReference))}</code></p>` : '') +
    (location.callerContext ? `<p>调用上下文（更早应用帧待还原）：<code>${esc(formatSite(location.callerContext))}</code></p>` : '') +
    `<p>业务调用线索：${location.triggerSite ? `<code>${esc(formatSite(location.triggerSite))}</code>` : '待补证'}</p></section>` +
    `<section><h2>${repairTitle(repairPlan)}</h2><p>${esc(staticRescanText(data.staticRescan))}</p>` +
    `<p>${esc(retestText(data.deviceRetest))}</p>` +
    (repairPlan.options.length ? `<ol>${repairPlan.options.map(option => `<li><p>条件：${esc(option.when)}</p>` +
      `<p>改法：${esc(option.action)}</p><p>复验：${esc(option.verify)}</p></li>`).join('')}</ol>` :
      `<p>${esc(repairPlan.missing.at(-1) ?? '')}</p>`) + `</section>` +
    `<section><h2>证据缺口</h2>${gaps.length ? `<ul>${gaps.map(gap => `<li>${esc(gap)}</li>`).join('')}</ul>` : '<p>当前分析未列出缺口。</p>'}</section>` +
    (data.evidenceSupplement ? `<section><h2>${supplementTitle(data.evidenceSupplement)}</h2><p>${esc(supplementNote(data.evidenceSupplement))}</p>` +
      (data.evidenceSupplement.inputs.length ? `<p>输入附件：${esc(data.evidenceSupplement.inputs.map(item => item.path).join('、'))}</p>` : '') +
      (data.evidenceSupplement.afterSite ? `<p>${supplementSiteLabel(data.evidenceSupplement)}：${esc(formatSite(data.evidenceSupplement.afterSite))}</p>` : '') +
      '</section>' : '') +
    (data.freezeSupplement ? `<section><h2>同期采样补证</h2><p>${esc(freezeNote ?? '')}</p>` +
      `<p>${esc(freezeComparisonText(data.freezeSupplement))}</p>` +
      (data.freezeSupplement.status === 'accepted' && data.freezeSupplement.input
        ? `<p>采用的采样附件：<code>${esc(data.freezeSupplement.input.path)}</code></p><p>${esc(FREEZE_SUPPLEMENT_SCOPE)}</p>` : '') +
      (data.freezeSupplement.buildId
        ? `<p>${freezeBuildLabel(data.freezeSupplement)}：<code>${esc(data.freezeSupplement.buildId)}</code>` +
          (captureProofPath(data.freezeSupplement) ? `；凭据：<code>${esc(captureProofPath(data.freezeSupplement)!)}</code>` : '') + '</p>' : '') +
      freezeSampleGroups(data.freezeSupplement).map(([label, samples]) => `<h3>${esc(label)}</h3><ul>` +
        samples.map(sample => `<li>${esc(sample.sourceAt ?? sample.at)} · L${sample.line} · <code>${esc(sample.topFrame)}</code></li>`)
          .join('') + '</ul>').join('') +
      '</section>' : '') +
    (facts.sanitizer ? `<section><h2>检测器证据</h2><p>${esc(facts.sanitizer.detector)} · ${esc(facts.sanitizer.kind)} · 日志第 ${facts.sanitizer.headerLine} / ${facts.sanitizer.summaryLine} 行</p>` +
      `<p>${esc(detectorTermination[facts.sanitizer.termination])}</p>` +
      Object.entries(facts.sanitizer.frames).filter(([, frames]) => frames.length).map(([role, frames]) =>
        `<h3>${detectorStackRoles[role as keyof typeof detectorStackRoles]}</h3><pre>${esc(frames.map(frame => frame.raw).join('\n'))}</pre>`).join('') + '</section>' : '') +
    (facts.sanitizer?.association === 'standalone' ? '' :
      `<section><h2>${facts.family === 'freeze' ? '故障目标采样栈' : '故障线程栈'}</h2>` +
      `${facts.frames.length ? `<pre>${esc(facts.frames.map(item => item.raw).join('\n'))}</pre>` : '<p>未取得故障栈。</p>'}</section>`) +
    `<details><summary>查看完整报告原文</summary><pre>${esc(data.markdown)}</pre></details></main></body></html>`;
}
