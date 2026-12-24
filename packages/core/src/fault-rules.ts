import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { ASAN_REUSED_IDS, PATTERNS, SANITIZER_SOURCES, type FaultPattern } from './crash-patterns.js';
import { STATIC_FAULT_RULES } from './fault-static-rules.js';
import { QualityReader, qualityLimits } from './quality-inputs.js';
import type { FaultRule } from './fault-rule-types.js';
import { knowledgeTerms } from './knowledge-search.js';
import jsCases from '../resources/official/best-practices/bpta-scenario-stability-jscrash.json' with { type: 'json' };
import cppCases from '../resources/official/best-practices/bpta-scenario-stability-cppcrash.json' with { type: 'json' };
import tsanCases from '../resources/official/best-practices/bpta-stability-data-race-fault-mode.json' with { type: 'json' };
import fdsanCases from '../resources/official/best-practices/bpta-stability-fd-invalid-close-fault-mode.json' with { type: 'json' };
export type { FaultRule } from './fault-rule-types.js';

export const FAULT_RULE_SCHEMA = 'quallens.fault-rules/1.0';
export const FAULT_RULE_VERSION = '1.6.0';
const libraryNotes = [
  '机制、信号分类、静态风险和人工定位分别计数；知识条目数不代表诊断准确率。',
  '样例会标注来源类型；没有可公开的真实日志时明确说明。',
  '复现步骤与影响范围只收录官方原文明确给出的内容；未提供时不作推断。',
  '代码/日志特征用于检索和人工核对，不会执行来源中的脚本或正则。',
  '团队可在工程根 quallens.fault-rules.json 追加最多 100 条 TEAM-* 人工定位规则；不能覆盖内置规则或伪装为自动检测器。'
];
const observedJson = 'Error name:SyntaxError\nError message:Unexpected Text in JSON: Invalid Token at position 0, O*M*t* i*v*l*d \nStacktrace:\n    at anonymous entry (entry/src/main/ets/pages/Index.ets:25:16)';
const observedSource = 'HiviewDFX emulator 7.0.0.106; jscrash-io.quallens.ide.crash.verification-20020081-20261030033007644.log; 原日志字段节选，移除设备/进程标识';
for (const capture of [jsCases, cppCases, tsanCases, fdsanCases]) if (contentHash(capture.text) !== capture.textHash) throw Error('FAULT_RULE_SOURCE_HASH');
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
    p.family === 'freeze' ? `Freeze event: ${p.positive.message ?? p.name}` :
    [p.positive.signal, p.positive.signalCode, p.positive.detectorMessage, p.positive.fatalMessage].filter(Boolean).join(' · '),
  triggerConditions: [...Object.entries(p.trigger).map(([key, value]) => `${key}: ${value}`),
    ...(ASAN_REUSED_IDS.has(p.id) ? ['ASan：格式匹配的检测器头、同类摘要和违规操作栈；堆越界方向另需边界证据。'] : []),
    ...(p.arkSignature ? [`Ark 备选签名：TypeError / ${p.arkSignature.message}，需要异常调用栈。`] : []),
    `必需字段：${p.required.join(', ')}`, ...p.exclusions.map(e => `排除/限制：${e}`)],
  rootCause: p.cause, locate: [`从故障线程提取 ${p.required.join(', ')}，再定位首个相关应用调用帧`, p.verify],
  fix: [p.fix], reproduce: [],
  impactScope: p.family === 'js' || p.family === 'native' ? ['process'] : [],
  codeFeatures: Object.entries(p.trigger).map(([key, value]) => ({ kind: 'log', pattern: `${key}: ${value}` })),
  osVersions: [p.version, ASAN_REUSED_IDS.has(p.id) ? SANITIZER_SOURCES.ASan.version : undefined,
    p.arkSignature?.source.version].filter(Boolean).join('；'), severity: 'high',
  references: [{ source: p.source.name, section: p.source.section, contentHash: p.source.contentHash },
    ...(ASAN_REUSED_IDS.has(p.id) ? [{ source: SANITIZER_SOURCES.ASan.name,
      section: 'ASan 报告格式与同机制定位', contentHash: SANITIZER_SOURCES.ASan.contentHash }] : []),
    ...(p.arkSignature ? [{ source: p.arkSignature.source.name, section: p.arkSignature.source.section,
      contentHash: p.arkSignature.source.contentHash }] : [])],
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
    'VM 负责的缓冲区被重复释放', '保留 VM 所有权，核对外部缓冲区 finalize 契约，使用 ASan 复测'],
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
  fix: [fix], reproduce: [], impactScope: [],
  codeFeatures: [{ kind: 'manual', pattern: phenomenon }],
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
const officialRef = (source: string, section: string, contentHash: string) => ({ source, section, contentHash });
const officialProcedure = (value: Omit<FaultRule, 'classification' | 'detector' | 'codeFeatures' | 'severity' | 'examples'>): FaultRule => ({
  ...value, classification: 'procedure', detector: null, severity: 'high',
  codeFeatures: [{ kind: 'manual', pattern: value.phenomenon }], examples: []
});
// Only official statements are copied here. Empty reproduce/impact arrays stay explicit rather than being inferred.
const officialProcedures: FaultRule[] = [
  officialProcedure({
    id: 'PROC-JS-CRASH-WAY', title: 'JS Crash 官方排查流程', domain: 'crash', tags: ['js', 'crash', 'official'],
    phenomenon: '未处理的 JS 异常导致应用意外退出，FaultLog 生成 JS Crash 日志。',
    triggerConditions: ['未捕获或未处理的 JS 异常导致应用崩溃；需要完整错误名、错误消息、调用栈和日志头字段。'],
    rootCause: '官方文档要求结合异常场景、错误信息和调用栈定位源码；具体根因必须由现场日志与源码确认。',
    locate: ['通过 DevEco Studio FaultLog 或 HiAppEvent 崩溃事件获取日志。',
      '读取 Error name、Error message、Stacktrace；栈顶为第一现场。',
      'SourceMap 缺失或未初始化时先还原行列号，再定位源码。',
      'NAPI 场景从 libace_napi.z.so 的下一帧定位异常抛出点。'],
    fix: ['按源码修复后，以相同输入与调用路径复现，并确认不再生成同类 faultlog。'],
    reproduce: [], impactScope: ['process'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-app-crash-js-way', '问题定位思路 / 根因分析', '51033527d3cefeeff860f331643508bf9ca1f44092ba165ea8010bb9f2628369'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/jscrash-guidelines', '日志获取 / 日志规格', 'd0ec0b9ded88d026d76e9d8f216a8e9f3e1c4fea53362810f2356c46980e9ce7')]
  }),
  officialProcedure({
    id: 'PROC-CPP-CRASH-WAY', title: 'CppCrash 官方排查流程', domain: 'crash', tags: ['native', 'crash', 'official'],
    phenomenon: 'Native 进程收到崩溃信号后由 ProcessDump 抓取现场并生成 CppCrash 日志。',
    triggerConditions: ['进程收到 SIGSEGV、SIGABRT、SIGBUS、SIGILL、SIGTRAP 等崩溃信号；需要完整 Signal、Register、Maps 和调用栈。'],
    rootCause: '官方文档按信号值、崩溃地址、寄存器、栈范围和调用栈定位；根因必须结合业务代码和现场证据确认。',
    locate: ['按 Reason 中的信号值确定崩溃类型。',
      '查看 Signal 中的崩溃地址、Registers 与 Maps 栈地址范围。',
      '基于崩溃栈定位行号；必要时使用 DevEco Studio Release 堆栈解析。',
      '结合业务代码、反汇编和地址越界分析方法确认根因。',
      '修复后按官方步骤八验证问题是否修复。'],
    fix: ['按官方分析步骤修复后，重新采集同场景 CppCrash 日志并确认不再出现同类信号与栈。'],
    reproduce: [], impactScope: ['process'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本与 ABI 按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-app-crash-cpp-way', '分析步骤', '130099382cfd0241f29404ef0a3faa80028a7410877b6cf736e0f6514c4e06fc'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/cppcrash-guidelines', '日志获取 / 日志规格', 'ac61c544540f94c5a2e9c287359d02257858c6360668937508ea011353c0b142')]
  }),
  officialProcedure({
    id: 'PROC-APP-FREEZE-WAY', title: 'AppFreeze 官方排查流程', domain: 'crash', tags: ['freeze', 'official'],
    phenomenon: '应用主线程阻塞、输入响应超时或生命周期切换超时后生成 AppFreeze 日志。',
    triggerConditions: ['THREAD_BLOCK_6S、APP_INPUT_BLOCK、LIFECYCLE_TIMEOUT 等事件；需要完整 faultlog、主线程栈和同时间流水日志。'],
    rootCause: '官方文档按故障类型、检测时长、EventHandler 队列、主线程栈、Binder 和 HiLog/Trace 定位；根因需结合现场确认。',
    locate: ['通过 FaultLog、HiAppEvent 或 /data/log/faultlog/faultlogger 获取 appfreeze 日志。',
      '查看 Pid、Reason、Fault time、Foreground，并按故障类型计算检测区间。',
      '查看 EventHandler 的 Current Running 与历史队列，比较任务运行时长。',
      '查看主线程 stack、Binder、HiLog 与 Trace，区分等锁、IPC、I/O 或耗时任务。'],
    fix: ['按官方定位结果修复阻塞源，并在同场景复测主线程栈、事件队列和 Trace。'],
    reproduce: [], impactScope: ['app-freeze'],
    osVersions: 'HarmonyOS 6.0.0+；具体检测时长按目标版本核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-app-freeze-way', '定位步骤与思路', 'f990468c505793e8ae7b9dc701d9e0636cce2e21c8410529b990e13682851505'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/appfreeze-guidelines', '检测原理 / 日志规格', '82a873796d4e5e8902c328bd334493ab7464b0b3f2322702504b34d68e9f5c9f'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/hiappevent-watcher-freeze-events', '应用冻屏事件', '941baac24893337e32e4c2fdd071856952b6b9e0f2b5cd6099d15be348b603fa')]
  }),
  officialProcedure({
    id: 'PROC-ARKTS-LEAK-WAY', title: 'ArkTS 内存泄漏官方排查流程', domain: 'performance', tags: ['memory', 'arkts', 'official'],
    phenomenon: 'ArkTS 堆对象或 PixelMap 等资源未释放，导致内存持续增长或 OOM。',
    triggerConditions: ['同场景重复操作后快照对象持续增加；需要两次 snapshot、对象增量和引用链。'],
    rootCause: '官方文档将 ArkTS 泄漏归因于 JS 对象或 PixelMap 缓存、生命周期容器和引用未释放；需由快照确认。',
    locate: ['按官方文档抓取两次 snapshot，比较对象增量。',
      '检查 PixelMap 缓存、生命周期容器和引用计数。',
      '结合 JS 泄漏检测工具定位保留链。'],
    fix: ['释放不再使用的对象与缓存，缩短生命周期容器持有时间，并用同场景快照复测。'],
    reproduce: [], impactScope: ['memory'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-leak-way', '内存泄漏分析方法', '30b7654fe2aa1723d39dacb45d5b1b060c1a06bfc7a65b8c4a1010ab6b44a6d0'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-arkts-leak-in-develop', 'ArkTS 内存泄漏分析', 'ccc07f18e546cfc5df56d82d36e92db27b2ec8e4347f62c9047f2389efc3ba92'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-js-memleak-detection', 'JS 内存泄漏检测', '76942419e51650e0fb97f2cd3cbf79f6d1a257ee9e5428fc0b48d4fa70dc2949')]
  }),
  officialProcedure({
    id: 'PROC-NATIVE-LEAK-WAY', title: 'Native 内存泄漏官方排查流程', domain: 'performance', tags: ['memory', 'native', 'official'],
    phenomenon: 'Native 内存持续增长，可能由分配未释放、缓存或资源生命周期过长导致。',
    triggerConditions: ['同场景重复操作后 Native 分配持续增加；需要 Allocation 检测、so 库名和分配堆栈。'],
    rootCause: '官方文档通过 Allocation 检测和分配堆栈筛选定位；单次 PSS/OOM 不能证明泄漏。',
    locate: ['使用 Allocation 检测 Native 内存泄漏。',
      '按内存状态、统计方式、so 库名和分配堆栈筛选。',
      '分析启动内存与分配/释放生命周期。'],
    fix: ['按分配堆栈修复释放路径，并用同场景 Allocation 数据和内存趋势复测。'],
    reproduce: [], impactScope: ['memory'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-native-leak-in-develop', 'Native 内存泄漏分析', '34d94a9335a7230fa6bd7ce0d737a57bcf6089f55320158b0c85508fc67700a0'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-native-memleak-detection', '使用 Allocation 检测 Native 内存泄漏', '4c119fe6a04cdba431a289e9f3a3c124c583dcd5db3c5a372db23a272bd772b3'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-hidebug-resource-profiler', '资源分析', '692d66b1210d12e7693246d70f38ba7883e811f9298b26725ce18e7bd23a5e80')]
  }),
  officialProcedure({
    id: 'PROC-FD-LEAK-WAY', title: 'FD 句柄泄漏官方排查流程', domain: 'crash', tags: ['fd', 'resource', 'official'],
    phenomenon: '进程句柄数量持续增长，可能由文件、socket、ashmem 或 dmabuf 未释放导致。',
    triggerConditions: ['系统落盘 [pid]_fd_leak.txt；需要 leaked fd nums、Top 10 类型和目录聚类。'],
    rootCause: '官方文档按句柄类型和文件路径反推打开位置，检查 fd 生命周期与并发释放。',
    locate: ['读取 [pid]_fd_leak.txt 的 leaked fd nums 与 Top 10 类型。',
      '按文件路径/文件名反推 open 位置，检查 fd 生命周期。',
      'ashmem/dmabuf 类型按对应内存泄漏方法分析。'],
    fix: ['按打开位置修复释放路径，避免并发场景下 fd 过载，并用同场景句柄数据复测。'],
    reproduce: [], impactScope: ['resource'],
    osVersions: 'HarmonyOS 6.0.0+；句柄上限按目标版本核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-efficiently-handle-fd-leaks', '运维态FD资源泄漏分析流程', '595e86e2ac8bba3f6402cbb6ffd1c6672f7b21cbb1ca81bb0ca3fb88cf6e04ee'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-leak-way', '句柄泄漏分析方法', '30b7654fe2aa1723d39dacb45d5b1b060c1a06bfc7a65b8c4a1010ab6b44a6d0'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-file-handle-detection', '文件句柄检测', 'f12db195e46a04544f9a2e269891b06ba05a12b3d7b2323b1d66b6a57e5a998e')]
  }),
  officialProcedure({
    id: 'PROC-THREAD-LEAK-WAY', title: '线程泄漏官方排查流程', domain: 'crash', tags: ['thread', 'resource', 'official'],
    phenomenon: '进程线程数量持续增长，可能由线程创建未回收或任务生命周期过长导致。',
    triggerConditions: ['系统落盘 [pid]_thread_leak.txt；需要 summary、Top 10 线程名、启动时间和线程快照。'],
    rootCause: '官方文档按线程名聚类、启动时间和快照状态定位创建与等待关系。',
    locate: ['读取 [pid]_thread_leak.txt 的 summary 与 Top 10 线程名。',
      '结合线程启动时间与流水日志分析启动场景。',
      '查看线程快照状态，确认等待/唤醒关系。'],
    fix: ['按线程创建位置修复回收路径，并用同场景线程快照复测。'],
    reproduce: [], impactScope: ['resource'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-handling-thread-leaks', '运维态线程泄漏分析流程', 'b0a1d82e8b78ea2b0eda39ac4be9453f4dba0f4b967088903a7aa6e1f45cabc8'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-leak-way', '线程泄漏分析方法', '30b7654fe2aa1723d39dacb45d5b1b060c1a06bfc7a65b8c4a1010ab6b44a6d0'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-thread-leak-detection', '线程泄漏检测', '5d0e8c5d458159a1d2ec7f76aa42d5666e5c004a09ac0838b45e1ba18368585b')]
  }),
  officialProcedure({
    id: 'PROC-SANITIZER-WAY', title: '地址越界与 Sanitizer 官方排查流程', domain: 'crash', tags: ['sanitizer', 'native', 'official'],
    phenomenon: '地址越界、UAF、重复释放或未定义行为导致崩溃或 Sanitizer 报告。',
    triggerConditions: ['需要地址越界日志、ASan/HWASan/TSan/UBSan 报告、汇编、内存生命周期和多份日志。'],
    rootCause: '官方文档要求先识别问题类型，再分析用户场景、异常线程和内存特征，最终定位出错内存来源。',
    locate: ['按官方文档识别地址越界问题类型，查看汇编、内存分析和生命周期。',
      '分析用户场景与异常线程，结合多份日志提炼共性。',
      '分析内存大小、踩内存偏移和值特征，定位出错内存来源。',
      '使用 ASan/HWASan/TSan/UBSan 复现并核对报告。'],
    fix: ['按出错内存的生命周期修复越界/释放路径，并用相同 Sanitizer 配置复测。'],
    reproduce: ['官方故障模式文档在“案例分析/构造故障”中提供示例代码；按对应案例在 Native 工程构造并复现。'],
    impactScope: ['process'],
    osVersions: 'HarmonyOS 6.0.0+；Sanitizer 支持范围按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-address-illegal-way', '分析定位思路', '837ecfa5fa5bfb1ebf6738025ce44541b034aaedd7aaec2126fb0aad33987f48'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-asan-detection', 'ASan检测', '03256a42408bf05083e8538965c1798433f8727fc12af860c3aa07110ca316c1'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-memory-uaf-fault-mode', '内存释放后访问故障模式', '0f05f99377bd3c4415e890dd208e6a3d19ba5f77bd565bff8e32ff5f925504d1')]
  }),
  officialProcedure({
    id: 'PROC-MAIN-THREAD-PERF', title: '主线程耗时官方优化流程', domain: 'performance', tags: ['main-thread', 'performance', 'official'],
    phenomenon: '主线程被高频回调、冗余操作、耗时接口或繁忙任务占用，导致卡顿或冻屏。',
    triggerConditions: ['需要主线程 Trace/采样栈、高频回调路径和同场景基线。'],
    rootCause: '官方文档归纳为高频回调冗余、耗时接口、线程能力使用不当和主线程繁忙等类别；需由 Trace 确认。',
    locate: ['识别高频事件回调、组件复用回调、生命周期回调、循环渲染和组件属性中的冗余操作。',
      '避免耗时接口，使用多线程能力和 @Sendable。',
      '对主线程繁忙按等锁、Binder、I/O、UI 操作、特定业务和耗时操作分类分析。'],
    fix: ['按官方优化建议减少主线程工作，并用同场景 Trace 对比修改前后。'],
    reproduce: [], impactScope: ['latency'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-time-optimization-of-the-main-thread', '常见冗余操作 / 高频回调场景', '6965fabd20eae889f6111efb2fb591974ed177ea348ae1ecbb415823f7004fa9'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-app-main-thread-busy', '根因分类', '8ded1cd14da3e994033ec8fca5dfdb1f01989eac01c92d4b8e6d5aafcd7590bc'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/hiappevent-watcher-mainthreadjank-events', '主线程超时事件', '06ae2b51589367fe7d540d46184ab4cabe5b56499eeef91f2a2e56563dc3174b')]
  }),
  officialProcedure({
    id: 'PROC-STARTUP-PERF', title: '冷启动时延官方优化流程', domain: 'performance', tags: ['startup', 'performance', 'official'],
    phenomenon: '应用冷启动完成时延超过预期，可能由非 UI 操作、import、网络请求、首页复杂度或异步线程阻塞导致。',
    triggerConditions: ['需要冷启动流程分段、AppAnalyzer 报告、首帧定义和同条件基线。'],
    rootCause: '官方文档按冷启动流程和 AppAnalyzer 报告定位高耗时原因；具体根因需由分段数据确认。',
    locate: ['按官方冷启动流程拆分进程创建、Application/Ability 初始化、AbilityStage/Ability 生命周期和首页加载绘制。',
      '使用 AppAnalyzer 报告定位高耗时非 UI 操作、import、网络请求、首页组件复杂度和异步线程阻塞。',
      '按官方“提升应用冷启动速度”章节逐项验证。'],
    fix: ['按官方优化项减少主线程非 UI 耗时、提前网络请求、缩短初始化和首页加载阶段，并复测同条件启动耗时。'],
    reproduce: [], impactScope: ['latency'],
    osVersions: 'HarmonyOS 6.0.0+；具体 API 版本按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-application-cold-start-optimization', '应用冷启动时延问题分析 / 提升应用冷启动速度', 'd4ef447ed6835fb8359ecac503f13f9d11e084575f145d8f9621533a3f656641'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-app-analyzer', '应用与元服务体检', '52de2ae77b38246f41bf0d90bbd19e84fb953ab9ee2cb990a41f4fb5dfe4a707')]
  }),
  officialProcedure({
    id: 'PROC-SCROLL-PERF', title: '长列表/Grid/WaterFlow 官方优化流程', domain: 'performance', tags: ['list', 'scroll', 'performance', 'official'],
    phenomenon: '长列表、Grid 或 WaterFlow 加载丢帧、滑动卡顿或内存占用过高。',
    triggerConditions: ['需要列表数据量、TTFD、丢帧率、USS 和同场景基线。'],
    rootCause: '官方文档将长列表性能问题归因于全量创建、缓存/预加载不足、组件复用缺失和布局层级过深；需由测量数据确认。',
    locate: ['按官方长列表优化手段检查懒加载、缓存列表项、动态预加载、组件复用和布局优化。',
      'Grid 场景检查 LazyForEach/GridItem 尺寸与索引跳转。',
      'WaterFlow 场景检查触底加载与预取。',
      '用 TTFD、丢帧率和 USS 对比优化前后。'],
    fix: ['按官方五种优化手段逐项改造，并用 TTFD、丢帧率和 USS 复测。'],
    reproduce: [], impactScope: ['latency', 'memory'],
    osVersions: 'HarmonyOS 6.0.0+；具体组件能力按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-best-practices-long-list', '概述 / 懒加载 / 缓存列表项 / 动态预加载 / 组件复用 / 布局优化', 'bd86076ef041db9a1ac0f3f9688e03a00f6e760d2e8b987345e05cdc01e8e27a'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-improve_grid_performance', 'Grid组件加载丢帧优化', 'd5f2bff816ce72194a3095b6d05cfb33e79386c8faea98149ce7a7b59cc6e19b'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-waterflow-performance-optimization', '瀑布流加载丢帧优化', '5a1f9d5badae65c6dd3ada5a6d6bd6a60e4a12578fedadd4e44ee55772e5aa63')]
  }),
  officialProcedure({
    id: 'PROC-ARKWEB-FREEZE-OOM', title: 'ArkWeb 卡死与 OOM 官方排查流程', domain: 'crash', tags: ['web', 'freeze', 'memory', 'official'],
    phenomenon: 'ArkWeb GPU/Render 进程卡死或 JS/Native 对象相互持有导致 OOM。',
    triggerConditions: ['需要 ArkWeb 故障日志、进程类型、内存快照和对象持有关系。'],
    rootCause: '官方文档按 GPU 进程、Render 进程和 OOM 对象持有类型分类分析；具体根因需由现场日志和内存证据确认。',
    locate: ['按官方文档区分 ArkWeb GPU 进程卡死、Render 进程卡死和 OOM 类型。',
      '检查 JS 对象与 Native 对象相互持有关系。',
      '结合 ArkWeb 日志与内存快照确认。'],
    fix: ['按官方分类修复对象持有或进程卡死路径，并用同场景日志与内存快照复测。'],
    reproduce: [], impactScope: ['app-freeze', 'memory'],
    osVersions: 'HarmonyOS 6.0.0+；ArkWeb 能力按目标 SDK 核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-arkweb-gpu-freeze', 'ArkWeb GPU 进程卡死', '4e374562e4c7c6088478b3fc655f2bdc5c9258bfb20c13f6921489f1ae2c86c8'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-arkweb-render-freeze', 'ArkWeb Render 进程卡死', 'ac6285d3e432ef965f77391d15d7b2d845a7aea0f9cb8f820d4ff163952dceae'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-arkweb-oom-js-object-held-by-js-object', 'ArkWeb OOM', '1476aa96d91797d8f2a46a8ab626a6d5a9fa3197eb8f581ece1c9510867b1784')]
  }),
  officialProcedure({
    id: 'PROC-POWER-ANALYSIS', title: '应用功耗官方分析流程', domain: 'performance', tags: ['power', 'performance', 'official'],
    phenomenon: '应用运行态功耗或发热超过预期，可能由前后台任务、硬件/软件资源或显示策略导致。',
    triggerConditions: ['需要运行态功耗数据、前后台边界、资源使用和同场景基线。'],
    rootCause: '官方文档把功耗分析分为开发态/运行态检测和场景优化；具体根因需由功耗数据与场景证据确认。',
    locate: ['按官方运行态功耗检测方法获取功耗数据。',
      '检查前台/后台任务、硬件/软件资源使用和深色模式/LTPO 设计。',
      '按官方功耗优化章节逐项验证。'],
    fix: ['按官方低功耗设计调整任务与资源使用，并用同场景功耗数据复测。'],
    reproduce: [], impactScope: ['power'],
    osVersions: 'HarmonyOS 6.0.0+；功耗接口与设备能力按目标版本核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-power-consumption-runtime-analysis', '运行态功耗检测', '8803bf1d2c6b8d3a4f4c6a547ad1054bc1dfac12811ddfe216a380f55a68016c'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-application-power-optimization', '应用功耗优化', '3a5ebb9c367f9da04618634ff01a2424c97a374c2b57d952c0ce3d7f34a8af69'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-low-power-consumption-of-background-tasks', '后台任务低功耗', '72b44a4423e776ed879d52ba019e5ee1bab6eab5666b5439304b29806132e489')]
  }),
  officialProcedure({
    id: 'PROC-BUILD-IDE-CHECK', title: '构建与代码检查官方排查流程', domain: 'quality', tags: ['build', 'ide', 'official'],
    phenomenon: '构建失败、依赖冲突或代码检查未通过，需要先定位首个错误并结合 SDK/依赖版本判断。',
    triggerConditions: ['需要首个编译/检查错误、Code Linter 或 AppAnalyzer 报告、当前 SDK 与依赖版本、实际构建参数。'],
    rootCause: '官方文档按 Code Linter、AppAnalyzer 和 Hvigor/CMake 配置定位；具体根因需由首个错误和构建日志确认。',
    locate: ['使用 Code Linter 检查代码问题。',
      '使用 AppAnalyzer 查看应用与元服务体检报告。',
      '按 Hvigor/CMake 配置检查构建产物与符号。',
      '核对当前 SDK、依赖版本和构建参数，定位首个错误。'],
    fix: ['按首个错误修复代码或构建配置，并用相同构建命令复测。'],
    reproduce: [], impactScope: ['build-artifact'],
    osVersions: 'DevEco Studio 与 Hvigor 版本按本机实际安装核对',
    references: [
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-code-linter', 'Code Linter代码检查', '3d14a1d3a41462461324e3f225881a7edaadfbf04d6eec9c7e258f71bef50f03'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-app-analyzer', '应用与元服务体检', '52de2ae77b38246f41bf0d90bbd19e84fb953ab9ee2cb990a41f4fb5dfe4a707'),
      officialRef('https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/ide-hvigor-cpp', '配置CPP', '6bf2393d62ffce16c0c37395e94e2ecefab7f84b8144a0e6ac95f20c3d8c382d')]
  }),
  officialProcedure({
    id: 'PROC-ERROR-CODE', title: '官方错误码匹配流程', domain: 'quality', tags: ['error-code', 'official'],
    phenomenon: '日志或异常携带 BusinessError/错误码，需要按模块、API 与 SDK 版本消歧后定位官方原因。',
    triggerConditions: ['需要完整错误码、错误消息、调用 API、模块与目标 SDK 版本；短码还需要错误上下文。'],
    rootCause: '官方错误码章节给出可能原因和处理步骤；匹配资料只作为候选，不能替代现场根因确认。',
    locate: ['按错误码、调用 API、模块和 SDK 版本消歧。',
      '读取官方错误码章节的可能原因与处理步骤。',
      '结合完整错误消息、源码位置和触发顺序确认。'],
    fix: ['按官方处理步骤修复，并用相同调用路径与错误码复测。'],
    reproduce: [], impactScope: ['api-error'],
    osVersions: 'OpenHarmony docs master 快照；使用前核对 HarmonyOS 目标 SDK',
    references: [
      officialRef('https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-network-kit/errorcode-net-http.md', 'HTTP错误码', '4fab656d4eef51a28f66ac07a982dc02c657bfb67b10ab85b368825aff37ae11'),
      officialRef('https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-core-file-kit/errorcode-filemanagement.md', '文件管理错误码', '77adc6ded54c61bc518859bb66715ca3da7aef2670c58a5fe1e5dcfbaeb8ec4a'),
      officialRef('https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-ability-kit/errorcode-ability.md', '元能力子系统错误码', '7a3e8189e9fe45835645d71065c6d35e051d633a5a352f162ab1ad38b5aba666'),
      officialRef('https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-arkdata/errorcode-data-rdb.md', '关系型数据库错误码', '43dfbb99e642ac744e5794dcb7916f92811c6953344a47bd89b6e5e568bfcf99')]
  })
];
const concurrencyFaults = [
  { id: 'PROC-TSAN-MEMORY-RACE', title: '共享内存读写竞争', section: '多线程内存读写冲突', keyword: 'data race',
    cause: '多个线程在缺少有效同步关系时访问同一内存区域，且至少一个访问为写操作。',
    locate: '配对 Read/Write 与 Previous read/write 的线程、地址和访问大小；用 Location is 区分全局变量与堆对象。',
    fix: '为共享状态建立有效同步；核对跨线程栈引用的生命周期。' },
  { id: 'PROC-TSAN-VPTR-RACE', title: '对象析构与虚函数调用竞争', section: '多线程C++对象读写冲突', keyword: 'data race on vptr',
    cause: '对象销毁与另一线程的虚函数调用缺少同步，对象状态与虚表访问发生竞争。',
    locate: '分别还原构造/析构线程和虚函数调用线程的栈，检查对象生命周期与 STL 容器操作。',
    fix: '同步对象访问及销毁时序；防止容器修改使并发使用中的迭代器失效。' },
  { id: 'PROC-TSAN-CONCURRENT-FREE', title: '跨线程释放后继续访问', section: '多线程并发内存释放后使用', keyword: 'heap-use-after-free',
    cause: '一个线程释放共享堆对象后，其他线程仍持有并使用其原始指针。',
    locate: '关联对象的分配、访问和释放线程栈，确认释放是否早于最后一次使用；不能只依据崩溃线程归责。',
    fix: '明确跨线程对象的所有权和退出顺序，为释放与最后一次访问建立同步。' },
  { id: 'PROC-TSAN-SIGNAL-ERRNO', title: '信号处理覆盖 errno', section: '信号处理非法修改errno', keyword: 'signal handler spoils errno',
    cause: '信号处理函数改变当前线程的 errno，未恢复被中断流程依赖的错误状态。',
    locate: '解析信号处理函数栈，检查直接修改 errno 及间接改变错误状态的调用。',
    fix: '在信号处理函数中保存并恢复 errno，核对异步信号安全要求。' },
  { id: 'PROC-TSAN-SIGNAL-UNSAFE', title: '信号处理调用非安全函数', section: '信号处理调用非信号安全函数', keyword: 'signal-unsafe call inside of a signal',
    cause: '信号处理重入非异步信号安全函数，可能与被中断的持锁或内存管理流程竞争。',
    locate: '从信号处理栈定位非安全调用，检查信号打断持锁操作及修改全局状态的路径。',
    fix: '遵守异步信号安全契约，避免在信号上下文重入被中断的同步和内存管理流程。' },
  { id: 'PROC-TSAN-DOUBLE-UNLOCK', title: '互斥锁重复或跨线程解锁', section: '非法重复解锁', keyword: 'unlock of an unlocked mutex',
    cause: '对未持有的互斥锁解锁、重复解锁或由错误线程释放锁，破坏同步原语生命周期。',
    locate: '逐分支核对加锁、异常退出和所有解锁栈，检查当前线程是否持有该锁。',
    fix: '保持加锁与解锁配对，检查锁状态及线程归属，防止异常分支重复释放。' }
].map(value => officialProcedure({
  id: value.id, title: value.title, domain: 'crash', tags: ['native', 'tsan', 'concurrency', 'official'],
  phenomenon: `启用 TSan 后日志报告 ${value.keyword}，需要结合线程栈确认具体访问及生命周期。`,
  triggerConditions: [`实际 TSan 日志出现 ${value.keyword}；TSan 是否可用须按目标 SDK/设备核对。`],
  rootCause: value.cause, locate: [value.locate, '用对应构建的带符号库还原应用栈，并保留原始报告及构建身份。'],
  fix: [value.fix, '以相同场景和 TSan 配置复检；告警消失不替代独立业务验证。'],
  reproduce: [], impactScope: [], osVersions: 'HarmonyOS/OpenHarmony；TSan、ABI 与设备支持按实际 SDK 核对',
  references: [officialRef(tsanCases.url, value.section, tsanCases.textHash)]
}));
const fdOwnershipFaults = [
  { id: 'PROC-FDSAN-OWNED-CLOSE', title: '原始 close 关闭已有属主的句柄',
    keyword: 'expected to be unowned, actually owned',
    cause: '用原始 close() 关闭已有 owner tag 的句柄，未遵守 FILE* 或 fdsan 的属主关闭契约。',
    fix: '明确唯一关闭责任，使用与属主匹配的关闭接口；释放后更新状态，避免编号复用后误关闭。' },
  { id: 'PROC-FDSAN-OWNER-EXCHANGE', title: '句柄属主交换不匹配',
    keyword: 'failed to exchange ownership of file descriptor',
    cause: '交换 owner tag 时实际属主与预期不同，句柄可能已转移所有权、关闭或被其他线程复用。',
    fix: '核对所有权转移前后的 tag 和关闭时序，不对已关闭或已转移的句柄使用旧属主。' }
].map(value => officialProcedure({
  id: value.id, title: value.title, domain: 'crash', tags: ['native', 'fdsan', 'fd', 'official'],
  phenomenon: `fdsan 日志的 LastFatalMessage 包含 ${value.keyword}。`,
  triggerConditions: ['保留完整 LastFatalMessage、fd 编号、owner tag 及应用栈；默认告警模式不必然导致崩溃。'],
  rootCause: value.cause,
  locate: ['配对 expected/actual owner 与申请、转移和关闭记录；fd 复用后 actual owner 不代表最初责任方。',
    '跳过 fdsan 检测库帧后解析应用栈，结合 Hilog 与实际句柄生命周期确认调用链。'],
  fix: [value.fix], reproduce: [], impactScope: [],
  osVersions: 'HarmonyOS/OpenHarmony；fdsan 模式与 SDK 支持按实际环境核对',
  references: [officialRef(fdsanCases.url, '问题分析思路 / LastFatalMessage', fdsanCases.textHash)]
}));
const builtin = [...builtinCrash, ...STATIC_FAULT_RULES, ...procedures, ...officialProcedures,
  ...concurrencyFaults, ...fdOwnershipFaults];
