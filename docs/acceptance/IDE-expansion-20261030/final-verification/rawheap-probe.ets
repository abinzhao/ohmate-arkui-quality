import { hidebug } from '@kit.PerformanceAnalysisKit';
import { fileIo } from '@kit.CoreFileKit';

// Isolated diagnostic only; not part of the product or the acceptance test count.
export async function rawHeapProbe(filesDir: string): Promise<void> {
  const started = Date.now();
  const path = await hidebug.dumpJsRawHeapData(true, true);
  const stat = await fileIo.lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error('PROBE_FILE_TYPE'); }
  const output = filesDir + '/ohmate-probe.rawheap';
  const metadata = filesDir + '/ohmate-probe.json';
  await fileIo.copyFile(path, output);
  await fileIo.unlink(path);
  const file = await fileIo.open(metadata, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
  try {
    await fileIo.write(file.fd, JSON.stringify({ bytes: stat.size, durationMs: Date.now() - started,
      source: path, output: output, format: 'rawheap' }));
  } finally { await fileIo.close(file); }
}
