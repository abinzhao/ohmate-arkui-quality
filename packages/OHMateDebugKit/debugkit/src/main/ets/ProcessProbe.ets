import lazy { hidebug } from '@kit.PerformanceAnalysisKit';

/** No UI imports: CPU IPC and proc memory reads execute on a short-lived TaskPool task. */
@Concurrent
export async function sampleProcess(): Promise<number[]> {
  const memory = await hidebug.getAppNativeMemInfoAsync();
  return [hidebug.getCpuUsage() * 100, Number(memory.pss) * 1024];
}
