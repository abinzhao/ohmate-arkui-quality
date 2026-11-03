import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { commandEnvironment, waitForGroupExit } from './runner.js';

export interface StdioCommand {
  executable: string; args: string[]; cwd: string; env?: NodeJS.ProcessEnv;
  onLine: (line: string) => void; onClose: (error?: Error) => void;
}
/** Bounded bidirectional transport. Protocol clients cannot supply a shell or inherit model credentials. */
export class StdioProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly done: Promise<void>;
  private stopTimer?: NodeJS.Timeout;
  private stopping = false;
  private failure?: Error;
  private buffered = Buffer.alloc(0);
  private received = 0;
  private stderrBytes = 0;
  private readonly parentExit = () => this.kill('SIGKILL');
  readonly pid: number;
  constructor(private readonly command: StdioCommand) {
    if (process.platform === 'win32') throw Error('PROCESS_PLATFORM_UNVERIFIED');
    this.child = spawn(command.executable, command.args, { cwd: command.cwd, shell: false, detached: true,
      env: { ...commandEnvironment(), ...command.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
      stdio: ['pipe', 'pipe', 'pipe'] });
    this.pid = this.child.pid ?? 0;
    process.once('exit', this.parentExit);
    this.done = new Promise<void>((resolve, reject) => {
      this.child.on('error', error => this.fail(error));
      this.child.stdin.on('error', () => this.fail(Error('MCP_DISCONNECTED')));
      this.child.stdout.on('data', (chunk: Buffer) => {
        if (this.stopping) return;
        this.received += chunk.length;
        if (this.received > 16 * 1024 * 1024) { this.fail(Error('MCP_SESSION_LIMIT')); return; }
        this.buffered = Buffer.concat([this.buffered, chunk]);
        let newline;
        while ((newline = this.buffered.indexOf(10)) >= 0) {
          const line = this.buffered.subarray(0, newline);
          this.buffered = this.buffered.subarray(newline + 1);
          if (line.length > 1024 * 1024) { this.fail(Error('MCP_MESSAGE_LIMIT')); return; }
          try {
            if (line.length) command.onLine(new TextDecoder('utf-8', { fatal: true }).decode(line));
          } catch (error) { this.fail(error as Error); return; }
          if (this.stopping) return;
        }
        if (this.buffered.length > 1024 * 1024) this.fail(Error('MCP_MESSAGE_LIMIT'));
      });
      // stderr is drained but never copied into prompts or persistent logs.
      this.child.stderr.on('data', (chunk: Buffer) => {
        this.stderrBytes += chunk.length;
        if (this.stderrBytes > 256 * 1024) this.fail(Error('MCP_STDERR_LIMIT'));
      });
      this.child.once('exit', () => this.kill('SIGKILL'));
      this.child.once('close', () => {
        this.stopping = true;
        clearTimeout(this.stopTimer); process.removeListener('exit', this.parentExit);
        void waitForGroupExit(this.child.pid).then(() => {
          command.onClose(this.failure); resolve();
        }, error => {
          command.onClose(error); reject(error);
        });
      });
    });
    void this.done.catch(() => {});
  }
  private kill(signal: NodeJS.Signals): void {
    if (!this.child.pid) return;
    try { process.kill(-this.child.pid, signal); }
    catch (error) { if (!['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) this.failure ??= error as Error; }
  }
  private fail(error: Error): void {
    this.failure ??= error;
    void this.close().catch(() => {});
  }
  send(value: unknown): void {
    if (this.stopping || this.child.exitCode !== null) throw Error('MCP_DISCONNECTED');
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > 1024 * 1024 || this.child.stdin.writableLength > 1024 * 1024) throw Error('MCP_MESSAGE_LIMIT');
    this.child.stdin.write(text + '\n');
  }
  close(): Promise<void> {
    if (!this.stopping) {
      this.stopping = true;
      this.child.stdin.end(); this.kill('SIGTERM');
      this.stopTimer = setTimeout(() => this.kill('SIGKILL'), 750);
    }
    return this.done;
  }
}
