import lazy { hidebug } from '@kit.PerformanceAnalysisKit';
import lazy { batteryInfo, deviceInfo } from '@kit.BasicServicesKit';

/**
 * 采样在短生命周期 TaskPool 任务内执行，避免主线程 IPC。
 * flags: 1=重指标 2=GC 4=图形内存 8=电池 16=总PSS；返回固定位置数组，失败项为 -1。
 */
@Concurrent
export async function sampleProcess(flags: number): Promise<number[]> {
  const result: number[] = new Array<number>(17).fill(-1);
  try { result[0] = hidebug.getCpuUsage() * 100; } catch (_) {}
  if ((flags & 16) !== 0) {
    // getPss 是跨进程调用；按 5 秒节拍采样，中间样本由适配器缓存。
    try { result[1] = Number(hidebug.getPss()) * 1024; } catch (_) {}
  }
  try {
    const memory = hidebug.getAppVMMemoryInfo();
    result[2] = Number(memory.heapUsed) * 1024;
    result[8] = Number(memory.totalHeap) * 1024;
  } catch (_) {}
  if ((flags & 1) !== 0) {
    try { result[3] = Number(hidebug.getVss()) * 1024; } catch (_) {}
    try {
      const native = await hidebug.getAppNativeMemInfoAsync();
      result[4] = Number(native.pss) * 1024;
      result[5] = Number(native.rss) * 1024;
      result[6] = Number(native.sharedDirty) * 1024;
      result[7] = Number(native.privateDirty) * 1024;
    } catch (_) {}
    try {
      result[9] = Number(hidebug.getNativeHeapSize());
      result[10] = Number(hidebug.getNativeHeapAllocatedSize());
    } catch (_) {}
    try { result[14] = Number(hidebug.getSystemMemInfo().freeMem) * 1024; } catch (_) {}
    try {
      const bytes = Number(hidebug.getAppMemoryLimit().rssLimit) * 1024;
      // 系统可能返回无可用限制的超大值；不能把精度丢失后的值用作内存预算。
      if (bytes > 0 && Number.isSafeInteger(bytes)) { result[15] = bytes; }
    } catch (_) {}
  }
  if ((flags & 4) !== 0) {
    try {
      if (deviceInfo.sdkApiVersion >= 14) { result[11] = hidebug.getGraphicsMemorySync() * 1024; }
    } catch (_) {}
  }
  if ((flags & 2) !== 0) {
    try {
      const stats = hidebug.getVMRuntimeStats();
      const keys = Object.keys(stats);
      const countKey = keys.find((key: string) => /gc.*(count|num)|(count|num).*gc/i.test(key));
      const timeKey = keys.find((key: string) => /gc.*time|time.*gc/i.test(key));
      if (countKey) { result[12] = stats[countKey]; }
      if (timeKey) { result[13] = stats[timeKey]; }
    } catch (_) {}
  }
  if ((flags & 8) !== 0) {
    try { result[16] = batteryInfo.batterySOC; } catch (_) {}
  }
  return result;
}
