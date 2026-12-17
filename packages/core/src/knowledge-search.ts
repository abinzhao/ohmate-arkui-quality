import { createHash } from 'node:crypto';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import type { KnowledgeSource } from './knowledge.js';

export interface KnowledgeChunk { document: number; start: number; end: number; heading: string }
export interface KnowledgeSearchData {
  schemaVersion: 1; sourceIdentity: string; chunks: KnowledgeChunk[]; postings: Record<string, number[] | string>; hash: string;
}
export interface PackedKnowledgeSearch { encoding: 'delta-brotli-v1'; body: string; hash: string }
/**
 * 列式索引：词表与 posting 各存一份连续缓冲，加载时不解码全部 posting。
 * 与 delta-brotli-v1 的语义等价，只改变存储布局，命中与排序仍由同一份 chunks 决定。
 */
export interface ColumnarKnowledgeSearch {
  encoding: 'columnar-delta-v1';
  sourceIdentity: string;
  identity: string;
  headings: string[];
  chunks: number[][];
  /** 排序后的词表，'\n' 分隔；词条本身不含换行。 */
  terms: string;
  /** base64 Uint32Array：每个词的起始 UTF-16 偏移。 */
  termOffsets: string;
  /** base64：全部 posting 的 delta varint 字节。 */
  body: string;
  /** base64 Uint32Array：每个词在 body 中的起止字节偏移，长度 = 词数 + 1。 */
  postingOffsets: string;
  hash: string;
}
export const COLUMNAR_ENCODING = 'columnar-delta-v1';
export type ColumnarSearchBytes = Omit<ColumnarKnowledgeSearch, 'termOffsets' | 'postingOffsets' | 'body' | 'hash'> & {
  termOffsets: Buffer; postingOffsets: Buffer; body: Buffer;
};
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sourceIdentity = (sources: Pick<KnowledgeSource, 'paths' | 'hash' | 'kind'>[]) =>
  hash(sources.map(s => [s.paths, s.hash, s.kind]));
