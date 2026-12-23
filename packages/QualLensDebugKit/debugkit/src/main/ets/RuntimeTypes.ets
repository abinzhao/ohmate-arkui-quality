export type ConfigValue = string | number | boolean;
export type FlagEffect = 'hot' | 'restart' | 'next-launch';
export type EnvironmentKind = 'test' | 'staging' | 'prod' | 'custom';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ConfigEntry { key: string; value: ConfigValue }
export interface EnvironmentDefinition {
  id: string;
  label: string;
  values: ConfigEntry[];
  /** 测试/预发/线上/自定义；仅用于面板分组与标识。 */
  kind?: EnvironmentKind;
  description?: string;
  /** 仅这些 key 允许面板编辑；缺省时允许所有非敏感 key。 */
  editableKeys?: string[];
}
/** 环境级用户覆盖；与全局 overrides 分开保存，切换环境时随环境生效。 */
export class EnvironmentOverride {
  environmentId: string = '';
  values: ConfigEntry[] = [];
}
export interface FlagDefinition { key: string; label: string; defaultValue: ConfigValue; effect: FlagEffect }
export interface ConfigPersistence {
  load(): Promise<string>;
  save(value: string): Promise<void>;
}
/** Mock 规则持久化只依赖有界文件读写，不暴露任意路径。 */
export interface MockStorage {
  read(name: string): Promise<string>;
  write(name: string, value: string): Promise<void>;
}
export class ConfigSnapshot {
  schemaVersion: number = 2;
  environment: string = '';
  version: number = 0;
  values: ConfigEntry[] = [];
  overrides: ConfigEntry[] = [];
  /** 环境级覆盖：只影响对应环境，不改变全局 overrides。 */
  environmentOverrides: EnvironmentOverride[] = [];
  /** Ability 重启后生效；初始化时应用。 */
  restart: ConfigEntry[] = [];
  /** 进程下次启动才生效；同进程的 Ability 重启保留待生效。 */
  pending: ConfigEntry[] = [];
  enabled: boolean = false;
  panel: string = 'overview';
  theme: string = 'system';
  language: string = 'system';
}
export interface ResetParticipant {
  id: string;
  prepare(previous: ConfigSnapshot, next: ConfigSnapshot): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}
