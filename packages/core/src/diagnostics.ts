import { redact } from './crash.js';
import type { KnowledgeIndex } from './knowledge.js';

/** 错误信号不是唯一根因。与 CLI 一样先提取错误/位置，再列出定位所需证据。 */
export function analyzeDiagnostics(text: string, knowledge: KnowledgeIndex) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 512 * 1024) throw Error('DIAGNOSTIC_SIZE');
  const log = redact(text);
  const codes = [...new Set(log.match(/\b(?:\d{7,9}|arkts-[a-z-]+)\b/g) ?? [])].slice(0, 50);
  const locations = [...log.matchAll(/([^\s()]+?\.(?:ets|ts|cpp|h|js)):(\d+)(?::(\d+))?/g)]
    .slice(0, 50).map(match => ({ file: match[1], line: +match[2], column: +(match[3] ?? 1) }));
  const signals = [
    { pattern: /APPFREEZE|INPUT_BLOCK|LIFECYCLE_TIMEOUT|THREAD_BLOCK|BUSS?INESS_THREAD_BLOCK/i,
      category: 'freeze', need: '完整 faultlog、同时间采样栈、系统负载/内存/温度与主线程调用链' },
    { pattern: /OutOfMemory|JS heap|Heap.*limit|rawheap|heapsnapshot/i,
      category: 'js-memory', need: '同场景前后堆快照、GC日志、对象保留路径与版本对照' },
    { pattern: /native\s+(?:heap|memory|hook)|smaps|memleak-native|DMA\s+(?:allocation|leak|内存)|GPU\s+(?:memory|leak|内存)|PSS.*(?:grow|增长|泄漏)/i,
      category: 'native-memory', need: '同场景采样趋势与smaps、Native/DMA/GPU占比、分配和释放调用栈及生命周期对照' },
    { pattern: /\[gc\]|Full\s*GC|Young\s*GC|Old\s*GC|HPP\s*GC|SharedHeap|OS_GC_Thread|GCTask/i,
      category: 'gc', need: 'GC类型、触发原因、时间与used/committed字段，同时间Trace；GC线程帧不能单独证明根因' },
    { pattern: /CPU_(?:USAGE_HIGH|HIGHLOAD)|CPU\s+(?:usage|load|高负载|占用)|startJsCpuProfiling|\.cpuprofile\b/i,
      category: 'cpu-performance', need: 'CPU采样调用栈或Profiler Trace、线程负载、前后台场景与同条件基线' },
    { pattern: /FD.?Leak|leaked fd|FdTrack/i, category: 'fd-leak', need: 'FD快照、句柄类型、申请栈及释放生命周期' },
    { pattern: /SIGSEGV|SIGABRT|cppcrash|NativeCrash|GWP-ASan/i,
      category: 'native-crash', need: '匹配BuildID的未剥离符号、寄存器、完整Native调用栈与映射表' },
    { pattern: /jscrash|TypeError|ReferenceError|RangeError|BusinessError/i,
      category: 'js-crash', need: '完整错误消息、源码/SourceMap、触发入口、生命周期和输入数据' },
    { pattern: /jank|掉帧|卡顿|FPS|frame.*time/i, category: 'render-performance', need: '真实设备Trace、帧时间、复现场景与修改前后基线' },
    { pattern: /ArkTS|CompileArkTS|Hvigor|BUILD FAILED|error TS\d+|arkts-/i,
      category: 'build', need: '首个编译错误、当前SDK/依赖版本、出错源码及实际构建参数' }
  ].filter(signal => signal.pattern.test(log));
  const errors = log.split('\n').filter(line => /error|failed|exception|reason|错误|失败/i.test(line)).slice(0, 30);
  const query = [...codes, ...errors.slice(0, 3), ...signals.map(s => s.category)].join(' ').slice(0, 2000);
  const exact = knowledge.search(query);
  const related = exact.length ? exact : knowledge.search(query.replace(/\b(?:\d{5,9}|arkts-[a-z-]+)\b/g, ''));
  return { codes, locations, signals: signals.map(s => s.category), errors,
    missing: [...signals.map(s => `需要核对：${s.need}`), ...(!exact.length && codes.length ? ['未命中精确错误码资料；所列为上下文相关资料'] : [])],
    knowledge: related,
    conclusion: signals.length ? '已提取诊断信号；需要结合所列证据确认根因。' : '未识别到足够诊断信号，请提供完整错误与复现步骤。' };
}
