import fs from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { createHash } from 'node:crypto';
import type { ProcessResult } from '../process/runner.js';
import { buildGuidance } from './build-guidance.js';

type Stream = 'stdout' | 'stderr';
type Outcome = 'completed' | 'failed' | 'unknown';
type Diagnostic = { severity: 'error' | 'warning'; code?: string; message: string; stream: Stream;
  compiler?: 'arkts' | 'hvigor';
  outputLine: number; reportedLocation?: string; location?: { file: string; line: number; column: number }; sourceHash?: string };
const LINE_LIMIT = 8192;
const MAX_DIAGNOSTICS = 24;
const SOURCE_LIMIT = 1024 * 1024;
const locationPattern = /^(.*\.(?:ets|ts|js|json5?|cpp|cc|c|hpp|h)):(\d{1,9})(?::(\d{1,9}))?$/i;
const terminal = /^>\s*hvigor\s+(?:(?:ERROR|INFO)\s*:\s*)?BUILD\s+(SUCCESSFUL|FAILED)(?:\s+in\s+[^"']{1,100})?\s*$/i;
// DevEco can emit numbered ArkTS details after the Hvigor summary; only normalize that exact compiler form.
const heading = /^(?:>\s*hvigor\s+|[1-9]\d{0,5}\s+(?=(?:ERROR|WARN)\s*:\s*\d{6,10}\s+ArkTS Compiler\b))?(ERROR|WARN(?:ING)?)\s*:\s*(?:(\d{6,10}|(?:TS|OHPM_?)\d+)\b\s*)?(.*)$/i;

function normalizedLocation(value: string) {
  const match = locationPattern.exec(value.trim());
  if (!match) return;
  const [, file, line, column = '1'] = match;
  if (!+line || !+column) return;
  return { file, line: +line, column: +column };
}
async function bindSource(root: string, diagnostic: Diagnostic) {
  if (!diagnostic.reportedLocation) return;
  const parsed = normalizedLocation(diagnostic.reportedLocation);
  if (!parsed || /[\x00-\x1f]/.test(parsed.file) ||
    (process.platform !== 'win32' && (path.win32.isAbsolute(parsed.file) && !path.isAbsolute(parsed.file) || parsed.file.includes('\\')))) return;
  const withinRoot = (file: string) => {
    const relative = path.relative(root, file);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) ? relative : '';
  };
  try {
    const requested = path.resolve(root, parsed.file);
    if (!withinRoot(requested)) return;
    const real = await fs.realpath(requested), relative = withinRoot(real);
    if (!relative) return;
    const handle = await fs.open(real, 'r');
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > SOURCE_LIMIT) return;
      const buffer = Buffer.alloc(before.size + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      const after = await handle.stat();
      if (size !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs ||
        await fs.realpath(requested) !== real) return;
      diagnostic.location = { ...parsed, file: relative.split(path.sep).join('/') };
      diagnostic.sourceHash = createHash('sha256').update(buffer.subarray(0, size)).digest('hex');
    } finally { await handle.close(); }
  } catch { /* 只保留报告给出的文字位置，已删除或不可读的文件不能跳转。 */ }
}

/** 按流拼接多行诊断；到达次序只用于排显示，绝不把另一流的续行拼到本流。 */
export class BuildDiagnostics {
  private readonly entries: (Diagnostic & { order: number })[] = [];
  private readonly streams = {
    stdout: { decoder: new StringDecoder('utf8'), buffer: '', number: 0, skipped: false, pending: undefined as (Diagnostic & { order: number }) | undefined },
    stderr: { decoder: new StringDecoder('utf8'), buffer: '', number: 0, skipped: false, pending: undefined as (Diagnostic & { order: number }) | undefined }
  };
  private order = 0;
  private observed = false;
  private limited = false;
  private outcome: Outcome = 'unknown';
  private guardIncomplete = false;
  private fallbackError?: Diagnostic & { order: number };
  private fallbackLocation?: Diagnostic & { order: number };

