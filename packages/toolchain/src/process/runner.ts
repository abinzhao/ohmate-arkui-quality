import { spawn } from 'node:child_process';
import path from 'node:path';
import { envValue, type HostPlatform } from '../platform.js';

export interface ProcessCommand {
  executable: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv;
  timeoutMs: number; outputLimit: number; onOutput?: (text: string, stream: 'stdout' | 'stderr') => void;
  retainHeadAndTail?: boolean; onChunk?: (chunk: Buffer, stream: 'stdout' | 'stderr') => void;
}
interface StreamCapture { bytes: number; headBytes: number; tailBytes: number }
export interface ProcessResult {
  status: 'completed' | 'failed' | 'cancelled' | 'timedOut';
  exitCode: number | null; stdout: string; stderr: string; truncated: boolean; durationMs: number;
  capture?: Record<'stdout' | 'stderr', StreamCapture>;
}
/** 构建专用：每个流有独立配额，尾部环形写入，不淘汰另一流的首部。 */
class HeadTail {
  private readonly head: Buffer;
  private readonly tail: Buffer;
  private size = 0;
  constructor(limit: number) {
    this.head = Buffer.alloc(Math.ceil(limit / 2));
    this.tail = Buffer.alloc(Math.floor(limit / 2));
  }
  add(bytes: Buffer) {
    const headSize = Math.max(0, this.head.length - this.size);
    const written = bytes.copy(this.head, Math.min(this.size, this.head.length), 0, Math.min(headSize, bytes.length));
    const overflow = Math.max(0, this.size - this.head.length);
    this.size += bytes.length;
    if (!this.tail.length || written === bytes.length) return;
    const start = Math.max(written, bytes.length - this.tail.length);
    const offset = (overflow + start - written) % this.tail.length;
    const length = bytes.copy(this.tail, offset, start);
    if (start + length < bytes.length) bytes.copy(this.tail, 0, start + length);
  }
  info(): StreamCapture {
    return { bytes: this.size, headBytes: Math.min(this.size, this.head.length),
      tailBytes: Math.min(this.tail.length, Math.max(0, this.size - this.head.length)) };
  }
  output() {
    const { bytes, headBytes, tailBytes } = this.info();
    const head = this.head.subarray(0, headBytes);
    if (!tailBytes) return head.toString('utf8');
    const offset = (bytes - headBytes - tailBytes) % this.tail.length;
    const tail = [this.tail.subarray(offset, Math.min(offset + tailBytes, this.tail.length)),
      this.tail.subarray(0, Math.max(0, offset + tailBytes - this.tail.length))];
    if (bytes === headBytes + tailBytes) return Buffer.concat([head, ...tail]).toString('utf8');
    // 截断边界不用替代字符拼接两段。真正的诊断在流式观察器中独立解码。
    return head.toString('utf8').replace(/\uFFFD$/, '') + Buffer.concat(tail).toString('utf8').replace(/^\uFFFD+/, '');
  }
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
      const capture = command.retainHeadAndTail ? {
        stdout: new HeadTail(Math.ceil(command.outputLimit / 2)), stderr: new HeadTail(Math.floor(command.outputLimit / 2))
      } : undefined;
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
        if (command.onChunk) {
          try { command.onChunk(chunk, stream); }
          catch (error) { failure = error as Error; stop('cancelled'); }
        }
        capture?.[stream].add(chunk);
        const kept = chunk.subarray(0, Math.max(0, command.outputLimit - bytes));
        if (!capture && kept.length) parts[stream].push(kept);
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
          else {
            const info = capture && { stdout: capture.stdout.info(), stderr: capture.stderr.info() };
            resolve({ status: reason ?? (code === 0 ? 'completed' : 'failed'), exitCode: code,
              stdout: capture?.stdout.output() ?? Buffer.concat(parts.stdout).toString('utf8'),
              stderr: capture?.stderr.output() ?? Buffer.concat(parts.stderr).toString('utf8'),
              truncated: info ? Object.values(info).some(s => s.bytes > s.headBytes + s.tailBytes) : truncated,
              durationMs: performance.now() - started, ...(info ? { capture: info } : {}) });
          }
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
