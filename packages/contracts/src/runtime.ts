import { Ajv } from 'ajv';
import legacy from './schema.json' with { type: 'json' };
import { canTransition, stableHash, MAX_MESSAGE_BYTES } from './identity.js';
import type { RunStatus, QualityRun, Evidence, TaskType } from './index.js';

export const RUNTIME_PROTOCOL_VERSION = '2.1';
export const AGENT_STORAGE_VERSION = 1;
export type AgentPhase = 'context' | 'model' | 'reasoning' | 'tool' | 'approval' | 'compacting' | 'verifying' | 'idle';
export interface InputIdentity { threadId: string; turnId: string; generation: number; inputHash: string }
export interface RuntimeMessage {
  schemaVersion: '2.1'; requestId: string;
  messageType: 'hello' | 'request' | 'event' | 'result' | 'error' | 'cancel' | 'cancelled' | 'steer' | 'approve';
  taskType?: TaskType | 'runtime'; identity?: InputIdentity; sequence?: number;
  status?: RunStatus; phase?: AgentPhase; payload?: Record<string, unknown>;
  result?: QualityRun; error?: { code: string; message: string };
}
export interface ModelCapabilities {
  structuredOutput: boolean; toolCalling: boolean; streaming: boolean; inputModalities: ('text' | 'image' | 'audio' | 'video')[];
  reasoningLevels: ('auto' | 'low' | 'medium' | 'high' | 'max')[]; contextTokens: number | null;
  verification: { method: string; verifiedAt: string | null };
}
/** 工具结果的回传身份；一次响应可包含多个工具调用，按 id 独立累积。 */
export interface ModelToolCall { id: string; name: string; arguments: string }
/**
 * 模型消息只存在于内存循环中。`reasoning` 是 Provider 协议续接状态，不写入报告、日志或记忆；
 * 展示用推理摘要通过流事件输出，长度有界。
 */
export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolCalls?: ModelToolCall[];
  reasoning?: string;
}
export interface ModelToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export type ModelStreamEvent =
  | { type: 'start' }
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  /** Provider 私有续接状态（如 DeepSeek reasoning_content、Anthropic thinking signature），只进入内存消息。 */
  | { type: 'reasoning-state'; state: string }
  | { type: 'tool-call-start'; id: string; name: string }
  | { type: 'tool-call-delta'; id: string; arguments: string }
  | { type: 'tool-call-end'; id: string; name: string; arguments: string }
  | { type: 'usage'; inputTokens: number | null; outputTokens: number | null }
  | { type: 'finish'; reason: 'stop' | 'tool-calls' | 'length' | 'error' };
