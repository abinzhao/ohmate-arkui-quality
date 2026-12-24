import { nativeFaultStackLines } from '@quallens/contracts';
import type { CrashFrame } from './crash-patterns.js';

type Role = 'access' | 'allocation' | 'release' | 'previousRelease';
export interface SanitizerEvidence {
  detector: 'ASan' | 'UBSan';
  kind: string;
  patternId?: string;
  termination: 'reported-abort' | 'faultlog-signal' | 'not-established';
  association: 'standalone' | 'same-fault-thread';
  frames: Record<Role, CrashFrame[]>;
  headerLine: number;
  summaryLine: number;
  message: string;
}

const ASAN_HEADER = /^==(\d{1,10})==ERROR: AddressSanitizer: ([a-z][a-z-]{1,48})(?:\s|:|$)/;
const ASAN_SUMMARY = /^SUMMARY: AddressSanitizer: ([a-z][a-z-]{1,48})(?:\s|:|$)/;
const UBSAN_HEADER = /^((?:[A-Za-z]:)?[^:\r\n]{1,380}\.(?:c|cc|cpp|cxx|h|hpp|inl):\d{1,8}:\d{1,7}): runtime error: (.{1,600})$/;
const NATIVE_FRAME = /^\s*#\d{1,3}\s+0x[\da-f]+\s+\S/i;
const ACCESS = /^(?:READ|WRITE) of size \d+ at 0x[\da-f]+ thread T(\d+)\b/i;
const ALLOC_MISMATCH = /alloc-dealloc-mismatch \((malloc|operator new(?: \[\])?) vs (free|operator delete(?: \[\])?)\) on 0x[\da-f]+\b/i;
const EMPTY_FRAMES = (): SanitizerEvidence['frames'] => ({ access: [], allocation: [], release: [], previousRelease: [] });
const asanKinds: Record<string, string> = {
  'heap-use-after-free': 'NATIVE-HEAP-UAF',
  'stack-buffer-overflow': 'NATIVE-ASAN-STACK-BOUNDARY',
  'global-buffer-overflow': 'NATIVE-ASAN-GLOBAL-BOUNDARY',
  'stack-use-after-return': 'NATIVE-ASAN-AFTER-RETURN',
  'stack-use-after-scope': 'NATIVE-ASAN-AFTER-SCOPE',
  'attempting double-free': 'NATIVE-DOUBLE-FREE',
  'attempting free on address which was not malloc()-ed': 'NATIVE-INVALID-FREE',
  'alloc-dealloc-mismatch': 'NATIVE-ASAN-ALLOC-MISMATCH'
};

function frame(line: string): CrashFrame {
  return { raw: line.trim().slice(0, 1000) };
}

