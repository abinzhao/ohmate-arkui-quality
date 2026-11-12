import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { KnowledgeIndex, type KnowledgeAccess } from './knowledge.js';

/** 首次知识查询才解压/索引；普通聊天不承担 2.5s 启动成本。 */
export class LazyKnowledgeIndex implements KnowledgeAccess {
  readonly identity: string;
  private loaded?: KnowledgeIndex;
  constructor(private readonly file: string) {
    this.identity = createHash('sha256').update(readFileSync(file)).digest('hex');
  }
  private get index(): KnowledgeIndex { return this.loaded ??= KnowledgeIndex.loadSync(this.file); }
  coverage() { return this.index.coverage(); }
  issueCatalog() { return this.index.issueCatalog(); }
  issues(query: string, limit = 8) { return this.index.issues(query, limit); }
  search(query: string, limit = 5) { return this.index.search(query, limit); }
  searchPage(query: string, offset = 0, limit = 5) { return this.index.searchPage(query, offset, limit); }
  catalog(offset = 0, limit = 40) { return this.index.catalog(offset, limit); }
  read(id: string, expectedHash?: string, startLine?: number, endLine?: number) {
    return this.index.read(id, expectedHash, startLine, endLine);
  }
  searchStats() { return this.index.searchStats(); }
  findByPath(relative: string) { return this.index.findByPath(relative); }
}
