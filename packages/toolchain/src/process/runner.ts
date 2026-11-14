import { spawn } from 'node:child_process';
import path from 'node:path';
import { envValue, type HostPlatform } from '../platform.js';

export interface ProcessCommand {
  executable: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv;
  timeoutMs: number; outputLimit: number; onOutput?: (text: string, stream: 'stdout' | 'stderr') => void;
}
export interface ProcessResult {
  status: 'completed' | 'failed' | 'cancelled' | 'timedOut';
  exitCode: number | null; stdout: string; stderr: string; truncated: boolean; durationMs: number;
}
/** Child tools receive only the environment needed for the toolchain, never model credentials or Node hooks. */
export function commandEnvironment(source: NodeJS.ProcessEnv = process.env,
                                   platform: HostPlatform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // ELECTRON_RUN_AS_NODE keeps a probe of process.execPath (the DSH host binary) running as Node
  // instead of launching the GUI; it carries no credential or code-injection surface.
  if (envValue(source, 'ELECTRON_RUN_AS_NODE', platform) !== undefined)
    env.ELECTRON_RUN_AS_NODE = envValue(source, 'ELECTRON_RUN_AS_NODE', platform);
  for (const key of ['PATH', 'HOME', 'USERPROFILE', 'USER', 'LOGNAME', 'SHELL', 'ZDOTDIR', 'XDG_CONFIG_HOME',
    'NVM_DIR', 'FNM_DIR', 'VOLTA_HOME', 'ASDF_DIR', 'PNPM_HOME', 'HOMEBREW_PREFIX',
    'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'SystemRoot',
    'SystemDrive', 'WINDIR', 'PATHEXT', 'ComSpec', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
    'PROGRAMDATA', 'NUMBER_OF_PROCESSORS', 'OS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'])
    if (envValue(source, key, platform) !== undefined) env[key] = envValue(source, key, platform);
  env.DEVECO_CLI_DISABLE_TELEMETRY = '1';
  env.DEVECO_CLI_DISABLE_UPDATE = 'all';
  return env;
}
/** Windows has no POSIX process group; taskkill /T owns the tree, then PID existence is polled. */
async function waitForWindowsExit(pid: number): Promise<void> {
  const deadline = performance.now() + 2000;
  while (true) {
    try { process.kill(pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
    if (performance.now() >= deadline) throw Error('PROCESS_CLEANUP: Windows process tree still exists');
    await new Promise(resolve => setTimeout(resolve, 40));
  }
}
function killWindowsTree(pid: number | undefined): void {
  if (!pid) return;
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  const killer = spawn(taskkill, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  killer.once('error', () => { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } });
}
export async function waitForGroupExit(pid: number | undefined, platform: HostPlatform = process.platform): Promise<void> {
  if (!pid) return;
  if (platform === 'win32') return waitForWindowsExit(pid);
  const deadline = performance.now() + 2000;
  while (true) {
    try { process.kill(-pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
      // Darwin may report EPERM while an orphaned group is being reaped. It is not proof of exit.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
    if (performance.now() >= deadline) throw Error('PROCESS_CLEANUP: owned process group still exists');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
/** No shell/PTY. Every POSIX process owns a group; finish/cancel closes descendants before returning. */
export class ProcessRunner {
  private readonly pending = new Set<Promise<ProcessResult>>();
  private readonly owner = new AbortController();
  constructor(private readonly platform: HostPlatform = process.platform) {}
  get activeCount(): number { return this.pending.size; }
  async run(command: ProcessCommand, outer: AbortSignal): Promise<ProcessResult> {
    if (this.owner.signal.aborted) throw Error('PROCESS_CLOSED');
    if (this.pending.size >= 4) throw Error('PROCESS_LIMIT');
    if (!Number.isInteger(command.timeoutMs) || command.timeoutMs < 1 || command.timeoutMs > 1800000 ||
      !Number.isInteger(command.outputLimit) || command.outputLimit < 1 || command.outputLimit > 4 * 1024 * 1024)
      throw Error('PROCESS_BOUNDS');
    const signal = AbortSignal.any([outer, this.owner.signal]);
    signal.throwIfAborted();
    const started = performance.now();
    const pending = new Promise<ProcessResult>((resolve, reject) => {
      const child = spawn(command.executable, command.args, { cwd: command.cwd,
        env: { ...commandEnvironment(process.env, this.platform), ...command.env,
          DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
        shell: false, detached: this.platform !== 'win32', windowsHide: this.platform === 'win32',
        stdio: ['ignore', 'pipe', 'pipe'] });
      const parts: { stdout: Buffer[]; stderr: Buffer[] } = { stdout: [], stderr: [] };
      let bytes = 0, truncated = false, reason: 'cancelled' | 'timedOut' | undefined, failure: Error | undefined;
      let killTimer: NodeJS.Timeout | undefined;
      const kill = (kind: NodeJS.Signals) => {
        if (!child.pid) return;
        if (this.platform === 'win32') { killWindowsTree(child.pid); return; }
        try { process.kill(-child.pid, kind); }
        catch (error) {
          // A reaping group can reject the signal on Darwin. waitForGroupExit still requires ESRCH;
          // persistent EPERM becomes PROCESS_CLEANUP and retains the resource lock.
          if (!['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) failure ??= error as Error;
        }
      };
      const stop = (why: 'cancelled' | 'timedOut') => {
        if (reason) return;
        reason = why; kill('SIGTERM');
        killTimer = setTimeout(() => kill('SIGKILL'), 750);
      };
      const abort = () => stop('cancelled');
      signal.addEventListener('abort', abort, { once: true });
      const timeout = setTimeout(() => stop('timedOut'), command.timeoutMs);
      for (const stream of ['stdout', 'stderr'] as const) child[stream].on('data', (chunk: Buffer) => {
        const kept = chunk.subarray(0, Math.max(0, command.outputLimit - bytes));
        if (kept.length) parts[stream].push(kept);
        bytes += kept.length;
        if (kept.length < chunk.length) truncated = true;
        if (kept.length) {
          try { command.onOutput?.(kept.toString('utf8'), stream); }
          catch (error) { failure = error as Error; stop('cancelled'); }
        }
      });
      child.once('error', error => { failure = error; });
      child.once('exit', () => { if (this.platform === 'win32') killWindowsTree(child.pid); else kill('SIGKILL'); });
      child.once('close', code => {
        clearTimeout(timeout); clearTimeout(killTimer); signal.removeEventListener('abort', abort);
        void waitForGroupExit(child.pid, this.platform).then(() => {
          if (failure) reject(failure);
          else resolve({ status: reason ?? (code === 0 ? 'completed' : 'failed'), exitCode: code,
            stdout: Buffer.concat(parts.stdout).toString('utf8'), stderr: Buffer.concat(parts.stderr).toString('utf8'),
            truncated, durationMs: performance.now() - started });
        }, reject);
      });
      if (signal.aborted) abort();
    });
    this.pending.add(pending);
    try { return await pending; } finally { this.pending.delete(pending); }
  }
  async close(): Promise<void> {
    this.owner.abort(Error('PROCESS_CLOSED'));
    await Promise.allSettled([...this.pending]);
  }
}
