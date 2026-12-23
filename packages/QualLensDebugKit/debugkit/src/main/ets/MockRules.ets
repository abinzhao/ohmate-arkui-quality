import { HeaderEntry, NetworkRequest, NetworkResponse, byteLength, validId } from './RuntimeTypes';

export interface MockMatch {
  interfaceId?: string;
  method?: string;
  /** 支持 * 通配；不含正则。 */
  urlPattern?: string;
  queryContains?: string;
  bodyContains?: string;
  headerContains?: HeaderEntry[];
}

export interface MockResponseSpec {
  status: number;
  headers: HeaderEntry[];
  body: string;
  delayMs?: number;
  error?: string;
}

export class MockRule {
  id: string = '';
  name: string = '';
  enabled: boolean = true;
  priority: number = 0;
  match: MockMatch = {};
  response: MockResponseSpec = { status: 200, headers: [], body: '' };
  fallbackErrors: string[] = [];
  maxHits?: number;
  hits: number = 0;
  lastHitAt: number = 0;
  source: string = 'panel';
  createdAt: number = 0;
  updatedAt: number = 0;
}

class MockRuleFile {
  schemaVersion: number = 1;
  rules: MockRule[] = [];
}

const MOCK_FILE_BYTES: number = 256 * 1024;
function serializePanelRules(rules: MockRule[]): string {
  const file = new MockRuleFile();
  file.rules = rules.filter((rule: MockRule) => rule.source === 'panel');
  const raw = JSON.stringify(file);
  if (byteLength(raw) > MOCK_FILE_BYTES) { throw new Error('MOCK_RULE_FILE_LIMIT'); }
  return raw;
}

