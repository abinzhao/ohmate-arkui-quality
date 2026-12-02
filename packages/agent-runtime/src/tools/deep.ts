import { CORE_VERSION } from '@quallens/contracts';
import { deepOperations } from '@quallens/core';
import type { AnalysisExecutor } from '../session/analysis.js';
import type { RegisteredTool } from './toolchain.js';

export function prepareDeepTool(id: string, root: string, analyze: AnalysisExecutor): RegisteredTool {
  const operation = id.slice('deep.'.length);
  if (!deepOperations.some(name => name === operation)) throw Error('DEEP_OPERATION');
  const text = { type: 'string', minLength: 1, maxLength: 4096 };
  const properties: Record<string, unknown> = { input: text }, required = ['input'];
  if (['fd', 'heap', 'trace', 'native-mem', 'memory-compare'].includes(operation)) {
    properties.baseline = text; properties.identity = text;
  }
  if (operation === 'sourcemap') {
    properties.map = text; required.push('map'); properties.identity = text; properties.nameCache = text;
  }
  if (operation === 'heap') properties.nodeIds = { type: 'array', maxItems: 16,
    items: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } };
  if (operation === 'trace') {
    properties.pid = { type: 'integer', minimum: 1, maximum: 2147483647 };
    properties.frameBudgetMs = { type: 'number', minimum: 1, maximum: 1000 };
  }
  return { descriptor: { id, version: CORE_VERSION, description: ({
    sourcemap: '用本地符号映射还原崩溃位置；核对故障构建与符号清单',
    freeze: '解析卡死目标线程的采样、同步等待链与同次转储中的等待环',
    fd: '分析句柄存量、申请热点及同进程快照增长',
    heap: '分析堆对象占用、差异与从根出发的最短强引用链',
    trace: '分析本地 hitrace 文本中的应用帧耗时、阶段与热点',
    'native-mem': '分析 smaps/sample 的 PSS、DMA、GPU、SO 与映射分布',
    'memory-compare': '对比两份 smaps 的内存总量与同名映射增长'
  } as Record<string, string>)[operation], effect: 'read', requiredCapabilities: [],
  timeoutMs: 180000, outputLimit: 1024 * 1024, resourceLocks: [],
  inputSchema: { type: 'object', additionalProperties: false, required, properties }, outputSchema: {} },
  handler: async (args, signal) => {
    const run = await analyze('deep', { ...args, projectRoot: root, operation }, signal);
    return { data: run, status: run.status === 'completed' ? 'completed' : run.status === 'cancelled' ? 'cancelled' : 'incomplete',
      missing: [...run.missing, ...run.errors], evidence: run.evidence };
  } };
}
