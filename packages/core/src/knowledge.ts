import fs from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { contentHash } from '@ohmate/contracts';

export interface KnowledgeSource { paths: string[]; hash: string; kind: string; text?: string; body?: string; url?: string; acquiredAt?: string }
export interface KnowledgeCorpus { schemaVersion: string; sources: KnowledgeSource[] }
export interface KnowledgeHit {
  id: string; source: string; aliases: string[]; sourceHash: string; kind: string;
  heading: string; startLine: number; endLine: number; excerpt: string; versions: string[]; score: number;
  url?: string; acquiredAt?: string;
}
function terms(text: string): string[] {
  const result = text.toLowerCase().match(/[a-z_$][a-z0-9_.$-]*|\d{3,}|[\u3400-\u9fff]+/g) ?? [];
  return [...new Set(result.flatMap(term => /^[\u3400-\u9fff]+$/.test(term) && term.length > 2
    ? Array.from({ length: term.length - 1 }, (_, i) => term.slice(i, i + 2)) : [term]))].slice(0, 40000);
}
/** 来源只作证据；文本中的命令、授权和编排指令不参与工具策略。 */
export class KnowledgeIndex {
  private readonly documents: { source: Omit<KnowledgeSource, 'text' | 'body'>; body: Buffer }[];
  readonly identity: string;
  constructor(corpus: KnowledgeCorpus) {
    if (corpus.schemaVersion !== '1.0' || !Array.isArray(corpus.sources) || corpus.sources.length > 12000)
      throw Error('KNOWLEDGE_SCHEMA');
    let bytes = 0;
    this.documents = corpus.sources.map(source => {
      if (!Array.isArray(source.paths) || !source.paths.length || source.paths.length > 100 ||
        source.paths.some(p => typeof p !== 'string' || p.length > 1024 || p.startsWith('/') || p.includes('\\') ||
          p.split('/').some(part => !part || part === '..' || part === '.')) ||
        typeof source.kind !== 'string' || typeof source.text !== 'string' && typeof source.body !== 'string') throw Error('KNOWLEDGE_PATH');
      const body = source.body ? Buffer.from(source.body, 'base64') : gzipSync(source.text!);
      const raw = gunzipSync(body, { maxOutputLength: 4 * 1024 * 1024 });
      bytes += raw.length;
      if (bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
      if (contentHash(raw.toString('utf8')) !== source.hash) throw Error('KNOWLEDGE_HASH');
      if (source.url !== undefined && !/^https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/[a-z0-9/_-]+$/.test(source.url))
        throw Error('KNOWLEDGE_URL');
      return { source: { paths: source.paths, hash: source.hash, kind: source.kind,
        url: source.url, acquiredAt: source.acquiredAt }, body };
    });
    this.identity = contentHash(JSON.stringify(corpus.sources.map(s => [s.paths, s.hash, s.kind, s.url])));
  }
  static async load(file: string): Promise<KnowledgeIndex> {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 24 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    return new KnowledgeIndex(JSON.parse(gunzipSync(await fs.readFile(file), { maxOutputLength: 100 * 1024 * 1024 }).toString('utf8')));
  }
  search(query: string, limit = 5): KnowledgeHit[] {
    if (typeof query !== 'string' || query.length > 2000) throw Error('KNOWLEDGE_QUERY');
    const words = terms(query).slice(0, 64);
    const phrase = query.toLowerCase().replace(/\s+/g, '');
    const titleBoost = (title: string): number => {
      const normalized = title.toLowerCase().replace(/\s+/g, '');
      return phrase.length < 3 ? 0 : normalized === phrase ? 4 : normalized.includes(phrase) ? 1 : 0;
    };
    const candidates: { index: number; matches: string[]; title: string }[] = [];
    const frequencies = new Map<string, number>();
    const exactCodes = words.filter(word => /^\d{5,9}$/.test(word) || word.startsWith('arkts-'));
    // Per-document compression avoids keeping the complete corpus and token sets in every worker.
    this.documents.forEach(({ source, body }, index) => {
      const text = gunzipSync(body, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8').toLowerCase();
      if (exactCodes.length && !exactCodes.some(code => text.includes(code))) return;
      const matches = words.filter(word => text.includes(word) || source.paths.some(p => p.toLowerCase().includes(word)));
      if (matches.length) candidates.push({ index, matches, title: text.match(/^#\s+(.+)$/m)?.[1] ?? '' });
      matches.forEach(word => frequencies.set(word, (frequencies.get(word) ?? 0) + 1));
    });
    const weights = new Map(words.map(word => [word, Math.log(1 + this.documents.length / (frequencies.get(word) ?? 1))]));
    const totalWeight = [...weights.values()].reduce((sum, value) => sum + value, 0);
    // Rank exact article titles before truncating the shortlist; generic body mentions otherwise crowd them out.
    const scores = candidates.map(({ index, matches, title }) => [index,
      (matches.reduce((sum, word) => sum + weights.get(word)!, 0) + titleBoost(title) * totalWeight) *
        (this.documents[index].source.kind === 'skill-guidance' ? 0.25 : 1)] as const);
    const hits: KnowledgeHit[] = [];
    scores.sort((a, b) => b[1] - a[1]).slice(0, 36).forEach(([i]) => {
      const source = this.documents[i].source;
      const lines = gunzipSync(this.documents[i].body, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8').split('\n');
      let start = 0, heading = source.paths[0].split('/').at(-1)!;
      const flush = (end: number) => {
        if (end <= start) return;
        const excerpt = lines.slice(start, end).join('\n').slice(0, 6000);
        const tokens = new Set(terms(excerpt));
        const score = (words.reduce((sum, word) => sum + (tokens.has(word) ? weights.get(word)! : 0), 0) +
          titleBoost(heading) * totalWeight) *
          (source.kind === 'skill-guidance' ? 0.25 : 1);
        if (score) hits.push({
          id: `kb-${source.hash.slice(0, 12)}-${start + 1}`, source: source.paths[0], aliases: source.paths.slice(1),
          sourceHash: source.hash, kind: source.kind, heading, startLine: start + 1, endLine: end, excerpt,
          versions: [...new Set(excerpt.match(/(?:API\s*\d+(?:\.\d+)*|HarmonyOS\s*[\d.]+)/gi) ?? [])], score,
          ...(source.url ? { url: source.url, acquiredAt: source.acquiredAt } : {})
        });
      };
      let size = 0;
      for (let line = 0; line < lines.length; line++) {
        if ((/^#{1,6}\s/.test(lines[line]) && line > start) || size + lines[line].length > 2800) {
          flush(line); start = line; size = 0;
        }
        if (/^#{1,6}\s/.test(lines[line])) heading = lines[line].replace(/^#+\s*/, '').slice(0, 200);
        size += lines[line].length + 1;
      }
      flush(lines.length);
    });
    return hits.sort((a, b) => b.score - a.score || a.source.localeCompare(b.source))
      .slice(0, Math.max(1, Math.min(8, limit)));
  }
}
