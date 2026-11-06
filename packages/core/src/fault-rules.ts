import path from 'node:path';
import { contentHash, stableHash } from '@ohmate/contracts';
import { PATTERNS, type FaultPattern } from './crash-patterns.js';
import { STATIC_FAULT_RULES } from './fault-static-rules.js';
import { QualityReader, qualityLimits } from './quality-inputs.js';
import type { FaultRule } from './fault-rule-types.js';
import jsCases from '../resources/official/best-practices/bpta-scenario-stability-jscrash.json' with { type: 'json' };
import cppCases from '../resources/official/best-practices/bpta-scenario-stability-cppcrash.json' with { type: 'json' };
export type { FaultRule } from './fault-rule-types.js';

export const FAULT_RULE_SCHEMA = 'ohmate.fault-rules/1.0';
export const FAULT_RULE_VERSION = '1.0.0';
const libraryNotes = [
  '机制、信号分类、静态风险和人工定位流程分别计数；知识条目数不等于准确率。',
  'examples 标明合成、官方案例或实际采集；空数组表示尚无该规则的可发布真实日志。',
  'codeFeatures 为分析器消费契约或人工检索描述，不执行来自 JSON 的脚本/正则。',
  '独立验收须冻结完整真值、审核来源独立性并执行真实模型；缺失/拒绝结果保留在分母。',
  '团队追加 ohmate.fault-rules.json 的 TEAM-* 人工定位规则，不能覆盖内置规则或伪装为自动检测器。'
];
const observedJson = 'Error name:SyntaxError\nError message:Unexpected Text in JSON: Invalid Token at position 0, O*M*t* i*v*l*d \nStacktrace:\n    at anonymous entry (entry/src/main/ets/pages/Index.ets:25:16)';
const observedSource = 'HiviewDFX emulator 7.0.0.106; jscrash-io.ohmate.ide.crash.verification-20020081-20261030033007644.log; 原日志字段节选，移除设备/进程标识';
for (const capture of [jsCases, cppCases]) if (contentHash(capture.text) !== capture.textHash) throw Error('FAULT_RULE_SOURCE_HASH');
function officialExamples(p: FaultPattern): FaultRule['examples'] {
  if (p.family !== 'js' || !p.trigger.message) return [];
  const block = [...jsCases.text.matchAll(/^```screen\n([\s\S]*?)^```/gm)].map(m => m[1]).find(t => {
    const name = /^Error name:(.+)$/m.exec(t)?.[1]?.trim(), message = /^Error message:(.+)$/m.exec(t)?.[1]?.trim();
    return !!name && !!message && (p.acceptedErrorNames ?? [p.trigger.errorName]).includes(name) &&
      new RegExp(p.trigger.message!, 'i').test(message) && t.includes('Stacktrace:');
  });
  if (!block) return [];
  // Preserve the exact error and stack excerpt, without publishing device/process metadata from the case.
  const text = block.slice(block.indexOf('Error name:')).split('\nHiLog:')[0].trim();
  return [{ kind: 'official-case', text, source: `${jsCases.url} · 官方公开案例节选，非本次实测`,
    sourceHash: jsCases.textHash }];
}
const builtinCrash: FaultRule[] = PATTERNS.map(p => ({
  id: p.id, title: p.name, domain: 'crash', classification: p.classification, detector: p.id,
  tags: [p.family, ...(p.id.includes('MODULE') || p.id.includes('IMPORT') || p.id.includes('HSP') ? ['ohpm'] : []),
    ...(p.id.includes('HEAP') || p.id.includes('OOM') ? ['memory'] : []),
    ...(p.id.includes('THREAD') ? ['concurrency', 'napi'] : [])],
  phenomenon: p.family === 'js' ? `${p.trigger.errorName ?? ''}: ${p.positive.message ?? p.name}` :
    [p.positive.signal, p.positive.signalCode, p.positive.detectorMessage, p.positive.fatalMessage].filter(Boolean).join(' · '),
  triggerConditions: [...Object.entries(p.trigger).map(([key, value]) => `${key}: ${value}`),
    `必需字段：${p.required.join(', ')}`, ...p.exclusions.map(e => `排除/限制：${e}`)],
  rootCause: p.cause, locate: [`从故障线程提取 ${p.required.join(', ')}，再定位首个相关应用调用帧`, p.verify],
  fix: [p.fix], codeFeatures: Object.entries(p.trigger).map(([key, value]) => ({ kind: 'log', pattern: `${key}: ${value}` })),
  osVersions: p.version, severity: 'high',
  references: [{ source: p.source.name, section: p.source.section, contentHash: p.source.contentHash }],
  examples: [...officialExamples(p), { kind: 'synthetic', text: JSON.stringify(p.positive, null, 2), source: 'pattern positive fixture; 非真实日志',
    sourceHash: stableHash(p.positive) },
    ...(p.id === 'JS-JSON' ? [{ kind: 'observed-log' as const, text: observedJson, source: observedSource,
      sourceHash: contentHash(observedJson) }] : [])]
}));
const extra: [string, string, string, string, string, string][] = [
  ['PROC-NAPI-HANDLE-LIFETIME', 'NAPI 句柄超出作用域', 'napi', '返回后访问保存的裸 napi_value；可能出现原型错误或 Native Crash',
    'scope 关闭后裸句柄不再受保护，跨调用保存需引用管理', '使用 napi_ref 并成对 delete_reference；结合源码与 GC 证据验证'],
  ['PROC-NAPI-ASYNC-WORK', '异步任务提前释放', 'napi', 'napi_queue_async_work 后任务尚未结束即 delete_async_work',
    '异步队列仍访问已释放任务内存', '在 complete 回调管理释放；核对取消与失败路径'],
  ['PROC-NAPI-BUFFER-FREE', '手工释放 VM 缓冲区', 'napi', 'napi_get_arraybuffer_info 得到的地址被 free',
    'VM 负责的缓冲区被重复释放', '保留 VM 所有权，核对外部缓冲区 finalize 契约，使用 ASan 回归'],
  ['PROC-NAPI-THREAD', 'NAPI env 跨线程使用', 'concurrency', '非所属 JS 线程使用 napi_env/napi_value',
    '线程归属不满足 NAPI 契约', '使用线程安全函数调度到所属线程，并核对运行时检测日志'],
  ['PROC-FFI-OWNERSHIP', 'FFI 指针与 ABI 契约不一致', 'ffi', '跨语言参数布局、字节长度或释放方不一致',
    '边界契约不一致可造成越界或悬空访问，须现场证据确认', '对照头文件、符号和 ABI 校验类型/长度，明确唯一释放方'],
  ['PROC-TASKPOOL-SERIALIZATION', '并发任务序列化失败', 'concurrency', 'taskpool: failed to serialize arguments/result',
    '参数或返回值不符合当前 SDK 可序列化类型', '检查错误位置和对象类型，传递允许的数据，处理拒绝而非空 catch'],
  ['PROC-MEMORY-GROWTH', '内存持续增长', 'memory', '同场景重复操作后存活对象/原生分配持续增加',
    '资源保留、缓存或未配对释放均可能导致增长，单次 PSS/OOM 不能证明泄漏', '比较同阶段快照与保留链，区分 JS/Native/DMA，复跑释放路径'],
  ['PROC-OHPM-RUNTIME', '依赖契约冲突导致运行异常', 'ohpm', '升级后导出缺失、HSP 加载失败或初始化异常',
    '运行产物与调用方的版本/导出/安装内容可能不一致', '核对锁文件、产物内容、模块公开导出和初始化顺序，保留实际错误栈']
];
const procedures: FaultRule[] = extra.map(([id, title, tag, phenomenon, rootCause, fix]) => ({
  id, title, domain: tag === 'memory' ? 'performance' : 'crash', classification: 'procedure', detector: null,
  tags: [tag], phenomenon, triggerConditions: [phenomenon, '必须结合现场源码、日志、符号或内存证据，不能仅凭关键词确诊'],
  rootCause, locate: ['保留故障前时间线和构建身份，核对调用与资源生命周期', '使用相同版本工具复现并收集故障帧/分配释放证据'],
  fix: [fix], codeFeatures: [{ kind: 'manual', pattern: phenomenon }],
  osVersions: 'HarmonyOS/OpenHarmony；按实际目标 SDK 的接口及 ABI 核对', severity: 'high',
  references: [{ source: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-coding-standard-api',
    section: '方舟运行时API / ArkUI相关API',
    contentHash: '5655764fe20170184116e8b2b17da762a649229ed020b8451f62ab7680d4308d' }], examples: []
}));
for (const rule of procedures) {
  const capture = rule.tags.includes('ohpm') || rule.id === 'PROC-TASKPOOL-SERIALIZATION' ? jsCases : cppCases;
  rule.references.push({ source: capture.url, section: capture.title, contentHash: capture.textHash });
  if (rule.id === 'PROC-TASKPOOL-SERIALIZATION') {
    const text = [...jsCases.text.matchAll(/^```screen\n([\s\S]*?)^```/gm)].map(m => m[1])
      .find(t => t.includes('resultError task catch message:'));
    if (text) rule.examples.push({ kind: 'official-case', text: text.trim(), source: jsCases.url, sourceHash: jsCases.textHash });
  }
  if (rule.id === 'PROC-MEMORY-GROWTH') rule.references = [{
    source: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-leak-opt',
    section: '内存泄漏问题优化建议', contentHash: 'd9865858b0da1b902e9a2b37f13d3af92aca626ad6f54672eaa4fc662f5b368a' }];
}
const builtin = [...builtinCrash, ...STATIC_FAULT_RULES, ...procedures];
const fields = new Set(Object.keys(builtin[0]));
const validText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 16000 && !v.includes('\0');
const strings = (v: unknown, min = 1): v is string[] =>
  Array.isArray(v) && v.length >= min && v.length <= 64 && v.every(validText);
