import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpath } from 'node:fs/promises';
import { CORE_VERSION } from '@quallens/contracts';
import { commandEnvironment, waitForGroupExit } from '../process/runner.js';
import type { ToolchainResolver, ToolchainSnapshot } from '../discovery/resolver.js';

/** Symbol tools exposed by the stable DevEco CLI MCP server. */
export const MCP_SYMBOL_TOOLS = ['hover', 'definition', 'declaration', 'references', 'implementation',
  'workspaceSymbol', 'documentSymbol', 'callHierarchy', 'check', 'restart'] as const;
export type McpToolName = typeof MCP_SYMBOL_TOOLS[number];
export interface McpToolDescriptor { name: string; description: string }
export interface McpResponse {
  status: 'completed' | 'failed' | 'notReady' | 'timedOut' | 'cancelled' | 'unavailable';
  tool: string;
  /** Parsed JSON payload, or the raw text when the server did not return JSON. */
  value?: unknown;
  text?: string;
  error?: string;
  durationMs: number;
}
interface PendingRequest {
  resolve: (value: { result?: Record<string, unknown>; error?: { code?: number; message?: string } }) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}
const MAX_BUFFER = 4 * 1024 * 1024, MAX_STDERR = 8 * 1024, MAX_PENDING = 16;
const DEFAULT_CALL_TIMEOUT = 8000, DEFAULT_IDLE = 60000;

/** `serve mcp` is a long-lived stdio JSON-RPC process; it is never driven by ProcessRunner. */
export class DevecoMcpClient {
  private child?: ChildProcess;
  private buffer = '';
  private rootUri = '';
  private stderr = '';
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readyPromise?: Promise<void>;
  private idleTimer?: NodeJS.Timeout;
  private closed = false;
  readonly tools: McpToolDescriptor[] = [];
  serverInfo: Record<string, unknown> | null = null;

  constructor(private readonly resolver: ToolchainResolver, private readonly snapshot: ToolchainSnapshot,
    private readonly projectRoot: string, private readonly idleMs = DEFAULT_IDLE) {}

  get identity(): string { return `${this.snapshot.identity}:${this.projectRoot}`; }
  get alive(): boolean { return !this.closed; }

  async start(signal: AbortSignal): Promise<void> {
    if (this.closed) throw Error('MCP_CLOSED');
    if (!this.readyPromise) this.readyPromise = this.handshake(signal).catch(error => {
      this.readyPromise = undefined;
      void this.close();
      throw error;
    });
    return this.readyPromise;
  }

  private launch(): { executable: string; args: string[] } {
    const cli = this.snapshot.tools.cli;
    if (!cli) throw Error('MCP_CLI_UNAVAILABLE');
    if (/\.(?:m?js|cjs)$/i.test(cli.realPath)) {
      if (!this.snapshot.tools.node) throw Error('MCP_NODE_UNAVAILABLE');
      return { executable: this.snapshot.tools.node.realPath, args: [cli.realPath, 'serve', 'mcp'] };
    }
    // Windows .cmd/.bat launchers cannot be spawned without a shell; the resolver normally
    // unwraps npm shims to cli.js, so this only guards an unusual explicit path.
    if (/\.(?:cmd|bat)$/i.test(cli.realPath)) throw Error('MCP_LAUNCHER_UNSUPPORTED');
    return { executable: cli.realPath, args: ['serve', 'mcp'] };
  }

