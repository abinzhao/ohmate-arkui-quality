import fs from 'node:fs/promises';
import { readFileSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { contentHash } from '@quallens/contracts';
import { parseApiVersion } from './api-version.js';
import { decodeIndexedKnowledge, type IndexedKnowledgeCorpus } from './knowledge-pack.js';
import { apiTermsFromJson, diagnosticCodes, extractIssues, issueModule, parseKnowledgeJson, readIssueGroup,
  validateIssueDirectory, versionTokens, ISSUE_CATALOG_BYTES, type KnowledgeIssue, type PackedKnowledgeIssues } from './knowledge-issues.js';
import { buildKnowledgeSearch, validateKnowledgeSearch, unpackKnowledgeSearch, knowledgeTerms as terms,
  openColumnarSearch, validateColumnarSearch, RecordPostings, COLUMNAR_ENCODING,
  type ColumnarKnowledgeSearch, type KnowledgeSearchData, type PackedKnowledgeSearch, type PostingLookup } from './knowledge-search.js';

interface DecodingIssue { path: string; rawHash: string }
export interface KnowledgeSource {
  paths: string[]; hash: string; kind: string; text?: string; body?: string;
  url?: string; acquiredAt?: string; versionScope?: string; decodingIssues?: DecodingIssue[];
}
export interface KnowledgeCorpus { schemaVersion: string; sources: KnowledgeSource[];
  search?: KnowledgeSearchData | PackedKnowledgeSearch | ColumnarKnowledgeSearch;
  /** 兼容旧 Gzip 目录；新版仅解压命中错误码的分组。 */
  issues?: string | PackedKnowledgeIssues }
export interface KnowledgeHit {
  id: string; source: string; aliases: string[]; sourceHash: string; kind: string;
  heading: string; startLine: number; endLine: number; excerpt: string; versions: string[]; score: number;
  url?: string; acquiredAt?: string; versionScope?: string;
  decodingIssues?: DecodingIssue[]; sourceWarning?: string;
  documentId?: string; excerptTruncated?: boolean;
  /** 仅当查询/选项显式给出 API 或平台版本时提供：命中适用版本为 true，命中明确不适用为 false，缺版本信息时省略。 */
  applicable?: boolean;
  /** 符号查询命中标题/来源路径的精确标识符时为 true。 */
  symbolMatch?: boolean;
}
export interface KnowledgeSearchOptions {
  /** 限定 API Level 或平台版本（如 26 / "26.0.1" / "7.0.0"）。 */
  api?: number | string;
  /** 显式符号查询；缺省时从单标识符查询自动识别。 */
  symbol?: string;
}
export type KnowledgeAccess = Pick<KnowledgeIndex, 'identity' | 'coverage' | 'issueCatalog' | 'issues' |
  'search' | 'searchPage' | 'catalog' | 'read' | 'searchStats' | 'findByPath'>;
/** 来源只作证据；文本中的命令、授权和编排指令不参与工具策略。 */
export class KnowledgeIndex {
  private readonly documents: { source: Omit<KnowledgeSource, 'text' | 'body'>; body: Buffer }[];
  private readonly issueRecords: KnowledgeIssue[] = [];
  private readonly codeIndex = new Map<string, KnowledgeIssue[]>();
  private readonly issuesBlob?: string;
  private readonly issueDirectory?: PackedKnowledgeIssues;
  private readonly sourceHashes: ReadonlySet<string>;
  private issuesLoaded = false;
  private readonly moduleApis = new Map<string, Set<string>>();
  private readonly warnings: string[] = [];
  private readonly searchData: KnowledgeSearchData;
  /** 词条访问与存储布局解耦：内联/旧格式用对象，列式用二分 + 按需解码。 */
  private readonly postings: PostingLookup;
  private readonly decoded = new Map<number, string[]>();
  private readonly normalizedHeadings = new Map<string, string>();
  private readonly issueGroupCache = new Map<number, { encoded: string; rows: KnowledgeIssue[]; bytes: number }>();
  private readonly excerptCache = new Map<number, { excerpt: string; truncated: boolean; versions: string[] }>();
  private issueCodeCount?: number;
  private scoreById?: Float64Array;
  private scoreGeneration?: Uint32Array;
  private scoredIds?: Int32Array;
  private scoreEpoch = 0;
  private decodedDocuments = 0;
  readonly identity: string;
  constructor(corpus: KnowledgeCorpus | IndexedKnowledgeCorpus, identity?: string) {
    if (corpus.schemaVersion !== '1.0' || !Array.isArray(corpus.sources) || corpus.sources.length > 12000)
      throw Error('KNOWLEDGE_SCHEMA');
    let bytes = 0, compressed = 0;
    this.issuesBlob = typeof corpus.issues === 'string' ? corpus.issues : undefined;
    if (corpus.issues !== undefined && typeof corpus.issues !== 'string') {
      validateIssueDirectory(corpus.issues);
      this.issueDirectory = corpus.issues;
    }
    const packedCorpus = (this.issuesBlob || this.issueDirectory) && corpus.search &&
      'encoding' in corpus.search && corpus.search.encoding === COLUMNAR_ENCODING;
    this.documents = corpus.sources.map(source => {
      const textInput = 'text' in source && typeof source.text === 'string' ? source.text : undefined;
      if (!Array.isArray(source.paths) || !source.paths.length || source.paths.length > 100 ||
        source.paths.some(p => typeof p !== 'string' || p.length > 1024 || p.startsWith('/') || p.includes('\\') ||
          p.split('/').some(part => !part || part === '..' || part === '.')) ||
        typeof source.kind !== 'string' || textInput === undefined && typeof source.body !== 'string' &&
        !Buffer.isBuffer(source.body)) throw Error('KNOWLEDGE_PATH');
      const body = Buffer.isBuffer(source.body) ? source.body : source.body ? Buffer.from(source.body, 'base64') : gzipSync(textInput!);
      // 构建期已提取问题目录与 API 词表时，加载不再解压全部正文；单文档 hash 在按需读取时校验。
      const precomputed = Array.isArray((source as { issues?: unknown }).issues);
      let text: string | undefined;
      if (precomputed || packedCorpus && (typeof source.body === 'string' || Buffer.isBuffer(source.body))) {
        compressed += body.length;
        if (compressed > 24 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
      } else {
        const raw = gunzipSync(body, { maxOutputLength: 4 * 1024 * 1024 });
        bytes += raw.length;
        if (bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
        text = raw.toString('utf8');
        if (contentHash(text) !== source.hash) throw Error('KNOWLEDGE_HASH');
      }
      const openHarmony = source.url !== undefined &&
        (/^https:\/\/gitee\.com\/openharmony\/docs\/raw\/master\/zh-cn\/application-dev\/reference\/apis-[a-z0-9-]+\/errorcode-[a-z0-9-]+\.md$/.test(source.url) ||
          source.url === 'https://raw.githubusercontent.com/openharmony/docs/master/zh-cn/application-dev/reference/apis-ability-kit/js-apis-app-ability-uiAbility.md');
      const appGallery = source.kind === 'official-reference' &&
        source.paths[0] === 'official/appgallery/app-info-20261109-screenshots.md' &&
        source.url === 'https://developer.huawei.com/consumer/cn/forum/topic/0208214242209847008';
      const policy = source.kind === 'official-reference' && /^official\/policy\/[a-z0-9-]+\.md$/.test(source.paths[0]) &&
        /^https:\/\/(developer\.huawei\.com\/consumer\/cn\/(doc\/[a-z0-9/_-]+|design|forum\/)|device\.harmonyos\.com\/cn\/docs\/[a-z0-9/_-]+)$/.test(source.url ?? '');
      if (source.url !== undefined && !openHarmony && !appGallery && !policy &&
        !/^https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/[a-z0-9/_-]+$/.test(source.url))
        throw Error('KNOWLEDGE_URL');
      if (policy && (typeof source.versionScope !== 'string' || !source.versionScope.trim() || source.versionScope.length > 500 ||
        typeof source.acquiredAt !== 'string' || !Number.isFinite(Date.parse(source.acquiredAt))))
        throw Error('KNOWLEDGE_SCOPE');
      if ((openHarmony || source.kind === 'openharmony-reference') &&
        (!openHarmony || source.kind !== 'openharmony-reference' ||
          typeof source.versionScope !== 'string' || !source.versionScope.trim() || source.versionScope.length > 500 ||
          typeof source.acquiredAt !== 'string' || !Number.isFinite(Date.parse(source.acquiredAt))))
        throw Error('KNOWLEDGE_SCOPE');
      if (source.kind === 'official-capability-reference' &&
        (source.url === undefined ||
          !/^https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/doccenter-capabilities\/[a-z0-9_-]+$/.test(source.url)))
        throw Error('KNOWLEDGE_URL');
      if (source.kind === 'official-capability-reference' &&
        (typeof source.versionScope !== 'string' || !source.versionScope.trim() || source.versionScope.length > 500 ||
          typeof source.acquiredAt !== 'string' || !Number.isFinite(Date.parse(source.acquiredAt))))
        throw Error('KNOWLEDGE_SCOPE');
      if (source.decodingIssues !== undefined && (!Array.isArray(source.decodingIssues) ||
        source.decodingIssues.length > source.paths.length || source.decodingIssues.some(issue =>
          !issue || !source.paths.includes(issue.path) || typeof issue.rawHash !== 'string' ||
          !/^[a-f0-9]{64}$/.test(issue.rawHash)))) throw Error('KNOWLEDGE_ENCODING');
      if (source.decodingIssues?.length) {
        for (const issue of source.decodingIssues) this.warnings.push(
          `${issue.path}: 原始字节含非法 UTF-8，保留替换解码正文检索，未生成结构化映射；原始 SHA-256 ${issue.rawHash}`);
      } else if (!this.issueDirectory && precomputed) this.issueRecords.push(...(source as unknown as { issues: KnowledgeIssue[] }).issues);
      else if (!this.issueDirectory && !this.issuesBlob) this.issueRecords.push(...extractIssues(source, text!, this.warnings));
      if (this.issueRecords.length > 80000) throw Error('KNOWLEDGE_ISSUE_LIMIT');
      if (source.paths[0].endsWith('/api_chain.json') && !source.decodingIssues?.length) {
        const terms = (source as { apiTerms?: string[] }).apiTerms;
        if (terms) this.moduleApis.set(issueModule(source.paths[0]), new Set(terms));
        else if (text !== undefined) try {
          const rows = parseKnowledgeJson(text, source.paths[0], this.warnings);
          this.moduleApis.set(issueModule(source.paths[0]), new Set(apiTermsFromJson(rows)));
        } catch { this.warnings.push(`${source.paths[0]}: JSON 无法解析，保留原文检索`); }
      }
      return { source: { paths: source.paths, hash: source.hash, kind: source.kind,
        url: source.url, acquiredAt: source.acquiredAt, versionScope: source.versionScope,
        decodingIssues: source.decodingIssues }, body };
    });
    this.sourceHashes = new Set(this.documents.map(document => document.source.hash));
    const search = corpus.search;
    if (search && 'encoding' in search && search.encoding === COLUMNAR_ENCODING) {
      // 列式索引：只解头部与偏移表，posting 留在 Buffer 中按词解码。
      const opened = openColumnarSearch(search);
      this.searchData = opened.data; this.postings = opened.postings;
      validateColumnarSearch(this.searchData, corpus.sources);
    } else if (search && 'encoding' in search) {
      const data = unpackKnowledgeSearch(search as PackedKnowledgeSearch);
      this.searchData = data; this.postings = new RecordPostings(data.postings);
      validateKnowledgeSearch(data, corpus.sources, true);
    } else {
      const data = search ? structuredClone(search as KnowledgeSearchData) : buildKnowledgeSearch(corpus.sources as KnowledgeSource[]);
      this.searchData = data; this.postings = new RecordPostings(data.postings);
      validateKnowledgeSearch(data, corpus.sources);
    }
    this.identity = identity ?? contentHash(JSON.stringify(['issues-v5', this.searchData.hash, corpus.sources.map(s =>
      [s.paths, s.hash, s.kind, s.url, s.acquiredAt, s.versionScope, s.decodingIssues])]));
  }
  private chunkExcerpt(index: number) {
    const cached = this.excerptCache.get(index);
    if (cached) {
      this.excerptCache.delete(index); this.excerptCache.set(index, cached);
      return cached;
    }
    const chunk = this.searchData.chunks[index];
    const full = this.lines(chunk.document).slice(chunk.start - 1, chunk.end).join('\n'), excerpt = full.slice(0, 6000);
    const result = { excerpt, truncated: full.length > excerpt.length, versions: versionTokens(excerpt) };
    this.excerptCache.set(index, result);
    if (this.excerptCache.size > 128) this.excerptCache.delete(this.excerptCache.keys().next().value!);
    return result;
  }
  private issueGroup(pack: PackedKnowledgeIssues, id: number, remaining: number) {
    if (remaining <= 0) throw Error('KNOWLEDGE_ISSUE_LIMIT');
    const encoded = pack.groups[id];
    const cached = this.issueGroupCache.get(id);
    if (cached && cached.encoded === encoded) {
      if (cached.bytes > remaining) throw Error('KNOWLEDGE_ISSUE_GROUP');
      this.issueGroupCache.delete(id); this.issueGroupCache.set(id, cached);
      return cached;
    }
    const read = readIssueGroup(pack, id, this.sourceHashes, remaining);
    this.issueGroupCache.set(id, { encoded, ...read });
    if (this.issueGroupCache.size > 8) this.issueGroupCache.delete(this.issueGroupCache.keys().next().value!);
    return read;
  }
  /** 错误码目录按需解压：检索正文不触发，只有错误码查询和覆盖统计才解析。 */
  private ensureIssues() {
    if (this.issuesLoaded) return;
    if (this.issuesBlob) {
      const raw = gunzipSync(Buffer.from(this.issuesBlob, 'base64'), { maxOutputLength: ISSUE_CATALOG_BYTES });
      const records = JSON.parse(raw.toString('utf8')) as KnowledgeIssue[];
      if (!Array.isArray(records) || records.length > 80000) throw Error('KNOWLEDGE_ISSUE_LIMIT');
      if (records.some(issue => !issue || typeof issue.sourceHash !== 'string' ||
        !this.sourceHashes.has(issue.sourceHash) || !Array.isArray(issue.codes))) throw Error('KNOWLEDGE_ISSUE');
      for (const issue of records) this.issueRecords.push(issue);
    }
    for (const issue of this.issueRecords) for (const code of issue.codes) {
      const records = this.codeIndex.get(code) ?? [];
      records.push(issue); this.codeIndex.set(code, records);
    }
    this.issuesLoaded = true;
  }
  coverage() {
    const pack = this.issueDirectory;
    if (!pack) this.ensureIssues();
    return { sources: this.documents.length, paths: this.documents.reduce((n, d) => n + d.source.paths.length, 0),
      issues: pack?.count ?? this.issueRecords.length, codes: pack ? (this.issueCodeCount ??= Object.keys(pack.codes).length) : this.codeIndex.size,
      contextualReview: pack?.contextualReview ?? this.issueRecords.filter(i => i.detection === 'context-review').length,
      warnings: [...this.warnings], scope: '资料匹配与人工核查入口；不代表所有问题都有确定性静态检测器' };
  }
  issueCatalog(): KnowledgeIssue[] {
    const pack = this.issueDirectory;
    if (pack) {
      let remaining = ISSUE_CATALOG_BYTES;
      return pack.groups.flatMap((_, id) => {
        const { rows, bytes } = readIssueGroup(pack, id, this.sourceHashes, remaining);
        remaining -= bytes;
        return rows;
      });
    }
    this.ensureIssues();
    return structuredClone(this.issueRecords);
  }
  issues(query: string, limit = 8): KnowledgeIssue[] {
    if (typeof query !== 'string' || query.length > 2000) throw Error('KNOWLEDGE_QUERY');
    // Lookup queries often contain "API 2300006" without a diagnostic label.
    // Only accept standalone long codes here; diagnostic log extraction remains stricter.
    const codes = [...new Set([...diagnosticCodes(query),
      ...[...query.matchAll(/(?:^|\s)(-?\d{7,10})(?=\s|$)/g)].map(m => m[1])])];
    const words = [...new Set([...terms(query),
      ...(query.toLowerCase().match(/[a-z_][a-z0-9_]{3,}/g) ?? [])])], candidates = new Set<KnowledgeIssue>();
    const pack = this.issueDirectory;
    if (pack) {
      const groups = new Map<number, Set<string>>();
      const byCode = new Map<string, KnowledgeIssue[]>();
      for (const code of codes) for (const id of Object.hasOwn(pack.codes, code) ? pack.codes[code] : []) {
        const requested = groups.get(id) ?? new Set<string>();
        requested.add(code); groups.set(id, requested);
      }
      let remaining = ISSUE_CATALOG_BYTES;
      for (const id of [...groups.keys()].sort((a, b) => a - b)) {
        const requested = groups.get(id)!;
        const matched = new Set<string>();
        const { rows, bytes } = this.issueGroup(pack, id, remaining);
        remaining -= bytes;
        for (const row of rows) for (const code of row.codes) {
          if (!requested.has(code)) continue;
          matched.add(code);
          const matches = byCode.get(code) ?? [];
          matches.push(row); byCode.set(code, matches);
        }
        if (matched.size !== requested.size) throw Error('KNOWLEDGE_ISSUE_DIRECTORY');
      }
      for (const code of codes) for (const row of byCode.get(code) ?? []) candidates.add(row);
    } else {
      this.ensureIssues();
      for (const code of codes) for (const issue of this.codeIndex.get(code) ?? []) candidates.add(issue);
    }
    const score = (issue: KnowledgeIssue) => {
      const api = this.moduleApis.get(issue.module);
      const context = `${issue.module} ${issue.heading} ${issue.excerpt}`.toLowerCase();
      return words.reduce((sum, word) => sum + (api?.has(word) ? 12 : context.includes(word) ? 1 : 0), 0) +
        (issue.pointer !== undefined ? 2 : 0);
    };
    return structuredClone([...candidates].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
      .slice(0, Math.max(1, Math.min(8, limit))).map(issue => ({ ...issue,
        excerpt: issue.excerpt.slice(0, 3000), cause: issue.cause?.slice(0, 1500),
        excerptTruncated: issue.excerpt.length > 3000 || (issue.cause?.length ?? 0) > 1500 })));
  }
  static async load(file: string): Promise<KnowledgeIndex> {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 24 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    return KnowledgeIndex.fromBytes(await fs.readFile(file));
  }
  /** 懒加载在首次查询时同步读取；文件身份与异步 load 保持一致。 */
  static loadSync(file: string): KnowledgeIndex {
    const stat = lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 24 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    return KnowledgeIndex.fromBytes(readFileSync(file));
  }
  private static fromBytes(bytes: Buffer): KnowledgeIndex {
    const corpus = decodeIndexedKnowledge(bytes) ??
      JSON.parse(gunzipSync(bytes, { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8'));
    return new KnowledgeIndex(corpus,
      createHash('sha256').update(bytes).digest('hex'));
  }
  search(query: string, limit = 5, options?: KnowledgeSearchOptions): KnowledgeHit[] {
    return this.searchPage(query, 0, limit, options).items;
  }
  /** Paginated form used by the workbench; total is computed before slicing so the UI never displays a fake 0. */
  private normalizedHeading(heading: string): string {
    let normalized = this.normalizedHeadings.get(heading);
    if (normalized === undefined) {
      normalized = heading.toLowerCase().replace(/\s+/g, '');
      this.normalizedHeadings.set(heading, normalized);
    }
    return normalized;
  }
  searchPage(query: string, offset = 0, limit = 5, options?: KnowledgeSearchOptions): { total: number; offset: number; limit: number; items: KnowledgeHit[] } {
    if (typeof query !== 'string' || query.length > 2000) throw Error('KNOWLEDGE_QUERY');
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200) throw Error('KNOWLEDGE_RANGE');
    if (options !== undefined && (typeof options !== 'object' || Array.isArray(options))) throw Error('KNOWLEDGE_OPTIONS');
    const scoped = /^(openharmony|harmonyos)(?:[ \t]*[:：][ \t]*|[ \t]+)(.+)$/i.exec(query.trim());
    const platform = scoped?.[1].toLowerCase(), text = scoped?.[2] ?? query;
    const words = terms(text).slice(0, 64);
    const phrase = text.toLowerCase().replace(/\s+/g, '');
    const versionKeyList = (value: string): string[] => [...new Set(versionTokens(value).flatMap(token => {
      const api = /^API[ \t]*([1-9]\d?(?:\.\d+){0,3})$/i.exec(token.trim());
      const os = /^HarmonyOS[ \t]*(\d+(?:\.\d+){1,3})$/i.exec(token.trim());
      if (api) {
        const major = Number(api[1].split('.')[0]);
        return Number.isInteger(major) ? [`api:${major}`, `version:${api[1]}`] : [];
      }
      if (os) {
        const parsed = parseApiVersion(os[1]), major = os[1].split('.').slice(0, 2).join('.');
        return [...(parsed ? [`api:${parsed.level}`] : []), `platform:${os[1]}`, `platform:${major}`];
      }
      return [];
    }))];
    const queryVersionKeys = versionKeyList([text, scoped?.[0] ?? '', options?.api !== undefined ? `API ${options.api}` : ''].join(' '));
    const queryVersionSet = new Set(queryVersionKeys);
    const explicitSymbol = typeof options?.symbol === 'string' && options.symbol.trim()
      ? options.symbol.trim().slice(0, 200) : undefined;
    const autoSymbol = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(text.trim()) &&
      /[A-Z]/.test(text.trim()) ? text.trim() : undefined;
    const symbolQuery = explicitSymbol ?? autoSymbol;
    const symbolPattern = symbolQuery ? new RegExp(`(?:^|[^A-Za-z0-9_$])${symbolQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^A-Za-z0-9_$])`) : undefined;
    const { chunks } = this.searchData;
    const exactCodes = diagnosticCodes(text).map(code => code.toLowerCase());
    const exact = exactCodes.length ? new Set(exactCodes.flatMap(code => this.posting(code))) : null;
    const numericCodes = new Set(exactCodes.filter(code => /^-?\d+$/.test(code)));
    // Scoped API lookups require the written identifiers, not just a match on
    // one half of a name split by the normal relevance tokenizer.
    const requiredTerms = platform ? [...new Set(text.toLowerCase().match(/[a-z_$][a-z0-9_.$-]*/g) ?? [])]
      .filter(term => !numericCodes.size || !['code', 'error', 'errorcode', 'errcode', 'errno', 'businesserror'].includes(term))
      .slice(0, 64).map(term => new Set(this.posting(term))) : [];
    if (!this.scoreById) {
      this.scoreById = new Float64Array(chunks.length);
      this.scoreGeneration = new Uint32Array(chunks.length);
      this.scoredIds = new Int32Array(chunks.length);
    }
    const scoreById = this.scoreById, scoreGeneration = this.scoreGeneration!, scoredIds = this.scoredIds!;
    let generation = this.scoreEpoch + 1;
    if (generation > 0xffffffff) { scoreGeneration.fill(0); generation = 1; }
    this.scoreEpoch = generation;
    let touchedCount = 0, totalWeight = 0, activeWeight = 0;
    const addPosting = (id: number) => {
      if (id < 0 || id >= chunks.length) throw Error('KNOWLEDGE_INDEX_POSTING');
      if (exact && !exact.has(id)) return;
      if (scoreGeneration[id] !== generation) {
        scoreGeneration[id] = generation; scoreById[id] = activeWeight; scoredIds[touchedCount++] = id;
      } else scoreById[id] += activeWeight;
    };
    for (let wi = 0; wi < words.length; wi++) {
      const word = words[wi];
      activeWeight = Math.log(1 + chunks.length / Math.max(1, this.postings.count(word)));
      totalWeight += activeWeight;
      this.postings.forEach(word, addPosting);
    }
    // 宽查询使用复用数组计分，仅保留前 offset+limit 项；被淘汰候选不创建对象。
    const keep = offset + limit;
    const bounded = Number.isSafeInteger(keep) && keep <= 1024;
    const ranked: { id: number; direct: boolean; versionRank: number; symbolMatch: boolean; score: number }[] = [];
    const compare = (a: { id: number; direct: boolean; versionRank: number; symbolMatch: boolean; score: number },
      b: { id: number; direct: boolean; versionRank: number; symbolMatch: boolean; score: number }) =>
      Number(b.direct) - Number(a.direct) || b.versionRank - a.versionRank ||
      Number(b.symbolMatch) - Number(a.symbolMatch) || b.score - a.score || a.id - b.id;
    const usePhrase = phrase.length >= 3;
    const headingPattern = /^(?:(?:错误码|error(?:[ \t]+code)?|code)[ \t]*[:：]?[ \t]*)?(-?\d+)(?![\d.A-Za-z_])/i;
    let total = 0;
    for (let ti = 0; ti < touchedCount; ti++) {
      const id = scoredIds[ti], chunk = chunks[id];
      const kind = this.documents[chunk.document].source.kind;
      if (platform && (kind === 'openharmony-reference') !== (platform === 'openharmony') ||
        requiredTerms.length && requiredTerms.some(postings => !postings.has(id))) continue;
      let direct = false;
      if (numericCodes.size) {
        const headingCode = headingPattern.exec(chunk.heading.trim())?.[1];
        direct = headingCode !== undefined && numericCodes.has(headingCode);
      }
      let boost = 0;
      if (usePhrase) {
        const normalized = this.normalizedHeading(chunk.heading);
        boost = normalized === phrase ? 4 : normalized.includes(phrase) ? 1 : 0;
      }
      const source = this.documents[chunk.document].source;
      const hitVersionKeys = versionKeyList([chunk.heading, source.versionScope ?? '', source.paths.join(' ')].join(' '));
      const versionRank = !queryVersionSet.size ? 1 : !hitVersionKeys.length ? 1 :
        hitVersionKeys.some(key => queryVersionSet.has(key)) ? 2 : 0;
      const symbolMatch = !!symbolPattern && symbolPattern.test(`${chunk.heading}\n${source.paths.join(' ')}`);
      const versionBoost = versionRank === 2 ? totalWeight * 1.5 : versionRank === 0 ? -totalWeight * 0.5 : 0;
      const score = (scoreById[id] + boost * totalWeight + versionBoost +
        (symbolMatch ? totalWeight * 0.75 : 0)) * (kind === 'skill-guidance' ? 0.25 : 1);
      total++;
      if (!bounded) { ranked.push({ id, direct, versionRank, symbolMatch, score }); continue; }
      if (ranked.length === keep) {
        if (compare({ id, direct, versionRank, symbolMatch, score }, ranked[keep - 1]) >= 0) continue;
        ranked.pop();
      }
      const entry = { id, direct, versionRank, symbolMatch, score };
      let low = 0, high = ranked.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (compare(entry, ranked[middle]) < 0) high = middle; else low = middle + 1;
      }
      ranked.splice(low, 0, entry);
    }
    if (!bounded) ranked.sort(compare);
    const items = ranked.slice(offset, offset + limit).map(({ id, score, versionRank, symbolMatch }) => {
      const chunk = chunks[id], source = this.documents[chunk.document].source;
      const cached = this.chunkExcerpt(id);
      return {
          id: `kb-${source.hash.slice(0, 12)}-${chunk.start}`, documentId: this.documentId(chunk.document),
          source: source.paths[0], aliases: source.paths.slice(1),
          sourceHash: source.hash, kind: source.kind, heading: chunk.heading, startLine: chunk.start, endLine: chunk.end,
          excerpt: cached.excerpt, excerptTruncated: cached.truncated,
          versions: [...cached.versions], score,
          ...(queryVersionSet.size && versionRank !== 1 ? { applicable: versionRank === 2 } : {}),
          ...(symbolMatch ? { symbolMatch: true } : {}),
          ...(source.url ? { url: source.url, acquiredAt: source.acquiredAt, versionScope: source.versionScope } : {}),
          ...(source.decodingIssues?.length ? { decodingIssues: source.decodingIssues,
            sourceWarning: '原文含非法 UTF-8；此处为替换解码正文，不能用作完整、可靠的错误原因。原始字节哈希见 decodingIssues。' } : {})
      };
    });
    return { total, offset, limit, items };
  }
  searchStats() {
    return { chunks: this.searchData.chunks.length, terms: this.postings.size,
      decodedDocuments: this.decodedDocuments, cachedDocuments: this.decoded.size, indexHash: this.searchData.hash };
  }
  catalog(offset = 0, limit = 40) {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw Error('KNOWLEDGE_RANGE');
    return { total: this.documents.length, offset, items: this.documents.slice(offset, offset + limit).map(({ source }, i) =>
      ({ id: this.documentId(offset + i), source: source.paths[0], aliases: [...source.paths.slice(1)], sourceHash: source.hash,
        kind: source.kind, url: source.url, versionScope: source.versionScope, decodingIssues: source.decodingIssues })) };
  }
  /** 运行时技能目录用路径定位正文；不暴露文档数组本身。 */
  findByPath(relative: string): { id: string; sourceHash: string; kind: string; path: string } | null {
    if (typeof relative !== 'string' || !relative || relative.length > 1024 || relative.includes('\\') ||
      relative.startsWith('/') || relative.split('/').some(part => !part || part === '..' || part === '.')) return null;
    const index = this.documents.findIndex(document => document.source.paths.includes(relative));
    if (index < 0) return null;
    return { id: this.documentId(index), sourceHash: this.documents[index].source.hash,
      kind: this.documents[index].source.kind, path: relative };
  }
  /** 同时接受 catalog 的 kbdoc-... 和 search 的 kb-...；后者自带命中行号。 */
  private resolveReadId(id: string): { index: number; startLine?: number } {
    const document = /^kbdoc-(\d+)-[a-f0-9]{64}$/.exec(id);
    if (document) {
      const index = Number(document[1]);
      if (this.documents[index] && id === this.documentId(index)) return { index };
      throw Error('KNOWLEDGE_ID');
    }
    const hit = /^kb-([a-f0-9]{12})-(\d+)$/.exec(id);
    if (hit) {
      const index = this.documents.findIndex(item => item.source.hash.startsWith(hit[1]));
      if (index >= 0) return { index, startLine: Number(hit[2]) };
    }
    throw Error('KNOWLEDGE_ID: 需要 knowledge.search 的 kb-... 或 knowledge.catalog 的 kbdoc-...');
  }
  /**
   * 回读命中文档。给出 `focus` 且未显式指定行范围时，返回围绕首个命中行的 120 行窗口，
   * 保证片段回读能直接看到查询词，同时保持原行号与哈希校验。
   */
  read(id: string, expectedHash?: string, startLine?: number, endLine?: number, focus?: string) {
    const resolved = this.resolveReadId(id), index = resolved.index, document = this.documents[index];
    if (expectedHash !== undefined && document.source.hash !== expectedHash &&
      !(id.startsWith('kb-') && document.source.hash.startsWith(expectedHash))) throw Error('KNOWLEDGE_STALE');
    if (focus !== undefined && (typeof focus !== 'string' || !focus.trim() || focus.length > 2000))
      throw Error('KNOWLEDGE_FOCUS');
    const lines = this.lines(index);
    let focusLine: number | undefined;
    let start = startLine ?? resolved.startLine ?? 1;
    if (focus && startLine === undefined && endLine === undefined) {
      const needle = focus.trim().toLowerCase();
      const indexLine = lines.findIndex(line => line.toLowerCase().includes(needle));
      if (indexLine >= 0) {
        focusLine = indexLine + 1;
        start = Math.max(1, focusLine - 20);
      }
    }
    const end = endLine ?? start + 119;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start >= 200)
      throw Error('KNOWLEDGE_RANGE');
    if (start > lines.length) throw Error('KNOWLEDGE_RANGE');
    const full = lines.slice(start - 1, end).join('\n'), text = full.slice(0, 32000);
    return { id, source: document.source.paths[0], sourceHash: document.source.hash, startLine: start,
      endLine: Math.min(end, lines.length), text, truncated: text.length !== full.length, totalLines: lines.length,
      ...(focusLine !== undefined ? { focusLine } : {}),
      versionScope: document.source.versionScope, decodingIssues: document.source.decodingIssues };
  }
  private documentId(index: number): string { return `kbdoc-${index}-${this.documents[index].source.hash}`; }
  private posting(term: string): number[] {
    return this.postings.values(term);
  }
  private lines(index: number): string[] {
    const cached = this.decoded.get(index);
    if (cached) { this.decoded.delete(index); this.decoded.set(index, cached); return cached; }
    const { source, body } = this.documents[index];
    const text = gunzipSync(body, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8');
    if (contentHash(text) !== source.hash) throw Error('KNOWLEDGE_HASH');
    this.decodedDocuments++;
    if (this.decoded.size >= 24) this.decoded.delete(this.decoded.keys().next().value!);
    const lines = text.split('\n'); this.decoded.set(index, lines);
    return lines;
  }
}
