import { createHash } from 'node:crypto';
import { gunzipSync, brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import type { KnowledgeSource } from './knowledge.js';

export interface KnowledgeChunk { document: number; start: number; end: number; heading: string }
export interface KnowledgeSearchData {
  schemaVersion: 1; sourceIdentity: string; chunks: KnowledgeChunk[]; postings: Record<string, number[] | string>; hash: string;
}
export interface PackedKnowledgeSearch { encoding: 'delta-brotli-v1'; body: string; hash: string }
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
export function* postingValues(value: number[] | string): Generator<number> {
  if (Array.isArray(value)) { yield* value; return; }
  let previous = 0, delta = 0, shift = 0;
  for (const byte of Buffer.from(value, 'base64')) {
    delta |= (byte & 127) << shift;
    if (byte & 128) { shift += 7; if (shift > 21) throw Error('KNOWLEDGE_INDEX_POSTING'); }
    else { previous += delta; yield previous; delta = 0; shift = 0; }
  }
  if (shift) throw Error('KNOWLEDGE_INDEX_POSTING');
}
/** Delta varints preserve every posting. Shared headings and Brotli avoid expanding the 24MiB distribution budget. */
export function packKnowledgeSearch(data: KnowledgeSearchData): PackedKnowledgeSearch {
  const headings: string[] = [], headingIds = new Map<string, number>();
  const chunks = data.chunks.map(c => {
    if (!headingIds.has(c.heading)) { headingIds.set(c.heading, headings.length); headings.push(c.heading); }
    return [c.document, c.start, c.end, headingIds.get(c.heading)!];
  });
  const postings = Object.entries(data.postings).map(([term, ids]) => {
    const bytes: number[] = [];
    let previous = 0;
    for (const id of postingValues(ids)) {
      let delta = id - previous; previous = id;
      while (delta > 127) { bytes.push((delta & 127) | 128); delta >>>= 7; }
      bytes.push(delta);
    }
    return [term, Buffer.from(bytes).toString('base64')];
  });
  const packed = brotliCompressSync(JSON.stringify([data.sourceIdentity, data.hash, headings, chunks, postings]),
    { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
  return { encoding: 'delta-brotli-v1', body: packed.toString('base64'), hash: hash(packed.toString('base64')) };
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
