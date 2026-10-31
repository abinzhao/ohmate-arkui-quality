import { createHash } from 'node:crypto';
import { Ajv } from 'ajv';
import schema from './schema.json' with { type: 'json' };

export const SCHEMA_VERSION = '1.0';
export const CORE_VERSION = '0.1.0';
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
export type RunStatus = 'queued' | 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled';
export type TaskType = 'scan' | 'context' | 'docs' | 'crash' | 'integration' | 'build' | 'agent';
export interface TextSnapshot { file: string; text: string; revision: string; contentHash: string }
export interface TextEdit { start: number; end: number; expectedText: string; newText: string }
export interface FixPlan { file: string; revision: string; contentHash: string; edits: TextEdit[] }
export interface Finding {
  id: string; ruleId: string; category: 'structure' | 'state' | 'attribute';
  severity: 'high' | 'medium' | 'low'; confidence: number; file: string;
  range: { start: number; end: number }; message: string; messageEn?: string; evidence: string[];
  applicableVersions: string; suggestion: string; suggestionEn?: string;
  fixCapability: 'none' | 'manual' | 'safe-local' | 'planned-cross-file';
  status: 'open'; fixPlan?: FixPlan;
}
export interface Evidence {
  id: string; source: string; sourceVersion: string; inputHash: string;
  contentHash: string; createdAt: string; environment: Record<string, unknown>;
  artifactPath?: string; result: string; missing: string[];
}
export interface QualityRun {
  schemaVersion: string; runId: string; taskType: TaskType; producer: string;
  projectId: string; scope: string[]; inputHash: string; environment: Record<string, unknown>;
  status: RunStatus; startedAt: string; finishedAt: string;
  findings: Finding[]; evidence: Evidence[]; missing: string[]; errors: string[];
  data?: unknown;
}
export interface BridgeMessage {
  schemaVersion: string; requestId: string;
  messageType: 'hello' | 'request' | 'progress' | 'result' | 'error' | 'cancel' | 'cancelled';
  taskType?: TaskType; payload?: Record<string, unknown>; result?: QualityRun;
  progress?: number; error?: { code: string; message: string };
}
const ajv = new Ajv({ allErrors: true, strict: false });
const checkMessage = ajv.compile(schema);

/** 保留发送时的原始文本，包括换行，不对 UTF-16 offset 做字节换算。 */
export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
/** 输入版本包含配置/规则/工具环境；排序只用于对象字段，不改变文本。 */
export function stableHash(value: unknown): string {
  function stable(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') return Object.fromEntries(
      Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, item]) => [k, stable(item)]));
    return v;
  }
  return contentHash(JSON.stringify(stable(value)));
}
/** 预览与实际写入共享校验；先完整验证，再从后向前应用，禁止部分写入。 */
export function applyEdits(text: string, revision: string, plan: FixPlan): string {
  if (revision !== plan.revision || contentHash(text) !== plan.contentHash) throw Error('STALE: 输入已变化');
  const edits = [...plan.edits].sort((a, b) => a.start - b.start);
  let previousEnd = -1;
  for (const e of edits) {
    if (!Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < 0 || e.end < e.start || e.end > text.length)
      throw Error('RANGE: 非法 UTF-16 范围');
    if (e.start < previousEnd) throw Error('OVERLAP: 编辑范围重叠');
    if (text.slice(e.start, e.end) !== e.expectedText) throw Error('STALE: 原文校验失败');
    previousEnd = e.end;
  }
  let result = text;
  for (const e of edits.reverse()) result = result.slice(0, e.start) + e.newText + result.slice(e.end);
  return result;
}
export function validateMessage(line: string): BridgeMessage {
  if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) throw Error('SIZE: 消息超过上限');
  let value: BridgeMessage;
  try { value = JSON.parse(line); } catch { throw Error('JSON: 非法消息'); }
  if (value?.schemaVersion && !/^1\.\d+$/.test(value.schemaVersion)) throw Error('VERSION: 不兼容协议主版本');
  if (!checkMessage(value)) throw Error(`SCHEMA: ${ajv.errorsText(checkMessage.errors)}`);
  return value;
}
export function canTransition(from: string, to: string): boolean {
  if (from === 'queued') return ['running', 'failed', 'cancelled'].includes(to);
  if (from === 'running') return ['completed', 'incomplete', 'failed', 'cancelled'].includes(to);
  return false;
}
