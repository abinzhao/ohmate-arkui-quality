import { hidebug } from '@kit.PerformanceAnalysisKit';
import { fileIo, statfs } from '@kit.CoreFileKit';

interface HeapSizeEvidence {
  phase: string;
  fileBytes: number;
  durationMs: number;
  totalHeapBytes: number;
  usedHeapBytes: number;
  freeDiskBytes: number;
}

// Isolated measurement only. No business values are read and no heap file is retained.
export async function measureHeapSize(filesDir: string, phase: string): Promise<void> {
  const name: string = 'ohmate-size-probe-' + Date.now();
  const path: string = filesDir + '/' + name + '.heapsnapshot';
  const memory: hidebug.VMMemoryInfo = hidebug.getAppVMMemoryInfo();
  const free: number = await statfs.getFreeSize(filesDir);
  const started: number = Date.now();
  hidebug.dumpJsHeapData(name, true);
  try {
    const stat: fileIo.Stat = await fileIo.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error('PROBE_FILE_TYPE'); }
    const evidence: HeapSizeEvidence = {
      phase: phase, fileBytes: stat.size, durationMs: Date.now() - started,
      totalHeapBytes: Number(memory.totalHeap) * 1024, usedHeapBytes: Number(memory.heapUsed) * 1024,
      freeDiskBytes: free
    };
    const file: fileIo.File = await fileIo.open(filesDir + '/ohmate-size-' + phase + '.json',
      fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    try { await fileIo.write(file.fd, JSON.stringify(evidence)); }
    finally { await fileIo.close(file); }
  } finally { await fileIo.unlink(path); }
}