export interface LogFilter { level?: string; module?: string; traceId?: string; query?: string }
export interface RuntimeEventContext { windowId?: string; page?: string }
export class RuntimeEvent {
  id: string = '';
  sequence: number = 0;
  timestamp: number = 0;
  monotonicMs: number = 0;
  kind: string = '';
  level: LogLevel = 'info';
  module: string = '';
  traceId: string = '';
  configVersion: number = 0;
  page: string = '';
  windowId: string = '';
  text: string = '';
  relatedId: string = '';
  truncated: boolean = false;
}
export class BufferStats {
  count: number = 0;
  bytes: number = 0;
  overwritten: number = 0;
  dropped: number = 0;
  truncated: number = 0;
  oldestTimestamp: number = 0;
  windowMs: number = 60000;
}
export interface HeaderEntry { key: string; value: string }
export interface NetworkRequest {
  adapterId: string;
  interfaceId: string;
  url: string;
  method: string;
  headers: HeaderEntry[];
  body: string;
  traceId: string;
  context?: RuntimeEventContext;
}
export interface NetworkResponse { status: number; headers: HeaderEntry[]; body: string }
export interface NetworkAdapter {
  id: string;
  allowedOrigins: string[];
  send(request: NetworkRequest, requestId: string): Promise<NetworkResponse>;
  cancel(requestId?: string): void;
}
export interface MockDefinition {
  interfaceId: string;
  scenario: string;
  response: NetworkResponse;
  fallbackErrors: string[];
  error?: string;
  delayMs?: number;
}
/** 网络条件只影响显式适配器，不修改系统网络或其它应用。 */
export type NetworkCondition = 'normal' | 'slow' | 'offline';
export interface NetworkFilter { query?: string; status?: number; domain?: string; path?: string }
export class NetworkRecord {
  id: string = '';
  parentId: string = '';
  timestamp: number = 0;
  durationMs: number = 0;
  configVersion: number = 0;
  environment: string = '';
  source: string = 'network';
  scenario: string = '';
  mockRuleId: string = '';
  mockName: string = '';
  originalError: string = '';
  stale: boolean = false;
  truncated: boolean = false;
  request: NetworkRequest = {
    adapterId: '', interfaceId: '', url: '', method: 'GET', headers: [], body: '', traceId: ''
  };
  response: NetworkResponse = { status: 0, headers: [], body: '' };
}
/** Web 页面信息；放在契约层，避免面板模型在 Node 回归中拉入 ArkWeb。 */
export class WebPageInfo {
  url: string = '';
  title: string = '';
  pageHeight: number = 0;
  scrollY: number = 0;
  securityLevel: string = '';
  userAgent: string = '';
  customUserAgent: string = '';
  webId: number = -1;
  missing: string[] = [];
}
export type StorageKind = 'database' | 'preferences' | 'appstorage-v1' | 'appstorage-v2' | 'cache';
export type StorageOperation = 'set' | 'delete' | 'clear' | 'delete-resource';
export interface StorageQuery { offset: number; limit: number; filter: string; table?: string }
export interface StorageRow { key: string; value: string; type: string }
export interface StorageResource {
  id: string;
  kind: StorageKind;
  label: string;
  scope: string;
  writable: boolean;
  read(query: StorageQuery): Promise<StorageRow[]>;
  schema?(): Promise<StorageRow[]>;
  backup(): Promise<string>;
  mutate(operation: StorageOperation, key: string, value: string): Promise<void>;
  dispose(): Promise<void>;
}
export class StorageDescriptor {
  id: string = '';
  kind: StorageKind = 'preferences';
  label: string = '';
  scope: string = '';
  writable: boolean = false;
}
export class StoragePlan {
  id: string = '';
  resourceId: string = '';
  scope: string = '';
  operation: StorageOperation = 'clear';
  key: string = '';
  value: string = '';
  backup: boolean = false;
  expiresAt: number = 0;
}
export class StorageResult {
  resourceId: string = '';
  backup: string = '';
  status: string = 'completed';
}
export interface StateDefinition {
  id: string;
  label: string;
  componentId: string;
  model: 'V1' | 'V2';
  value: string;
  affectedComponents: string[];
  /** 宿主提供写回能力时才允许时间旅行；缺省时保持只读。 */
  apply?: (value: string) => void;
}
export class StateValue {
  value: string = '';
  timestamp: number = 0;
  replayable: boolean = true;
}
export class StateSample implements StateDefinition {
  id: string = '';
  label: string = '';
  componentId: string = '';
  model: 'V1' | 'V2' = 'V2';
  value: string = '';
  affectedComponents: string[] = [];
  updates: number = 0;
  layouts: number = 0;
  draws: number = 0;
  timestamp: number = 0;
  history: StateValue[] = [];
  canApply: boolean = false;
}
export interface DebugPluginContext {
  config(): ConfigSnapshot;
  logs(): RuntimeEvent[];
  network(): NetworkRecord[];
  record(text: string): void;
}
export interface DebugPlugin {
  id: string;
  version: number;
  label: string;
  order: number;
  permissions: string[];
  initialize(context: DebugPluginContext): Promise<void>;
  open(): Promise<void>;
  close(): Promise<void>;
  dispose(): Promise<void>;
  content(): Promise<string>;
}
export class PluginDescriptor {
  id: string = '';
  label: string = '';
  order: number = 0;
  permissions: string[] = [];
  status: string = 'registered';
  error: string = '';
}

export function copyEntries(values: ConfigEntry[]): ConfigEntry[] {
  return values.map((item: ConfigEntry): ConfigEntry => { return { key: item.key, value: item.value }; });
}
export function copyEnvironmentOverrides(values: EnvironmentOverride[]): EnvironmentOverride[] {
  return values.map((item: EnvironmentOverride): EnvironmentOverride => {
    const copy = new EnvironmentOverride();
    copy.environmentId = item.environmentId;
    copy.values = copyEntries(item.values);
    return copy;
  });
}
export function copySnapshot(value: ConfigSnapshot): ConfigSnapshot {
  const result = new ConfigSnapshot();
  result.environment = value.environment;
  result.version = value.version;
  result.values = copyEntries(value.values);
  result.overrides = copyEntries(value.overrides);
  result.environmentOverrides = copyEnvironmentOverrides(value.environmentOverrides);
  result.restart = copyEntries(value.restart);
  result.pending = copyEntries(value.pending);
  result.enabled = value.enabled;
  result.panel = value.panel;
  result.theme = value.theme;
  result.language = value.language;
  return result;
}
export function validId(value: string): boolean {
  return typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,95}$/.test(value);
}
export function validValue(value: ConfigValue): boolean {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.length <= 4096);
}
export function byteLength(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) { count++; } else if (code < 0x800) { count += 2; }
    else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xDC00 && text.charCodeAt(i + 1) <= 0xDFFF) { count += 4; i++; }
    else { count += 3; }
  }
  return count;
}
export function errorText(error: Error): string {
  return error.message || String(error);
}
export function bounded<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT')), milliseconds);
    promise.then((value: T) => { clearTimeout(timer); resolve(value); },
      (error: Error) => { clearTimeout(timer); reject(error); });
  });
}