  chunk(chunk: Buffer, stream: Stream) {
    this.observed = true;
    this.feed(this.streams[stream].decoder.write(chunk), stream);
  }
  private feed(text: string, stream: Stream) {
    const cursor = this.streams[stream];
    for (let start = 0; start < text.length;) {
      const newline = text.indexOf('\n', start);
      const end = newline === -1 ? text.length : newline;
      if (!cursor.skipped && cursor.buffer.length + end - start <= LINE_LIMIT) cursor.buffer += text.slice(start, end);
      else { this.limited = true; cursor.skipped = true; cursor.buffer = ''; }
      if (newline === -1) break;
      this.flushLine(stream);
      start = newline + 1;
    }
  }
  private push(stream: Stream) {
    const cursor = this.streams[stream], item = cursor.pending;
    cursor.pending = undefined;
    if (!item) return;
    const generic = /^\d*\s*ArkTS Compiler Error(?:s)?[.!]?$/i.test(item.message);
    if (item.severity === 'error' && (!this.fallbackError || item.order < this.fallbackError.order ||
      (/ArkTS Compiler Error(?:s)?[.!]?$/i.test(this.fallbackError.message) && !generic)))
      this.fallbackError = item;
    if (item.severity === 'error' && item.reportedLocation &&
      (!this.fallbackLocation || item.order < this.fallbackLocation.order)) this.fallbackLocation = item;
    if (this.entries.some(it => it.code === item.code && it.severity === item.severity &&
      it.reportedLocation === item.reportedLocation && it.message === item.message)) return;
    if (this.entries.length < MAX_DIAGNOSTICS) this.entries.push(item);
    else this.limited = true;
  }
  private flushLine(stream: Stream) {
    const cursor = this.streams[stream];
    const line = cursor.buffer.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim();
    const skipped = cursor.skipped;
    cursor.number++;
    cursor.buffer = ''; cursor.skipped = false;
    if (skipped) { this.push(stream); return; }
    if (line.includes('RELEASE_GUARD: incomplete')) this.guardIncomplete = true;
    const marker = terminal.exec(line);
    if (marker) {
      this.push(stream);
      if (marker[1].toUpperCase() === 'FAILED') this.outcome = 'failed';
      else if (this.outcome !== 'failed') this.outcome = 'completed';
      return;
    }
    const start = heading.exec(line);
    if (start) {
      this.push(stream);
      if (start[3]) this.set(stream, start[1].toUpperCase() === 'ERROR' ? 'error' : 'warning', start[3], start[2],
        /^ArkTS Compiler (?:Error|Warning)\b/i.test(start[3]) ? 'arkts' : /^>?\s*hvigor\s/i.test(line) ? 'hvigor' : undefined);
      return;
    }
    const message = /^Error Message\s*:\s*(.+)$/i.exec(line);
    const located = /^(?:At\s+)?File\s*:\s*(.+)$/i.exec(line);
    if (message) {
      if (!cursor.pending) this.set(stream, 'error', message[1]);
      else this.message(cursor.pending, message[1]);
    } else if (located && cursor.pending && normalizedLocation(located[1])) {
      cursor.pending.reportedLocation = located[1].trim();
    } else if (line) this.push(stream);
  }
  private set(stream: Stream, severity: Diagnostic['severity'], message: string, code?: string, compiler?: Diagnostic['compiler']) {
    const item = { order: this.order++, severity, stream, outputLine: this.streams[stream].number, message: '',
      ...(code ? { code } : {}), ...(compiler ? { compiler } : {}) };
    this.message(item, message);
    this.streams[stream].pending = item;
  }
  private message(item: Diagnostic, line: string) {
    const inline = /^(.*?)\s+At\s+File\s*:\s*(.+)$/i.exec(line);
    if (inline && normalizedLocation(inline[2])) {
      item.message = inline[1].trim().slice(0, 2000);
      item.reportedLocation = inline[2].trim().slice(0, 2048);
    } else item.message = line.trim().slice(0, 2000);
  }
  async finish(root: string | undefined, result: ProcessResult) {
    for (const stream of ['stdout', 'stderr'] as const) {
      this.feed(this.observed ? this.streams[stream].decoder.end() : result[stream], stream);
      if (this.streams[stream].buffer || this.streams[stream].skipped) this.flushLine(stream);
      this.push(stream);
    }
    const candidates = [...new Set([...this.entries, this.fallbackError, this.fallbackLocation].filter(
      (item): item is NonNullable<typeof item> => !!item))].sort((a, b) => a.order - b.order);
    const winner = candidates.find(item => item.severity === 'error' && item.reportedLocation) ??
      this.fallbackError ?? candidates[0];
    if (root && winner) await bindSource(root, winner);
    const withoutOrder = ({ order: _order, ...diagnostic }: Diagnostic & { order: number }) => diagnostic;
    return { buildOutcome: this.outcome, guardIncomplete: this.guardIncomplete,
      diagnosticCoverage: result.truncated || this.limited ? 'partial' as const :
        candidates.length || this.outcome !== 'unknown' ? 'observed' as const : 'unavailable' as const,
      diagnostics: candidates.map(withoutOrder), ...(winner ? {
        firstDiagnostic: { ...withoutOrder(winner), guidance: buildGuidance(winner) } } : {}) };
  }
}

/** 导入文本复用解析，但不读取日志里提到的路径；进程终态未知。 */
export function inspectBuildLog(text: string) {
  return new BuildDiagnostics().finish(undefined, {
    status: 'completed', exitCode: null, truncated: false, durationMs: 0, stdout: text, stderr: ''
  });
}