const fields = new Set(Object.keys(builtin[0]));
const validText = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 16000 && !v.includes('\0');
const strings = (v: unknown, min = 1): v is string[] =>
  Array.isArray(v) && v.length >= min && v.length <= 64 && v.every(validText);
const optionalStrings = (v: unknown): v is string[] | undefined =>
  v === undefined || (Array.isArray(v) && v.length <= 64 && v.every(validText));
const requiredRuleFields = ['id', 'title', 'domain', 'classification', 'detector', 'tags', 'phenomenon',
  'triggerConditions', 'rootCause', 'locate', 'fix', 'codeFeatures', 'osVersions', 'severity', 'references', 'examples'];
function teamRule(value: unknown): FaultRule {
  const r = value as FaultRule;
  if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(key => !fields.has(key)) ||
    !requiredRuleFields.every(key => Object.hasOwn(r, key)) ||
    !/^TEAM-[A-Z0-9][A-Z0-9-]{1,79}$/.test(r.id) || r.detector !== null || r.classification !== 'procedure' ||
    !['performance', 'crash', 'quality'].includes(r.domain) || !['high', 'medium', 'low'].includes(r.severity) ||
    ![r.title, r.phenomenon, r.rootCause, r.osVersions].every(validText) ||
    ![r.triggerConditions, r.locate, r.fix, r.tags].every(v => strings(v)) ||
    !optionalStrings(r.reproduce) || !optionalStrings(r.impactScope) ||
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
  const copy = structuredClone(r);
  copy.reproduce ??= [];
  copy.impactScope ??= [];
  return copy;
}
export function faultRuleLibrary(additions: unknown[] = []) {
  if (!Array.isArray(additions) || additions.length > 100 || Buffer.byteLength(JSON.stringify(additions)) > 1024 * 1024)
    throw Error('FAULT_RULE_LIMIT');
  const rules = [...structuredClone(builtin), ...additions.map(teamRule)];
  if (new Set(rules.map(r => r.id)).size !== rules.length) throw Error('FAULT_RULE_DUPLICATE');
  const counts = { total: rules.length, mechanisms: rules.filter(r => r.classification === 'mechanism').length,
    signals: rules.filter(r => r.classification === 'signal').length,
    faultClassifications: rules.filter(r => r.classification === 'fault-classification').length,
    staticRisks: rules.filter(r => r.classification === 'static-risk').length,
    procedures: rules.filter(r => r.classification === 'procedure').length, team: additions.length };
  const data = { schema: FAULT_RULE_SCHEMA, version: FAULT_RULE_VERSION, counts, limitations: libraryNotes, rules };
  return { ...data, contentHash: stableHash(data) };
}
export type FaultRuleLibrary = ReturnType<typeof faultRuleLibrary>;
export async function loadFaultRuleLibrary(root: string, signal?: AbortSignal): Promise<FaultRuleLibrary> {
  const reader = new QualityReader(path.resolve(root), qualityLimits({ maxFiles: 1, maxBytes: 1024 * 1024 }), [], signal);
  if (await reader.init()) await reader.read('quallens.fault-rules.json');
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
  const label = (value: string, values: Record<string, string>) => values[value] ?? value;
  const domain = (value: string) => label(value, { crash: '崩溃', performance: '性能', quality: '质量' });
  const classification = (value: string) => label(value, {
    mechanism: '直接机制', signal: '信号分类', 'static-risk': '静态风险', procedure: '人工定位'
  });
  const exampleKind = (value: string) => label(value, {
    synthetic: '示例', 'observed-log': '实际日志节选', 'official-case': '官方案例'
  });
  const featureKind = (value: string) => label(value, { ast: '代码结构', log: '日志', text: '文本', manual: '人工核对' });
  return `# QualLens 故障模式知识库\n\n版本：${library.version} · Schema：${library.schema}\n\n内容 SHA256：${library.contentHash}\n\n` +
    `共 ${library.counts.total} 条：直接机制 ${library.counts.mechanisms}、信号分类 ${library.counts.signals}、静态风险 ${library.counts.staticRisks}、人工定位 ${library.counts.procedures}。\n\n` +
    list(library.limitations) + '\n\n' + library.rules.map(r =>
      `## ${r.id} · ${safe(r.title)}\n\n类型：${domain(r.domain)} / ${classification(r.classification)} · 严重度：${r.severity} · 检测器：${r.detector ?? '人工定位'}\n\n` +
      `现象：${safe(r.phenomenon)}\n\n复现步骤：\n\n${r.reproduce.length ? list(r.reproduce) : '官方来源未提供复现步骤，不以经验补写。'}\n\n` +
      `触发条件：\n\n${list(r.triggerConditions)}\n\n根因：${safe(r.rootCause)}\n\n` +
      `影响范围：\n\n${r.impactScope.length ? list(r.impactScope) : '官方来源未声明影响范围，不按故障类型推断。'}\n\n` +
      `定位方法：\n\n${list(r.locate)}\n\n修复建议：\n\n${list(r.fix)}\n\n代码/日志特征：\n\n${list(r.codeFeatures.map(c => `${featureKind(c.kind)}: ${c.pattern}`))}\n\n` +
      `适用版本：${safe(r.osVersions)}\n\n参考：\n\n${list(r.references.map(ref => `${ref.source} · ${ref.section} · SHA256 ${ref.contentHash}`))}\n\n` +
      (r.examples.length ? r.examples.map(e => {
        const fence = '`'.repeat(Math.max(3, ...[...e.text.matchAll(/`+/g)].map(m => m[0].length + 1)));
        return `样例类型：${exampleKind(e.kind)} · ${safe(e.source)} · SHA256 ${e.sourceHash}\n\n${fence}text\n${e.text}\n${fence}\n`;
      }).join('\n') : '暂无可公开的真实日志样例。\n')).join('\n');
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
      id: r.id, heading: `${r.id} · ${r.title}`, source: 'QualLens 故障模式知识库',
      sourceHash: library.contentHash, faultRule: true, classification: r.classification, detector: r.detector })) };
  const rule = library.rules.find(r => r.id === args.id);
  if (!rule) throw Error('FAULT_RULE_NOT_FOUND');
  const document = renderFaultRulesMarkdown(library), start = document.indexOf(`## ${rule.id} ·`),
    end = document.indexOf('\n## ', start + 1), text = document.slice(start, end < 0 ? undefined : end).trim();
  const lines = text.split('\n').length;
  const pattern = PATTERNS.find(item => item.id === rule.id);
  const detector = pattern?.trigger.detector;
  const detectorEvidence = ASAN_REUSED_IDS.has(rule.id) || detector === 'ASan' || detector === 'UBSan';
  return { rule, text, source: 'QualLens 故障模式知识库', sourceHash: library.contentHash,
    evidenceCard: { conditions: rule.triggerConditions, exclusions: pattern?.exclusions ?? [],
      scope: rule.osVersions, sources: rule.references,
      proves: detectorEvidence ? '匹配的检测器报告支持违规机制；进程终止、故障构建和业务根因需要分别核对。'
        : rule.classification === 'mechanism' ? '在必要证据齐全时支持直接故障机制，业务根因仍需核验。'
        : '保留分类、信号或人工排查线索，不单独认定业务根因。',
      verification: pattern ? [pattern.verify] : rule.locate },
    startLine: 1, endLine: lines, totalLines: lines, versionScope: rule.osVersions };
}

/** Full-text search over structured fault-rule fields; the returned id is accepted by knowledge.rules read. */
export async function searchFaultRules(root: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (Object.keys(args).some(k => !['query', 'offset', 'limit'].includes(k))) throw Error('FAULT_RULE_ARGUMENT');
  const query = args.query, offset = args.offset ?? 0, limit = args.limit ?? 40;
  if (typeof query !== 'string' || !query.trim() || query.length > 2000 || query.includes('\0') ||
    !Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 100)
    throw Error('FAULT_RULE_ARGUMENT');
  const library = await loadFaultRuleLibrary(root, signal);
  const terms = knowledgeTerms(query).filter(term => term.length > 1).slice(0, 64);
  const phrase = query.toLowerCase().replace(/\s+/g, '');
  const exact = query.trim().toLowerCase();
  const escapedExact = exact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactFeaturePattern = /^[\w.$:/-]{3,120}$/.test(exact)
    ? new RegExp(`(?:^|[^a-z0-9_])${escapedExact}(?:$|[^a-z0-9_])`, 'i') : undefined;
  const fields = (rule: FaultRule) => [
    ['规则 ID', rule.id], ['标题', rule.title], ['现象', rule.phenomenon], ['触发条件', rule.triggerConditions.join('\n')],
    ['根因', rule.rootCause], ['定位方法', rule.locate.join('\n')], ['修复建议', rule.fix.join('\n')],
    ['代码/日志特征', rule.codeFeatures.map(item => item.pattern).join('\n')], ['标签', rule.tags.join(' ')]
  ] as const;
  const ranked = library.rules.flatMap(rule => {
    const values = fields(rule), matched = values.filter(([, value]) => {
      const lower = value.toLowerCase();
      return lower.includes(phrase) || terms.some(term => lower.includes(term));
    });
    if (!matched.length) return [];
    const title = rule.title.toLowerCase(), id = rule.id.toLowerCase();
    const exactFeature = exactFeaturePattern && rule.codeFeatures.some(feature => exactFeaturePattern.test(feature.pattern));
    const matchKind = id === exact ? 'exact-id' : exactFeature ? 'exact-feature' : 'terms';
    const priority = id === exact ? 2 : exactFeature ? 1 : 0;
    const score = (id.includes(phrase) ? 8 : 0) + (title.includes(phrase) ? 5 : 0) +
      matched.length * 2 + terms.reduce((sum, term) => sum + (title.includes(term) ? 2 : 0), 0);
    const sourceField = matched.find(([label]) => label === '现象') ?? matched[0];
    const raw = sourceField[1].replace(/\s+/g, ' ').trim(), at = raw.toLowerCase().indexOf(phrase);
    const start = Math.max(0, at > 60 ? at - 40 : 0), snippet = raw.slice(start, start + 240) +
      (raw.length > start + 240 ? '…' : '');
    return [{ rule, score, priority, matchKind, matchedFields: matched.map(([label]) => label), snippet }];
  }).sort((a, b) => b.priority - a.priority || b.score - a.score || a.rule.id.localeCompare(b.rule.id));
  return {
    kind: 'fault-rule-search', sourceHash: library.contentHash, total: ranked.length, offset, limit,
    items: ranked.slice(Number(offset), Number(offset) + Number(limit)).map(({ rule, score, matchKind, matchedFields, snippet }) => ({
      type: 'fault-rule', id: rule.id, ruleId: rule.id, heading: `${rule.id} · ${rule.title}`,
      source: 'QualLens 故障模式知识库', sourceHash: library.contentHash, faultRule: true,
      classification: rule.classification, detector: rule.detector, domain: rule.domain,
      severity: rule.severity, versionScope: rule.osVersions, snippet, matchedFields, matchKind, score
    }))
  };
}
