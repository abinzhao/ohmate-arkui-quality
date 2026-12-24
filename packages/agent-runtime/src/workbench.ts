import { SKILL_CATALOG, queryFaultRules, searchFaultRules, type KnowledgeIndex } from '@quallens/core';

/** 工作台只读查询；执行仍由ProjectRuntime及其宿主审批完成。 */
export class WorkbenchQueries {
  constructor(readonly root: string, private readonly knowledge: () => Promise<KnowledgeIndex>) {}
  /** 工作台按技能ID读取内置正文；只读知识快照，不接受脚本或任意路径。 */
  async skillRead(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { skillId, path: relative, startLine, endLine } = payload;
    if (typeof skillId !== 'string' || typeof relative !== 'string' || relative.length > 1024 ||
      relative.includes('\\') || relative.startsWith('/') ||
      relative.split('/').some(part => !part || part === '..' || part === '.') ||
      startLine !== undefined && !Number.isInteger(startLine) || endLine !== undefined && !Number.isInteger(endLine))
      throw Error('RUNTIME_ARGUMENT');
    const skill = SKILL_CATALOG.find(item => item.id === skillId);
    if (!skill) throw Error('SKILL_NOT_FOUND');
    const index = await this.knowledge(), document = index.findByPath(`${skill.id}/${relative}`);
    if (!document) throw Error('SKILL_NOT_FOUND');
    const start = Number(startLine ?? 1), end = Number(endLine ?? start + 119);
    return index.read(document.id, document.sourceHash, start, end);
  }
  async read(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const operation = payload.operation, { operation: _operation, ...args } = payload;
    if (operation === 'knowledge.rules') return queryFaultRules(this.root, args);
    const keys = operation === 'knowledge.catalog' ? ['offset', 'limit'] :
      operation === 'knowledge.search' ? ['query'] :
      operation === 'knowledge.searchGlobal' ? ['query', 'type', 'offset', 'limit'] :
      operation === 'knowledge.read' ? ['id', 'sourceHash', 'startLine', 'endLine'] : null;
    if (!keys || Object.keys(args).some(key => !keys.includes(key))) throw Error('RUNTIME_ARGUMENT');
    const index = await this.knowledge();
    if (operation === 'knowledge.catalog') return index.catalog(args.offset as number | undefined, args.limit as number | undefined);
    if (operation === 'knowledge.search') {
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 2000 || args.query.includes('\0'))
        throw Error('RUNTIME_ARGUMENT');
      return { items: index.search(args.query), origin: 'builtin', coverage: index.coverage() };
    }
    if (operation === 'knowledge.searchGlobal') {
      const query = args.query, type = args.type ?? 'all', offset = args.offset ?? 0, limit = args.limit ?? 40;
      if (typeof query !== 'string' || !query.trim() || query.length > 2000 || query.includes('\0') ||
        !['all', 'document', 'rule'].includes(String(type)) ||
        !Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 100)
        throw Error('RUNTIME_ARGUMENT');
      const documents = type === 'rule' ? { total: 0, items: [] as ReturnType<KnowledgeIndex['search']> } :
        index.searchPage(query, 0, 200);
      const rules = type === 'document' ? { total: 0, items: [] as Record<string, unknown>[] } :
        await searchFaultRules(this.root, { query, offset: 0, limit: 100 }, undefined) as { total: number; items: Record<string, unknown>[] };
      const rank = (item: Record<string, unknown>) => item.matchKind === 'exact-id' ? 2 : item.matchKind === 'exact-feature' ? 1 : 0;
      const merged: Record<string, unknown>[] = [
        ...documents.items.map(item => ({ ...item, type: 'document', snippet: item.excerpt.slice(0, 240),
          matchedFields: ['标题', '正文'], score: item.score })),
        ...rules.items
      ];
      merged.sort((a, b) => rank(b) - rank(a) || Number(b.score) - Number(a.score) || String(a.heading).localeCompare(String(b.heading)));
      const start = Number(offset), end = start + Number(limit);
      return { kind: 'global-search', query, type, offset: start, limit: Number(limit), total: documents.total + rules.total,
        counts: { documents: documents.total, rules: rules.total }, items: merged.slice(start, end),
        origin: 'builtin', coverage: index.coverage() };
    }
    if (typeof args.id !== 'string' || typeof args.sourceHash !== 'string' ||
      args.startLine !== undefined && !Number.isInteger(args.startLine) || args.endLine !== undefined && !Number.isInteger(args.endLine))
      throw Error('RUNTIME_ARGUMENT');
    return index.read(args.id, args.sourceHash, args.startLine as number | undefined, args.endLine as number | undefined);
  }
}
