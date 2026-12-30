import { Configuration } from './Configuration';
import { KIT_VERSION } from './DebugKit';
import { EventStore, redact } from './EventStore';
import { MockRule, MockRuleCheckpoint, MockRuleEngine } from './MockRules';
import { bytesText, statusText } from './PanelLogic';
import {
  HeaderEntry, MockDefinition, MockStorage, NetworkAdapter, NetworkCondition, NetworkFilter, NetworkRecord, NetworkRequest,
  NetworkResponse, RuntimeEventContext, byteLength, errorText, validId
} from './RuntimeTypes';

class AdapterSlot {
  adapter: NetworkAdapter;
  origins: string[];
  active: boolean = true;
  constructor(adapter: NetworkAdapter) { this.adapter = adapter; this.origins = adapter.allowedOrigins.slice(); }
}
class ActiveRequest {
  slot: AdapterSlot;
  private stopped: Error | undefined;
  private interrupt: ((error: Error) => void) | undefined;
  private deadline: number;
  private delayTimer: number = -1;
  constructor(slot: AdapterSlot) {
    this.slot = slot;
    this.deadline = setTimeout(() => this.stop('TIMEOUT'), 15000);
  }
  stop(reason: string): void {
    if (this.stopped) { return; }
    this.stopped = new Error(reason);
    this.interrupt?.(this.stopped);
  }
  check(): void { if (this.stopped) { throw this.stopped; } }
  wait<T>(pending: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.interrupt = reject;
      pending.then(resolve, reject);
      if (this.stopped) { reject(this.stopped); }
    });
  }
  delay(ms: number): Promise<void> {
    return this.wait(new Promise<void>((resolve) => { this.delayTimer = setTimeout(resolve, ms); }));
  }
  close(): void {
    clearTimeout(this.deadline);
    if (this.delayTimer >= 0) { clearTimeout(this.delayTimer); }
    this.interrupt = undefined;
  }
}
interface HarPostData { mimeType: string; text: string }
interface HarContent { size: number; mimeType: string; text: string }
interface HarNameValue { name: string; value: string }
interface HarRequest {
  method: string; url: string; httpVersion: string; headers: HarNameValue[]; queryString: HarNameValue[];
  cookies: HarNameValue[]; headersSize: number; bodySize: number; postData: HarPostData;
}
interface HarResponse {
  status: number; statusText: string; httpVersion: string; headers: HarNameValue[]; cookies: HarNameValue[];
  content: HarContent; redirectURL: string; headersSize: number; bodySize: number;
}
interface HarTimings { send: number; wait: number; receive: number }
interface HarEntry {
  startedDateTime: string; time: number; request: HarRequest; response: HarResponse;
  timings: HarTimings; cache: Record<string, string>; _source: string; _stale: boolean;
  _truncated: boolean; _originalError: string; _id: string; _parentId: string;
  _mockRuleId: string; _mockName: string;
}
interface HarCreator { name: string; version: string }
interface HarLog { version: string; creator: HarCreator; entries: HarEntry[] }
interface HarFile { log: HarLog }

/** 导入侧只做字段存在性与范围校验，缺失字段按空处理，不补造协议信息。 */
interface HarImportNameValue { name?: string; value?: string }
interface HarImportPostData { text?: string }
interface HarImportContent { text?: string }
interface HarImportRequest { method?: string; url?: string; headers?: HarImportNameValue[]; postData?: HarImportPostData }
interface HarImportResponse { status?: number; headers?: HarImportNameValue[]; content?: HarImportContent }
interface HarImportEntry {
  startedDateTime?: string; time?: number; request?: HarImportRequest; response?: HarImportResponse;
}
interface HarImportLog { version?: string; entries?: HarImportEntry[] }
interface HarImportFile { log?: HarImportLog }

