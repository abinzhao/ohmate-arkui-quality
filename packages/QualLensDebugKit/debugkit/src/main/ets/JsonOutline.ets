export type JsonValueKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export class JsonNode {
  path: string = '';
  key: string = '';
  kind: JsonValueKind = 'null';
  preview: string = '';
  childCount: number = 0;
  valueText: string = '';
  depth: number = 0;
  expandable: boolean = false;
  children: JsonNode[] = [];
}

export function jsonNodePreview(node: JsonNode, english: boolean): string {
  if (node.kind !== 'array' && node.kind !== 'object') { return node.preview; }
  const prefix = node.kind === 'array' ? '[…] ' : '{…} ';
  return prefix + node.childCount + (english ? node.childCount === 1 ? ' item' : ' items' : ' 项');
}

class ParseState {
  count: number = 0;
  truncated: boolean = false;
  maxNodes: number;
  maxDepth: number;
  constructor(maxNodes: number, maxDepth: number) {
    this.maxNodes = Math.max(16, Math.min(10000, maxNodes));
    this.maxDepth = Math.max(1, Math.min(128, maxDepth));
  }
  hasRoom(): boolean {
    if (this.count < this.maxNodes) { return true; }
    this.truncated = true;
    return false;
  }
}

function keyPath(parent: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? parent + '.' + key : parent + "['" + key.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "']";
}
function escapePreview(value: string): string {
  const text = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
  return '"' + (text.length > 80 ? text.slice(0, 80) + '…' : text) + '"';
}

/** 有界 JSON 树：默认 3000 节点 / 64 层；超出只截断展示，不影响原始文本。 */
export class JsonOutline {
  root: JsonNode | undefined = undefined;
  nodeCount: number = 0;
  truncated: boolean = false;
  error: string = '';

  // 用路径索引原始值。容器仅在用户复制时序列化，行预览可以独立裁剪。
  private values: Map<string, Object | null> = new Map();
  copyValue(node: JsonNode): string {
    const value = this.values.get(node.path);
    if (value === undefined) { throw new Error('JSON_NODE_MISSING'); }
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  static parse(text: string, maxNodes: number = 3000, maxDepth: number = 64): JsonOutline {
    const outline = new JsonOutline();
    const trimmed = text.trim();
    if (!trimmed) { outline.error = '空内容'; return outline; }
    let parsed: Object | null = null;
    try { parsed = JSON.parse(trimmed) as Object; } catch (_) {
      outline.error = 'JSON 解析失败'; return outline;
    }
    const state = new ParseState(maxNodes, maxDepth);
    outline.root = outline.build('$', '$', parsed, 0, state);
    outline.nodeCount = state.count;
    outline.truncated = state.truncated;
    return outline;
  }

  private build(path: string, key: string, value: Object | null, depth: number, state: ParseState): JsonNode {
    const node = new JsonNode();
    node.path = path; node.key = key; node.depth = depth;
    state.count++;
    this.values.set(path, value);
    if (value === null) {
      node.kind = 'null'; node.preview = 'null'; node.valueText = 'null'; return node;
    }
    if (Array.isArray(value)) {
      node.kind = 'array';
      const items = value as Object[];
      node.childCount = items.length;
      node.preview = jsonNodePreview(node, false);
      node.expandable = items.length > 0 && depth < state.maxDepth;
      if (depth >= state.maxDepth) { state.truncated = state.truncated || node.childCount > 0; return node; }
      const limit = Math.min(items.length, 300);
      for (let i = 0; i < limit && state.hasRoom(); i++) {
        node.children.push(this.build(path + '[' + i + ']', '[' + i + ']', items[i], depth + 1, state));
      }
      node.expandable = node.children.length > 0;
      if (items.length > limit) { state.truncated = true; }
      return node;
    }
    if (typeof value === 'object') {
      node.kind = 'object';
      const record = value as Record<string, Object | null>;
      const keys = Object.keys(record);
      node.childCount = keys.length;
      node.preview = jsonNodePreview(node, false);
      node.expandable = keys.length > 0 && depth < state.maxDepth;
      if (depth >= state.maxDepth) { state.truncated = state.truncated || node.childCount > 0; return node; }
      const limit = Math.min(keys.length, 300);
      for (let i = 0; i < limit && state.hasRoom(); i++) {
        const childKey = keys[i];
        node.children.push(this.build(keyPath(path, childKey), childKey, record[childKey], depth + 1, state));
      }
      node.expandable = node.children.length > 0;
      if (keys.length > limit) { state.truncated = true; }
      return node;
    }
    if (typeof value === 'string') {
      const text = value as string;
      node.kind = 'string'; node.preview = escapePreview(text); node.valueText = text.slice(0, 65536); return node;
    }
    if (typeof value === 'number') {
      node.kind = 'number'; node.preview = String(value); node.valueText = String(value); return node;
    }
    if (typeof value === 'boolean') {
      node.kind = 'boolean'; node.preview = String(value); node.valueText = String(value); return node;
    }
    node.kind = 'string'; node.preview = String(value).slice(0, 80); node.valueText = String(value);
    return node;
  }

  /** 展开到指定层，返回所有可展开路径。 */
  pathsToDepth(depth: number): string[] {
    const result: string[] = [];
    const visit = (node: JsonNode | undefined): void => {
      if (!node) { return; }
      if (node.expandable && node.depth < depth) {
        result.push(node.path);
        node.children.forEach((child: JsonNode) => visit(child));
      }
    };
    visit(this.root);
    return result;
  }

  flatten(expanded: string[], query: string, english: boolean = false): JsonNode[] {
    const result: JsonNode[] = [];
    if (!this.root) { return result; }
    const term = query.trim().toLowerCase();
    if (!term) {
      const walk = (node: JsonNode, parentVisible: boolean): void => {
        if (!parentVisible) { return; }
        result.push(node);
        if (node.expandable && expanded.includes(node.path)) {
          node.children.forEach((child: JsonNode) => walk(child, true));
        }
      };
      walk(this.root, true);
      return result;
    }
    const matched: Set<string> = new Set();
    const collect = (node: JsonNode): boolean => {
      let childMatch: boolean = false;
      for (const child of node.children) { if (collect(child)) { childMatch = true; } }
      if (node.key.toLowerCase().includes(term) || jsonNodePreview(node, english).toLowerCase().includes(term) ||
        node.valueText.toLowerCase().includes(term) || childMatch) { matched.add(node.path); return true; }
      return false;
    };
    collect(this.root);
    const walk = (node: JsonNode): void => {
      if (!matched.has(node.path)) { return; }
      result.push(node);
      node.children.forEach((child: JsonNode) => walk(child));
    };
    walk(this.root);
    return result;
  }
}