function teamRule(value: unknown): FaultRule {
  const r = value as FaultRule;
  if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(key => !fields.has(key)) ||
    !Object.keys(builtin[0]).every(key => Object.hasOwn(r, key)) ||
    !/^TEAM-[A-Z0-9][A-Z0-9-]{1,79}$/.test(r.id) || r.detector !== null || r.classification !== 'procedure' ||
    !['performance', 'crash', 'quality'].includes(r.domain) || !['high', 'medium', 'low'].includes(r.severity) ||
    ![r.title, r.phenomenon, r.rootCause, r.osVersions].every(validText) ||
    ![r.triggerConditions, r.locate, r.fix, r.tags].every(v => strings(v)) ||
    !Array.isArray(r.codeFeatures) || !r.codeFeatures.length || r.codeFeatures.length > 32 ||
    r.codeFeatures.some(c => !c || Object.keys(c).some(k => !['kind', 'pattern'].includes(k)) ||
      !['ast', 'log', 'text', 'manual'].includes(c.kind) || !validText(c.pattern)) ||
    !Array.isArray(r.references) || !r.references.length || r.references.length > 32 ||
    r.references.some(ref => !ref || Object.keys(ref).some(k => !['source', 'section', 'contentHash'].includes(k)) ||
      !validText(ref.source) || !validText(ref.section) || !/^[a-f0-9]{64}$/.test(ref.contentHash)) ||
    !Array.isArray(r.examples) || r.examples.length > 16 ||
    r.examples.some(e => !e || Object.keys(e).some(k => !['kind', 'text', 'source', 'sourceHash'].includes(k)) ||
      !['synthetic', 'observed-log', 'official-case'].includes(e.kind) || ![e.text, e.source].every(validText) ||
      !/^[a-f0-9]{64}$/.test(e.sourceHash)))
    throw Error('FAULT_RULE_SCHEMA: 团队规则须完整、使用 TEAM-* ID，且仅为人工定位知识');
  return structuredClone(r);
}
export function faultRuleLibrary(additions: unknown[] = []) {
  if (!Array.isArray(additions) || additions.length > 100 || Buffer.byteLength(JSON.stringify(additions)) > 1024 * 1024)
    throw Error('FAULT_RULE_LIMIT');
  const rules = [...structuredClone(builtin), ...additions.map(teamRule)];
  if (new Set(rules.map(r => r.id)).size !== rules.length) throw Error('FAULT_RULE_DUPLICATE');
  const counts = { total: rules.length, mechanisms: rules.filter(r => r.classification === 'mechanism').length,
    signals: rules.filter(r => r.classification === 'signal').length,
    staticRisks: rules.filter(r => r.classification === 'static-risk').length,
    procedures: rules.filter(r => r.classification === 'procedure').length, team: additions.length };
  const data = { schema: FAULT_RULE_SCHEMA, version: FAULT_RULE_VERSION, counts, limitations: libraryNotes, rules };
  return { ...data, contentHash: stableHash(data) };
}
export type FaultRuleLibrary = ReturnType<typeof faultRuleLibrary>;
export async function loadFaultRuleLibrary(root: string, signal?: AbortSignal): Promise<FaultRuleLibrary> {
  const reader = new QualityReader(path.resolve(root), qualityLimits({ maxFiles: 1, maxBytes: 1024 * 1024 }), [], signal);
  if (await reader.init()) await reader.read('ohmate.fault-rules.json');
  if (reader.missing.length) throw Error(`FAULT_RULE_READ: ${reader.missing.join('; ')}`);
  if (!reader.files.length) return faultRuleLibrary();
  const value = JSON.parse(reader.files[0].text);
  if (!value || value.schema !== FAULT_RULE_SCHEMA || Object.keys(value).some(k => !['schema', 'rules'].includes(k)))
    throw Error('FAULT_RULE_SCHEMA');
  if (!Array.isArray(value.rules)) throw Error('FAULT_RULE_SCHEMA');
  return faultRuleLibrary(value.rules);
}
export function renderFaultRulesMarkdown(library: FaultRuleLibrary): string {
  const safe = (s: string) => s.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]!))
    .replace(/([\\`*_[\]#])/g, '\\$1');
  const list = (items: string[]) => items.map(s => `- ${safe(s)}`).join('\n');
  return `# OHMate 故障模式知识库\n\n版本：${library.version} · Schema：${library.schema}\n\n内容 SHA256：${library.contentHash}\n\n` +
    `共 ${library.counts.total} 条：直接机制 ${library.counts.mechanisms}、信号分类 ${library.counts.signals}、静态风险 ${library.counts.staticRisks}、人工定位 ${library.counts.procedures}。\n\n` +
    list(library.limitations) + '\n\n' + library.rules.map(r =>
      `## ${r.id} · ${safe(r.title)}\n\n类型：${r.domain} / ${r.classification} · 严重度：${r.severity} · 检测器：${r.detector ?? '人工定位'}\n\n` +
      `现象：${safe(r.phenomenon)}\n\n触发条件：\n\n${list(r.triggerConditions)}\n\n根因：${safe(r.rootCause)}\n\n` +
      `定位方法：\n\n${list(r.locate)}\n\n修复建议：\n\n${list(r.fix)}\n\n代码/日志特征：\n\n${list(r.codeFeatures.map(c => `${c.kind}: ${c.pattern}`))}\n\n` +
      `适用版本：${safe(r.osVersions)}\n\n参考：\n\n${list(r.references.map(ref => `${ref.source} · ${ref.section} · SHA256 ${ref.contentHash}`))}\n\n` +
      (r.examples.length ? r.examples.map(e => {
        const fence = '`'.repeat(Math.max(3, ...[...e.text.matchAll(/`+/g)].map(m => m[0].length + 1)));
        return `样例类型：${e.kind} · ${safe(e.source)} · SHA256 ${e.sourceHash}\n\n${fence}text\n${e.text}\n${fence}\n`;
      }).join('\n') : '真实堆栈/日志样例：待采集；此条未附可发布样例。\n')).join('\n');
}
/** Same catalog/read projection for IDE, CLI and Agent. The hash invalidates an opened catalog after local edits. */
export async function queryFaultRules(root: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (Object.keys(args).some(k => !['id', 'sourceHash', 'offset', 'limit'].includes(k))) throw Error('FAULT_RULE_ARGUMENT');
  const offset = args.offset ?? 0, limit = args.limit ?? 40;
  if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 100 ||
    args.id !== undefined && (typeof args.id !== 'string' || args.id.length > 128) ||
    args.sourceHash !== undefined && (typeof args.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(args.sourceHash)))
    throw Error('FAULT_RULE_ARGUMENT');
  const library = await loadFaultRuleLibrary(root, signal);
  if (args.sourceHash !== undefined && args.sourceHash !== library.contentHash) throw Error('FAULT_RULE_STALE');
  if (args.id === undefined) return { ruleCatalog: true, version: library.version, sourceHash: library.contentHash,
    counts: library.counts, offset, total: library.rules.length,
    items: library.rules.slice(Number(offset), Number(offset) + Number(limit)).map(r => ({
      id: r.id, heading: `${r.id} · ${r.title}`, source: 'OHMate 故障模式知识库',
      sourceHash: library.contentHash, faultRule: true, classification: r.classification, detector: r.detector })) };
  const rule = library.rules.find(r => r.id === args.id);
  if (!rule) throw Error('FAULT_RULE_NOT_FOUND');
  const document = renderFaultRulesMarkdown(library), start = document.indexOf(`## ${rule.id} ·`),
    end = document.indexOf('\n## ', start + 1), text = document.slice(start, end < 0 ? undefined : end).trim();
  const lines = text.split('\n').length;
  return { rule, text, source: 'OHMate 故障模式知识库', sourceHash: library.contentHash,
    startLine: 1, endLine: lines, totalLines: lines, versionScope: rule.osVersions };
}
