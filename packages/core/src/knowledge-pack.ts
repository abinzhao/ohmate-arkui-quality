import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { KnowledgeCorpus } from './knowledge.js';
import type { ColumnarKnowledgeSearch, ColumnarSearchBytes } from './knowledge-search.js';
import type { PackedKnowledgeIssues } from './knowledge-issues.js';

const magic = Buffer.from('QLKNOW2\n');
const prefixLength = magic.length + 4;
const maxPack = 24 * 1024 * 1024;
const maxMetadata = 16 * 1024 * 1024;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const fields = ['termOffsets', 'postingOffsets', 'body'] as const;
type BaseSource = Omit<KnowledgeCorpus['sources'][number], 'text' | 'body'>;
type IndexedInput = { schemaVersion: '1.0'; sources: (BaseSource & { body: string })[];
  issues: PackedKnowledgeIssues; search: ColumnarKnowledgeSearch; inventory?: unknown };
export type IndexedKnowledgeCorpus = Omit<IndexedInput, 'sources' | 'search'> & {
  sources: (BaseSource & { body: Buffer })[];
  search: ColumnarSearchBytes;
};
type DirectoryEntry = [bytes: number, hash: string];
type Metadata = Omit<IndexedInput, 'sources' | 'search'> & {
  sources: (BaseSource & { bytes: number })[];
  search: Omit<ColumnarKnowledgeSearch, typeof fields[number] | 'hash'>;
  sections: DirectoryEntry[];
};

/** 使用单一文件原有资源边界。索引与正文只记录区间，不在装载时转成 Base64 或复制。 */
export function encodeIndexedKnowledge(corpus: IndexedInput): Buffer {
  const { termOffsets, postingOffsets, body, hash: _hash, ...search } = corpus.search;
  const sections = [termOffsets, postingOffsets, body].map(value => Buffer.from(value, 'base64'));
  const bodies: Buffer[] = [];
  const sources = corpus.sources.map(({ body, ...source }) => {
    const bytes = Buffer.from(body, 'base64');
    bodies.push(bytes);
    return { ...source, bytes: bytes.length };
  });
  const metadata: Metadata = { ...corpus, sources, search, sections: sections.map(bytes => [bytes.length, digest(bytes)]) };
  const json = Buffer.from(JSON.stringify(metadata));
  if (json.length > maxMetadata) throw Error('KNOWLEDGE_PACK_METADATA');
  const compressed = gzipSync(json, { level: 9 });
  const prefix = Buffer.alloc(prefixLength);
  magic.copy(prefix);
  prefix.writeUInt32LE(compressed.length, magic.length);
  const bytes = Buffer.concat([prefix, compressed, ...sections, ...bodies]);
  if (bytes.length > maxPack) throw Error('KNOWLEDGE_BUNDLE_SIZE');
  return bytes;
}

/** 返回普通旧包时由原入口读取；分段表出错时失败，不退回尝试其它格式。 */
export function decodeIndexedKnowledge(bytes: Buffer): IndexedKnowledgeCorpus | undefined {
  if (!bytes.subarray(0, magic.length).equals(magic)) return undefined;
  if (bytes.length < prefixLength || bytes.length > maxPack) throw Error('KNOWLEDGE_PACK_SIZE');
  const metadataEnd = prefixLength + bytes.readUInt32LE(magic.length);
  if (metadataEnd <= prefixLength || metadataEnd > bytes.length) throw Error('KNOWLEDGE_PACK_METADATA');
  let metadata: Metadata;
  try {
    metadata = JSON.parse(gunzipSync(bytes.subarray(prefixLength, metadataEnd), { maxOutputLength: maxMetadata }).toString('utf8'));
  } catch { throw Error('KNOWLEDGE_PACK_METADATA'); }
  if (!metadata || metadata.schemaVersion !== '1.0' || !Array.isArray(metadata.sources) ||
      metadata.sources.length > 12000 || !Array.isArray(metadata.sections) || metadata.sections.length !== fields.length ||
      !metadata.search || !metadata.issues) throw Error('KNOWLEDGE_PACK_METADATA');
  let offset = metadataEnd;
  const take = (length: number): Buffer => {
    if (!Number.isSafeInteger(length) || length < 1 || length > bytes.length - offset) throw Error('KNOWLEDGE_PACK_SECTION');
    const value = bytes.subarray(offset, offset + length);
    offset += length;
    return value;
  };
  const columns = metadata.sections.map(entry => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[1] !== 'string') throw Error('KNOWLEDGE_PACK_SECTION');
    const section = take(entry[0]);
    if (digest(section) !== entry[1]) throw Error('KNOWLEDGE_PACK_HASH');
    return section;
  });
  const sources = metadata.sources.map(source => {
    if (!source || typeof source !== 'object') throw Error('KNOWLEDGE_PACK_SECTION');
    const { bytes: length, ...info } = source;
    return { ...info, body: take(length) };
  });
  if (offset !== bytes.length) throw Error('KNOWLEDGE_PACK_SECTION');
  return { schemaVersion: metadata.schemaVersion, inventory: metadata.inventory, sources, issues: metadata.issues,
    search: { ...metadata.search, termOffsets: columns[0], postingOffsets: columns[1], body: columns[2] } };
}