export type ProviderKind = 'local' | 'deepseek' | 'anthropic';
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high' | 'max';
/** 用户显式覆盖适配器默认能力；未声明时沿用适配器表。 */
export interface ProviderCapabilityOverrides { tools?: boolean; reasoning?: boolean; contextTokens?: number | null }
export interface ProviderConfig {
  type: ProviderKind; endpoint: string; model: string;
  reasoning?: ReasoningLevel; capabilities?: ProviderCapabilityOverrides;
}
export interface ModelSnapshot { config: ProviderConfig; capabilities: ModelCapabilities; configRevision: number; identity: string }
export type ToolEffect = 'read' | 'build' | 'capture' | 'install' | 'ide-edit';
export interface ToolDescriptor {
  id: string; version: string; description: string; inputSchema: Record<string, unknown>; outputSchema: Record<string, unknown>;
  effect: ToolEffect; requiredCapabilities: string[]; timeoutMs: number; outputLimit: number; resourceLocks: string[];
}
export interface ArtifactReference { id: string; path: string; contentHash: string; bytes: number; mediaType: string }
export interface ToolResult {
  callId: string; toolId: string; status: 'completed' | 'incomplete' | 'failed' | 'cancelled' | 'requiresApproval';
  exitCode: number | null; truncated: boolean; data: unknown; evidence: Evidence[];
  artifacts: ArtifactReference[]; missing: string[]; error?: { code: string; message: string };
}
export interface ActionIdentity {
  toolId: string; toolVersion: string; argumentsHash: string; projectRoot: string; targets: string[];
  executableHash: string; capabilities: string[]; configRevision: number;
}
/** 票据由宿主策略层签发；schema 校验永远不产生授权。 */
export interface ApprovalTicket { id: string; actionHash: string; expiresAt: number; signature: string }
export interface AgentThread { schemaVersion: 1; id: string; projectId: string; createdAt: string; updatedAt: string }
export interface AgentTurn {
  schemaVersion: 1; id: string; threadId: string; requestId: string; identity: InputIdentity;
  status: RunStatus; phase: AgentPhase; prompt: string; model: ModelSnapshot | null;
  toolsHash: string; skillsHash: string; policyHash: string; startedAt: string;
}
export interface AgentStep { id: string; turnId: string; sequence: number; toolCallId?: string; observation?: ToolResult }
export interface SkillDescriptor {
  id: string; version: string; name: string; description: string; source: string; contentHash: string; entry: string;
  references: { path: string; contentHash: string }[]; requiredTools: string[];
  compatibility: { runtime: string; minApi?: number };
}
export interface McpServerConfig {
  id: string; command: string; args: string[]; enabled: boolean; executableHash: string;
  toolPermissions: Record<string, ToolEffect>;
}
export interface PluginManifest {
  schemaVersion: 1; id: string; version: string; name: string; source: string; license: string;
  skills: SkillDescriptor[]; mcpServers: McpServerConfig[]; tools: string[];
}

