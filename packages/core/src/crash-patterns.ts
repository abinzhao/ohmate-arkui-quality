import type { FreezeFacts } from './freeze.js';
import type { SanitizerEvidence } from './crash-sanitizer.js';
export interface CrashFrame { raw: string; file?: string; line?: number; column?: number }
export interface CrashFacts {
  family: 'js' | 'native' | 'freeze' | 'unknown'; errorName?: string; message?: string; code?: string;
  freeze?: FreezeFacts;
  signal?: string; signalCode?: string; at?: string; sessionId?: string; frames: CrashFrame[];
  fatalMessage?: string; detector?: string; detectorMessage?: string;
  faultAddress?: string; nativeHint?: string;
  sanitizer?: SanitizerEvidence;
  /** JS Crash 日志中最早 20 条 Native 模块加载失败；不是崩溃调用栈。 */
  nativeModuleErrors?: { module?: string; code?: string; message: string }[];
  timeline: { at: string; event: string }[];
}
export interface FaultPattern {
  id: string; mechanism: string; family: 'js' | 'native' | 'freeze'; name: string; version: string;
  classification: 'mechanism' | 'signal' | 'fault-classification';
  acceptedErrorNames?: string[];
  trigger: { errorName?: string; message?: string; signal?: string; signalCode?: string;
    fatalMessage?: string; detector?: string; detectorMessage?: string; frame?: string; nativeHint?: string;
    /** 'true' 表示存在 NativeModuleErrorInfo 条目。 */
    nativeModuleError?: string };
  required: string[]; exclusions: string[]; cause: string; fix: string; verify: string;
  source: { name: string; version: string; contentHash: string; section: string };
  arkSignature?: { message: string; source: FaultPattern['source'] };
  positive: CrashFacts; negative: CrashFacts;
}
const JS_SOURCE = { name: 'Huawei Reliability Technology Lab · hmos-jscrash-analysis/fault-mode-library.md',
  version: '1.4.0', contentHash: '7e6a420b889311fbb7042a4356b34e672294eb5d1a11d057ec8d37094d219917' };
const NATIVE_SOURCE = { name: 'Huawei Reliability Technology Lab · hmos-cppcrash-analysis/fault_mode.md',
  version: '2026-10-29 source snapshot', contentHash: '3937a43a701fc82fa4c8b7305531089c13d8801ad6e9dce54cd9d9dbdcbca569' };
const GWP_SOURCE = { name: 'Huawei Reliability Technology Lab · hmos-cppcrash-analysis/gwp_asan.md',
  version: '2026-10-29 source snapshot', contentHash: '8d582aa9ffafbcaf3bba453285958b0bede247a9c35b3b708a6d766f2aa0ee38' };
export const SANITIZER_SOURCES = {
  ASan: { name: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-asan-detection',
    version: '公开检测器格式 · 2026-11-09 快照', contentHash: '03256a42408bf05083e8538965c1798433f8727fc12af860c3aa07110ca316c1' },
  UBSan: { name: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-ubsan-detection',
    version: '公开检测器格式 · 2026-11-02 快照', contentHash: 'd683a9c463f9c1ee3405853af00fa1bbbf1555cc11707bdf109af40571e43829' }
} as const;
export const ASAN_REUSED_IDS = new Set([
  'NATIVE-HEAP-UAF', 'NATIVE-HEAP-OVERFLOW', 'NATIVE-HEAP-UNDERFLOW', 'NATIVE-DOUBLE-FREE', 'NATIVE-INVALID-FREE'
]);
const ARK_REV = '6f4fd07a2a38f685f427792ce55f2a408d90ab75';
const arkScope = 'OpenHarmony-v6.0-Release 固定源码；商业 HarmonyOS 版本需对照实际日志';
const arkSource = (file: string, contentHash: string, section: string): FaultPattern['source'] => ({
  name: 'https://github.com/openharmony/arkcompiler_ets_runtime/blob/' + ARK_REV + '/ecmascript/' + file,
  version: arkScope, contentHash, section
});
const objectSource = (section: string) => arkSource('js_object.cpp',
  '7db7839720cc4513b8b66670577acc53f8accf634ad48dec8086b2677b718a25', section);
const proxySource = (section: string) => arkSource('js_proxy.cpp',
  '21913d798e0a6e2b4bd4e7357c07f97f5093bf4b4a605064fec3f0373765f2c6', section);
const stubSource = (section: string) => arkSource('compiler/stub_builder.cpp',
  '65322311ed27ee4d9ba46df4259aa090b740738cdf90c54a522de62001c9470c', section);
