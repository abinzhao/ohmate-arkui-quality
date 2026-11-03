import { queryFaultRules, type KnowledgeIndex } from '@ohmate/core';
import { ExtensionControl } from './extensions/control.js';

/** 工作台只读查询和变更预览；执行仍由ProjectRuntime及其宿主审批完成。 */
export class WorkbenchQueries {
  readonly extensions: ExtensionControl;
  constructor(readonly root: string, private readonly knowledge: () => Promise<KnowledgeIndex>) {
    this.extensions = new ExtensionControl(root);
  }
  async read(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const operation = payload.operation, { operation: _operation, ...args } = payload;
    if (operation === 'knowledge.rules') return queryFaultRules(this.root, args);
    const keys = operation === 'knowledge.catalog' ? ['offset', 'limit'] :
      operation === 'knowledge.search' ? ['query'] :
      operation === 'knowledge.read' ? ['id', 'sourceHash', 'startLine', 'endLine'] :
      operation === 'extensions.import' ? ['file'] :
      operation === 'extensions.preview' ? ['action', 'id', 'hash', 'kind', 'bundle'] :
      operation === 'extensions.list' ? [] : null;
    if (!keys || Object.keys(args).some(key => !keys.includes(key))) throw Error('RUNTIME_ARGUMENT');
    if (operation === 'extensions.list') return this.extensions.catalog();
    if (operation === 'extensions.import') return { plan: await this.extensions.importFile(args.file as string) };
    if (operation === 'extensions.preview') return { plan: await this.extensions.preview(args) };
    const index = await this.knowledge();
    if (operation === 'knowledge.catalog') return index.catalog(args.offset as number | undefined, args.limit as number | undefined);
    if (operation === 'knowledge.search') {
      if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 2000 || args.query.includes('\0'))
        throw Error('RUNTIME_ARGUMENT');
      return { items: index.search(args.query), origin: 'builtin', coverage: index.coverage() };
    }
    if (typeof args.id !== 'string' || typeof args.sourceHash !== 'string' ||
      args.startLine !== undefined && !Number.isInteger(args.startLine) || args.endLine !== undefined && !Number.isInteger(args.endLine))
      throw Error('RUNTIME_ARGUMENT');
    return index.read(args.id, args.sourceHash, args.startLine as number | undefined, args.endLine as number | undefined);
  }
}
