import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import type { Finding, TaskReport, TaskSpec } from '@quallens/contracts';
import { redactSecretsValue, type ApprovalRequest } from '@quallens/agent-runtime';
import { explainError } from './errors.js';

export interface CliIO { input: Readable & { isTTY?: boolean }; output: Writable & { isTTY?: boolean };
  error: Writable & { isTTY?: boolean }; signal: AbortSignal }
export interface CliResult {
  schemaVersion: '1.0'; status: string; code: string; data: unknown; missing: string[];
  /** 统一报告投影；旧消费者可忽略。 */
  task?: string;
  report?: TaskReport;
  spec?: TaskSpec;
  specHash?: string;
  coverage?: { checked: number; total: number; missing: number };
  findings?: Finding[];
  verified?: boolean;
  summary?: string;
}
export const outcome = (data: unknown, status = 'completed', code = 'OK', missing: string[] = []): CliResult =>
  ({ schemaVersion: '1.0', status, code, data, missing });
export const exitCode = (status: string) => status === 'completed' ? 0 : status === 'cancelled' ? 130 :
  status === 'requiresApproval' || status === 'incomplete' ? 2 : 1;
const INPUT_CODES: Record<string, string> = {
  scan: 'SCAN_INPUT', analyze: 'ANALYZE_INPUT', diagnose: 'DIAGNOSIS_INPUT', 'report summary': 'REPORT_INPUT',
  'config update': 'CONFIG_INPUT', 'memory review': 'MEMORY_INPUT', 'runtime install': 'RUNTIME_INPUT'
};
/** 高频错误码给出下一步，不只返回代号。 */
const HINTS: Record<string, string> = {
  THREAD_LIMIT: '清理 .quallens/agent/threads 中不再需要的会话目录后重试',
  RESOURCE_BUSY: '另一任务正在使用同一资源；等待其结束后重试',
  TOOL_BUSY: '当前工具调用尚未结束；等待后重试',
  MODEL_REQUIRED: '在设置→模型中选择活动模型，或先执行 config update',
  DEVICE_CAPABILITY_UNAVAILABLE: '检查 DevEco CLI、hdc 与设备连接',
  DEVICE_EMULATOR_NOT_READY: '模拟器尚未完成启动；等待 UI 就绪后重试，或先运行 emulator start 并等待启动完成',
  CLI_UNAVAILABLE: '运行 quallens environment install --apply 安装推荐稳定版 DevEco CLI，或设置 QUALLENS_DEVECO_CLI',
  DEVECO_CHECK_UNAVAILABLE: '当前 DevEco CLI 不支持 check lint/arkts；请升级到最新版',
  DEVECO_LINT_UNAVAILABLE: '当前 DevEco CLI 不支持 check lint；请升级到最新版',
  DEVECO_ARKTS_UNAVAILABLE: '当前 DevEco CLI 不支持 check arkts；请升级到最新版',
  DEVECO_COMPAT_UNAVAILABLE: '当前 DevEco CLI 不支持 check compat；请升级到最新版',
  DEVECO_COMPAT_VERSIONS_UNAVAILABLE: '当前 DevEco CLI 不支持 check compat versions；请升级到最新版',
  DEVECO_COMPAT_VERSIONS_JSON: '官方兼容版本输出不是可解析的 JSON；请升级 DevEco CLI 后重试',
  DEVECO_CRASH_UNAVAILABLE: '当前 DevEco CLI 不支持 log --crash；请升级到最新版',
  DEVECO_STACK_UNAVAILABLE: '当前 DevEco CLI 不支持 log --stack；请升级到最新版',
  CRASH_PATH: '分析路径必须是工程内的 faultlog 或采样栈文件/目录',
  CRASH_LOG_JSON: '官方 log 输出不是可解析的崩溃 JSON',
  APPANALYZER_PATH: '把 AppAnalyzer 报告导出为工程内普通 JSON（例如 reports/appanalyzer.json）后重试；或移除 --appanalyzer 保留本地结果',
  APPANALYZER_SCHEMA: '确认文件是 AppAnalyzer 导出的 JSON；无法解析时保留本地结果并重新导出',
  APPANALYZER_SIZE: '报告超过大小上限；缩小检查范围后重新导出',
  HSTACK_OUTPUT: '确认 --hstack 文件来自官方 hstack 6.x 且包含栈帧；空文件不会还原位置',
  HSTACK_OUTPUT_SIZE: 'hstack 输出超过 8 MiB；只保留目标崩溃段落并附同构建 mapping',
  DEVECO_CLI_UNAVAILABLE: '运行 quallens environment install --apply 安装推荐稳定版 DevEco CLI，或设置 QUALLENS_DEVECO_CLI',
  DEVECO_CLI_INCOMPATIBLE: '当前 DevEco CLI 不支持所需命令；请指定兼容版本或 QUALLENS_DEVECO_CLI',
  APPROVAL_TTY_REQUIRED: '在真实终端执行并输入请求 ID；管道和重定向不能批准',
  FIX_NOT_APPLICABLE: '先运行 fix preview 确认该文件存在安全修复计划',
  PROJECT_PATH: '检查 --project 指向的目录是否存在且可读'
};
export function codeHint(code: string): string | undefined { return HINTS[code]; }
/** 输入缺失按命令域映射，避免所有 ENOENT 都伪装成工程扫描错误。 */
function inputCode(command?: string): string {
  if (!command) return 'CLI_INPUT';
  if (command.startsWith('deep ')) return 'DEEP_INPUT';
  if (command.startsWith('heavy ')) return 'HEAVY_INPUT';
  if (command.startsWith('govern ')) return 'GOVERN_INPUT';
  if (command.startsWith('docs ')) return 'DOCS_INPUT';
  return INPUT_CODES[command] ?? 'CLI_INPUT';
}
function inputHint(command?: string): string {
  if (command === 'analyze') return '主输入 --input 相对于命令工作目录解析；可使用 quallens analyze --input /absolute/path/fault.log。工程附件按各参数的路径规则解析。';
  if (command === 'scan') return '检查--file路径是否在工程内且可读';
  if (command === 'runtime install') return '检查安装目录是否存在且包含完整发行文件';
  return `检查--input路径是否在工程内且可读（命令：${command ?? '未知'}）`;
}
export function failure(error: unknown, signal: AbortSignal, command?: string): CliResult {
  if (signal.aborted) return outcome(null, 'cancelled', 'CANCELLED');
  const message = String(error).slice(0, 2000);
  const missingInput = /ENOENT|no such file/i.test(message);
  const missing = missingInput ? [inputHint(command)] : [];
  // Node 的 ENOENT 也符合“大写错误码”形状，必须优先按命令域归因，不能直接透出 fs 码。
  const declared = /^Error: ([A-Z][A-Z0-9_]+)/.exec(message)?.[1];
  const code = declared && declared !== 'ENOENT' ? declared : (missingInput ? inputCode(command) : 'CLI_FAILED');
  const incomplete = /UNAVAILABLE|INCOMPLETE|_REQUIRED$|_NOT_READY$|NOT_IMPLEMENTED/.test(code);
  const fallback = explainError(code);
  const hint = HINTS[code] ?? (fallback.known ? fallback.action : undefined);
  return outcome(null, incomplete ? 'incomplete' : 'failed', code,
    [String(redactSecretsValue(message)), ...missing, ...(hint && !missing.includes(hint) ? [hint] : [])]);
}
export async function emit(output: Writable, value: unknown): Promise<void> {
  const text = JSON.stringify(redactSecretsValue(value)) + '\n';
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error('CLI_OUTPUT_LIMIT');
  await new Promise<void>((resolve, reject) => output.write(text, error => error ? reject(error) : resolve()));
}
/** 管道及文件均有字节上限；不把未知UTF8、链接或目录当日志。 */
export async function readInput(file: string, io: CliIO, max: number): Promise<string> {
  let bytes: Buffer;
  if (file === '-') {
    const chunks: Buffer[] = []; let size = 0;
    const abort = () => io.input.destroy(Error('CANCELLED'));
    io.signal.addEventListener('abort', abort, { once: true });
    try {
      io.signal.throwIfAborted();
      for await (const chunk of io.input) {
        io.signal.throwIfAborted();
        const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if ((size += next.length) > max) throw Error('CLI_INPUT_LIMIT');
        chunks.push(next);
      }
      bytes = Buffer.concat(chunks);
    } finally { io.signal.removeEventListener('abort', abort); }
  } else {
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > max) throw Error('CLI_INPUT_LIMIT');
      const buffer = Buffer.alloc(max + 1);
      let length = 0;
      while (length <= max) {
        io.signal.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
        if (length > max) throw Error('CLI_INPUT_LIMIT');
      }
      bytes = buffer.subarray(0, length);
    } finally { await handle.close(); }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw Error('CLI_INPUT_UTF8'); }
}
/** TTY批准不接受管道JSON；补充输入与批准使用不同解析路径。 */
export class TerminalControls {
  private buffer = Buffer.alloc(0);
  private pending?: { request: ApprovalRequest; respond: (decision: 'approve' | 'reject') => void };
  private listening = false;
  onSteer?: (text: string) => void;
  constructor(private readonly io: CliIO, private readonly cancel: () => void) {}
  get interactive(): boolean { return this.io.input.isTTY === true && this.io.error.isTTY === true; }
  private readonly onAbort = () => {
    const pending = this.pending; this.pending = undefined;
    try { pending?.respond('reject'); } catch { /* 请求可能已到期。 */ }
  };
  start(): void {
    if (this.listening) return;
    this.listening = true;
    this.io.input.on('data', this.data); this.io.input.on('end', this.end); this.io.input.on('error', this.end);
    // Ctrl-C 只中止信号，stdin 不会自动结束；审批等待必须随信号一起释放。
    this.io.signal.addEventListener('abort', this.onAbort, { once: true });
  }
  approve = (request: ApprovalRequest, respond: (decision: 'approve' | 'reject') => void): void => {
    if (!this.interactive) throw Error('APPROVAL_TTY_REQUIRED');
    if (this.io.signal.aborted) { respond('reject'); return; }
    this.start(); this.pending = { request, respond };
    const action = request.action;
    const expires = Math.max(0, Math.round((request.expiresAt - Date.now()) / 1000));
    this.io.error.write([
      '计划待批准',
      `动作：${action.toolId}`,
      `对象：${action.targets.length ? action.targets.join(', ') : action.projectRoot}`,
      `请求 ID：${request.id}`,
      `有效期：${expires}s`,
      request.presentation?.description ? `说明：${request.presentation.description}` : '',
      `输入 approve ${request.id} 批准，或 reject ${request.id} 拒绝：`,
      ''
    ].filter(Boolean).join('\n'));
  };
  private data = (chunk: Buffer | string) => {
    this.buffer = Buffer.concat([this.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    let index: number;
    while ((index = this.buffer.indexOf(10)) >= 0) {
      if (index > 32768) { this.end(); this.cancel(); return; }
      const bytes = this.buffer.subarray(0, index); this.buffer = this.buffer.subarray(index + 1);
      try { this.line(new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()); }
      catch { this.io.error.write('CLI_CONTROL_INVALID\n'); }
    }
    if (this.buffer.length > 32768) { this.end(); this.cancel(); }
  };
  private line(text: string) {
    if (!text) return;
    if (this.interactive) {
      const approval = /^(approve|reject) ([a-f0-9-]{36})$/.exec(text);
      if (approval && this.pending && approval[2] === this.pending.request.id) {
        const pending = this.pending; this.pending = undefined;
        pending.respond(approval[1] as 'approve' | 'reject'); return;
      }
      if (this.pending || /^(approve|reject)\b/.test(text)) throw Error('APPROVAL_ID');
      if (text === '/cancel') this.cancel();
      else this.onSteer?.(text);
      return;
    }
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('CLI_CONTROL');
    if (value.type === 'steer' && typeof value.text === 'string' && Object.keys(value).sort().join() === 'text,type')
      this.onSteer?.(value.text);
    else if (value.type === 'cancel' && Object.keys(value).join() === 'type') this.cancel();
    else throw Error('CLI_CONTROL');
  }
  private end = () => {
    const pending = this.pending; this.pending = undefined;
    try { pending?.respond('reject'); } catch { /* 请求可能已到期或取消。 */ }
  };
  close(): void {
    this.end(); this.io.input.off('data', this.data); this.io.input.off('end', this.end); this.io.input.off('error', this.end);
    this.io.signal.removeEventListener('abort', this.onAbort);
    if (this.listening) this.io.input.pause();
  }
}