function copyHeaders(values: HeaderEntry[]): HeaderEntry[] {
  return values.slice(0, 64).map((entry: HeaderEntry): HeaderEntry => {
    return { key: entry.key.slice(0, 128), value: entry.value.slice(0, 8192) };
  });
}
function copyMatch(value: MockMatch): MockMatch {
  return { interfaceId: value.interfaceId, method: value.method, urlPattern: value.urlPattern,
    queryContains: value.queryContains, bodyContains: value.bodyContains,
    headerContains: value.headerContains ? copyHeaders(value.headerContains) : undefined };
}
function copyResponse(value: MockResponseSpec): MockResponseSpec {
  return { status: value.status, headers: copyHeaders(value.headers), body: value.body,
    delayMs: value.delayMs, error: value.error };
}
export function copyMockRule(rule: MockRule): MockRule {
  const copy = new MockRule();
  copy.id = rule.id; copy.name = rule.name; copy.enabled = rule.enabled; copy.priority = rule.priority;
  copy.match = copyMatch(rule.match); copy.response = copyResponse(rule.response);
  copy.fallbackErrors = rule.fallbackErrors.slice(0, 16); copy.maxHits = rule.maxHits;
  copy.hits = rule.hits; copy.lastHitAt = rule.lastHitAt; copy.source = rule.source;
  copy.createdAt = rule.createdAt; copy.updatedAt = rule.updatedAt;
  return copy;
}
/** 通配只支持 *，最多 2 个；不使用正则，避免用户输入造成回溯风险。 */
export function wildcardMatch(pattern: string, text: string): boolean {
  const value = pattern.trim();
  if (!value) { return true; }
  if (!value.includes('*')) { return text.includes(value); }
  if (value.split('*').length > 3) { return false; }
  const parts = value.split('*');
  let offset = 0;
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (!part) { continue; }
    const found = text.indexOf(part, offset);
    if (found < 0) { return false; }
    if (index === 0 && !value.startsWith('*') && found !== 0) { return false; }
    offset = found + part.length;
  }
  return value.endsWith('*') || offset === text.length;
}
function queryOf(url: string): string {
  const start = url.indexOf('?');
  if (start < 0) { return ''; }
  const end = url.indexOf('#', start);
  return url.slice(start + 1, end < 0 ? url.length : end);
}
function headerMatches(required: HeaderEntry[] | undefined, headers: HeaderEntry[]): boolean {
  if (!required || !required.length) { return true; }
  for (const rule of required) {
    const found = headers.find((entry: HeaderEntry) => entry.key.toLowerCase() === rule.key.toLowerCase());
    if (!found || !found.value.toLowerCase().includes(rule.value.toLowerCase())) { return false; }
  }
  return true;
}
export function matchesMockRule(rule: MockRule, request: NetworkRequest): boolean {
  if (!rule.enabled || (rule.maxHits !== undefined && rule.hits >= rule.maxHits)) { return false; }
  if (rule.match.interfaceId && rule.match.interfaceId !== request.interfaceId) { return false; }
  if (rule.match.method && rule.match.method.toUpperCase() !== request.method.toUpperCase()) { return false; }
  if (rule.match.urlPattern) {
    const path = request.url.split(/[?#]/)[0];
    if (!wildcardMatch(rule.match.urlPattern, request.url) && !wildcardMatch(rule.match.urlPattern, path)) {
      return false;
    }
  }
  if (rule.match.queryContains &&
    !queryOf(request.url).toLowerCase().includes(rule.match.queryContains.toLowerCase())) { return false; }
  if (rule.match.bodyContains &&
    !request.body.toLowerCase().includes(rule.match.bodyContains.toLowerCase())) { return false; }
  return headerMatches(rule.match.headerContains, request.headers);
}
function validHeaderRule(values: HeaderEntry[] | undefined): boolean {
  if (!values) { return true; }
  return values.length <= 8 && values.every((entry: HeaderEntry) =>
    entry && typeof entry.key === 'string' && typeof entry.value === 'string' &&
    entry.key.length > 0 && entry.key.length <= 128 && entry.value.length <= 2048);
}
function validateRule(rule: MockRule): void {
  if (!rule || !validId(rule.id) || typeof rule.name !== 'string' || rule.name.length === 0 ||
    rule.name.length > 128 || !Number.isFinite(rule.priority) || rule.priority < -1000 || rule.priority > 1000 ||
    !rule.match || !rule.response || !Number.isInteger(rule.response.status) ||
    rule.response.status < 100 || rule.response.status > 599 ||
    typeof rule.response.body !== 'string' || byteLength(rule.response.body) > 65536 ||
    (rule.response.delayMs !== undefined && (!Number.isFinite(rule.response.delayMs) ||
      rule.response.delayMs < 0 || rule.response.delayMs > 10000)) ||
    (rule.response.error !== undefined && typeof rule.response.error !== 'string') ||
    (rule.match.urlPattern !== undefined && (typeof rule.match.urlPattern !== 'string' ||
      rule.match.urlPattern.length > 2048)) ||
    (rule.match.interfaceId !== undefined && typeof rule.match.interfaceId !== 'string') ||
    (rule.match.method !== undefined && typeof rule.match.method !== 'string') ||
    (rule.match.bodyContains !== undefined && (typeof rule.match.bodyContains !== 'string' ||
      rule.match.bodyContains.length > 2048)) ||
    (rule.match.queryContains !== undefined && (typeof rule.match.queryContains !== 'string' ||
      rule.match.queryContains.length > 2048)) ||
    !validHeaderRule(rule.match.headerContains) ||
    (rule.maxHits !== undefined && (!Number.isInteger(rule.maxHits) || rule.maxHits < 1 || rule.maxHits > 100000))) {
    throw new Error('MOCK_RULE_INVALID');
  }
}

/** 规则引擎只负责匹配；请求是否经过 Kit 由 Network/WebDebug 的接入点决定。 */
export class MockRuleEngine {
  private rules: MockRule[] = [];
  list(): MockRule[] { return this.rules.map((rule: MockRule) => copyMockRule(rule)); }
  panelRules(): MockRule[] { return this.rules.filter((rule: MockRule) => rule.source === 'panel'); }
  upsert(rule: MockRule): void {
    validateRule(rule);
    const copy = copyMockRule(rule);
    copy.updatedAt = Date.now();
    const next = this.rules.slice();
    const index = next.findIndex((item: MockRule) => item.id === copy.id);
    if (index >= 0) {
      const previous = next[index];
      if (previous.source === 'host' && copy.source !== 'host') { throw new Error('MOCK_HOST_RULE_READONLY'); }
      copy.createdAt = previous.createdAt;
      copy.hits = previous.hits;
      copy.lastHitAt = previous.lastHitAt;
      next[index] = copy;
    } else {
      if (this.rules.length >= 128) { throw new Error('MOCK_RULE_LIMIT'); }
      if (!copy.createdAt) { copy.createdAt = copy.updatedAt; }
      next.push(copy);
    }
    if (copy.source === 'panel') { serializePanelRules(next); }
    this.rules = next;
  }
  remove(id: string): void {
    const rule = this.rules.find((item: MockRule) => item.id === id);
    if (!rule) { throw new Error('MOCK_RULE_MISSING'); }
    if (rule.source === 'host') { throw new Error('MOCK_HOST_RULE_READONLY'); }
    this.rules = this.rules.filter((item: MockRule) => item.id !== id);
  }
  setEnabled(id: string, enabled: boolean): void {
    const rule = this.rules.find((item: MockRule) => item.id === id);
    if (!rule) { throw new Error('MOCK_RULE_MISSING'); }
    if (rule.source === 'host') { throw new Error('MOCK_HOST_RULE_READONLY'); }
    const next = copyMockRule(rule);
    next.enabled = enabled; next.updatedAt = Date.now();
    const rules = this.rules.map((item: MockRule) => item === rule ? next : item);
    serializePanelRules(rules);
    this.rules = rules;
  }
  match(request: NetworkRequest): MockRule | undefined {
    const sorted = this.rules.slice().sort((a: MockRule, b: MockRule) =>
      b.priority - a.priority || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    return sorted.find((rule: MockRule) => matchesMockRule(rule, request));
  }
  matchFallback(request: NetworkRequest, reason: string): MockRule | undefined {
    const sorted = this.rules.slice().sort((a: MockRule, b: MockRule) =>
      b.priority - a.priority || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    return sorted.find((rule: MockRule) => rule.fallbackErrors.includes(reason) && matchesMockRule(rule, request));
  }
  isExhausted(rule: MockRule): boolean {
    return rule.maxHits !== undefined && rule.hits >= rule.maxHits && this.rules.includes(rule);
  }
  hit(rule: MockRule): void {
    const target = this.rules.find((item: MockRule) => item.id === rule.id);
    if (target) { target.hits++; target.lastHitAt = Date.now(); }
  }
  clearPanelRules(): void { this.rules = this.rules.filter((rule: MockRule) => rule.source !== 'panel'); }
  clearAll(): void { this.rules = []; }
  load(raw: string, replace: boolean = true): number {
    if (!raw) { return 0; }
    if (byteLength(raw) > MOCK_FILE_BYTES) { throw new Error('MOCK_RULE_FILE_LIMIT'); }
    let file: MockRuleFile;
    try { file = JSON.parse(raw) as MockRuleFile; } catch (_) { throw new Error('MOCK_RULE_FILE_FORMAT'); }
    if (!file || file.schemaVersion !== 1 || !Array.isArray(file.rules)) { throw new Error('MOCK_RULE_FILE_FORMAT'); }
    if (file.rules.length > 128) { throw new Error('MOCK_RULE_FILE_LIMIT'); }
    const loaded: MockRule[] = [];
    for (const rule of file.rules) {
      try {
        validateRule(rule);
        const copy = copyMockRule(rule);
        copy.source = 'panel';
        if (!copy.id) { copy.id = 'mock-' + loaded.length + '-' + Date.now(); }
        loaded.push(copy);
      } catch (_) { /* 单条非法规则跳过，不整份失败。 */ }
    }
    const next = replace ? this.rules.filter((rule: MockRule) => rule.source !== 'panel') : this.rules.slice();
    for (const rule of loaded) {
      const existing = next.findIndex((item: MockRule) => item.id === rule.id);
      if (existing >= 0) {
        if (next[existing].source !== 'host') { next[existing] = rule; }
      } else if (next.length < 128) { next.push(rule); }
    }
    serializePanelRules(next);
    this.rules = next;
    return loaded.length;
  }
  export(): string {
    return serializePanelRules(this.rules);
  }
}

/** 规则编辑时会替换对象，命中只更新原对象；持久化检查点据此识别后续编辑。 */
export class MockRuleCheckpoint {
  readonly raw: string;
  private rows: MockRule[];
  constructor(engine: MockRuleEngine) {
    this.raw = engine.export();
    this.rows = engine.panelRules();
  }
  isCurrent(engine: MockRuleEngine): boolean {
    const current = engine.panelRules();
    return current.length === this.rows.length && current.every((row: MockRule, i: number) => row === this.rows[i]);
  }
  restore(engine: MockRuleEngine): void {
    const spent = this.rows.concat(engine.panelRules());
    engine.load(this.raw, true);
    for (const row of engine.panelRules()) {
      for (const used of spent) {
        if (row.id === used.id && row.createdAt === used.createdAt && used.hits >= row.hits) {
          row.hits = used.hits; row.lastHitAt = Math.max(row.lastHitAt, used.lastHitAt);
        }
      }
    }
    this.rows = engine.panelRules();
  }
}
