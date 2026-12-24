import { common } from '@kit.AbilityKit';
import { UIContext } from '@kit.ArkUI';
import { preferences, relationalStore } from '@kit.ArkData';
import { webview } from '@kit.ArkWeb';

// Host-owned structural contracts keep the production dependency graph free of HAR type imports.
export type Value = string | number | boolean;
export interface Entry { key: string; value: Value }
export interface Snapshot {
  environment: string; version: number; values: Entry[]; enabled: boolean; theme: string; language: string;
}
export interface ResetHook {
  id: string;
  prepare(previous: Snapshot, next: Snapshot): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}
export interface ConfigPort {
  getCurrentConfig(): Snapshot;
  get(key: string): Value | undefined;
  onReset(hook: ResetHook): () => void;
  subscribe(callback: (snapshot: Snapshot) => void): () => void;
  setFlag(key: string, value: Value): Promise<void>;
}
export interface Request {
  adapterId: string; interfaceId: string; url: string; method: string; headers: EntryHeader[]; body: string; traceId: string;
}
export interface EntryHeader { key: string; value: string }
export interface Response { status: number; headers: EntryHeader[]; body: string }
export interface Record {
  request: Request; response: Response; stale: boolean; source: string;
  configVersion: number; environment: string;
}
export interface Adapter {
  id: string; allowedOrigins: string[];
  send(request: Request, id: string): Promise<Response>;
  cancel(id?: string): void;
}
export interface Mock {
  interfaceId: string; scenario: string; response: Response; fallbackErrors: string[];
  error?: string; delayMs?: number;
}
export interface NetworkPort {
  registerAdapter(adapter: Adapter): () => void;
  registerMock(mock: Mock): () => void;
  selectScenario(id: string, scenario: string): void;
  request(request: Request): Promise<Record>;
  records(): Record[];
}
export interface Row { key: string; value: string; type: string }
export interface Query { offset: number; limit: number; filter: string }
export type StorageKind = 'database' | 'preferences' | 'appstorage-v1' | 'appstorage-v2' | 'cache';
export type Operation = 'set' | 'delete' | 'clear' | 'delete-resource';
export interface Resource {
  id: string; kind: StorageKind; label: string; scope: string; writable: boolean;
  read(query: Query): Promise<Row[]>;
  backup(): Promise<string>;
  mutate(operation: Operation, key: string, value: string): Promise<void>;
  dispose(): Promise<void>;
}
export interface Mapping { key: string; read(): Value; write(value: Value): void; remove(): void }
export interface Table {
  id: string; database: string; table: string; primaryKey: string; module: string; writable: boolean;
}
export interface StoragePort { register(resource: Resource): () => Promise<void> }
export interface StateDefinition {
  id: string; label: string; componentId: string; model: 'V1' | 'V2'; value: string; affectedComponents: string[];
  apply?: (value: string) => void;
}
export interface StatePort { register(value: StateDefinition): () => void; update(id: string, value: string): void }
export interface Event { text: string }
export interface PluginContext {
  config(): Snapshot; logs(): Event[]; network(): Record[]; record(text: string): void;
}
export interface Plugin {
  id: string; version: number; label: string; order: number; permissions: string[];
  initialize(context: PluginContext): Promise<void>; open(): Promise<void>; close(): Promise<void>;
  dispose(): Promise<void>; content(): Promise<string>;
}
export interface PluginPort { register(plugin: Plugin): Promise<void> }
/** 扩展快照的宿主侧结构；Kit 只按 JSON 字段消费，不依赖宿主类型。 */
export interface ExtensionFieldData { key: string; label: string; value: string; kind?: 'text' | 'code' }
export interface ExtensionRowData { key: string; value: string; type?: string }
export interface ExtensionActionData {
  id: string; label: string; danger?: boolean; primary?: boolean; confirm?: string;
}
export interface ExtensionSectionData {
  id: string; title: string;
  kind: 'status' | 'fields' | 'table' | 'code' | 'json' | 'notice' | 'actions';
  text?: string; fields?: ExtensionFieldData[]; columns?: string[]; rows?: ExtensionRowData[];
  actions?: ExtensionActionData[]; collapsed?: boolean;
}
export interface ExtensionSnapshotData {
  status?: string; subtitle?: string; sections: ExtensionSectionData[]; updatedAt?: number;
}
export interface ExtensionContextPort {
  config(): Snapshot; logs(limit: number): Event[]; network(limit: number): Record[];
  performance(): string; record(text: string): void;
}
/** 宿主自定义面板：render 由宿主 ArkUI Builder 提供，Kit 只负责固定容器承载。 */
export interface Extension {
  id: string; version: number; title: string; subtitle: string;
  group: 'request' | 'observe' | 'tools' | 'custom'; order: number; permissions: string[];
  render?: WrappedBuilder<[]>;
  initialize?(context: ExtensionContextPort): Promise<void>;
  snapshot?(): Promise<ExtensionSnapshotData>;
  action?(actionId: string, payload: string): Promise<ExtensionSnapshotData | void>;
  dispose?(): Promise<void>;
}
export interface ExtensionPort { register(extension: Extension): Promise<void> }
export interface EventsPort {
  mark(text: string): void;
  log(level: 'debug' | 'info' | 'warn' | 'error', module: string, text: string, traceId?: string): void;
}
export interface PerformancePort { recordTiming(name: string, durationMs: number, start: string, end: string): void }
export interface JournalPort { flush(): Promise<void> }
export interface WebRegistration {
  id: string; label: string; controller: webview.WebviewController; authorizedPages: string[]; traceId: string;
}
/** 宿主转发的资源摘要；未知字段用 -1，不伪造 0。 */
export interface WebResourceSample {
  url: string; method: string; status: number; durationMs: number; bytes: number;
}
export interface WebMockRequest { url: string; method: string }
export interface WebMockResponse {
  status: number; headers: EntryHeader[]; body: string; delayMs?: number; error?: string;
}
export interface WebPort {
  register(value: WebRegistration): () => Promise<void>;
  pageBegin(id: string): void; pageEnd(id: string): Promise<void>;
  ingestPageEvent(id: string, kind: string, payload: string): void;
  ingestResource(id: string, sample: WebResourceSample): void;
  intercept(id: string, request: WebMockRequest): WebMockResponse | undefined;
}
export interface Runtime {
  configuration: ConfigPort; network: NetworkPort; storage: StoragePort; states: StatePort;
  plugins: PluginPort; extensions: ExtensionPort; events: EventsPort; performance: PerformancePort; web: WebPort; journal: JournalPort;
  setEnabled(enabled: boolean): Promise<void>; report(error: Error): void; dispose(): Promise<void>;
}
export interface Overlay { open(): void; close(): void; handleBack(): boolean; dispose(): void }
export interface Options {
  scope: string; buildMode: string; buildId: string; allowed: boolean; startedAt: number;
  defaultEnvironment: string; environments: Environment[]; flags: Flag[];
  /** 消费者已声明 GET_NETWORK_INFO 时置 true；否则 RuntimeInfo 标记网络类型未知。 */
  networkInfoPermission?: boolean;
  faultLogExtension?: boolean;
  environmentAllowlist?: string[];
}
export interface Environment {
  id: string; label: string; values: Entry[];
  kind?: 'test' | 'staging' | 'prod' | 'custom'; description?: string; editableKeys?: string[];
}
export interface Flag { key: string; label: string; defaultValue: Value; effect: 'hot' | 'restart' | 'next-launch' }
export interface OverlayOptions { windowId: string; rootId: string; hiddenPages: string[]; presentationScope: string }
export interface KitModule {
  createDebugKit(context: common.UIAbilityContext, options: Options): Promise<Runtime | undefined>;
  attachDebugOverlay(runtime: Runtime, ui: UIContext, context: common.UIAbilityContext, options: OverlayOptions): Promise<Overlay>;
  createHttpNetworkAdapter(id: string, origins: string[]): Adapter;
  createPreferencesResource(id: string, name: string, module: string, store: preferences.Preferences,
    context: common.Context, writable: boolean, allowDelete: boolean): Resource;
  createDatabaseTableResource(store: relationalStore.RdbStore, registration: Table): Resource;
  createMappedStorageResource(id: string, kind: StorageKind, scope: string, mappings: Mapping[], writable: boolean): Resource;
  createCacheDirectoryResource(id: string, cacheDir: string, directory: string, writable: boolean): Resource;
}