const arkAliases: Record<string, NonNullable<FaultPattern['arkSignature']>> = {
  'JS-NOT-CALLABLE': { message: 'CallObj is NonCallable', source: stubSource('L6396–6400') },
  'JS-DETACHED': { message: 'Is Detached Buffer',
    source: arkSource('builtins/builtins_arraybuffer.cpp', 'f1448ba054b8c3f79aa0ed07acb56cf98d5a3af6058254a924c0c675677a63f7', 'L286 / L317') }
};
const arkPatterns: FaultPattern[] = ([
  ['JS-ARK-SENDABLE-PROPERTY', 'Cannot set sendable property with mismatched type', 'Sendable 字段写入类型不匹配',
    '核对字段声明与写入值，并追踪跨线程数据来源', objectSource('L1055 / L1095 / L1515')],
  ['JS-ARK-SENDABLE-INHERITANCE', '(?:Class not derived from a sendable object|The subclass of sendable class must be a sendable class)',
    'Sendable 继承约束不满足', '核对基类、子类的 Sendable 声明与构造来源',
    arkSource('stubs/runtime_stubs-inl.h', '530cbc743912f005ed6bde37bf43c4dffcbe4c267961e8e704a9f93e6d7fd69e', 'L986 / L1085')],
  ['JS-ARK-SENDABLE-ATTRIBUTES', "Cannot update sendable object's attributes", 'Sendable 属性描述符更新受限',
    '从属性定义或重定义调用核对描述符和字段契约', objectSource('L1511')],
  ['JS-ARK-CONTAINER-PROPERTY', 'Cannot set property on Container', '容器不允许动态写入属性',
    '核对实际容器类型并使用对应公开方法写入元素', stubSource('L5244–5245 / L5611–5612')],
  ['JS-ARK-PROXY-REVOKED', 'JSProxy::(?:GetProperty|SetProperty): handler is Null', '代理读写时处理器已失效',
    '核对代理撤销时序及异步引用，区分目标对象与代理的生命周期', proxySource('L568 / L637')],
  ['JS-ARK-PROXY-SET-REJECTED', "JSProxy::SetProperty: 'set' return false", '代理 set 拒绝写入',
    '核对 set 处理器的返回分支、写保护约束和调用方预期', proxySource('L664')]
] as const).map(([id, message, name, fix, source]) => {
  const sample = message.replace(/\(\?:([^|]+)\|[^)]+\)/g, '$1');
  const positive: CrashFacts = { family: 'js', errorName: 'TypeError', message: sample,
    frames: [{ raw: 'at observe (entry/src/main/ets/Probe.ets:8:3)' }], timeline: [] };
  return { id, mechanism: id, name, family: 'js', classification: 'mechanism', version: arkScope,
    trigger: { errorName: 'TypeError', message: '^' + message + '$' }, required: ['errorName', 'message', 'frames'],
    exclusions: ['消息必须为该 Ark 词形，且与 TypeError 和异常调用栈同时出现', '相似 V8 文案、静态编译错误或缺帧不能套用'],
    cause: name, fix, verify: '核对故障构建对应的运行时与调用点，用同版本重跑正常和异常边界并核对日志。',
    source, positive, negative: { ...positive, errorName: 'Error' } };
});
const sanitizerPatterns: FaultPattern[] = ([
  ['NATIVE-ASAN-STACK-BOUNDARY', 'ASan', 'stack-buffer-overflow', '栈对象缓冲区越界'],
  ['NATIVE-ASAN-GLOBAL-BOUNDARY', 'ASan', 'global-buffer-overflow', '全局对象缓冲区越界'],
  ['NATIVE-ASAN-AFTER-RETURN', 'ASan', 'stack-use-after-return', '函数返回后访问栈对象'],
  ['NATIVE-ASAN-AFTER-SCOPE', 'ASan', 'stack-use-after-scope', '作用域结束后访问栈对象'],
  ['NATIVE-ASAN-ALLOC-MISMATCH', 'ASan', 'alloc-dealloc-mismatch', '分配与释放接口不匹配'],
  ['NATIVE-UBSAN-ALIGNMENT', 'UBSan', 'misaligned-address', '未满足类型的内存对齐要求'],
  ['NATIVE-UBSAN-SIGNED-OVERFLOW', 'UBSan', 'signed-integer-overflow', '有符号运算结果超出类型范围'],
  ['NATIVE-UBSAN-SHIFT', 'UBSan', 'invalid-shift', '移位操作数超出定义范围']
] as const).map(([id, detector, kind, name]) => ({
  id, family: 'native', classification: 'mechanism', mechanism: id, name, version: SANITIZER_SOURCES[detector].version,
  trigger: { detector, detectorMessage: `^${kind}$` }, required: ['detector', 'detectorMessage', 'frames'],
  exclusions: ['缺少原始头、匹配的摘要或访问栈', '单纯信号或通用错误文本', '检测器报告不能单独证明进程终止或业务根因'],
  cause: name, fix: '从违规访问或诊断位置核对类型、对象边界与生命周期；结合相同构建的业务调用链确认修改点。',
  verify: '用同一构建模式和检测器复验受影响的正常使用路径，并单独核对进程终态。',
  source: { ...SANITIZER_SOURCES[detector], section: `格式与判据 · ${kind}` },
  positive: { family: 'native', detector, detectorMessage: kind, frames: [{ raw: '#0 0x200 in fixture fixture.cpp:8:3' }], timeline: [],
    sanitizer: { detector, kind, patternId: id, association: 'standalone', termination: 'not-established',
      headerLine: 1, summaryLine: 3, message: kind, frames: {
        access: [{ raw: '#0 0x200 in fixture fixture.cpp:8:3' }], allocation: [], release: [], previousRelease: []
      } } },
  negative: { family: 'native', signal: 'SIGABRT', detectorMessage: kind, frames: [{ raw: '#00 pc 1 libfixture.so' }], timeline: [] }
}));
const FDSAN_SOURCE = {
  name: 'https://developer.huawei.com/consumer/cn/doc/doccenter-app-quality/bpta-stability-fd-invalid-close-fault-mode',
  version: 'official source snapshot', contentHash: 'e83ad7fad6d629e787a8379ce1ebdd390a3eab974d43e3c104945bab38c3698c'
};
const RUNTIME_SOURCE = { name: 'Huawei Reliability Technology Lab · hmos-cppcrash-analysis/jsruntime.md',
  version: '2026-10-29 source snapshot', contentHash: '6b7c6847bf96cdaf4d1fdfa9bcc7ca7525a99a4096e658fa770e0032310cf0d2' };
const FREEZE_SOURCE = { name: 'Huawei Reliability Technology Lab · hmos-appfreeze-analysis/fault-mode-library.md',
  version: '1.4.0', contentHash: 'b288c62fc86aba9696d6011748ba70eb5eb0cce7733f5d74417896e504047d89' };
const JS_CASE_SOURCE = { name: 'Huawei · bpta-scenario-stability-jscrash',
  version: '2026-11-02 official snapshot', contentHash: '24b8ee13422af9f4d3853709d3b1dc69c512840e7fe199191445dd7c0c10efaf' };