function headers(input: HeaderEntry[], sanitize: boolean): HeaderEntry[] {
  return input.slice(0, 64).map((entry: HeaderEntry): HeaderEntry => {
    return { key: entry.key.slice(0, 128), value: sanitize &&
      /authorization|cookie|token|secret|api[-_]?key/i.test(entry.key) ? '[redacted]' :
      (sanitize ? redact(entry.value) : entry.value).slice(0, 8192) };
  });
}
function copyRequest(input: NetworkRequest, sanitize: boolean = false): NetworkRequest {
  return { adapterId: input.adapterId, interfaceId: input.interfaceId,
    url: sanitize ? redact(input.url) : input.url, method: input.method,
    headers: headers(input.headers, sanitize), body: sanitize ? redact(input.body) : input.body,
    traceId: input.traceId };
}
function copyResponse(input: NetworkResponse, sanitize: boolean = false): NetworkResponse {
  return { status: input.status, headers: headers(input.headers, sanitize),
    body: sanitize ? redact(input.body) : input.body };
}
// HAR 1.2 uses name/value pairs, while the public adapter contract uses key/value.
function harHeaders(input: HeaderEntry[]): HarNameValue[] {
  return input.map((header: HeaderEntry): HarNameValue => { return { name: header.key, value: header.value }; });
}
function mimeType(input: HeaderEntry[]): string {
  return input.find((header: HeaderEntry) => header.key.toLowerCase() === 'content-type')?.value ?? '';
}
function decodePart(value: string): string {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}
// HAR 1.2 queryString 只从真实 URL 推导，不补造缺失参数。
function queryPairs(url: string): HarNameValue[] {
  const start = url.indexOf('?');
  if (start < 0) { return []; }
  const end = url.indexOf('#', start);
  const query = url.slice(start + 1, end < 0 ? url.length : end);
  const pairs: HarNameValue[] = [];
  for (const part of query.split('&')) {
    if (pairs.length >= 64) { break; }
    if (!part) { continue; }
    const split = part.indexOf('=');
    pairs.push({ name: decodePart(split < 0 ? part : part.slice(0, split)),
      value: decodePart(split < 0 ? '' : part.slice(split + 1)) });
  }
  return pairs;
}
// 敏感头已脱敏为 [redacted]，此时不把它解析成伪造的 Cookie 键值。
function cookiePairs(input: HeaderEntry[], headerName: string): HarNameValue[] {
  const pairs: HarNameValue[] = [];
  for (const header of input) {
    if (header.key.toLowerCase() !== headerName || pairs.length >= 32) { continue; }
    if (header.value === '[redacted]') { continue; }
    for (const part of header.value.split(';')) {
      if (pairs.length >= 32) { break; }
      const entry = part.trim();
      const split = entry.indexOf('=');
      if (split <= 0) { continue; }
      pairs.push({ name: entry.slice(0, split), value: entry.slice(split + 1) });
    }
  }
  return pairs;
}
function bodyBytes(body: string): number { return body ? byteLength(body) : 0; }
/** 导入头只保留合法名值，超限截断，非法行丢弃而不是整份失败。 */
function importHeaders(input: HarImportNameValue[] | undefined): HeaderEntry[] {
  const result: HeaderEntry[] = [];
  if (!input || !Array.isArray(input)) { return result; }
  for (const entry of input) {
    if (result.length >= 64) { break; }
    if (!entry || typeof entry.name !== 'string' || typeof entry.value !== 'string') { continue; }
    if (!/^[A-Za-z0-9-]{1,128}$/.test(entry.name) || /[\r\n]/.test(entry.value)) { continue; }
    result.push({ key: entry.name, value: entry.value.slice(0, 8192) });
  }
  return result;
}
function copyRecord(input: NetworkRecord, sanitize: boolean = false): NetworkRecord {
  const copy = new NetworkRecord();
  copy.id = input.id; copy.parentId = input.parentId; copy.timestamp = input.timestamp;
  copy.durationMs = input.durationMs; copy.configVersion = input.configVersion; copy.environment = input.environment;
  copy.source = input.source; copy.scenario = input.scenario; copy.originalError = redact(input.originalError);
  copy.mockRuleId = input.mockRuleId; copy.mockName = redact(input.mockName);
  copy.stale = input.stale; copy.truncated = input.truncated;
  copy.request = copyRequest(input.request, sanitize); copy.response = copyResponse(input.response, sanitize);
  return copy;
}