export function knowledgeTerms(text: string): string[] {
  const lexical = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const tokens = [...(text.toLowerCase().match(/[a-z_$][a-z0-9_.$-]*|\d{3,}|[\u3400-\u9fff]+/g) ?? []),
    ...(lexical.match(/[a-z_][a-z0-9_]+/g) ?? [])];
  return [...new Set(tokens.flatMap(term => /^[\u3400-\u9fff]+$/.test(term) && term.length > 2 ?
    Array.from({ length: term.length - 1 }, (_, i) => term.slice(i, i + 2)) : [term]))].slice(0, 40000);
}
/** Build-time index; the same builder supports old fixture corpora without a second search algorithm. */
export function buildKnowledgeSearch(sources: KnowledgeSource[]): KnowledgeSearchData {
  const chunks: KnowledgeChunk[] = [], postings: Record<string, number[]> = Object.create(null);
  sources.forEach((source, document) => {
    const text = source.text ?? gunzipSync(Buffer.from(source.body!, 'base64'), { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8');
    const lines = text.split('\n');
    let start = 0, size = 0, heading = source.paths[0].split('/').at(-1)!;
    const flush = (end: number) => {
      if (end <= start) return;
      const id = chunks.length;
      chunks.push({ document, start: start + 1, end, heading });
      for (const term of knowledgeTerms(`${heading}\n${source.paths.join(' ')}\n${lines.slice(start, end).join('\n')}`))
        (postings[term] ??= []).push(id);
    };
    for (let line = 0; line < lines.length; line++) {
      if (line > start && (/^#{1,6}\s/.test(lines[line]) || size + lines[line].length > 2800)) {
        flush(line); start = line; size = 0;
      }
      if (/^#{1,6}\s/.test(lines[line])) heading = lines[line].replace(/^#+\s*/, '').slice(0, 200);
      size += lines[line].length + 1;
    }
    flush(lines.length);
  });
  const data = { schemaVersion: 1 as const, sourceIdentity: sourceIdentity(sources), chunks, postings };
  return { ...data, hash: hash(data) };
}
export function validateKnowledgeSearch(data: KnowledgeSearchData, sources: Pick<KnowledgeSource, 'paths' | 'hash' | 'kind'>[],
  verifiedPackedEnvelope = false): void {
  if (!data || data.schemaVersion !== 1 || data.sourceIdentity !== sourceIdentity(sources) || !Array.isArray(data.chunks) ||
    data.chunks.length > 250000 || !data.postings || typeof data.postings !== 'object' || Array.isArray(data.postings))
    throw Error('KNOWLEDGE_INDEX');
  const { hash: identity, ...body } = data;
  // A packed envelope was already verified over all its bytes, including the source/chunk identity.
  if (!verifiedPackedEnvelope && identity !== hash(body)) throw Error('KNOWLEDGE_INDEX_HASH');
  for (const chunk of data.chunks)
    if (!chunk || !Number.isInteger(chunk.document) || !sources[chunk.document] ||
      !Number.isInteger(chunk.start) || chunk.start < 1 || !Number.isInteger(chunk.end) || chunk.end < chunk.start ||
      typeof chunk.heading !== 'string' || chunk.heading.length > 1024) throw Error('KNOWLEDGE_INDEX_CHUNK');
  let total = 0;
  for (const [term, ids] of Object.entries(data.postings)) {
    if (!term || term.length > 4096 || (!Array.isArray(ids) && typeof ids !== 'string')) throw Error('KNOWLEDGE_INDEX_POSTING');
    let previous = -1;
    for (const id of postingValues(ids)) {
      if (++total > 12000000 || !Number.isInteger(id) || id <= previous || id >= data.chunks.length) throw Error('KNOWLEDGE_INDEX_POSTING');
      previous = id;
    }
  }
}
export function* postingValues(value: number[] | string | Buffer): Generator<number> {
  if (Array.isArray(value)) { yield* value; return; }
  let previous = 0, delta = 0, shift = 0;
  for (const byte of typeof value === 'string' ? Buffer.from(value, 'base64') : value) {
    delta |= (byte & 127) << shift;
    if (byte & 128) { shift += 7; if (shift > 21) throw Error('KNOWLEDGE_INDEX_POSTING'); }
    else { previous += delta; yield previous; delta = 0; shift = 0; }
  }
  if (shift) throw Error('KNOWLEDGE_INDEX_POSTING');
}
/**
 * 列式打包：词表与 posting 各成连续缓冲，加载时只解 base64 与偏移表，
 * 不再为每个词条创建 JS 字符串与 Map 项。存储格式变化不改变检索语义。
 */
export function packKnowledgeSearch(data: KnowledgeSearchData): ColumnarKnowledgeSearch {
  const headings: string[] = [], headingIds = new Map<string, number>();
  const chunks = data.chunks.map(c => {
    if (!headingIds.has(c.heading)) { headingIds.set(c.heading, headings.length); headings.push(c.heading); }
    return [c.document, c.start, c.end, headingIds.get(c.heading)!];
  });
  const entries = Object.entries(data.postings).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const termOffsets = new Uint32Array(entries.length);
  const postingOffsets = new Uint32Array(entries.length + 1);
  const pieces: Buffer[] = [];
  let termText = '', total = 0;
  entries.forEach(([term, ids], index) => {
    if (index) termText += '\n';
    termOffsets[index] = termText.length;
    termText += term;
    const bytes: number[] = [];
    let previous = 0;
    for (const id of postingValues(ids)) {
      let delta = id - previous; previous = id;
      while (delta > 127) { bytes.push((delta & 127) | 128); delta >>>= 7; }
      bytes.push(delta);
    }
    const buffer = Buffer.from(bytes);
    pieces.push(buffer); total += buffer.length;
    postingOffsets[index + 1] = total;
  });
  const envelope = {
    encoding: COLUMNAR_ENCODING as typeof COLUMNAR_ENCODING,
    sourceIdentity: data.sourceIdentity, identity: data.hash, headings, chunks, terms: termText,
    termOffsets: Buffer.from(termOffsets.buffer, termOffsets.byteOffset, termOffsets.byteLength).toString('base64'),
    body: Buffer.concat(pieces, total).toString('base64'),
    postingOffsets: Buffer.from(postingOffsets.buffer, postingOffsets.byteOffset, postingOffsets.byteLength).toString('base64')
  };
  return { ...envelope, hash: hash(envelope) };
}

export interface PostingLookup {
  has(term: string): boolean;
  values(term: string): number[];
  count(term: string): number;
  forEach(term: string, visit: (id: number) => void): void;
  readonly size: number;
}

/** 旧格式与内联语料仍按对象访问；行为与列式一致。 */
export class RecordPostings implements PostingLookup {
  constructor(private readonly postings: Record<string, number[] | string>) {}
  get size() { return Object.keys(this.postings).length; }
  has(term: string) { return Object.hasOwn(this.postings, term); }
  values(term: string) {
    return Object.hasOwn(this.postings, term) ? [...postingValues(this.postings[term])] : [];
  }
  count(term: string) {
    if (!Object.hasOwn(this.postings, term)) return 0;
    let count = 0;
    for (const _ of postingValues(this.postings[term])) count++;
    return count;
  }
  forEach(term: string, visit: (id: number) => void) {
    if (Object.hasOwn(this.postings, term)) for (const id of postingValues(this.postings[term])) visit(id);
  }
}

/** 词表按 '
' 排序存放；查找用二分且不分配子串。 */
export class ColumnarPostings implements PostingLookup {
  private readonly counts = new Map<string, number>();
  constructor(private readonly terms: string, private readonly termOffsets: Uint32Array,
    private readonly body: Buffer, private readonly postingOffsets: Uint32Array) {}
  get size() { return this.termOffsets.length; }
  has(term: string) { return this.index(term) >= 0; }
  values(term: string): number[] {
    const values: number[] = [];
    this.forEach(term, id => values.push(id));
    return values;
  }
  count(term: string): number {
    const index = this.index(term);
    if (index < 0) return 0;
    const cached = this.counts.get(term);
    if (cached !== undefined) return cached;
    const count = this.scan(this.postingOffsets[index], this.postingOffsets[index + 1]);
    if (this.counts.size >= 256) this.counts.delete(this.counts.keys().next().value!);
    this.counts.set(term, count);
    return count;
  }
  forEach(term: string, visit: (id: number) => void): void {
    const index = this.index(term);
    if (index >= 0) this.scan(this.postingOffsets[index], this.postingOffsets[index + 1], visit);
  }
  private scan(start: number, end: number, visit?: (id: number) => void): number {
    let previous = 0, delta = 0, shift = 0, last = -1, count = 0;
    for (let i = start; i < end; i++) {
      const byte = this.body[i];
      delta |= (byte & 127) << shift;
      if (byte & 128) {
        shift += 7;
        if (shift > 21) throw Error('KNOWLEDGE_INDEX_POSTING');
      } else {
        previous += delta;
        if (!Number.isInteger(previous) || previous <= last) throw Error('KNOWLEDGE_INDEX_POSTING');
        last = previous; count++;
        if (visit) visit(previous);
        delta = 0; shift = 0;
      }
    }
    if (shift) throw Error('KNOWLEDGE_INDEX_POSTING');
    return count;
  }
  private index(term: string): number {
    if (typeof term !== 'string' || !term) return -1;
    let low = 0, high = this.termOffsets.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const start = this.termOffsets[middle];
      const end = middle + 1 < this.termOffsets.length ? this.termOffsets[middle + 1] - 1 : this.terms.length;
      const compare = this.compare(start, end, term);
      if (compare === 0) return middle;
      if (compare < 0) low = middle + 1; else high = middle - 1;
    }
    return -1;
  }
  private compare(start: number, end: number, term: string): number {
    const length = Math.min(end - start, term.length);
    for (let i = 0; i < length; i++) {
      const difference = this.terms.charCodeAt(start + i) - term.charCodeAt(i);
      if (difference) return difference;
    }
    return end - start - term.length;
  }
}

function uint32(value: string | Buffer, limit: number): Uint32Array {
  if (!Buffer.isBuffer(value) && (typeof value !== 'string' || value.length > 24 * 1024 * 1024))
    throw Error('KNOWLEDGE_INDEX_PACKED');
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value, 'base64');
  if (buffer.length % 4 || buffer.length / 4 > limit) throw Error('KNOWLEDGE_INDEX_PACKED');
  const values = new Uint32Array(buffer.length / 4);
  for (let i = 0; i < values.length; i++) values[i] = buffer.readUInt32LE(i * 4);
  return values;
}

/**
 * 打开列式索引：只解头部与偏移表，posting 字节保持一份 Buffer。
 * 逐词解码时校验单调与越界，损坏不会被静默当成“没有命中”。
 */
export function openColumnarSearch(packed: ColumnarKnowledgeSearch | ColumnarSearchBytes): { data: KnowledgeSearchData; postings: PostingLookup } {
  if (!packed || packed.encoding !== COLUMNAR_ENCODING || typeof packed.identity !== 'string' ||
      !/^[a-f0-9]{64}$/.test(packed.identity)) throw Error('KNOWLEDGE_INDEX_PACKED');
  if ('hash' in packed) {
    const { hash: identity, ...body } = packed;
    if (identity !== hash(body)) throw Error('KNOWLEDGE_INDEX_PACKED');
  } else if (!Buffer.isBuffer(packed.body) || !Buffer.isBuffer(packed.termOffsets) || !Buffer.isBuffer(packed.postingOffsets)) {
    throw Error('KNOWLEDGE_INDEX_PACKED');
  }
  const headings = packed.headings, rawChunks = packed.chunks;
  if (!Array.isArray(headings) || headings.some(item => typeof item !== 'string' || item.length > 1024) ||
    !Array.isArray(rawChunks) || rawChunks.length > 250000) throw Error('KNOWLEDGE_INDEX_PACKED');
  const chunks: KnowledgeChunk[] = rawChunks.map(c => {
    if (!Array.isArray(c) || c.length !== 4 || !headings[c[3]]) throw Error('KNOWLEDGE_INDEX_CHUNK');
    return { document: c[0], start: c[1], end: c[2], heading: headings[c[3]] };
  });
  if (typeof packed.terms !== 'string' || (typeof packed.body !== 'string' && !Buffer.isBuffer(packed.body)) ||
      packed.body.length > 24 * 1024 * 1024)
    throw Error('KNOWLEDGE_INDEX_PACKED');
  const termOffsets = uint32(packed.termOffsets, 2000000);
  const postingOffsets = uint32(packed.postingOffsets, 2000001);
  if (!termOffsets.length || postingOffsets.length !== termOffsets.length + 1) throw Error('KNOWLEDGE_INDEX_PACKED');
  for (let i = 1; i < termOffsets.length; i++) if (termOffsets[i] <= termOffsets[i - 1]) throw Error('KNOWLEDGE_INDEX_PACKED');
  if (termOffsets[0] !== 0 || termOffsets[termOffsets.length - 1] >= packed.terms.length + 1) throw Error('KNOWLEDGE_INDEX_PACKED');
  const buffer = Buffer.isBuffer(packed.body) ? packed.body : Buffer.from(packed.body, 'base64');
  if (postingOffsets[0] !== 0 || postingOffsets[postingOffsets.length - 1] !== buffer.length) throw Error('KNOWLEDGE_INDEX_PACKED');
  for (let i = 1; i < postingOffsets.length; i++) if (postingOffsets[i] < postingOffsets[i - 1]) throw Error('KNOWLEDGE_INDEX_PACKED');
  const data: KnowledgeSearchData = { schemaVersion: 1, sourceIdentity: packed.sourceIdentity, chunks,
    postings: Object.create(null), hash: packed.identity };
  return { data, postings: new ColumnarPostings(packed.terms, termOffsets, buffer, postingOffsets) };
}

/** 列式索引只校验头部与偏移；chunks 仍需逐条满足原合同。 */
export function validateColumnarSearch(data: KnowledgeSearchData, sources: Pick<KnowledgeSource, 'paths' | 'hash' | 'kind'>[]): void {
  if (!data || data.schemaVersion !== 1 || data.sourceIdentity !== sourceIdentity(sources) || !Array.isArray(data.chunks) ||
    data.chunks.length > 250000) throw Error('KNOWLEDGE_INDEX');
  for (const chunk of data.chunks)
    if (!chunk || !Number.isInteger(chunk.document) || !sources[chunk.document] ||
      !Number.isInteger(chunk.start) || chunk.start < 1 || !Number.isInteger(chunk.end) || chunk.end < chunk.start ||
      typeof chunk.heading !== 'string' || chunk.heading.length > 1024) throw Error('KNOWLEDGE_INDEX_CHUNK');
}

export function unpackKnowledgeSearch(packed: PackedKnowledgeSearch): KnowledgeSearchData {
  if (packed.encoding !== 'delta-brotli-v1' || typeof packed.body !== 'string' || packed.body.length > 24 * 1024 * 1024 ||
    packed.hash !== hash(packed.body)) throw Error('KNOWLEDGE_INDEX_PACKED');
  try {
    const [sourceIdentity, identity, headings, rawChunks, entries] =
      JSON.parse(brotliDecompressSync(Buffer.from(packed.body, 'base64'), { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8'));
    if (!Array.isArray(headings) || !Array.isArray(rawChunks) || rawChunks.length > 250000 ||
      !Array.isArray(entries) || entries.length > 1000000) throw Error();
    const chunks: KnowledgeChunk[] = rawChunks.map((c: number[]) =>
      ({ document: c[0], start: c[1], end: c[2], heading: headings[c[3]] }));
    const postings: Record<string, string> = Object.create(null);
    for (const [term, encoded] of entries) {
      if (typeof term !== 'string' || Object.hasOwn(postings, term) || typeof encoded !== 'string') throw Error();
      postings[term] = encoded;
    }
    return { schemaVersion: 1, sourceIdentity, chunks, postings, hash: identity };
  } catch { throw Error('KNOWLEDGE_INDEX_PACKED'); }
}