// 每行一个可区分的失败机制；null/undefined 两种空值读取合并为同一模式，避免凑数。
const jsRows: [string, string, string, string, string, string][] = [
  ['JS-UNDEFINED-READ', 'TypeError', 'Cannot (?:read property .+ of (?:undefined|null)|load property of null or undefined)', 'Cannot read property title of undefined', '空值属性读取', '读取前确认对象生命周期、加载分支和必需字段，缺值路径显式退出'],
  ['JS-NOT-CALLABLE', 'TypeError', 'is not callable', 'value is not callable', '不可调用值', '确认回调已初始化，检查函数对象与普通值的边界'],
  ['JS-NON-OBJECT', 'TypeError', 'Obj is not a Valid object', 'Obj is not a Valid object', '对象契约不合法', '在接口边界校验对象类型及构造来源'],
  ['JS-CIRCULAR-JSON', 'TypeError', '(?:circular structure|stack contains value)', 'stack contains value, usually caused by circular structure', '循环序列化', '建立无循环的数据传输对象，保留诊断字段，排除父节点反向引用'],
  ['JS-INVALID-CONVERSION', 'TypeError', 'Cannot convert a .+ value to a', 'Cannot convert a symbol value to a number', '值类型转换失败', '明确允许的输入类型并在转换前校验'],
  ['JS-PROTOTYPE', 'TypeError', 'Can not get Prototype on non ECMA Object', 'Can not get Prototype on non ECMA Object', '非对象原型查询', '只对符合对象契约的实例查询原型'],
  ['JS-IN-OPERATOR', 'TypeError', "Cannot use 'in' operator in Non-Object", "Cannot use 'in' operator in Non-Object", '成员查询右值非对象', '执行成员查询前校验右值对象'],
  ['JS-INDEX', 'TypeError', 'Get Property index out-of-bounds', 'Get Property index out-of-bounds', '容器索引不可访问', '核对当前容器长度与并发修改，校验索引范围'],
  ['JS-NEW', 'TypeError', "class constructor cannot called without 'new'", "class constructor cannot called without 'new'", '构造函数直接调用', '使用 new 实例化类并核对导出符号身份'],
  ['JS-JSON', 'SyntaxError', 'Unexpected .+ in JSON', 'Unexpected token in JSON', 'JSON 格式非法', '定位解析源与编码，拒绝截断或非 JSON 内容'],
  ['JS-IMPORT-EXPORT', 'SyntaxError', 'does not provide an export name .+ which (?:imported|exported) by', 'the requested module x does not provide an export name y which imported by z', '导入或重导出成员不存在', '核对目标模块真实公开导出、依赖版本及导入/重导出入口'],
  ['JS-REGEX-TRAILING', 'SyntaxError', '^extraneous characters at the end\\.?$', 'extraneous characters at the end', '正则结束后的多余字符', '核对正则分组或表达式结束位置及后续动态拼接内容'],
  ['JS-REGEX-GROUP-NAME', 'SyntaxError', '^(?:GroupName Syntax error|expecting group name)\\.?$', 'GroupName Syntax error.', '正则命名组名称非法或缺失', '核对命名组标识符语法，不能使用空名称或不合法标识符'],
  ['JS-REGEX-CAPTURE', 'SyntaxError', '^capture syntax error\\.?$', 'capture syntax error', '正则捕获组语法非法', '核对捕获组括号及组前缀语法，动态参数先转义'],
  ['JS-REGEX-END', 'SyntaxError', '^unexpected end\\.?$', 'unexpected end', '正则表达式未闭合', '核对截断输入、括号及字符类的闭合位置'],
  ['JS-REGEX-NAMED-REFERENCE', 'SyntaxError', '^group name not defined\\.?$', 'group name not defined', '正则具名反向引用未定义', '将具名反向引用与同一表达式内的声明名称逐一核对'],
  ['JS-REGEX-CONTROL', 'SyntaxError', '^Invalid control letter\\.?$', 'Invalid control letter', '正则控制字符转义非法', '校验控制字符转义的字母与所在字符类语境'],
  ['JS-REGEX-CLASS-ESCAPE', 'SyntaxError', '^Invalid class escape\\.?$', 'Invalid class escape', '正则字符类转义非法', '核对字符类内允许的转义及 Unicode 模式限制'],
  ['JS-REGEX-REPEAT', 'SyntaxError', 'nothing to repeat', 'nothing to repeat', '正则量词缺少目标', '检查量词前的合法表达式及动态文本转义'],
  ['JS-REGEX-DUPLICATE-GROUP', 'SyntaxError', 'Duplicate GroupName error', 'Duplicate GroupName error.', '正则命名组重复', '保持命名组唯一并检查组合表达式'],
  ['JS-REGEX-REPETITION', 'SyntaxError', 'Invalid repetition count', 'Invalid repetition count', '正则重复次数非法', '校验重复次数为合法有序范围'],
  ['JS-REGEX-BACKREFERENCE', 'SyntaxError', 'invalid backreference count', 'invalid backreference count', '正则反向引用越界', '核对捕获组数与反向引用索引'],
  ['JS-REGEX-UNICODE', 'SyntaxError', 'Invalid unicode escape', 'Invalid unicode escape', '正则 Unicode 转义非法', '校验转义长度与码点范围'],
  ['JS-REGEX-RANGE', 'SyntaxError', 'invalid class range', 'invalid class range', '正则字符区间非法', '确保字符区间起止有序并转义动态字符'],
  ['JS-DUPLICATE-ID', 'SyntaxError', 'Duplicate identifier', 'Duplicate identifier', '标识符重复声明', '定位同作用域重复声明及生成代码入口'],
  ['JS-STACK-OVERFLOW', 'RangeError', 'Stack overflow', 'Stack overflow!', '调用栈耗尽', '核对递归退出条件和重复回调链，必要时转迭代'],
  ['JS-ARRAY-LENGTH', 'RangeError', 'Invalid array length', 'Invalid array length', '数组长度非法', '构造前确认非负整数并限定规模'],
  ['JS-VIEW-SIZE', 'RangeError', 'getIndex \\+elementSize > viewSize', 'getIndex +elementSize > viewSize', '视图读写超过容量', '以字节校验索引加元素宽度不超过视图容量'],
  ['JS-NEGATIVE-LENGTH', 'RangeError', 'The newByteLength is less than 0', 'The newByteLength is less than 0.', '调整长度为负', '计算调整大小前校验结果非负'],
  ['JS-BUFFER-LENGTH-RANGE', 'RangeError', '^The newByteLength is out of range\\.?$', 'The newByteLength is out of range.', '缓冲区扩容超过允许范围', '核对当前容量与允许的最大长度，限制增长并检查字节长度计算'],
  ['JS-NEGATIVE-INDEX', 'RangeError', '^getIndex < 0$', 'getIndex < 0', '视图索引为负', '校验索引非负并追踪偏移计算的输入，不能以扩容修复负索引'],
  ['JS-TYPED-ALIGNMENT', 'RangeError', 'should be a multiple of', 'The byte length of Int32Array should be a multiple of 4', 'TypedArray 长度不对齐', '按元素字节宽度对齐缓冲区长度与偏移'],
  ['JS-INFINITY', 'RangeError', '^(?:.+ )?is infinity\\.?$', 'value is infinity', '有限范围参数为无穷大', '定位运算产生无穷大的路径，在要求有限值的接口边界校验数值及分母'],
  ['JS-TIME', 'RangeError', 'Invalid time value', 'Invalid time value', '日期时间值非法', '检查输入格式与时间戳有效性后格式化'],
  ['JS-FRACTION', 'RangeError', 'fraction must be 0 to 100', 'fraction must be 0 to 100', '小数位数越界', '校验小数位数在接口要求区间内'],
  ['JS-LOCALE', 'RangeError', 'invalid locale', 'invalid locale', '区域标识非法', '使用合法 BCP47 区域标签并处理不可用区域'],
  ['JS-TDZ', 'ReferenceError', 'is not initialized', 'value is not initialized', '变量初始化前访问', '核对循环依赖与初始化顺序'],
  ['JS-MODULE', 'ReferenceError', 'Cannot find module .+ imported from', "Cannot find module 'missing' imported from 'entry'.", '模块解析失败', '核对真实路径、模块配置及发布产物包含关系'],
  ['JS-LAZY-ABC-RECORD', 'ReferenceError', "^cannot find record '[^']+',\\s*in lazy load abc:\\s*\\S", "cannot find record 'demo', in lazy load abc: module.abc", '懒加载 ABC 中缺少模块记录', '检查延迟加载实际选中的 ABC、模块标识和发布产物'],
  ['JS-NAPI-ABC-RECORD', 'ReferenceError', "^cannot find record '[^']+' in basefileName '[^']+',\\s*from napi load module\\.?$", "cannot find record 'demo' in basefileName 'module.abc',from napi load module", 'N-API 加载的 ABC 中缺少模块记录', '核对 Native 加载入口传入的记录名和 ABC 文件身份'],
  ['JS-ENTRY-MODULE-MISSING', 'ReferenceError', "^cannot find module '[^']+'\\s*,\\s*which is application Entry Point\\.?$", "Cannot find module 'demo' , which is application Entry Point", '应用入口模块无法解析', '核对安装包入口配置、模块记录与安装内容是否一致'],
  ['JS-SUPER-FIRST', 'ReferenceError', "sub-class must call super before use 'this'", "undefinedsub-class must call super before use 'this'", '派生构造前访问 this', '派生构造中先调用 super 再使用 this'],
  ['JS-SUPER-TWICE', 'ReferenceError', "super\\(\\) forbidden re-bind 'this'", "super() forbidden re-bind 'this'", '派生构造重复绑定', '确保每条派生构造路径仅调用一次 super'],
  ['JS-NOT-DEFINED', 'ReferenceError', 'is not defined', 'value is not defined', '未定义符号访问', '核对符号声明、作用域和动态模块入口'],
  ['JS-URI', 'URIError', 'DecodeURI: invalid character', 'DecodeURI: invalid character: %GG', 'URI 解码输入非法', '确认百分号编码完整并在边界捕获无效输入'],
  ['JS-DETACHED', 'Error', 'The underlying ArrayBuffer is null or detached', 'The underlying ArrayBuffer is null or detached.', '分离缓冲区访问', '明确转移所有权后的失效边界，禁止再次访问旧缓冲区'],
  ['JS-MAP-CONSTRUCTOR', 'Error', "^The ArkTS Map's constructor cannot be directly invoked\\.?$", "The ArkTS Map's constructor cannot be directly invoked.", 'ArkTS Map 构造函数直接调用', '使用对应并发容器的构造方式，核对公开导出与调用入口'],
  ['JS-OOM', 'OutOfMemoryError', 'OutOfMemory when trying to allocate', 'OutOfMemory when trying to allocate 100 bytes function name: f', 'ArkTS 堆分配失败', '采集 rawheap/heapsnapshot 分析占用和增长，不仅凭 OOM 判定泄漏'],
  ['JS-TERMINATED', 'TerminationError', 'Terminate execution', 'Terminate execution!', '虚拟机执行终止', '核对终止调用来源和进程生命周期，不将终止等同业务异常']
];
const nativeRows: [string, string, string, string][] = [
  ['SIGILL', 'ILL_ILLOPC', '非法操作码', '核对编译架构与故障 PC 指令编码'],
  ['SIGILL', 'ILL_ILLOPN', '非法操作数', '核对指令操作数与现场寄存器'],
  ['SIGILL', 'ILL_ILLADR', '非法地址指令', '核对指令解码地址与反汇编'],
  ['SIGILL', 'ILL_ILLTRP', '非法陷阱指令', '确认陷阱产生指令及调用源'],
  ['SIGILL', 'ILL_PRVOPC', '特权操作码', '移除用户态不可执行的特权指令'],
  ['SIGILL', 'ILL_PRVREG', '特权寄存器访问', '核对寄存器访问权限及内联汇编'],
  ['SIGILL', 'ILL_COPROC', '协处理器指令异常', '核对设备指令集支持与二进制目标'],
  ['SIGILL', 'ILL_BADSTK', '指令堆栈无效', '分析堆栈现场与指令要求'],
  ['SIGILL', 'ILL_ILLPACCFI', '指针校验失败', '核对 PAC/CFI 证据及对象生命周期，不能仅凭模块名判责任'],
  ['SIGTRAP', 'TRAP_BRKPT', '软件断点陷阱', '核对 brk 前的保护或调试触发，采集检测器信息'],
  ['SIGTRAP', 'TRAP_TRACE', '单步调试陷阱', '核对调试器和单步状态'],
  ['SIGTRAP', 'TRAP_BRANCH', '分支跟踪陷阱', '核对分支跟踪模式与调试配置'],
  ['SIGTRAP', 'TRAP_HWBKPT', '硬件断点陷阱', '核对硬件断点来源及调试设置'],
  ['SIGBUS', 'BUS_ADRALN', '地址对齐错误', '按指令对齐要求核对地址和结构布局'],
  ['SIGBUS', 'BUS_ADRERR', '物理地址不可访问', '核对映射文件变更与有效区域，收集 smaps'],
  ['SIGBUS', 'BUS_OBJERR', '映射对象访问错误', '核对映射对象和底层文件 I/O 状态'],
  ['SIGBUS', 'BUS_MCEERR_AR', '访问时硬件内存错误', '提交硬件错误证据，排查设备健康'],
  ['SIGBUS', 'BUS_MCEERR_AO', '异步硬件内存错误', '保留硬件通知与设备诊断，不猜测业务内存泄漏'],
  ['SIGFPE', 'FPE_INTDIV', '整数除零', '检查故障指令除数和上游赋值'],
  ['SIGFPE', 'FPE_INTOVF', '整数算术溢出', '核对算术操作数范围并使用明确溢出检查'],
  ['SIGFPE', 'FPE_FLTDIV', '浮点除零', '核对浮点环境与除数'],
  ['SIGFPE', 'FPE_FLTOVF', '浮点上溢', '限制浮点计算范围并检查结果'],
  ['SIGFPE', 'FPE_FLTUND', '浮点下溢', '核对数值稳定性和浮点异常模式'],
  ['SIGFPE', 'FPE_FLTRES', '浮点精度异常', '核对浮点精度状态与运算舍入'],
  ['SIGFPE', 'FPE_FLTINV', '非法浮点操作', '核对 NaN 和无效操作参数'],
  ['SIGFPE', 'FPE_FLTSUB', '浮点范围异常', '核对运算索引和有效范围'],
  ['SIGSEGV', 'SEGV_MAPERR', '地址未映射', '结合地址、寄存器、指令、映射和检测器定位；仅信号不足以区分空指针、越界或悬空指针'],
  ['SIGSEGV', 'SEGV_ACCERR', '映射访问权限错误', '核对 smaps 权限与实际访问指令']
];
export const PATTERNS: FaultPattern[] = [
  ...jsRows.map(([id, errorName, message, sample, name, fix]) => ({
    id, mechanism: id, family: 'js' as const, classification: 'mechanism' as const,
    name, version: 'HarmonyOS 6.0.0+; 具体 API 版本需结合调用核对',
    trigger: { errorName, message }, required: ['errorName', 'message', 'frames'], exclusions: ['错误类型不一致', '完整消息未匹配', '缺少崩溃帧'],
    ...(Object.hasOwn(arkAliases, id) ? { arkSignature: arkAliases[id] } : {}),
    ...(id === 'JS-PROTOTYPE' ? { acceptedErrorNames: ['TypeError', 'ReferenceError'] } : {}),
    cause: name, fix, verify: '复现相同输入和调用路径，加入有效/无效边界复测，确认无同类 faultlog；不吞掉异常制造通过',
    source: { ...(id === 'JS-PROTOTYPE' ? JS_CASE_SOURCE : JS_SOURCE), section: `${errorName} / ${name}` },
    positive: { family: 'js' as const, errorName, message: sample, frames: [{ raw: 'at example (entry/src/main/ets/pages/Index.ets:12:4)' }], timeline: [] },
    negative: { family: 'js' as const, errorName: 'UnmatchedError', message: sample, frames: [{ raw: 'at example' }], timeline: [] }
  })),
  {
    id: 'JS-BUSINESS-EXCEPTION', mechanism: 'uncaught-business-exception', family: 'js', classification: 'mechanism',
    name: '未捕获的业务异常', version: 'HarmonyOS; Error / BusinessError faultlog',
    acceptedErrorNames: ['Error', 'BusinessError'],
    trigger: { errorName: 'BusinessError' },
    required: ['errorName', 'message', 'code', 'frames'], exclusions: ['没有错误码', '消息与错误码冲突', '没有异常调用栈'],
    cause: '业务异常沿调用栈逸出；具体操作失败原因待结合调用接口、入参和运行状态核对',
    fix: '在实际抛出或异步拒绝边界处理异常，并依据相应 Kit 的错误码说明恢复；不以空 catch 吞掉失败',
    verify: '补充调用源码及原始错误码，复现同一失败条件，验证错误反馈与恢复路径',
    source: { ...JS_CASE_SOURCE, section: '未捕获异常 / BusinessError' },
    // 真实 faultlog 把错误码写在独立的 Error code 字段；带内嵌前缀的日志另需与错误码一致。
    positive: { family: 'js', errorName: 'Error', message: 'No such file or directory', code: '13900002',
      frames: [{ raw: 'at operation' }], timeline: [] },
    negative: { family: 'js', errorName: 'Error', message: 'BusinessError 2501000: Operation failed.', code: '201',
      frames: [{ raw: 'at operation' }], timeline: [] }
  },
  {
    id: 'NATIVE-NULL-ADDRESS', mechanism: 'signal/near-null-address', family: 'native', classification: 'signal',
    name: '疑似空基址偏移访问', version: 'HarmonyOS Native faultlog; low address plus detector hint',
    trigger: { signal: 'SIGSEGV', signalCode: 'SEGV_MAPERR', nativeHint: 'probably caused by NULL pointer dereference' },
    required: ['signal', 'signalCode', 'faultAddress', 'nativeHint', 'frames'],
    exclusions: ['缺少低地址或日志提示', '未核对寄存器和指令，不确认业务空指针来源'],
    cause: '低地址和日志提示支持疑似空基址偏移访问；具体指针、所有权和未判空路径待核对',
    fix: '核对故障指令基址寄存器、对象生命周期及调用源码，再修复失效路径',
    verify: '使用匹配 BuildId 的符号、寄存器与反汇编确认，复跑对象缺失及生命周期边界',
    source: { ...NATIVE_SOURCE, section: 'SIGSEGV / SEGV_MAPERR · NULL address evidence' },
    positive: { family: 'native', signal: 'SIGSEGV', signalCode: 'SEGV_MAPERR', faultAddress: '0x4',
      nativeHint: 'probably caused by NULL pointer dereference', frames: [{ raw: '#00 pc 1 libsample.so' }], timeline: [] },
    negative: { family: 'native', signal: 'SIGSEGV', signalCode: 'SEGV_MAPERR', faultAddress: '0x12345678',
      nativeHint: 'probably caused by NULL pointer dereference', frames: [{ raw: '#00 pc 1 libsample.so' }], timeline: [] }
  },
  ...([
    ['NATIVE-HEAP-UAF', 'Use After Free', '堆内存释放后访问', '还原申请/释放/再访问链，修复对象所有权及异步回调取消与跨线程同步'],
    ['NATIVE-DOUBLE-FREE', 'Double Free', '堆内存重复释放', '检查同一指针的释放责任，保持唯一所有者并排除重复销毁路径'],
    ['NATIVE-HEAP-OVERFLOW', 'Buffer Overflow', '堆缓冲区右越界', '核对长度计算、数组上界和拷贝字节数，不修改检测器掩盖越界'],
    ['NATIVE-HEAP-UNDERFLOW', 'Buffer Underflow', '堆缓冲区左越界', '核对负下标、指针回退和起始偏移，修复越过缓冲区左边界的计算'],
    ['NATIVE-INVALID-FREE', 'Invalid Free', '非法堆地址释放', '只释放对应分配器返回的起始地址，核对偏移指针和分配/释放配对']
  ] as [string, string, string, string][]).map(([id, label, name, fix]) => ({
    id, mechanism: id, family: 'native' as const, classification: 'mechanism' as const, name,
    version: 'HarmonyOS/OpenHarmony GWP-ASan; 需要完整检测器报告',
    trigger: { detector: 'GWP-ASan', detectorMessage: `^${label} at 0x[\\da-f]+\\b` },
    required: ['detector', 'detectorMessage', 'frames'],
    exclusions: ['缺少检测器头', '问题概述不匹配', '缺少违规访问栈', '不以申请/释放栈替代违规访问栈'],
    cause: name, fix,
    verify: '保留违规访问/申请/释放栈和对应符号，修复后复跑触发路径；采样未命中不能证明已消除，增加ASan/HWASan边界复测',
    source: { ...GWP_SOURCE, section: `1 / 5 / 7 · ${label}` },
    positive: { family: 'native' as const, detector: 'GWP-ASan', detectorMessage: `${label} at 0x1234 by thread 7 here:`,
      frames: [{ raw: '#0 0x5678 (/data/libsample.so+0x20)' }], timeline: [] },
    negative: { family: 'native' as const, detector: 'unknown', detectorMessage: `${label} at 0x1234`,
      frames: [{ raw: '#0 0x5678' }], timeline: [] }
  })),
  ...([
    ['NATIVE-FDSAN-RAW-CLOSE-OWNED', '原始关闭操作触及已有属主的 FD',
      '^attempted to close file descriptor \\d+, expected to be unowned, actually owned by \\S.*$',
      'attempted to close file descriptor 3, expected to be unowned, actually owned by FILE*',
      '使用属主对应的关闭接口，核对资源移交后唯一的关闭方'],
    ['NATIVE-FDSAN-CLOSE-UNOWNED', '带属主关闭操作触及无属主的 FD',
      '^attempted to close file descriptor \\d+, expected to be owned by .+, actually unowned$',
      'attempted to close file descriptor 3, expected to be owned by FILE*, actually unowned',
      '核对先前关闭或清除标签的时序，区别重复关闭和正常移交'],
    ['NATIVE-FDSAN-EXCHANGE-OWNED', '向已有属主的 FD 重新登记属主',
      '^failed to exchange ownership of file descriptor: fd \\d+, was owned by .+, was expected to be unowned$',
      'failed to exchange ownership of file descriptor: fd 3, was owned by FILE*, was expected to be unowned',
      '核对登记属主前的标签，移交时使用实际旧标签并复验']
  ] as [string, string, string, string, string][]).map(([id, name, fatalMessage, sample, fix]) => ({
    id, mechanism: id, family: 'native' as const, classification: 'mechanism' as const, name,
    version: 'HarmonyOS/OpenHarmony FDSan; 需要系统检测器记录与故障线程',
    trigger: { detector: 'FDSan', fatalMessage }, required: ['detector', 'fatalMessage', 'frames'],
    exclusions: ['无 FDSan 系统标记', '关系与诊断文本不匹配', '缺少故障线程证据'],
    cause: name, fix, verify: '同构建复跑句柄使用路径，核对申请、属主移交与关闭记录',
    source: { ...FDSAN_SOURCE, section: '问题分析思路 / LastFatalMessage' },
    positive: { family: 'native' as const, detector: 'FDSan', fatalMessage: sample,
      frames: [{ raw: '#00 pc 0001 libc.so' }], timeline: [] },
    negative: { family: 'native' as const, fatalMessage: sample,
      frames: [{ raw: '#00 pc 0001 libc.so' }], timeline: [] }
  })),
  ...([
    ['NATIVE-VM-THREAD', 'ArkTS VM 跨线程访问',
      '\\[CheckThread\\] Fatal: ecma_vm cannot run in multi-thread! thread:\\d+ currentThread:\\d+',
      'EcmaVM::CheckThread', '[default] [CheckThread] Fatal: ecma_vm cannot run in multi-thread! thread:3189 currentThread:4252',
      '七、多线程问题', '将N-API env及JS对象操作调度回所属线程，跨线程只传允许的数据；依据调用链确定责任模块'],
    ['NATIVE-HSP-PATH', 'HSP 应用内路径解析失败',
      '\\[LoadJSPandaFile\\] load hsp failed, hsp name:[^,]+, errorMsg:Get in-app HspPath failed',
      'libark_jsruntime', '[default] [LoadJSPandaFile] load hsp failed, hsp name:pcmode, errorMsg:Get in-app HspPath failed, please check the module is correct',
      '八、HSP 加载失败', '确认设备是否需要加载该HSP，再核对依赖配置、产物安装与模块路径，不将运行时终止栈直接判为业务责任']
  ] as [string, string, string, string, string, string, string][]).map(([id, name, fatalMessage, frame, sample, section, fix]) => ({
    id, mechanism: id, family: 'native' as const, classification: 'mechanism' as const, name,
    version: 'HarmonyOS/OpenHarmony Ark Runtime; 需核对完整fatal文本与调用帧',
    trigger: { signal: 'SIGABRT', fatalMessage, frame }, required: ['signal', 'fatalMessage', 'frames'],
    exclusions: ['仅模块名无精确fatal', '缺少匹配调用帧', '线程标识相同', '非声明支持的fatal子类'],
    cause: name, fix, verify: '用匹配版本符号复核触发调用链，复跑相同设备和路径；线程问题增加N-API线程检测',
    source: { ...RUNTIME_SOURCE, section },
    positive: { family: 'native' as const, signal: 'SIGABRT', fatalMessage: sample,
      frames: [{ raw: `#00 pc 0020 libark_jsruntime.so (${frame})` }], timeline: [] },
    negative: { family: 'native' as const, signal: 'SIGSEGV', fatalMessage: sample,
      frames: [{ raw: `#00 pc 0020 (${frame})` }], timeline: [] }
  })),
  ...nativeRows.map(([signal, signalCode, name, fix]) => ({
    id: `NATIVE-${signalCode}`, mechanism: `signal/${signal}/${signalCode}`, family: 'native' as const,
    classification: 'signal' as const, name,
    version: 'HarmonyOS/OpenHarmony POSIX signal taxonomy; 按现场 si_code 核对',
    trigger: { signal, signalCode }, required: ['signal', 'signalCode', 'frames'],
    exclusions: ['信号或 si_code 不一致', '缺少故障线程帧', '仅模块名不能确定原始责任'],
    cause: `${name}；这是操作系统故障分类，原始业务责任需要现场证据`, fix,
    verify: '用匹配 BuildId 的符号和现场指令复核；修复后复跑触发路径和边界场景，内存问题增加检测器复测',
    source: { ...NATIVE_SOURCE, section: `${signal}/${signalCode}` },
    positive: { family: 'native' as const, signal, signalCode, frames: [{ raw: '#00 pc 000000 libexample.so' }], timeline: [] },
    negative: { family: 'native' as const, signal, signalCode: 'SI_UNKNOWN', frames: [{ raw: '#00 pc 000000 libexample.so' }], timeline: [] }
  })),
  {
    id: 'NATIVE-SIGABRT', mechanism: 'signal/SIGABRT', family: 'native', classification: 'signal',
    name: '进程主动终止（SIGABRT）', version: 'HarmonyOS Native faultlog; SIGABRT',
    trigger: { signal: 'SIGABRT' }, required: ['signal', 'frames'],
    exclusions: ['没有 LastFatalMessage 不能确定 abort 原因', '仅模块名不能确定责任方', '需要结合调用栈和现场日志'],
    cause: '进程收到 SIGABRT 或被主动终止；可能是 assert、未捕获 C++ 异常、运行时 fatal 或检测器报告',
    fix: '保留 LastFatalMessage 和完整调用栈，核对 assert/abort、未捕获异常和运行时检测器；修复后复跑相同路径',
    verify: '用匹配 BuildId 的符号复核 abort 调用链，复跑相同输入并确认不再产生同类 faultlog',
    source: { ...NATIVE_SOURCE, section: 'SIGABRT / 进程主动终止' },
    positive: { family: 'native', signal: 'SIGABRT', frames: [{ raw: '#00 pc 0001 libc.so(abort+20)' }], timeline: [] },
    negative: { family: 'native', signal: 'SIGSEGV', frames: [{ raw: '#00 pc 0001 libc.so(abort+20)' }], timeline: [] }
  },
  {
    id: 'JS-NATIVE-MODULE-LOAD', mechanism: 'js/native-module-load-failure', family: 'js', classification: 'mechanism',
    name: 'Native 模块加载失败', version: 'HarmonyOS 7 / API 26 JS Crash NativeModuleErrorInfo',
    trigger: { nativeModuleError: 'true' },
    required: ['nativeModuleErrors', 'frames'],
    exclusions: ['模块加载失败不是崩溃调用栈', '不能把最早 20 条 SO 加载失败全部归因为根因', '同包名跨版本/架构核对未完成'],
    cause: '方舟运行时记录了 Native 模块（.so）加载失败；失败可能发生在启动或首次调用，需与 JS 异常调用链、设备 ABI 和打包内容分别核对',
    fix: '核对 NativeModuleErrorInfo 的模块名、错误码、ABI 与 HAP/HSP 打包内容；修复缺失/架构不匹配后再复跑同一入口',
    verify: '在同一构建与设备上复跑触发路径，确认 NativeModuleErrorInfo 不再出现，并保留原始模块加载错误作为证据',
    source: { name: 'https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/jscrash-guidelines',
      version: 'HarmonyOS 7 / API 26 capability snapshot', section: 'NativeModuleErrorInfo / 最早 20 条 so 加载失败',
      contentHash: 'd0ec0b9ded88d026d76e9d8f216a8e9f3e1c4fea53362810f2356c46980e9ce7' },
    positive: { family: 'js', errorName: 'TypeError', message: 'Cannot read property', frames: [{ raw: 'at entry (Index.ets:1:1)' }],
      nativeModuleErrors: [{ module: 'libdemo.so', code: '1', message: 'dlopen failed' }], timeline: [] },
    negative: { family: 'js', errorName: 'TypeError', message: 'Cannot read property',
      frames: [{ raw: 'at entry (Index.ets:1:1)' }], timeline: [] }
  },
  {
    id: 'FREEZE-THREAD-BLOCK', mechanism: 'freeze/main-thread-block', family: 'freeze', classification: 'fault-classification',
    name: '主线程阻塞或繁忙', version: 'HarmonyOS AppFreeze; 需要 3s/6s 栈与同时间采样',
    trigger: { message: '^(?:THREAD_BLOCK_6S|APP_INPUT_BLOCK|INPUT_BLOCK)$' },
    required: ['message', 'frames'],
    exclusions: ['只有单次栈不能区分阻塞与繁忙', '缺少目标线程 TID 或故障时间', '整机低内存/高负载/热限频未排除'],
    cause: '主线程在故障窗口内未完成事件处理；需要比较 3s/6s 栈、采样占比、等锁/IO/Binder/FFRT/libuv 等待点和整机资源',
    fix: '先排除整机资源异常，再按目标线程栈定位同步等待或耗时函数；修复后复跑相同场景并采集 Trace',
    verify: '同一场景复跑，确认不再产生 AppFreeze；保留 3s/6s 栈、采样栈和 Trace 作为复验证据',
    source: { ...FREEZE_SOURCE, section: '主线程阻塞 / 主线程繁忙' },
    positive: { family: 'freeze', message: 'THREAD_BLOCK_6S', frames: [{ raw: '#00 pc 0001 libace_compatible.z.so' }], timeline: [] },
    negative: { family: 'freeze', message: 'APP_LAUNCH', frames: [{ raw: '#00 pc 0001 libace_compatible.z.so' }], timeline: [] }
  },
  {
    id: 'FREEZE-BUSINESS-THREAD', mechanism: 'freeze/business-thread-block', family: 'freeze', classification: 'fault-classification',
    name: '业务线程超时', version: 'HarmonyOS AppFreeze; 业务线程事件',
    trigger: { message: '^BUSS?INESS_THREAD_BLOCK_6S$' },
    required: ['message', 'frames'],
    exclusions: ['不能用主线程栈替代上报业务线程 TID', '缺少业务线程 3s/6s 栈'],
    cause: '业务线程在事件窗口内未完成；必须使用事件上报 TID 对应的线程栈，主线程栈只作跨线程依赖参考',
    fix: '按上报 TID 定位业务线程的同步等待、锁、IO 或长任务；修复后复跑同一业务路径',
    verify: '同一业务路径复跑，确认不再产生业务线程 AppFreeze，并保留目标 TID 的 3s/6s 栈',
    source: { ...FREEZE_SOURCE, section: '业务线程阻塞' },
    positive: { family: 'freeze', message: 'BUSSINESS_THREAD_BLOCK_6S', frames: [{ raw: '#00 pc 0001 libsample.so' }], timeline: [] },
    negative: { family: 'freeze', message: 'THREAD_BLOCK_6S', frames: [{ raw: '#00 pc 0001 libsample.so' }], timeline: [] }
  },
  {
    id: 'FREEZE-LIFECYCLE-TIMEOUT', mechanism: 'freeze/lifecycle-timeout', family: 'freeze', classification: 'mechanism',
    name: '生命周期回调超时（LIFECYCLE_TIMEOUT）', version: 'HarmonyOS 7 / API 26 AppFreeze 生命周期事件',
    trigger: { message: '^LIFECYCLE_TIMEOUT$' },
    required: ['message', 'frames'],
    exclusions: ['缺少生命周期阶段或 Ability 身份', '单次主线程栈不能区分阻塞、耗时回调或同步等待', '整机负载/内存/热状态未排除'],
    cause: '应用在生命周期回调窗口内未按时完成；需结合具体阶段、Ability 与目标线程栈定位同步等待或长任务',
    fix: '把耗时 IO、同步等待和重初始化移出生命周期回调；对首帧前工作做异步拆分，并保留阶段与栈证据',
    verify: '同一入口复跑并采集生命周期 Trace，确认不再产生 LIFECYCLE_TIMEOUT；保留修复前后的生命周期阶段证据',
    source: { name: 'https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/appfreeze-guidelines',
      version: 'HarmonyOS 7 / API 26 capability snapshot', section: 'LIFECYCLE_TIMEOUT / 生命周期回调超时',
      contentHash: '82a873796d4e5e8902c328bd334493ab7464b0b3f2322702504b34d68e9f5c9f' },
    positive: { family: 'freeze', message: 'LIFECYCLE_TIMEOUT', frames: [{ raw: '#00 pc 0001 libace_compatible.z.so' }], timeline: [] },
    negative: { family: 'freeze', message: 'THREAD_BLOCK_6S', frames: [{ raw: '#00 pc 0001 libace_compatible.z.so' }], timeline: [] }
  }
];
PATTERNS.push(...arkPatterns, ...sanitizerPatterns);

