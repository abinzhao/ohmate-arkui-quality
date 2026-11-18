/**
 * Fixed wrappers for the official `devecocli verify` command group.
 *
 * The plan is user text, never a shell fragment: it is passed as one argument and
 * bounded here. Results are parsed tolerantly because the CLI may append update
 * notices after the JSON payload.
 */
import type { VerifyConclusion } from '@quallens/contracts';

export const VERIFY_PLAN_MAX = 8000;
export const VERIFY_REASON_MAX = 4000;

const BUNDLE = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/;
const DEVICE = /^[\w.][\w.:-]{0,127}$/;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,128}$/;

export interface VerifyOptions {
  testPlan: string;
  bundleName: string;
  device?: string;
  freshStart: boolean;
}

export function verifyArguments(options: VerifyOptions): string[] {
  const plan = options.testPlan.trim();
  if (!plan) throw Error('VERIFY_PLAN_REQUIRED');
  if (plan.length > VERIFY_PLAN_MAX) throw Error('VERIFY_PLAN_LIMIT');
  if (/[\u0000]/.test(plan)) throw Error('VERIFY_PLAN_CONTROL');
  if (!BUNDLE.test(options.bundleName)) throw Error('VERIFY_BUNDLE');
  const device = options.device?.trim();
  if (device !== undefined && !DEVICE.test(device)) throw Error('VERIFY_DEVICE');
  const args = ['verify', '--test-plan', plan, '--bundle-name', options.bundleName];
  if (device) args.push('--device', device);
  if (!options.freshStart) args.push('--no-fresh-start');
  return args;
}

export interface VerifyResult {
  success: boolean;
  id?: string;
  successPart: string[];
  failPart: string[];
  failType?: string;
  reason?: string;
}

export type { VerifyConclusion };

/** Read the first balanced JSON object, ignoring trailing CLI notices. */
export function firstJsonObject(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0, inString = false, escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const value = JSON.parse(text.slice(start, index + 1)) as unknown;
          return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
        } catch { return undefined; }
      }
    }
  }
  return undefined;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 64).flatMap(item => {
    if (typeof item === 'string') return item.trim() ? [item.trim().slice(0, 2000)] : [];
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const text = record.text ?? record.step ?? record.description ?? record.message;
      return typeof text === 'string' && text.trim() ? [text.trim().slice(0, 2000)] : [];
    }
    return [];
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/**
 * The CLI wraps some failures in instructions meant for an agent
 * ("请将以下内容原文告知用户…立即停止"). The report keeps the cause, not the wrapper.
 */
export function cleanVerifyReason(value: string): string {
  const inner = /「([^」]*)」/.exec(value)?.[1];
  const text = inner && /原文告知用户|不要修改|立即停止|不要再调用/.test(value) ? inner : value;
  return text.replace(/^Error:\s*/i, '').replace(/\s+/g, ' ').trim().slice(0, VERIFY_REASON_MAX);
}

/**
 * Normalises the CLI payload. A missing `failType` is kept as `undefined` so an
 * older engine is never reported as a functional failure.
 */
export function parseVerifyResult(text: string): VerifyResult {
  const outer = firstJsonObject(text);
  if (!outer) return { success: false, successPart: [], failPart: [], reason: text.trim().slice(0, VERIFY_REASON_MAX) || 'verify 未返回 JSON' };
  const value = record(outer.data) ?? record(outer.result) ?? outer;
  const failType = typeof value.failType === 'string' && value.failType.trim() ? value.failType.trim() : undefined;
  const reason = typeof value.reason === 'string' && value.reason.trim() ? cleanVerifyReason(value.reason) : undefined;
  return {
    success: value.success === true,
    ...(typeof value.id === 'string' && IDENTIFIER.test(value.id) ? { id: value.id } : {}),
    successPart: strings(value.successPart),
    failPart: strings(value.failPart),
    ...(failType ? { failType } : {}),
    ...(reason ? { reason } : {})
  };
}

/**
 * A verification that ran and failed is a completed task with a failed
 * conclusion. Only tool/plan/evidence gaps make the run incomplete.
 */
export function verifyConclusion(result: VerifyResult): VerifyConclusion {
  if (result.success) return 'passed';
  switch (result.failType) {
    case 'verification_failed': return 'failed';
    case 'unsupported': return 'unsupported';
    case 'invalid_plan': return 'invalid-plan';
    case 'execution_error': return 'incomplete';
    case 'inconclusive': return 'incomplete';
    // An unknown or missing failType must never be upgraded to a functional failure.
    default: return 'incomplete';
  }
}

/** Gaps that must be reported as missing, never as a failed assertion. */
export function verifyGaps(result: VerifyResult): string[] {
  const conclusion = verifyConclusion(result);
  const reason = result.reason ? `：${result.reason}` : '';
  switch (conclusion) {
    case 'unsupported': return [`当前工具或设备不支持该步骤${reason}`];
    case 'invalid-plan': return [`测试计划无法执行${reason}`];
    case 'incomplete': return [`未取得可判定结论${reason}`];
    default: return [];
  }
}

export function verifyLogArguments(id: string, keywords?: string, maxLogSize?: number): string[] {
  if (!IDENTIFIER.test(id)) throw Error('VERIFY_ID');
  const args = ['verify', 'log', '--id', id];
  if (keywords !== undefined) {
    const value = keywords.trim();
    if (value.length > 200 || /[\u0000\r\n]/.test(value)) throw Error('VERIFY_KEYWORDS');
    args.push('--search-keywords', value);
  }
  if (maxLogSize !== undefined) {
    if (!Number.isInteger(maxLogSize) || maxLogSize < -1 || maxLogSize > 2_000_000) throw Error('VERIFY_LOG_SIZE');
    args.push('--max-log-size', String(maxLogSize));
  }
  return args;
}

export function verifyScreenshotArguments(id: string, directory: string): string[] {
  if (!IDENTIFIER.test(id)) throw Error('VERIFY_ID');
  if (!directory || directory.length > 4096 || /[\u0000]/.test(directory)) throw Error('VERIFY_SCREENSHOT_PATH');
  return ['verify', 'screenshot', '--id', id, '--save-path', directory];
}
