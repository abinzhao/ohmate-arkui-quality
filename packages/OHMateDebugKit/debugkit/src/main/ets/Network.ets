import { Configuration } from './Configuration';
import { EventStore, redact } from './EventStore';
import {
  HeaderEntry, MockDefinition, NetworkAdapter, NetworkCondition, NetworkFilter, NetworkRecord, NetworkRequest,
  NetworkResponse, bounded, byteLength, errorText, validId
} from './RuntimeTypes';

class AdapterSlot {
  adapter: NetworkAdapter;
  origins: string[];
  active: boolean = true;
  constructor(adapter: NetworkAdapter) { this.adapter = adapter; this.origins = adapter.allowedOrigins.slice(); }
}
class ActiveRequest {
  slot: AdapterSlot;
  reject: (error: Error) => void;
  constructor(slot: AdapterSlot, reject: (error: Error) => void) { this.slot = slot; this.reject = reject; }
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
}
interface HarCreator { name: string; version: string }
interface HarLog { version: string; creator: HarCreator; entries: HarEntry[] }
interface HarFile { log: HarLog }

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
function copyRecord(input: NetworkRecord, sanitize: boolean = false): NetworkRecord {
  const copy = new NetworkRecord();
  copy.id = input.id; copy.parentId = input.parentId; copy.timestamp = input.timestamp;
  copy.durationMs = input.durationMs; copy.configVersion = input.configVersion; copy.environment = input.environment;
  copy.source = input.source; copy.scenario = input.scenario; copy.originalError = redact(input.originalError);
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
  private bytes: number = 0;
  private disposed: boolean = false;
  private clock: () => number;
  private condition: NetworkCondition = 'normal';
  dropped: number = 0;

  constructor(configuration: Configuration, events: EventStore, clock: () => number = () => Date.now()) {
    this.configuration = configuration; this.events = events; this.clock = clock;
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
      try { adapter.cancel(); } catch (error) { this.events.log('warn', 'network', errorText(error as Error)); }
      this.active.forEach((request: ActiveRequest) => {
        if (request.slot === slot) { request.reject(new Error('NETWORK_CANCELLED')); }
      });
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
    const snapshot = this.configuration.freeze();
    const generation = this.generation, collecting = this.collecting, condition = this.condition;
    const enabled = collecting && snapshot.values.find((entry) => entry.key === 'mock.enabled')?.value === true;
    const fallback = collecting && snapshot.values.find((entry) => entry.key === 'mock.fallback')?.value === true;
    const mock = this.mocks.find((item: MockDefinition) =>
      item.interfaceId === request.interfaceId && item.scenario === this.scenarios.get(request.interfaceId));
    const result = new NetworkRecord();
    result.id = 'request-' + ++this.sequence; result.parentId = parentId; result.timestamp = this.clock();
    result.configVersion = snapshot.version; result.environment = snapshot.environment;
    result.request = copyRequest(request); result.scenario = mock?.scenario ?? '';
    const cancel = new Promise<NetworkResponse>((_resolve, reject) => {
      this.active.set(result.id, new ActiveRequest(slot, reject));
    });
    const operation = async (): Promise<NetworkResponse> => {
      // 条件只作用于显式适配器链路；不修改系统网络或其它应用。
      if (condition === 'offline') { throw new Error('NETWORK_OFFLINE'); }
      if (condition === 'slow') { await new Promise<void>((resolve) => setTimeout(resolve, 800)); }
      if (enabled && mock) {
        result.source = 'mock';
        return this.mockResponse(mock);
      }
      try { return await slot.adapter.send(copyRequest(request), result.id); } catch (error) {
        const reason = errorText(error as Error);
        result.originalError = reason;
        if (fallback && mock && mock.fallbackErrors.includes(reason) && !/AUTH|BUSINESS|401|403/.test(reason)) {
          result.source = 'fallback';
          return this.mockResponse(mock);
        }
        throw new Error(errorText(error as Error));
      }
    };
    try {
      result.response = await bounded(Promise.race([operation(), cancel]), 15000);
      if (!slot.active || this.disposed) { throw new Error('NETWORK_CANCELLED'); }
      if (!Number.isInteger(result.response.status) || result.response.status < 100 ||
        result.response.status > 599 || typeof result.response.body !== 'string' ||
        byteLength(result.response.body) > 2097152) { throw new Error('NETWORK_RESPONSE_LIMIT'); }
      return result;
    } catch (error) {
      result.originalError = errorText(error as Error);
      try { slot.adapter.cancel(result.id); } catch (_) { /* Preserve the request error. */ }
      throw new Error(errorText(error as Error));
    } finally {
      this.active.delete(result.id);
      result.durationMs = Math.max(0, this.clock() - result.timestamp);
      result.stale = this.configuration.getCurrentConfig().version !== snapshot.version;
      if (collecting && this.collecting && generation === this.generation) {
        this.store(result);
        this.events.record('network', request.method + ' ' + redact(request.url) + ' → ' +
          result.response.status + ' (' + result.source + (result.stale ? ', stale' : '') + ')',
        request.traceId, result.id);
      }
    }
  }
  private async mockResponse(mock: MockDefinition): Promise<NetworkResponse> {
    if (mock.delayMs) { await new Promise<void>((resolve) => setTimeout(resolve, mock.delayMs)); }
    if (mock.error) { throw new Error(mock.error); }
    return copyResponse(mock.response);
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
  setCollecting(collecting: boolean): void { this.generation++; this.collecting = collecting; }
  adapterIds(): string[] { return Array.from(this.adapters.keys()); }
  mockScenarios(): string[] { return this.mocks.map((mock: MockDefinition) => mock.interfaceId + ':' + mock.scenario); }
  private store(record: NetworkRecord): void {
    if (this.disposed) { return; }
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
    const file: HarFile = { log: { version: '1.2', creator: { name: 'OHMate Debug Kit', version: '0.1.0' },
      entries: this.history.map((record: NetworkRecord): HarEntry => {
        return { startedDateTime: new Date(record.timestamp).toISOString(), time: record.durationMs,
          request: { method: record.request.method, url: record.request.url, httpVersion: '',
            headers: harHeaders(record.request.headers), queryString: [], cookies: [], headersSize: -1, bodySize: -1,
            postData: { mimeType: mimeType(record.request.headers), text: record.request.body } },
          response: { status: record.response.status, statusText: '', httpVersion: '', headers: harHeaders(record.response.headers),
            cookies: [], content: { size: -1, mimeType: mimeType(record.response.headers), text: record.response.body },
            redirectURL: '', headersSize: -1, bodySize: -1 },
          timings: { send: 0, wait: record.durationMs, receive: 0 }, cache: {},
          _source: record.source, _stale: record.stale, _truncated: record.truncated,
          _originalError: record.originalError, _id: record.id, _parentId: record.parentId };
      }) } };
    return JSON.stringify(file);
  }
  dispose(): void {
    this.disposed = true;
    this.active.forEach((request: ActiveRequest) => request.reject(new Error('NETWORK_CANCELLED')));
    this.adapters.forEach((slot: AdapterSlot) => {
      slot.active = false;
      try { slot.adapter.cancel(); } catch (_) { /* Cancellation continues for other adapters. */ }
    });
    this.adapters.clear(); this.mocks = []; this.scenarios.clear(); this.history = []; this.bytes = 0;
  }
}
