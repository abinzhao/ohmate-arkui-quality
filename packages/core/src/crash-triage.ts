import type { CrashFacts } from './crash-patterns.js';

/**
 * Deterministic fault triage. It decides which analyzer should receive the
 * evidence and records conflicting candidates; it never claims a root cause.
 * Structural markers only: file names and user wording are not classification
 * inputs.
 */
export type CrashTriageType = 'js-crash' | 'native-crash' | 'native-diagnostic' | 'app-freeze' | 'sample-stack' | 'symptom' | 'out-of-scope' | 'unknown';
export type CrashRoute = 'js' | 'native' | 'freeze' | 'none';

export interface CrashTriageCandidate {
  type: CrashTriageType;
  subtype?: string;
  confidence: number;
  reason: string;
}

export interface CrashTriage {
  type: CrashTriageType;
  subtype?: string;
  confidence: number;
  route: CrashRoute;
  completeness: { matched: number; required: number; missing: string[] };
  evidence: string[];
  excluded: string[];
  candidates: CrashTriageCandidate[];
  memoryCorruptionSuspect: boolean;
  outOfScope?: string;
  notes: string[];
}

const FREEZE_EVENT = /\b(APP_?FREEZE|APP_INPUT_BLOCK|INPUT_BLOCK|THREAD_BLOCK_6S|BUSS?INESS_THREAD_BLOCK_6S|LIFECYCLE_TIMEOUT)\b/i;
const JS_REASON = /^\s*(?:Reason|Error name)\s*[:：]\s*(?:TypeError|ReferenceError|RangeError|SyntaxError|URIError|BusinessError|AggregateError|Error|OutOfMemoryError|TerminationError)\b/im;
const JS_MESSAGE = /^\s*Error message\s*[:：]\s*\S/im;
const NATIVE_REASON = /^\s*Reason\s*[:：]\s*(?:Signal|GWP-ASAN|DEBUG SIGNAL)\b/im;
const NATIVE_MARKER = /(?:^|\n)\s*(?:Fault thread info|CppCrash|CPP_CRASH|NativeCrash|GWP-ASan detected a memory error)\b/i;
const SAMPLE_STACK = /(?:^|\n)\s*(?:"[^"]+"\s+sysTid=\d+|Tid\s*[:：]\s*\d+\s*,\s*Name\s*[:：])/;
const FAULT_HEADER = /^\s*(?:Reason|EventName|Event name|Fault time|Timestamp|Pid|Tid)\s*[:：]/im;
const JS_FRAME = /^\s*at\s+\S+.*(?:\.ets|\.ts|\.js):\d+(?::\d+)?/m;
const NATIVE_FRAME = /^\s*#\d+\s+(?:pc\s+[\da-f]+|0x[\da-f]+)/im;
const SYMPTOM = /闪退|崩溃|白屏|卡死|无响应|冻屏|黑屏|ANR|crash(?:ed|ing)?|freeze|not responding|blank screen/i;
const MEMORY_CORRUPTION = /GWP-ASan|Use After Free|Double Free|Buffer Overflow|Buffer Underflow|Invalid Free|FDSan|memory corruption/i;
const BUILD_ERROR = /(?:BUILD FAILED|error TS\d+|arkts-[a-z0-9-]+|hvigor.*(?:ERROR|FAILED)|CompileArkTS)/i;
const ANDROID_LOG = /FATAL EXCEPTION|java\.lang\.|AndroidManifest\.xml|adb logcat/i;
const APPLE_LOG = /Exception Type:|Thread \d+ Crashed|OS Version:.*(?:iOS|Mac OS X)/i;
const HILOG_LINE = /^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\d+\s+[VDIWEF]\s+/;

const clean = (value: string | undefined) => value?.trim().slice(0, 160) ?? '';

function firstMatch(lines: string[], pattern: RegExp): string | undefined {
  for (const line of lines) if (pattern.test(line)) return clean(line);
  return undefined;
}

function requiredFields(type: CrashTriageType): string[] {
  switch (type) {
    case 'js-crash': return ['错误名称', '错误消息', '业务栈帧'];
    case 'native-crash': return ['信号或检测器', '故障线程栈', '故障时间'];
    case 'native-diagnostic': return ['检测器头与匹配摘要', '违规访问栈'];
    case 'app-freeze': return ['冻结事件', '故障目标 TID', '目标线程栈', '故障时间'];
    case 'sample-stack': return ['目标线程标识', '采样栈帧', '采样时间'];
    case 'symptom': return ['症状描述'];
    default: return [];
  }
}

