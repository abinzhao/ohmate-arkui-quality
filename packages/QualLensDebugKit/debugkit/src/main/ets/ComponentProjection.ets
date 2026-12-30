import { ComponentRecord } from './ComponentInspector';

export function sameComponent(a: ComponentRecord | undefined, b: ComponentRecord | undefined): boolean {
  return !!a && !!b && a.uniqueId === b.uniqueId && a.instanceId === b.instanceId && a.windowId === b.windowId &&
    a.type === b.type && a.componentId === b.componentId;
}

/** ComponentInspector emits each parent before its children, including across registered roots. */
export class ComponentProjection {
  readonly byId: Map<number, ComponentRecord> = new Map();
  private visiblePath: Set<number> = new Set();
  private terms: Map<number, string> = new Map();
  private previousExpanded?: number[];
  private previousQuery: string = '';
  private previousVisible: boolean = false;
  private rows: ComponentRecord[] = [];

  constructor(nodes: ComponentRecord[]) {
    for (const node of nodes) {
      if (node.depth > 0 && !this.byId.has(node.parentUniqueId)) { continue; }
      this.byId.set(node.uniqueId, node);
      if (node.visible && (node.depth === 0 || this.visiblePath.has(node.parentUniqueId))) {
        this.visiblePath.add(node.uniqueId);
      }
      this.terms.set(node.uniqueId, (node.type + ' ' + node.componentId + ' ' + node.uniqueId).toLowerCase());
    }
  }

  project(expanded: number[], query: string, onlyVisible: boolean): ComponentRecord[] {
    const term = query.trim().toLowerCase();
    if (this.previousExpanded === expanded && this.previousVisible === onlyVisible && this.previousQuery === term) {
      return this.rows;
    }
    const opened = new Set(expanded);
    const included: Set<number> = new Set();
    const rows: ComponentRecord[] = [];
    this.byId.forEach((node: ComponentRecord) => {
      if (onlyVisible && !this.visiblePath.has(node.uniqueId)) { return; }
      if (term) {
        if (!this.terms.get(node.uniqueId)?.includes(term)) { return; }
        let current: ComponentRecord | undefined = node;
        while (current && !included.has(current.uniqueId)) {
          included.add(current.uniqueId);
          current = current.depth > 0 ? this.byId.get(current.parentUniqueId) : undefined;
        }
      } else if (node.depth === 0 || (included.has(node.parentUniqueId) && opened.has(node.parentUniqueId))) {
        included.add(node.uniqueId);
        rows.push(node);
      }
    });
    if (term) {
      this.byId.forEach((node: ComponentRecord) => { if (included.has(node.uniqueId)) { rows.push(node); } });
    }
    this.previousExpanded = expanded;
    this.previousVisible = onlyVisible;
    this.previousQuery = term;
    this.rows = rows;
    return rows;
  }

  parents(id: number): ComponentRecord[] {
    const result: ComponentRecord[] = [];
    let current = this.byId.get(id);
    while (current && current.depth > 0 && result.length < 64) {
      current = this.byId.get(current.parentUniqueId);
      if (current) { result.push(current); }
    }
    return result;
  }
}
