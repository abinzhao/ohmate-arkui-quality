import { createHash } from 'node:crypto';

/** The market origin is fixed: neither market responses nor model output may widen egress. */
export const MARKET_ORIGIN = 'https://matrix.openharmony.cn';
export const MARKET_SKILL_URL = 'https://matrix.openharmony.cn/#/skillSquare?tag=HMOS';
export const MARKET_MCP_URL = 'https://matrix.openharmony.cn/#/mcpSquare';
const LIMITS = { list: 4 * 1024 * 1024, detail: 8 * 1024 * 1024, archive: 64 * 1024 * 1024 };
const TIMEOUT = 20000;

export interface MarketSkill {
  id: string; enName: string; name: string; description: string; version: string;
  repository: string; downloads: number; favor: number; views: number; updatedAt: string;
  categories: string[]; tags: string[]; digest: string;
}
export interface MarketMcp {
  id: string; enName: string; name: string; description: string; deployType: string;
  repository: string; categories: string[]; tags: string[]; configuration: string;
}
export interface MarketPage<T> { pageNum: number; pageSize: number; total: number; items: T[] }
export interface MarketQuery { keyword?: string; pageNum?: number; pageSize?: number }

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MARKET_RESPONSE');
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number): string {
  return typeof value === 'string' && value.length <= max ? value : '';
}
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER) : 0;
}
function strings(value: unknown, max = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => typeof item === 'string' ? text(item, 120) : text(record(item).cnName, 120) || text(record(item).enName, 120))
    .filter(Boolean).slice(0, max);
}
function pageSize(value: number | undefined): number {
  return Number.isInteger(value) && value! >= 1 ? Math.min(value!, 50) : 12;
}
function pageNum(value: number | undefined): number {
  return Number.isInteger(value) && value! >= 1 ? Math.min(value!, 500) : 1;
}
function skill(value: unknown): MarketSkill {
  const item = record(value), categories = Array.isArray(item.categoryList) ? item.categoryList : [];
  const enName = text(item.enName, 64), name = text(item.name, 100);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(enName)) throw Error('MARKET_RESPONSE');
  return { id: text(item.id, 64), enName, name: name || enName, description: text(item.description, 1000),
    version: text(item.latestVersion, 32) || text(item.version, 32) || '0.0.0',
    repository: text(item.repository, 500), downloads: count(item.download), favor: count(item.favor), views: count(item.view),
    updatedAt: text(item.updateTime, 32), categories: strings(categories), tags: strings(item.tags),
    digest: /^[a-f0-9]{64}$/.test(String(item.zipSha256)) ? String(item.zipSha256) : '' };
}
function mcp(value: unknown): MarketMcp {
  const item = record(value), enName = text(item.enName, 64), name = text(item.name, 100);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(enName)) throw Error('MARKET_RESPONSE');
  return { id: text(item.id, 64), enName, name: name || enName, description: text(item.description, 1000),
    deployType: text(item.deployType, 16) || 'Local', repository: text(item.repository, 500),
    categories: strings(Array.isArray(item.categoryList) ? item.categoryList : []), tags: strings(item.tags),
    configuration: text(item.mcpServerConfiguration, 65536) };
}
/** Read-only client for the official HarmonyOS market. No credentials are ever sent. */
export class MarketClient {
  constructor(private readonly request: typeof fetch = fetch) {}
  private async bytes(path: string, init: RequestInit, limit: number): Promise<Buffer> {
    const url = new URL(path, MARKET_ORIGIN);
    if (url.origin !== MARKET_ORIGIN || url.protocol !== 'https:') throw Error('MARKET_ORIGIN');
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(Error('MARKET_TIMEOUT')), TIMEOUT);
    try {
      const response = await this.request(url, { ...init, signal: controller.signal, redirect: 'error',
        headers: { 'x-language': 'zh_CN', accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) } });
      if (!response.ok) throw Error(`MARKET_HTTP_${response.status}`);
      if (Number(response.headers.get('content-length') ?? 0) > limit) throw Error('MARKET_SIZE');
      const stream = response.body?.getReader();
      if (!stream) throw Error('MARKET_BODY');
      const chunks: Buffer[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) { await stream.cancel(); throw Error('MARKET_SIZE'); }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    } finally { clearTimeout(timer); }
  }
  private async json(path: string, init: RequestInit, limit: number): Promise<unknown> {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await this.bytes(path, init, limit)));
    const envelope = record(body);
    if (String(envelope.code) !== '20000') throw Error('MARKET_RESPONSE');
    return envelope.data;
  }
  private async page(path: string, query: MarketQuery, map: (value: unknown) => MarketSkill | MarketMcp) {
    const request = { keyword: typeof query.keyword === 'string' ? query.keyword.slice(0, 100) : '',
      pageNum: pageNum(query.pageNum), pageSize: pageSize(query.pageSize) };
    const data = record(await this.json(path, { method: 'POST', body: JSON.stringify(request) }, LIMITS.list));
    if (!Array.isArray(data.list)) throw Error('MARKET_RESPONSE');
    return { pageNum: request.pageNum, pageSize: request.pageSize, total: count(data.count),
      items: data.list.slice(0, request.pageSize).map(map) };
  }
  skills(query: MarketQuery = {}) {
    return this.page('/api/registry/skill/skills', query, skill) as Promise<MarketPage<MarketSkill>>;
  }
  mcps(query: MarketQuery = {}) {
    return this.page('/api/registry/mcp/mcps', query, mcp) as Promise<MarketPage<MarketMcp>>;
  }
  async skillDetail(enName: string): Promise<MarketSkill> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(enName)) throw Error('MARKET_ARGUMENT');
    return skill(await this.json(`/api/registry/skill/details?enName=${encodeURIComponent(enName)}`, {}, LIMITS.detail));
  }
  async mcpDetail(id: string): Promise<MarketMcp> {
    if (!/^[A-Za-z0-9]{8,64}$/.test(id)) throw Error('MARKET_ARGUMENT');
    return mcp(await this.json(`/api/registry/mcp/details/${encodeURIComponent(id)}`, {}, LIMITS.detail));
  }
  /** Skill archives are content-addressed by the digest published in the market listing. */
  async skillArchive(enName: string, digest: string): Promise<Buffer> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(enName) || !/^[a-f0-9]{64}$/.test(digest)) throw Error('MARKET_ARGUMENT');
    const archive = await this.bytes(`/api/registry/skill/${encodeURIComponent(enName)}/install?format=zip`, {}, LIMITS.archive);
    if (createHash('sha256').update(archive).digest('hex') !== digest) throw Error('MARKET_HASH');
    return archive;
  }
}