function matchedFields(type: CrashTriageType, facts: CrashFacts | undefined, text: string): boolean[] {
  const header = (name: string) => new RegExp(`^\\s*${name}\\s*[:：]\\s*\\S`, 'im').test(text);
  switch (type) {
    case 'js-crash':
      return [!!facts?.errorName || header('Reason') || header('Error name'),
        !!facts?.message || JS_MESSAGE.test(text), !!facts?.frames.length || JS_FRAME.test(text)];
    case 'native-crash':
      return [!!(facts?.signal || facts?.detector) || NATIVE_REASON.test(text) || NATIVE_MARKER.test(text),
        !!facts?.frames.length || NATIVE_FRAME.test(text),
        !!facts?.at || header('Fault time') || header('Timestamp')];
    case 'native-diagnostic':
      return [!!facts?.sanitizer, !!facts?.sanitizer?.frames.access.length];
    case 'app-freeze':
      return [!!facts?.freeze?.event || FREEZE_EVENT.test(text),
        !!facts?.freeze?.targetTid || /^\s*Tid\s*[:：]\s*\d+/im.test(text),
        !!facts?.freeze?.stacks.some(stack => stack.target && stack.frames.length) ||
          SAMPLE_STACK.test(text) && NATIVE_FRAME.test(text),
        !!facts?.freeze?.at || header('Fault time') || header('Timestamp')];
    case 'sample-stack':
      return [SAMPLE_STACK.test(text) || !!facts?.frames.length,
        !!facts?.frames.length || NATIVE_FRAME.test(text),
        !!facts?.at || header('Fault time') || header('Timestamp')];
    case 'symptom':
      return [SYMPTOM.test(text)];
    default:
      return [];
  }
}

function routeOf(type: CrashTriageType): CrashRoute {
  if (type === 'js-crash') return 'js';
  if (type === 'native-crash' || type === 'native-diagnostic') return 'native';
  if (type === 'app-freeze') return 'freeze';
  return 'none';
}

/**
 * @param text original imported log (bounded by the crash importer)
 * @param facts already parsed facts, when available
 */