const id = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.:-]+$' };
const object = { type: 'object' };
const boundedStrings = { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 4096 } };
const statuses = ['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'];
export const runtimeMessageSchema = {
  $id: 'https://ohmate.local/schema/bridge-2.json', type: 'object', additionalProperties: false,
  required: ['schemaVersion', 'requestId', 'messageType'],
  properties: {
    schemaVersion: { const: RUNTIME_PROTOCOL_VERSION }, requestId: id,
    messageType: { enum: ['hello', 'request', 'event', 'result', 'error', 'cancel', 'cancelled', 'steer', 'approve'] },
    taskType: { enum: ['scan', 'context', 'docs', 'crash', 'integration', 'build', 'agent', 'runtime', 'deep', 'governance'] },
    identity: { type: 'object', additionalProperties: false, required: ['threadId', 'turnId', 'generation', 'inputHash'],
      properties: { threadId: id, turnId: id, generation: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        inputHash: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
    sequence: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, status: { enum: statuses },
    phase: { enum: ['context', 'model', 'reasoning', 'tool', 'approval', 'compacting', 'verifying', 'idle'] },
    payload: object, result: { $ref: '#/$defs/qualityRun' },
    error: { type: 'object', additionalProperties: false, required: ['code', 'message'],
      properties: { code: { type: 'string', maxLength: 100 }, message: { type: 'string', maxLength: 2000 } } }
  },
  allOf: [
    ...Object.entries({ request: ['taskType', 'payload', 'identity'], event: ['identity', 'sequence', 'status', 'phase', 'payload'],
      result: ['identity'], error: ['error'], steer: ['identity', 'payload'], approve: ['identity', 'payload'] })
      .map(([kind, required]) => ({ if: { properties: { messageType: { const: kind } } }, then: { required } })),
    { if: { properties: { messageType: { const: 'result' } } }, then: { oneOf: [
      { required: ['result'], not: { required: ['payload'] } },
      { required: ['taskType', 'payload'], properties: { taskType: { const: 'runtime' } }, not: { required: ['result'] } }
    ] } },
    { if: { properties: { messageType: { const: 'steer' } } }, then: { properties: {
      payload: { type: 'object', additionalProperties: false, required: ['text'],
        properties: { text: { type: 'string', minLength: 1, maxLength: 16000 } } }
    } } },
    { if: { properties: { messageType: { const: 'approve' } } }, then: { properties: {
      payload: { type: 'object', additionalProperties: false, required: ['ticketId', 'decision'],
        properties: { ticketId: id, decision: { enum: ['approve', 'reject'] } } }
    } } }
  ],
  $defs: legacy.$defs
};
const toolSchema = {
  type: 'object', additionalProperties: false,
  required: ['id', 'version', 'description', 'inputSchema', 'outputSchema', 'effect', 'requiredCapabilities', 'timeoutMs', 'outputLimit', 'resourceLocks'],
  properties: { id, version: { type: 'string', minLength: 1, maxLength: 100 }, description: { type: 'string', maxLength: 2000 },
    inputSchema: object, outputSchema: object, effect: { enum: ['read', 'build', 'capture', 'install', 'ide-edit'] },
    requiredCapabilities: boundedStrings, timeoutMs: { type: 'integer', minimum: 1, maximum: 1800000 },
    outputLimit: { type: 'integer', minimum: 1, maximum: MAX_MESSAGE_BYTES }, resourceLocks: boundedStrings }
};
const ajv = new Ajv({ allErrors: true, strict: false });
const checkRuntimeMessage = ajv.compile<RuntimeMessage>(runtimeMessageSchema), checkTool = ajv.compile<ToolDescriptor>(toolSchema);
export function validateRuntimeMessage(line: string): RuntimeMessage {
  if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) throw Error('SIZE: 消息超过上限');
  let value: unknown;
  try { value = JSON.parse(line); } catch { throw Error('JSON: 非法消息'); }
  if (!checkRuntimeMessage(value)) throw Error(`SCHEMA: ${ajv.errorsText(checkRuntimeMessage.errors)}`);
  return value;
}
export function validateToolDescriptor(value: unknown): ToolDescriptor {
  if (!checkTool(value)) throw Error(`TOOL_SCHEMA: ${ajv.errorsText(checkTool.errors)}`);
  const tool = value;
  // 编译 schema 时禁用外部引用解析；工具不能借 schema 发起网络请求。
  const schemas = new Ajv({ strict: false });
  schemas.compile(tool.inputSchema); schemas.compile(tool.outputSchema);
  return tool;
}
/** 参数由登记时的 schema 校验，不使用模型携带的权限或 schema。 */
export function validateToolArguments(tool: ToolDescriptor, value: unknown): void {
  toolValidators(tool).input(value);
}
/** Each registered descriptor owns its validators; refreshing MCP catalogs cannot grow a global schema cache. */
export function toolValidators(tool: ToolDescriptor): { input(value: unknown): void; output(value: unknown): void } {
  const schemas = new Ajv({ strict: false, allErrors: true });
  const input = schemas.compile(tool.inputSchema), output = schemas.compile(tool.outputSchema);
  return {
    input(value) { if (!input(value)) throw Error(`TOOL_ARGUMENTS: ${schemas.errorsText(input.errors)}`); },
    output(value) { if (!output(value)) throw Error(`TOOL_OUTPUT: ${schemas.errorsText(output.errors)}`); }
  };
}
/** UI 与 CLI 共用严格顺序游标；身份不匹配或终态之后的事件均不可发布。 */
export class EventCursor {
  private sequence = 0;
  private current: RunStatus = 'queued';
  private readonly identityHash: string;
  constructor(private readonly requestId: string, identity: InputIdentity) { this.identityHash = stableHash(identity); }
  get status(): RunStatus { return this.current; }
  accept(message: RuntimeMessage): boolean {
    try { validateRuntimeMessage(JSON.stringify(message)); } catch { return false; }
    if (message.messageType !== 'event' || message.requestId !== this.requestId || !message.identity ||
      stableHash(message.identity) !== this.identityHash || message.sequence !== this.sequence + 1 ||
      !(this.current === 'running' && message.status === 'running' || canTransition(this.current, message.status ?? ''))) return false;
    this.sequence = message.sequence; this.current = message.status!;
    return true;
  }
}