function specificity(pattern: FaultPattern): number {
  const { detector, detectorMessage, fatalMessage, nativeHint, frame } = pattern.trigger;
  return (detector && (detectorMessage || fatalMessage) ? 8 : 0) +
    (fatalMessage && frame ? 4 : 0) + (nativeHint ? 2 : 0) + Object.keys(pattern.trigger).length;
}

function businessErrorEvidence(facts: CrashFacts): boolean {
  if (!['Error', 'BusinessError'].includes(facts.errorName ?? '') || !facts.message ||
    !/^\d{1,10}$/.test(facts.code ?? '')) return false;
  const embedded = /^BusinessError\s+(\d+)\s*:/.exec(facts.message);
  return embedded ? embedded[1] === facts.code : true;
}

export function matchPatterns(facts: CrashFacts): { pattern: FaultPattern; confidence: number;
  evidenceCompleteness: { matched: number; required: number }; evidenceIds: string[] }[] {
  const sanitizer = facts.sanitizer;
  const detected = sanitizer?.patternId ? PATTERNS.find(pattern => pattern.id === sanitizer.patternId) : undefined;
  const exact = detected && sanitizer && sanitizer.frames.access.length > 0 ? [{
    pattern: ASAN_REUSED_IDS.has(detected.id) ? { ...detected,
      source: { ...SANITIZER_SOURCES.ASan, section: sanitizer.kind },
      version: SANITIZER_SOURCES.ASan.version,
      trigger: { detector: 'ASan', detectorMessage: sanitizer.kind },
      required: ['检测器头', '匹配摘要', '违规操作栈'] } : detected, confidence: 0.8,
    evidenceCompleteness: { matched: 3, required: 3 },
    evidenceIds: ['fact:sanitizer:header', 'fact:sanitizer:summary', 'fact:sanitizer:access:0']
  }] : [];
  const matches = PATTERNS.filter(pattern => !sanitizerPatterns.includes(pattern) && pattern.family === facts.family && facts.frames.length > 0 &&
    Object.entries(pattern.trigger).every(([key, value]) => {
      if (key === 'frame') return facts.frames.some(frame => new RegExp(value, 'i').test(frame.raw));
      if (key === 'nativeModuleError') return String(!!facts.nativeModuleErrors?.length) === value;
      const actual = facts[key as keyof CrashFacts];
      if (key === 'errorName' && pattern.acceptedErrorNames && typeof actual === 'string')
        return pattern.acceptedErrorNames.includes(actual);
      return typeof actual === 'string' && (['message', 'fatalMessage', 'detectorMessage'].includes(key) ?
        new RegExp(value, 'i').test(actual) : actual === value);
    }) && pattern.required.every(key => key === 'frames' || !!facts[key as keyof CrashFacts]) &&
    (pattern.id !== 'JS-BUSINESS-EXCEPTION' || businessErrorEvidence(facts)) &&
    (pattern.id !== 'NATIVE-NULL-ADDRESS' || /^0x[\da-f]+$/i.test(facts.faultAddress ?? '') && Number(facts.faultAddress) < 4096) &&
    (pattern.id !== 'NATIVE-VM-THREAD' || (() => {
      const threads = /thread:(\d+) currentThread:(\d+)/.exec(facts.fatalMessage ?? '');
      return !!threads && threads[1] !== threads[2];
    })()))
    .map(pattern => {
      const matched = pattern.required.filter(key => key === 'frames' ? facts.frames.length > 0 : !!facts[key as keyof CrashFacts]).length;
      return { pattern, confidence: pattern.family === 'js' ? 0.85 : 0.75,
        evidenceCompleteness: { matched, required: pattern.required.length },
        evidenceIds: [...pattern.required.filter(key => key !== 'frames').map(key => `fact:${key}`),
          `fact:frame:${pattern.trigger.frame ? facts.frames.findIndex(frame => new RegExp(pattern.trigger.frame!, 'i').test(frame.raw)) : 0}`] };
    }).sort((a, b) => specificity(b.pattern) - specificity(a.pattern));
  const arkAlias = facts.family === 'js' && facts.errorName === 'TypeError' && facts.frames.length
    ? PATTERNS.find(pattern => pattern.arkSignature?.message === facts.message && pattern.arkSignature) : undefined;
  const alias = arkAlias?.arkSignature ? [{ pattern: { ...arkAlias, source: arkAlias.arkSignature.source,
    version: arkScope, trigger: { errorName: 'TypeError', message: arkAlias.arkSignature.message } },
    confidence: 0.85, evidenceCompleteness: { matched: 3, required: 3 },
    evidenceIds: ['fact:errorName', 'fact:message', 'fact:frame:0'] }] : [];
  return [...exact, ...alias, ...matches.filter(item => item.pattern.id !== detected?.id && item.pattern.id !== arkAlias?.id)];
}