export function triageCrash(text: string, facts?: CrashFacts): CrashTriage {
  const lines = text.split(/\r?\n/).slice(0, 400);
  const hasHeader = FAULT_HEADER.test(text);
  const hasIncidentHeader = /^\s*(?:Reason|EventName|Event name|Fault time|Timestamp)\s*[:：]/im.test(text);
  const hasSampleStack = SAMPLE_STACK.test(text) && !hasIncidentHeader;
  const linesEvidence: string[] = [];
  const addEvidence = (label: string, value: string | undefined) => {
    const cleaned = value?.replace(/^\s*[A-Za-z][A-Za-z /]*\s*[:：]\s*/, '').trim();
    if (cleaned && linesEvidence.length < 8) linesEvidence.push(`${label}: ${cleaned}`);
  };
  addEvidence('Reason', firstMatch(lines, /^\s*Reason\s*[:：]/i));
  addEvidence('Error name', firstMatch(lines, /^\s*Error name\s*[:：]/i));
  addEvidence('Error message', firstMatch(lines, /^\s*Error message\s*[:：]/i));
  addEvidence('EventName', firstMatch(lines, /^\s*(?:EventName|Event name)\s*[:：]/i));
  addEvidence('Fault time', firstMatch(lines, /^\s*(?:Fault time|Timestamp)\s*[:：]/i));
  addEvidence('Pid/Tid', firstMatch(lines, /^\s*(?:Pid|Tid)\s*[:：]/i));

  const excluded: string[] = [];
  if (BUILD_ERROR.test(text)) excluded.push('编译/构建输出不是运行时故障日志');
  if (ANDROID_LOG.test(text)) excluded.push('Android 日志不在 HarmonyOS DFX 范围');
  if (APPLE_LOG.test(text)) excluded.push('iOS/macOS 日志不在 HarmonyOS DFX 范围');
  if (!hasHeader && !hasSampleStack && lines.some(line => HILOG_LINE.test(line)))
    excluded.push('HiLog 流水缺少故障头，不能作为 faultlog 分诊');

  const candidates: CrashTriageCandidate[] = [];
  if (facts?.sanitizer?.association === 'standalone') {
    const item = facts.sanitizer;
    candidates.push({ type: 'native-diagnostic', subtype: item.detector, confidence: 0.95,
      reason: '有相互匹配的检测器头与摘要；独立报告缺少系统故障关联' });
  }
  const freezeEvent = FREEZE_EVENT.exec(text)?.[1];
  if (freezeEvent && !NATIVE_REASON.test(text) && !JS_REASON.test(text)) {
    candidates.push({ type: 'app-freeze', subtype: freezeEvent, confidence: facts?.freeze ? 0.95 : 0.8,
      reason: `故障头或事件名包含 ${freezeEvent}` });
  }
  if (NATIVE_REASON.test(text) || NATIVE_MARKER.test(text)) {
    const signal = facts?.signal ?? /\bSIG(?:SEGV|ILL|ABRT|TRAP|BUS|FPE|SYS)\b/.exec(text)?.[0];
    candidates.push({ type: 'native-crash', subtype: signal ?? facts?.detector, confidence: signal || facts?.detector ? 0.9 : 0.7,
      reason: signal || facts?.detector ? `Native 信号/检测器：${signal ?? facts?.detector}` : '存在 Native 故障线程结构' });
  }
  if (JS_REASON.test(text) || JS_MESSAGE.test(text) || facts?.family === 'js') {
    const errorName = facts?.errorName ?? /^\s*Reason\s*[:：]\s*(\w+)/im.exec(text)?.[1];
    candidates.push({ type: 'js-crash', subtype: errorName, confidence: errorName ? 0.9 : 0.75,
      reason: errorName ? `JS 错误类型：${errorName}` : '存在 JS Error name/message 结构' });
  }
  if (hasSampleStack) {
    candidates.push({ type: 'sample-stack', confidence: 0.75, reason: '缺少故障头，但存在线程/采样栈结构' });
  }

  const symptomOnly = !hasHeader && !hasSampleStack && SYMPTOM.test(text);
  if (symptomOnly) candidates.push({ type: 'symptom', confidence: 0.4, reason: '只有症状描述，没有可识别的故障日志结构' });

  const outOfScopeReason = excluded[0];
  let type: CrashTriageType = 'unknown', subtype: string | undefined, confidence = 0;
  if (outOfScopeReason) {
    type = 'out-of-scope';
    confidence = 0.9;
    candidates.length = 0;
  } else if (candidates.length) {
    const sorted = [...candidates].sort((a, b) => b.confidence - a.confidence);
    const top = sorted[0]!;
    type = top.type; subtype = top.subtype; confidence = top.confidence;
    if (sorted.length > 1 && sorted[1]!.confidence >= top.confidence - 0.15) confidence = Math.min(confidence, 0.55);
  } else if (hasHeader) {
    type = 'unknown';
  }

  const required = requiredFields(type);
  const present = matchedFields(type, facts, text);
  const missing = required.filter((_, index) => !present[index]);
  const matched = required.length - missing.length;
  const emptyCompleteness = required.length === 0;
  const memoryCorruptionSuspect = type === 'native-crash' && MEMORY_CORRUPTION.test(text);
  const notes = [
    '分诊只决定后续 Analyzer 路由，不证明业务根因。',
    '文件名、用户口述和模型回答不参与类型判定。'
  ];
  if (candidates.length > 1 && type !== 'out-of-scope')
    notes.push('日志同时包含多个故障结构；保留候选冲突，需补充同一事故的完整日志。');
  if (type === 'sample-stack') notes.push('采样栈是增强证据，必须与对应的 Freeze/Crash 主日志一起分析。');
  if (facts?.sanitizer) notes.push(facts.sanitizer.termination === 'reported-abort'
    ? '检测器报告了 ABORTING；没有同一事故的系统故障记录。'
    : facts.sanitizer.termination === 'faultlog-signal' ? '同一报告内核对到系统信号和故障线程。'
      : '检测器报告了问题；没有证据表明进程因此终止。');
  if (emptyCompleteness) notes.push('没有足够结构进行故障分诊。');

  return {
    type, ...(subtype ? { subtype } : {}), confidence, route: routeOf(type),
    completeness: { matched: emptyCompleteness ? 0 : matched, required: required.length, missing },
    evidence: linesEvidence, excluded, candidates: candidates.slice(0, 4), memoryCorruptionSuspect,
    ...(outOfScopeReason ? { outOfScope: outOfScopeReason } : {}), notes
  };
}
