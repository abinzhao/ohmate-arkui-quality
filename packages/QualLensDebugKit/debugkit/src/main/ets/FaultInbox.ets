import { redact } from './EventStore';
import { byteLength } from './RuntimeTypes';

/** 主进程预登记与扩展接管必须使用同一观察者名。 */
export const FAULT_LOG_WATCHER_NAME: string = 'quallens_faultlog';
export const FAULT_INBOX_LIMIT: number = 16;
export const FAULT_INBOX_BYTES: number = 1024 * 1024;
const FAULT_TTL_MS: number = 24 * 60 * 60 * 1000;
export const FAULT_FILE_LIMIT: number = 98304;
export const FAULT_ROW_LIMIT: number = 8;
export const FAULT_FILE_NAME: RegExp = /^quallens-fault-\d{1,16}-[a-z0-9-]{1,80}\.json$/;
export const FAULT_INBOX_PATTERNS: string[] = ['quallens-fault-*.json', 'quallens-fault-*.json.tmp'];

/** 只识别自产文件名；未过期的临时文件可能仍由另一进程写入。 */
export function faultFileTime(name: string): number | undefined {
  const leaf = name.endsWith('.tmp') ? name.slice(0, -4) : name;
  if (!FAULT_FILE_NAME.test(leaf)) { return undefined; }
  return Number(leaf.split('-')[2]);
}
export function discardFaultFile(time: number, size: number, pending: boolean, now: number): boolean {
  return !Number.isSafeInteger(time) || time <= 0 || time > now || now - time >= FAULT_TTL_MS ||
    !Number.isSafeInteger(size) || size < 0 || size > FAULT_FILE_LIMIT || (!pending && size === 0);
}

export interface CrashFrame {
  file?: string; pc?: string; symbol?: string; line?: number; column?: number;
  buildId?: string; offset?: number; packageName?: string;
}
export interface CrashException { name?: string; message?: string; stack?: string; frames?: CrashFrame[] }
export interface SystemCrashParams {
  time?: number; crash_type?: string; bundle_name?: string; process_name?: string; pid?: number;
  exception?: CrashException; external_log?: string[]; log_over_limit?: boolean;
  quallensSession?: string; quallensBuild?: string;
}

export function identityText(value?: string): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,256}$/.test(value) ? value : undefined;
}
export function identityTime(value?: number): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
export function allowedFaultLog(path: string): boolean {
  return typeof path === 'string' && path.length <= 384 &&
    /^\/data\/storage\/el2\/log\/[A-Za-z0-9_./-]+$/.test(path) && !path.includes('..') && !path.endsWith('.dmp');
}
function safeText(value: string | undefined, limit: number): string {
  return typeof value === 'string' ? redact(value).slice(0, limit) : '';
}
function safeFrame(frame: CrashFrame): CrashFrame {
  return { file: safeText(frame?.file, 192), pc: identityText(frame?.pc), symbol: safeText(frame?.symbol, 192),
    line: identityTime(frame?.line), column: identityTime(frame?.column),
    buildId: identityText(frame?.buildId), offset: identityTime(frame?.offset), packageName: identityText(frame?.packageName) };
}
/** 只投影明确消费的系统字段；在写入扩展进程的沙箱前脱敏。 */
export function delayedFault(params: SystemCrashParams, type: string): SystemCrashParams | undefined {
  if (!params || !['JsError', 'NativeCrash', 'AppFreeze'].includes(type)) { return undefined; }
  const time = identityTime(params.time), bundle = identityText(params.bundle_name);
  if (!time || !bundle) { return undefined; }
  const exception = params.exception;
  const row: SystemCrashParams = { time: time, bundle_name: bundle, crash_type: type,
    process_name: identityText(params.process_name), pid: identityTime(params.pid),
    quallensSession: identityText(params.quallensSession), quallensBuild: identityText(params.quallensBuild),
    external_log: Array.isArray(params.external_log) ? params.external_log.slice(0, 2).filter(allowedFaultLog) : [],
    log_over_limit: params.log_over_limit === true };
  if (exception && typeof exception === 'object') {
    row.exception = { name: safeText(exception.name, 96), message: safeText(exception.message, 512),
      stack: safeText(exception.stack, 2048),
      frames: Array.isArray(exception.frames) ? exception.frames.slice(0, 8).map(safeFrame) : [] };
  }
  return row;
}

export function faultBatchFits(text: string): boolean { return byteLength(text) <= FAULT_FILE_LIMIT; }