  private async handshake(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const { executable, args } = this.launch();
    const root = await realpath(this.projectRoot);
    this.rootUri = pathToFileURL(root).href;
    const child = spawn(executable, args, {
      cwd: this.projectRoot,
      env: { ...commandEnvironment(), ...this.resolver.environment(this.snapshot),
        PROJECT_PATH: root, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
      shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    this.child = child;
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => this.receive(chunk));
    child.stderr.on('data', chunk => {
      if (this.stderr.length < MAX_STDERR) this.stderr += chunk.toString('utf8').slice(0, MAX_STDERR);
    });
    child.once('error', () => this.fail('MCP_SPAWN'));
    child.once('close', () => this.fail('MCP_CLOSED'));
    const rootUri = this.rootUri;
    const initialized = await this.request('initialize', {
      protocolVersion: '2024-11-05', capabilities: { roots: { listChanged: false } },
      clientInfo: { name: 'quallens', version: CORE_VERSION }, rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(this.projectRoot) }]
    }, signal, 20000);
    if (initialized.error || !initialized.result) throw Error('MCP_INITIALIZE_FAILED');
    if (initialized.result.protocolVersion !== '2024-11-05') throw Error('MCP_PROTOCOL_VERSION');
    this.serverInfo = (initialized.result.serverInfo as Record<string, unknown> | undefined) ?? null;
    this.write({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await this.refreshTools(signal);
    this.touchIdle();
  }

  private async refreshTools(signal: AbortSignal): Promise<void> {
    const advertised = new Map<string, McpToolDescriptor>(), seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.request('tools/list', cursor ? { cursor } : {}, signal, 15000);
      if (page.error || !Array.isArray(page.result?.tools)) throw Error('MCP_TOOLS_UNAVAILABLE');
      for (const tool of page.result.tools) if (tool && typeof tool.name === 'string' && tool.name)
        advertised.set(tool.name, { name: tool.name, description: String(tool.description ?? '') });
      const next = page.result.nextCursor;
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string' || seen.has(next) || seen.size >= 32) throw Error('MCP_TOOLS_CURSOR');
      seen.add(next); cursor = next;
    } while (cursor);
    if (!advertised.size) throw Error('MCP_TOOLS_EMPTY');
    this.tools.splice(0, this.tools.length, ...advertised.values());
  }

  private receive(text: string): void {
    this.buffer += text;
    if (Buffer.byteLength(this.buffer) > MAX_BUFFER) { this.fail('MCP_OUTPUT_LIMIT'); return; }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let message: Record<string, unknown>;
      try { message = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      const id = typeof message.id === 'number' ? message.id : undefined;
      if (message.method === 'roots/list' && id !== undefined) {
        try {
          this.write({ jsonrpc: '2.0', id, result: { roots: [{ uri: this.rootUri,
            name: path.basename(this.projectRoot) }] } });
        } catch { /* the close path reports the terminal state */ }
        continue;
      }
      if (id === undefined) continue;
      const pending = this.pending.get(id);
      if (!pending) continue;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.resolve(message as { result?: Record<string, unknown>; error?: { message?: string } });
    }
  }

  private write(message: unknown): void {
    const stdin = this.child?.stdin;
    if (!stdin?.writable || this.closed) throw Error('MCP_CLOSED');
    stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(method: string, params: Record<string, unknown>, signal: AbortSignal, timeoutMs: number):
    Promise<{ result?: Record<string, unknown>; error?: { message?: string } }> {
    signal.throwIfAborted();
    if (this.pending.size >= MAX_PENDING) return Promise.reject(Error('MCP_BUSY'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        signal.removeEventListener('abort', abort);
        reject(Error('MCP_TIMEOUT'));
      }, timeoutMs);
      timer.unref?.();
      const abort = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(Error('MCP_CANCELLED'));
      };
      signal.addEventListener('abort', abort, { once: true });
      this.pending.set(id, {
        resolve: value => { signal.removeEventListener('abort', abort); resolve(value); },
        reject: error => { signal.removeEventListener('abort', abort); reject(error); },
        timer
      });
      try { this.write({ jsonrpc: '2.0', id, method, params }); }
      catch (error) {
        signal.removeEventListener('abort', abort);
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error as Error);
      }
    });
  }

  /** Parsed tool payload; `notReady` is the server's own project-indexing progress message. */
  async call(tool: string, args: Record<string, unknown>, signal: AbortSignal,
    timeoutMs = DEFAULT_CALL_TIMEOUT): Promise<McpResponse> {
    const started = performance.now();
    try {
      await this.start(signal);
    } catch (error) {
      return { status: 'unavailable', tool, error: String(error).slice(0, 500), durationMs: performance.now() - started };
    }
    try {
      // 共享符号服务可能省略重启能力；发起恢复前重新读取本次服务实际登记的目录。
      if (tool === 'restart') {
        await this.refreshTools(signal);
        if (!this.tools.some(entry => entry.name === tool))
          return { status: 'unavailable', tool, error: 'MCP_TOOL_NOT_REGISTERED: restart', durationMs: performance.now() - started };
      }
      const response = await this.request('tools/call', { name: tool, arguments: args }, signal, timeoutMs);
      this.touchIdle();
      const durationMs = performance.now() - started;
      if (response.error) return { status: 'failed', tool, error: response.error.message ?? 'MCP_ERROR', durationMs };
      const content = (response.result?.content as Array<Record<string, unknown>> | undefined) ?? [];
      const text = content.map(item => typeof item.text === 'string' ? item.text : '').join('\n').trim();
      const isError = response.result?.isError === true;
      if (isError) {
        const notReady = /no harmonyos project detected|idle|init\b|retry|initializing|syncing|pipeline:/i.test(text);
        return { status: notReady ? 'notReady' : 'failed', tool, text: text.slice(0, 2000),
          error: notReady ? 'MCP_NOT_READY' : 'MCP_TOOL_ERROR', durationMs };
      }
      const prefix = `${tool}`;
      const payload = text.startsWith(`${prefix} (`) ? text.slice(text.indexOf(':') + 1).trim() :
        text.startsWith(`${prefix}:`) ? text.slice(prefix.length + 1).trim() : text;
      try { return { status: 'completed', tool, value: JSON.parse(payload), text: '', durationMs }; }
      catch { return { status: 'completed', tool, value: undefined, text: payload.slice(0, 12000), durationMs }; }
    } catch (error) {
      const message = String(error);
      const status = message.includes('MCP_TIMEOUT') ? 'timedOut' :
        message.includes('MCP_CANCELLED') ? 'cancelled' : 'failed';
      return { status, tool, error: message.slice(0, 500), durationMs: performance.now() - started };
    }
  }

  private touchIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.close(), this.idleMs);
    this.idleTimer.unref?.();
  }

  private fail(code: string): void {
    if (this.closed) return;
    this.closed = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(Error(code));
    }
    this.pending.clear();
    const pid = this.child?.pid;
    if (pid) {
      try {
        if (process.platform === 'win32') this.child!.kill('SIGKILL');
        else process.kill(-pid, 'SIGKILL');
      } catch { /* already gone */ }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const child = this.child;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(Error('MCP_CLOSED'));
    }
    this.pending.clear();
    if (!child?.pid) return;
    const pid = child.pid;
    try { child.stdin?.end(); } catch { /* already closed */ }
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-pid, 'SIGTERM');
    } catch { /* already gone */ }
    const forced = setTimeout(() => {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-pid, 'SIGKILL');
      } catch { /* already gone */ }
    }, 750);
    forced.unref?.();
    try { await waitForGroupExit(pid); }
    catch { /* the caller keeps the incomplete boundary; the OS reaps the group */ }
    clearTimeout(forced);
  }
}
