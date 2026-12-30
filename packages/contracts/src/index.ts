import { Ajv } from 'ajv';
import schema from './schema.json' with { type: 'json' };
import { contentHash, MAX_MESSAGE_BYTES } from './identity.js';
import type { TaskReport } from './task.js';
export * from './identity.js';
export * from './crash-comparison.js';
export * from './position.js';
export * from './runtime.js';
export * from './task.js';
export * from './baseline.js';
export * from './verify.js';
export * from './fault-stack.js';

export const SCHEMA_VERSION = '1.1';
export const CORE_VERSION = '0.8.9-rc.1';
export type RunStatus = 'queued' | 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled';
export type TaskType = 'scan' | 'context' | 'docs' | 'crash' | 'integration' | 'build' | 'agent' | 'deep' | 'governance' | 'appgallery' | 'design-review' | 'assets' | 'preflight';
export interface TextSnapshot { file: string; text: string; revision: string; contentHash: string }
export interface TextEdit { start: number; end: number; expectedText: string; newText: string }
export interface FixPlan { file: string; revision: string; contentHash: string; edits: TextEdit[] }
export interface FindingCompliance {
  clause: string; ruleId: string; checkId: string;
  dimension?: 'value' | 'homogeneity' | 'user-rights' | 'app-info' | 'privacy' | 'release' | 'assets';
  detector: 'static' | 'heuristic' | 'metadata' | 'ai' | 'manual';
  blocking: boolean; sourceUrl: string; sourceSection: string; evidenceBoundary: string;
}
export interface Finding {
  id: string; ruleId: string; category: 'structure' | 'state' | 'attribute' | 'compliance';
  severity: 'high' | 'medium' | 'low'; confidence: number; file: string;
  range: { start: number; end: number }; /** 1-based line/column derived from `range.start`; consumers may jump directly. */
  line?: number; column?: number; message: string; messageEn?: string; evidence: string[];
  applicableVersions: string; suggestion: string; suggestionEn?: string;
  fixCapability: 'none' | 'manual' | 'safe-local' | 'planned-cross-file';
  status: 'open'; fixPlan?: FixPlan; compliance?: FindingCompliance;
  /** 规则来源；用于把 skill 依据保留到报告和 SARIF，不参与运行时加载。 */
  ruleSource?: { skill: string; path: string; section: string; hash?: string };
  /** 发现来源：本地扫描、官方 DevEco CLI，或两者在同一位置同一规则合并。 */
  provenance?: 'local' | 'official' | 'both';
  /** 同一工作点可由多个已证实的同步入口触达，路径只承载源码位置。 */
  semanticAnchor?: string;
  renderEvidence?: { stage: 'render' | 'list-item' | 'list-key'; path: { file: string; start: number; end: number }[] }[];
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
  /** 已尝试但可恢复的工具失败；不直接决定 incomplete。 */
  attempts?: string[];
  data?: unknown;
  /** 统一报告投影；旧消费者可继续只读顶层字段。 */
  report?: TaskReport;
  /** TaskSpec 身份；用于同输入复用与过期判断。 */
  specHash?: string;
  /** 产生本次运行的最小任务合同；不含模型凭据或原始日志正文。 */
  spec?: import('./task.js').TaskSpec;
}
export interface BridgeMessage {
  schemaVersion: string; requestId: string;
  messageType: 'hello' | 'request' | 'progress' | 'result' | 'error' | 'cancel' | 'cancelled';
  taskType?: TaskType; payload?: Record<string, unknown>; result?: QualityRun;
  progress?: number; error?: { code: string; message: string };
}
const ajv = new Ajv({ allErrors: true, strict: false });
const checkMessage = ajv.compile(schema);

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
export * from './build-artifacts.js';

export function validateMessage(line: string): BridgeMessage {
  if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) throw Error('SIZE: 消息超过上限');
  let value: BridgeMessage;
  try { value = JSON.parse(line); } catch { throw Error('JSON: 非法消息'); }
  if (value?.schemaVersion && !/^1\.\d+$/.test(value.schemaVersion)) throw Error('VERSION: 不兼容协议主版本');
  if (!checkMessage(value)) throw Error(`SCHEMA: ${ajv.errorsText(checkMessage.errors)}`);
  return value;
}