/** 只接收一段已有检测器报告；通用信号、零散文字或多段混合输入不能补齐检测器证据。 */
export function parseSanitizer(lines: readonly string[]): SanitizerEvidence | undefined {
  const first = lines.findIndex(line => line.trim() && !/^\s*=+\s*$/.test(line));
  if (first < 0) return;
  const asan = lines.flatMap((line, index) => ASAN_HEADER.test(line) ? [index] : []);
  const ubsan = lines.flatMap((line, index) => UBSAN_HEADER.test(line) ? [index] : []);
  if (asan.length + ubsan.length !== 1) return;
  const at = asan[0] ?? ubsan[0];
  if (lines.length - at > 1000) return;
  if (!asan.length) {
    if (at !== first) return;
    const [, location, message] = UBSAN_HEADER.exec(lines[at])!;
    const summaries = lines.slice(at + 1).map((line, index) => ({ line, index: at + 1 + index }))
      .filter(({ line }) => line.startsWith('SUMMARY: UndefinedBehaviorSanitizer:'));
    if (summaries.length !== 1) return;
    const { line, index: end } = summaries[0];
    const source = 'SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior ' + location;
    if (line !== source && !line.startsWith(source + ' ')) return;
    if (lines.slice(end + 1).some(line => line.trim())) return;
    let patternId: string | undefined, kind = 'undefined-behavior';
    if (/^(?:load of|store to|member access within|reference binding to) misaligned address 0x[\da-f]+ for type '[^']{1,160}'(?: \(aka '[^']{1,120}'\))?, which requires \d{1,6} byte alignment$/i.test(message)) {
      kind = 'misaligned-address'; patternId = 'NATIVE-UBSAN-ALIGNMENT';
    } else if (/^signed integer overflow: .{1,160} cannot be represented in type '[^']{1,100}'$/i.test(message)) {
      kind = 'signed-integer-overflow'; patternId = 'NATIVE-UBSAN-SIGNED-OVERFLOW';
    } else if (/^(?:shift exponent -\d{1,10} is negative|shift exponent \d{1,10} is too large for \d{1,5}-bit type '[^']{1,100}'|left shift of negative value -\d{1,22})$/i.test(message)) {
      kind = 'invalid-shift'; patternId = 'NATIVE-UBSAN-SHIFT';
    }
    const frames = EMPTY_FRAMES();
    frames.access = lines.slice(at + 1, end).filter(line => NATIVE_FRAME.test(line)).slice(0, 32).map(frame);
    return { detector: 'UBSan', kind, patternId, termination: 'not-established', association: 'standalone',
      frames, headerLine: at + 1, summaryLine: end + 1, message };
  }

  const original = lines[at];
  const free = /^==(\d{1,10})==ERROR: AddressSanitizer: (attempting double-free|attempting free on address which was not malloc\(\)-ed) on 0x[\da-f]+ in thread T(\d+)\s*:?$/i.exec(original);
  const header = ASAN_HEADER.exec(original);
  if (!free && !header) return;
  const pid = (free ?? header)![1];
  const kind = (free ?? header)![2];
  const summaries = lines.slice(at + 1).flatMap((line, index) => {
    const match = ASAN_SUMMARY.exec(line);
    return match ? [{ end: at + 1 + index, kind: match[1] }] : [];
  });
  if (summaries.length !== 1) return;
  const { end, kind: summaryKind } = summaries[0];
  if ((kind === 'attempting double-free' ? 'double-free' :
    kind.startsWith('attempting free on') ? 'bad-free' : kind) !== summaryKind) return;
  const tail = lines.slice(end + 1).filter(line => line.trim());
  const abort = tail.at(-1) === `==${pid}==ABORTING`;
  if (tail.some(line => /^==\d+==ABORTING$/.test(line) && line !== `==${pid}==ABORTING`) ||
    tail.filter(line => line === `==${pid}==ABORTING`).length !== Number(abort)) return;
  const body = lines.slice(at + 1, end);
  const accesses = body.map(line => ACCESS.exec(line)).filter(match => match !== null);
  const thread = free?.[3] ?? accesses[0]?.[1] ??
    (kind === 'alloc-dealloc-mismatch' ? /\bthread T(\d+)\b/.exec(original)?.[1] : undefined);
  const wrapped = at !== first;
  if (wrapped) {
    const prefix = lines.slice(first, at).join('\n');
    const pids = [...prefix.matchAll(/^Pid:\s*(\d+)\s*(?=,|$)/gm)];
    const tids = [...prefix.matchAll(/^Tid:\s*(\d+)\s*(?=,|$)/gm)];
    const reasons = [...prefix.matchAll(/^Reason:\s*Signal:\s*SIG(?:ABRT|SEGV|BUS)\b/gm)];
    // T0 是 ASan 主线程；其余 T 编号不能换算成系统 TID。只接受同一份日志内可闭合的关联。
    if (!abort || thread !== '0' || pids.length !== 1 || pids[0][1] !== pid ||
      tids.length !== 1 || tids[0][1] !== pid || reasons.length !== 1 ||
      !/^Fault thread info:\s*\r?\nTid:/m.test(prefix) ||
      !nativeFaultStackLines(lines.slice(first, at)).length) return;
  }
  const frames = EMPTY_FRAMES();
  let role: Role | undefined = free || kind === 'alloc-dealloc-mismatch' ? 'access' : undefined;
  let before = false, after = false;
  const accessAddress = accesses[0] && / at (0x[\da-f]+) thread/i.exec(accesses[0][0])?.[1];
  const headerAddress = / on address (0x[\da-f]+)\b/i.exec(original)?.[1];
  if (!free && kind !== 'alloc-dealloc-mismatch' && (!headerAddress || !accessAddress ||
    accesses.length !== 1 || BigInt(headerAddress) !== BigInt(accessAddress))) return;
  for (const line of body) {
    if (ACCESS.test(line)) role = 'access';
    else if (/^previously freed by thread T\d+ here:$/i.test(line)) role = 'previousRelease';
    else if (/^freed by thread T\d+ here:$/i.test(line)) role = kind === 'attempting double-free' ? 'previousRelease' : 'release';
    else if (/^(?:previously )?allocated by thread T\d+ here:$/i.test(line)) role = 'allocation';
    else if (NATIVE_FRAME.test(line) && role) {
      if (frames[role].length < 32) frames[role].push(frame(line));
    } else {
      if (line.trim()) role = undefined;
      const region = /^(0x[\da-f]+) is located \d+ bytes? (before|after|to the (?:left|right) of) \d+-byte region\b/i.exec(line);
      if (region && accessAddress && BigInt(region[1]) === BigInt(accessAddress)) {
        before ||= /before|left/.test(region[2]);
        after ||= /after|right/.test(region[2]);
      }
    }
  }
  let patternId = Object.hasOwn(asanKinds, kind) ? asanKinds[kind] : undefined;
  if (kind === 'heap-buffer-overflow' && before !== after) patternId = before ? 'NATIVE-HEAP-UNDERFLOW' : 'NATIVE-HEAP-OVERFLOW';
  if (kind === 'alloc-dealloc-mismatch' &&
    (!ALLOC_MISMATCH.test(original) || !frames.allocation.length)) patternId = undefined;
  if (!frames.access.length) patternId = undefined;
  return { detector: 'ASan', kind, patternId, termination: wrapped ? 'faultlog-signal' : abort ? 'reported-abort' : 'not-established',
    association: wrapped ? 'same-fault-thread' : 'standalone', frames, headerLine: at + 1, summaryLine: end + 1,
    message: original.slice(0, 600) };
}
