import { hidebug } from '@kit.PerformanceAnalysisKit';
import { fileIo } from '@kit.CoreFileKit';

interface ProfileEvidence {
  status: string;
  fileBytes: number;
  durationMs: number;
  api: string;
}

// Isolated API validation; not shipped and not a substitute for DevEco Profiler import.
export async function captureCpuProfile(filesDir: string): Promise<void> {
  const name: string = 'ohmate-cpu-probe-' + Date.now();
  const started: number = Date.now();
  hidebug.startJsCpuProfiling(name);
  try {
    await new Promise<void>((resolve: () => void) => { setTimeout(resolve, 12000); });
  } finally {
    hidebug.stopJsCpuProfiling();
  }
  const path: string = filesDir + '/' + name + '.json';
  const info: fileIo.Stat = await fileIo.lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size === 0) { throw new Error('PROFILE_OUTPUT'); }
  const evidence: ProfileEvidence = { status: 'captured', fileBytes: info.size,
    durationMs: Date.now() - started, api: 'hidebug.startJsCpuProfiling/stopJsCpuProfiling' };
  const file: fileIo.File = await fileIo.open(filesDir + '/ohmate-profile-evidence.json',
    fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
  try { await fileIo.write(file.fd, JSON.stringify(evidence)); }
  finally { await fileIo.close(file); }
}