/** All traffic passes through explicitly registered adapters, never a global HTTP patch. */
export class Network {
  private configuration: Configuration;
  private events: EventStore;
  private adapters: Map<string, AdapterSlot> = new Map();
  private mocks: MockDefinition[] = [];
  private scenarios: Map<string, string> = new Map();
  private history: NetworkRecord[] = [];
  private active: Map<string, ActiveRequest> = new Map();
  private sequence: number = 0;
  private collecting: boolean = true;
  private generation: number = 0;
  private historyRevision: number = 0;
  private bytes: number = 0;
  private disposed: boolean = false;
  private clock: () => number;
  private monotonic: () => number;
  private condition: NetworkCondition = 'normal';
  private storage: MockStorage | undefined;
  private saveTimer: number = -1;
  private mockWrite: Promise<void> = Promise.resolve();
  private savedMockRules: MockRuleCheckpoint | undefined;
  private mockWriteSequence: number = 0;
  private mockRestoreError: string = '';
  readonly rules: MockRuleEngine = new MockRuleEngine();
  dropped: number = 0;

  constructor(configuration: Configuration, events: EventStore, clock: () => number = () => Date.now(),
    storage?: MockStorage, monotonic?: () => number) {
    this.configuration = configuration; this.events = events; this.clock = clock; this.storage = storage;
    this.monotonic = monotonic ?? clock;
  }
  registerAdapter(adapter: NetworkAdapter): () => void {
    if (this.disposed || !validId(adapter.id) || this.adapters.has(adapter.id) || this.adapters.size >= 32 ||
      adapter.allowedOrigins.length < 1 || adapter.allowedOrigins.length > 32 ||
      adapter.allowedOrigins.some((origin: string) => !/^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(origin))) {
      throw new Error('NETWORK_ADAPTER_REGISTRATION');
    }
    const slot = new AdapterSlot(adapter);
    this.adapters.set(adapter.id, slot);
    return () => {
      if (!slot.active) { return; }
      slot.active = false; this.adapters.delete(adapter.id);
      this.active.forEach((request: ActiveRequest) => {
        if (request.slot === slot) { request.stop('NETWORK_CANCELLED'); }
      });
      try { adapter.cancel(); } catch (error) { this.events.log('warn', 'network', errorText(error as Error)); }
    };
  }
  registerMock(definition: MockDefinition): () => void {
    this.validateMock(definition, false);
    const copy = this.mockCopy(definition);
    this.mocks.push(copy);
    return () => { this.mocks = this.mocks.filter((item: MockDefinition) => item !== copy); };
  }
  /** 面板内新增或覆盖模拟；覆盖只影响同一 interfaceId+scenario，不触碰其它规则。 */
  upsertMock(definition: MockDefinition): void {
    this.validateMock(definition, true);
    const copy = this.mockCopy(definition);
    const index = this.mocks.findIndex((item: MockDefinition) =>
      item.interfaceId === definition.interfaceId && item.scenario === definition.scenario);
    if (index >= 0) { this.mocks[index] = copy; } else { this.mocks.push(copy); }
    this.events.record('mock', 'upsert ' + definition.interfaceId + ':' + definition.scenario);
  }
  removeMock(interfaceId: string, scenario: string): void {
    const before = this.mocks.length;
    this.mocks = this.mocks.filter((item: MockDefinition) =>
      !(item.interfaceId === interfaceId && item.scenario === scenario));
    if (this.mocks.length === before) { throw new Error('MOCK_SCENARIO'); }
    this.scenarios.delete(interfaceId);
    this.events.record('mock', 'remove ' + interfaceId + ':' + scenario);
  }
  /** 从持久化文件恢复面板规则；失败只记录，不阻断调试运行时。 */
  async initializeMocks(): Promise<void> {
    if (!this.storage || this.disposed) { return; }
    try {
      const raw = await this.storage.read('mocks.json');
      if (raw && !this.disposed) {
        this.rules.load(raw, true);
        this.savedMockRules = new MockRuleCheckpoint(this.rules);
      }
    } catch (error) {
      this.mockRestoreError = '规则恢复失败：' + redact(errorText(error as Error));
      this.events.log('warn', 'mock', this.mockRestoreError);
    }
  }
  mockRestoreNotice(): string { return this.mockRestoreError; }
  mockEnabled(): boolean {
    return this.collecting && !this.disposed && this.configuration.get('mock.enabled') === true;
  }
  listMockRules(): MockRule[] { return this.rules.list(); }
  upsertMockRule(rule: MockRule): void {
    this.rules.upsert(rule);
    this.events.record('mock', 'upsert rule ' + rule.id + ' ' + rule.name);
    this.ensureMockEnabled();
    this.scheduleMockSave();
  }
  removeMockRule(id: string): void {
    this.rules.remove(id);
    this.events.record('mock', 'remove rule ' + id);
    this.scheduleMockSave();
  }
  setMockRuleEnabled(id: string, enabled: boolean): void {
    this.rules.setEnabled(id, enabled);
    this.events.record('mock', 'rule ' + id + ' enabled=' + enabled);
    this.scheduleMockSave();
  }
  importMockRules(text: string): number {
    const count = this.rules.load(text, false);
    this.ensureMockEnabled();
    this.scheduleMockSave();
    this.events.record('mock', 'import rules ' + count);
    return count;
  }
  /** 用户主动保存/导入规则即视为启用 Mock，不要求再手动打开全局开关。 */
  private ensureMockEnabled(): void {
    if (this.configuration.get('mock.enabled') === true) { return; }
    this.configuration.setFlag('mock.enabled', true).catch((error: Error) =>
      this.events.log('warn', 'mock', '自动启用 Mock 失败：' + redact(errorText(error))));
  }
  exportMockRules(): string { return this.rules.export(); }
  clearPanelMockRules(): void {
    this.rules.clearPanelRules();
    this.scheduleMockSave();
    this.events.record('mock', 'clear panel rules');
  }
  private scheduleMockSave(): void {
    if (!this.storage || this.disposed) { return; }
    if (this.saveTimer >= 0) { clearTimeout(this.saveTimer); }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = -1;
      this.flushMockRules().catch((error: Error) =>
        this.events.log('warn', 'mock', '规则保存失败：' + redact(errorText(error))));
    }, 300);
  }
  async flushMockRules(): Promise<boolean> {
    if (this.saveTimer >= 0) { clearTimeout(this.saveTimer); this.saveTimer = -1; }
    const storage = this.storage;
    if (!storage || this.disposed) { return false; }
    const snapshot = new MockRuleCheckpoint(this.rules);
    const sequence = ++this.mockWriteSequence;
    const write = this.mockWrite.then(async (): Promise<void> => {
      try {
        await storage.write('mocks.json', snapshot.raw);
        if (!this.disposed) { this.savedMockRules = snapshot; }
      } catch (error) {
        // 只回滚本次候选快照，保留后续编辑或尚未成功落盘的首份草稿。
        if (!this.disposed && sequence === this.mockWriteSequence && snapshot.isCurrent(this.rules)) {
          this.savedMockRules?.restore(this.rules);
        }
        throw new Error(errorText(error as Error));
      }
    });
    this.mockWrite = write.catch(() => {});
    await write;
    this.mockRestoreError = '';
    return true;
  }
  private mockCopy(definition: MockDefinition): MockDefinition {
    return { interfaceId: definition.interfaceId, scenario: definition.scenario,
      response: copyResponse(definition.response), fallbackErrors: definition.fallbackErrors.slice(),
      error: definition.error, delayMs: definition.delayMs };
  }
  private validateMock(definition: MockDefinition, replace: boolean): void {
    if (!validId(definition.interfaceId) || !validId(definition.scenario) || this.mocks.length >= 128 ||
      byteLength(definition.response.body) > 65536 || definition.fallbackErrors.length > 16 ||
      (definition.delayMs !== undefined && (definition.delayMs < 0 || definition.delayMs > 10000)) ||
      (!replace && this.mocks.some((item: MockDefinition) =>
        item.interfaceId === definition.interfaceId && item.scenario === definition.scenario))) {
      throw new Error('MOCK_REGISTRATION');
    }
  }
  setCondition(condition: NetworkCondition): void {
    if (condition !== 'normal' && condition !== 'slow' && condition !== 'offline') {
      throw new Error('NETWORK_CONDITION');
    }
    this.condition = condition;
    this.events.record('network', 'condition=' + condition);
  }
  currentCondition(): NetworkCondition { return this.condition; }
  listScenarios(): string[] {
    return this.mocks.map((item: MockDefinition) => item.interfaceId + ':' + item.scenario);
  }
  selectScenario(interfaceId: string, scenario: string): void {
    if (!this.mocks.some((item: MockDefinition) => item.interfaceId === interfaceId && item.scenario === scenario)) {
      throw new Error('MOCK_SCENARIO');
    }
    this.scenarios.set(interfaceId, scenario);
    this.events.record('mock', interfaceId + ':' + scenario);
  }
  async request(request: NetworkRequest, parentId: string = ''): Promise<NetworkRecord> {
    if (this.disposed) { throw new Error('NETWORK_DISPOSED'); }
    if (this.active.size >= 16) { throw new Error('NETWORK_QUEUE_LIMIT'); }
    const slot = this.adapters.get(request.adapterId);
    if (!slot?.active) { throw new Error('NETWORK_ADAPTER_MISSING'); }
    this.validate(request, slot);
    const started = this.monotonic();
    const context: RuntimeEventContext = { windowId: request.context?.windowId, page: request.context?.page };
    const snapshot = this.configuration.freeze();
    const generation = this.generation, collecting = this.collecting, condition = this.condition;
    const enabled = this.mockEnabled();
    const fallback = enabled && snapshot.values.find((entry) => entry.key === 'mock.fallback')?.value === true;
    const mock = this.mocks.find((item: MockDefinition) =>
      item.interfaceId === request.interfaceId && item.scenario === this.scenarios.get(request.interfaceId));
    const result = new NetworkRecord();
    result.id = 'request-' + ++this.sequence; result.parentId = parentId; result.timestamp = this.clock();
    result.configVersion = snapshot.version; result.environment = snapshot.environment;
    result.request = copyRequest(request); result.scenario = mock?.scenario ?? '';
    const active = new ActiveRequest(slot);
    this.active.set(result.id, active);
    const stillEnabled = (): boolean => enabled && generation === this.generation && this.mockEnabled();
    const mayMock = (): boolean => stillEnabled() &&
      this.configuration.getCurrentConfig().version === snapshot.version;
    let reason: string | undefined = undefined;
    const selectRule = (previous?: MockRule): MockRule | undefined => {
      const eligible = mayMock();
      if (reason === undefined) {
        const next = eligible ? this.rules.match(result.request) : undefined;
        // 只有同一条规则在有效配置下耗尽次数，才允许按原约定转为真实请求。
        if (previous && !next && !(eligible && this.rules.isExhausted(previous))) {
          result.source = 'rule'; result.mockRuleId = previous.id; result.mockName = previous.name;
          throw new Error('NETWORK_MOCK_INVALIDATED');
        }
        return next;
      }
      if (!eligible || !fallback || this.configuration.get('mock.fallback') !== true ||
        /AUTH|BUSINESS|401|403/.test(reason)) { return undefined; }
      return this.rules.matchFallback(result.request, reason);
    };
    try {
      if (condition === 'offline') { throw new Error('NETWORK_OFFLINE'); }
      const scenario = enabled ? mock : undefined;
      let rule = scenario ? undefined : selectRule();
      if (condition === 'slow') { await active.delay(800); active.check(); }
      if (scenario) {
        result.source = 'mock';
        if (scenario.delayMs && stillEnabled()) {
          await active.delay(scenario.delayMs); active.check();
        }
        // 场景没有次数预算；普通配置换代仍返回原响应，由 stale 告知宿主不要回写。
        if (!stillEnabled()) { throw new Error('NETWORK_MOCK_INVALIDATED'); }
        if (scenario.error) { throw new Error(scenario.error); }
        result.response = copyResponse(scenario.response);
      } else {
        if (condition === 'slow') { rule = selectRule(rule); }
        while (true) {
          if (rule) {
            if (rule.response.delayMs) {
              await active.delay(rule.response.delayMs); active.check();
              // 等待期间 Web 或其它请求可能已耗尽该规则，重新匹配后再计数。
              const current = selectRule(rule);
              if (current !== rule) { rule = current; continue; }
            }
            this.rules.hit(rule);
            result.source = reason !== undefined ? 'fallback' : 'rule'; result.mockRuleId = rule.id; result.mockName = rule.name;
            if (rule.response.error) { throw new Error(rule.response.error); }
            result.response = copyResponse({ status: rule.response.status, headers: rule.response.headers,
              body: rule.response.body });
            break;
          }
          if (reason !== undefined) { throw new Error(reason); }
          try {
            const response = await active.wait(slot.adapter.send(copyRequest(result.request), result.id));
            active.check(); result.response = response;
            break;
          } catch (error) {
            active.check();
            reason = errorText(error as Error); result.originalError = reason;
            rule = selectRule();
          }
        }
      }
      if (!Number.isInteger(result.response.status) || result.response.status < 100 ||
        result.response.status > 599 || typeof result.response.body !== 'string' ||
        byteLength(result.response.body) > 2097152) { throw new Error('NETWORK_RESPONSE_LIMIT'); }
      return result;
    } catch (error) {
      result.originalError = errorText(error as Error);
      active.stop(result.originalError);
      if (slot.active) {
        try { slot.adapter.cancel(result.id); } catch (_) { /* 保留请求的原始错误。 */ }
      }
      throw new Error(result.originalError);
    } finally {
      active.close();
      this.active.delete(result.id);
      result.durationMs = Math.max(0, this.monotonic() - started);
      result.stale = this.configuration.getCurrentConfig().version !== snapshot.version;
      if (collecting && this.collecting && generation === this.generation) {
        this.store(result);
        this.events.record('network', result.request.method + ' ' + redact(result.request.url) + ' → ' +
          result.response.status + ' (' + result.source + (result.stale ? ', stale' : '') + ')',
          result.request.traceId, result.id, 'info', this.events.module, context);
      }
    }
  }
  private validate(request: NetworkRequest, slot: AdapterSlot): void {
    const match = /^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?(?=\/|\?|$)/.exec(request.url);
    if (!match || !slot.origins.includes(match[0]) || /[\r\n]/.test(request.url) ||
      request.url.includes('#') || request.url.length > 4096) { throw new Error('NETWORK_ORIGIN_DENIED'); }
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(request.method) ||
      request.headers.length > 64 || byteLength(request.body) > 65536 ||
      request.headers.some((header: HeaderEntry) => !/^[A-Za-z0-9-]{1,128}$/.test(header.key) ||
        /[\r\n]/.test(header.value) || header.value.length > 8192)) { throw new Error('NETWORK_REQUEST_INVALID'); }
  }
  async replay(id: string, request: NetworkRequest, confirmed: boolean): Promise<NetworkRecord> {
    if (!confirmed) { throw new Error('REPLAY_CONFIRMATION_REQUIRED'); }
    if (!this.history.some((record: NetworkRecord) => record.id === id)) { throw new Error('REPLAY_RECORD_MISSING'); }
    if (JSON.stringify(request).includes('[redacted]')) { throw new Error('REPLAY_REENTER_REDACTED_FIELDS'); }
    return this.request(request, id);
  }
  records(filter?: NetworkFilter): NetworkRecord[] {
    return this.history.filter((record: NetworkRecord) =>
      (!filter?.query || (record.request.url + record.request.body + record.response.body).includes(filter.query)) &&
      (filter?.status === undefined || record.response.status === filter.status) &&
      (!filter?.domain || record.request.url.split('/')[2] === filter.domain) &&
      (!filter?.path || record.request.url.includes(filter.path))).map((record: NetworkRecord) => copyRecord(record));
  }
  /** @internal 面板用来判断是否需要重建历史快照。 */
  snapshotRevision(): number { return this.historyRevision; }
  setCollecting(collecting: boolean): void { this.generation++; this.collecting = collecting; }
  /** 导入外部 HAR 1.x：只登记为历史记录，来源标记 har，不重放、不注册适配器。 */
  importHar(text: string): number {
    if (this.disposed) { throw new Error('NETWORK_DISPOSED'); }
    if (byteLength(text) > 8388608) { throw new Error('HAR_LIMIT'); }
    let file: HarImportFile;
    try { file = JSON.parse(text) as HarImportFile; } catch (_) { throw new Error('HAR_FORMAT'); }
    const log = file?.log;
    const entries = log?.entries;
    if (!log || typeof log.version !== 'string' || !log.version.startsWith('1.') || !Array.isArray(entries)) {
      throw new Error('HAR_FORMAT');
    }
    const snapshot = this.configuration.getCurrentConfig();
    const limit = Math.min(entries.length, 200);
    let imported = 0;
    for (let index = 0; index < limit; index++) {
      const entry = entries[index];
      if (!entry || !entry.request || !entry.response) { continue; }
      const url = entry.request.url, method = entry.request.method, status = entry.response.status;
      if (typeof url !== 'string' || typeof method !== 'string' || typeof status !== 'number') { continue; }
      if (url.length > 4096 || /[\r\n]/.test(url) ||
        !/^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?=\/|\?|$)/.test(url)) { continue; }
      if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) { continue; }
      if (!Number.isInteger(status) || status < 100 || status > 599) { continue; }
      const requestBody = entry.request.postData?.text ?? '';
      const responseBody = entry.response.content?.text ?? '';
      if (typeof requestBody !== 'string' || typeof responseBody !== 'string') { continue; }
      const record = new NetworkRecord();
      record.id = 'har-' + ++this.sequence;
      record.timestamp = typeof entry.startedDateTime === 'string' ? Date.parse(entry.startedDateTime) : NaN;
      if (!Number.isFinite(record.timestamp)) { record.timestamp = this.clock(); }
      record.durationMs = typeof entry.time === 'number' && Number.isFinite(entry.time) ? Math.max(0, entry.time) : 0;
      record.source = 'har';
      record.configVersion = snapshot.version;
      record.environment = snapshot.environment;
      record.request = {
        adapterId: '', interfaceId: '', url: url, method: method,
        headers: importHeaders(entry.request.headers),
        body: requestBody.slice(0, 65536), traceId: ''
      };
      record.response = {
        status: status, headers: importHeaders(entry.response.headers),
        body: responseBody.slice(0, 2097152)
      };
      this.store(record);
      imported++;
    }
    this.events.record('network', 'import har ' + imported + ' entries');
    return imported;
  }
  adapterIds(): string[] { return Array.from(this.adapters.keys()); }
  /** 宿主转发的 Web 资源摘要；只记录 URL/方法/状态/耗时，不含头与正文。 */
  ingestWebResource(url: string, method: string, status: number, durationMs: number, bytes: number): void {
    if (this.disposed || !/^https?:\/\//.test(url) || url.length > 4096) { return; }
    const record = new NetworkRecord();
    record.id = 'web-' + ++this.sequence; record.timestamp = this.clock();
    record.durationMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : -1;
    record.source = 'web'; record.environment = this.configuration.getCurrentConfig().environment;
    record.configVersion = this.configuration.getCurrentConfig().version;
    record.request = { adapterId: 'web', interfaceId: '', url: url, method: method.slice(0, 16),
      headers: [], body: '', traceId: '' };
    record.response = { status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0,
      headers: [], body: '' };
    record.truncated = false;
    this.store(record);
    this.events.record('network', 'web ' + method + ' ' + redact(url) + ' → ' + statusText(record.response.status) +
      ' (' + bytesText(bytes) + ')');
  }
  mockScenarios(): string[] { return this.mocks.map((mock: MockDefinition) => mock.interfaceId + ':' + mock.scenario); }
  /** 面板只读快照；修改仍走 upsertMock/removeMock。 */
  listMockDefinitions(): MockDefinition[] { return this.mocks.slice(); }
  private store(record: NetworkRecord): void {
    if (this.disposed) { return; }
    this.historyRevision++;
    const copy = copyRecord(record, true);
    copy.truncated = record.request.body.length > 16384 || record.response.body.length > 16384;
    copy.request.body = copy.request.body.slice(0, 16384);
    copy.response.body = copy.response.body.slice(0, 16384);
    const size = byteLength(JSON.stringify(copy));
    while (this.history.length && (this.history.length >= 200 || this.bytes + size > 2097152)) {
      const first = this.history.shift();
      if (first) { this.bytes -= byteLength(JSON.stringify(first)); this.dropped++; }
    }
    if (size > 2097152) { this.dropped++; return; }
    this.history.push(copy); this.bytes += size;
  }
  exportHar(): string {
    const file: HarFile = { log: { version: '1.2', creator: { name: 'QualLens Debug Kit', version: KIT_VERSION },
      entries: this.history.map((record: NetworkRecord): HarEntry => {
        return { startedDateTime: new Date(record.timestamp).toISOString(), time: record.durationMs,
          request: { method: record.request.method, url: record.request.url, httpVersion: '',
            headers: harHeaders(record.request.headers), queryString: queryPairs(record.request.url),
            cookies: cookiePairs(record.request.headers, 'cookie'),
            headersSize: -1, bodySize: bodyBytes(record.request.body),
            postData: { mimeType: mimeType(record.request.headers), text: record.request.body } },
          response: { status: record.response.status, statusText: '', httpVersion: '',
            headers: harHeaders(record.response.headers),
            cookies: cookiePairs(record.response.headers, 'set-cookie'),
            content: { size: bodyBytes(record.response.body), mimeType: mimeType(record.response.headers),
              text: record.response.body },
            redirectURL: '', headersSize: -1, bodySize: bodyBytes(record.response.body) },
          timings: { send: 0, wait: record.durationMs, receive: 0 }, cache: {},
          _source: record.source, _stale: record.stale, _truncated: record.truncated,
          _originalError: record.originalError, _id: record.id, _parentId: record.parentId,
          _mockRuleId: record.mockRuleId, _mockName: record.mockName };
      }) } };
    return JSON.stringify(file);
  }
  dispose(): void {
    this.disposed = true;
    this.historyRevision++;
    if (this.saveTimer >= 0) { clearTimeout(this.saveTimer); this.saveTimer = -1; }
    this.active.forEach((request: ActiveRequest) => request.stop('NETWORK_CANCELLED'));
    this.adapters.forEach((slot: AdapterSlot) => {
      slot.active = false;
      try { slot.adapter.cancel(); } catch (_) { /* Cancellation continues for other adapters. */ }
    });
    this.adapters.clear(); this.mocks = []; this.scenarios.clear(); this.history = []; this.bytes = 0;
    this.savedMockRules = undefined;
    this.rules.clearAll();
  }
}
