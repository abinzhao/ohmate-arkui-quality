import { redact } from '../crash.js';

interface HeapClass { name: string; type: string; count: number; selfBytes: number; nativeBytes: number; reachableCount: number; representative: number }
function graph(text: string) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 128 * 1024 * 1024) throw Error('HEAP_LIMIT');
  const value = JSON.parse(text), meta = value?.snapshot?.meta;
  if (!meta || !Array.isArray(meta.node_fields) || !Array.isArray(meta.edge_fields) ||
    !Array.isArray(value.nodes) || !Array.isArray(value.edges) || !Array.isArray(value.strings) ||
    value.strings.some((s: unknown) => typeof s !== 'string')) throw Error('HEAP_SCHEMA');
  const nodes: number[] = value.nodes, edges: number[] = value.edges, strings: string[] = value.strings;
  const width = meta.node_fields.length, edgeWidth = meta.edge_fields.length;
  if (width < 5 || width > 32 || edgeWidth < 3 || edgeWidth > 16) throw Error('HEAP_LAYOUT');
  const count = nodes.length / width, edgeCount = edges.length / edgeWidth;
  if (!Number.isInteger(count) || !count || count > 1500000 || !Number.isInteger(edgeCount) || edgeCount > 5000000 ||
    value.snapshot.node_count !== count || value.snapshot.edge_count !== edgeCount) throw Error('HEAP_COUNTS');
  const offsets: Record<string, number> = Object.fromEntries(['type', 'name', 'id', 'self_size', 'edge_count'].map(k => [k, meta.node_fields.indexOf(k)]));
  const edgeOffsets: Record<string, number> = Object.fromEntries(['type', 'name_or_index', 'to_node'].map(k => [k, meta.edge_fields.indexOf(k)]));
  if ([...Object.values(offsets), ...Object.values(edgeOffsets)].some(n => n < 0) ||
    new Set(meta.node_fields).size !== width || new Set(meta.edge_fields).size !== edgeWidth) throw Error('HEAP_LAYOUT');
  const types: string[] = meta.node_types?.[offsets.type], edgeTypes: string[] = meta.edge_types?.[edgeOffsets.type];
  if (!Array.isArray(types) || !Array.isArray(edgeTypes) || types.some(t => typeof t !== 'string')) throw Error('HEAP_TYPES');
  // HarmonyOS device snapshots extend the V8 schema with native/native_string/xref edges.
  const knownEdges = ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak',
    'native', 'native_string', 'xref'];
  if (edgeTypes.some(t => !knownEdges.includes(t))) throw Error('HEAP_EDGE_TYPE');
  const nativeOffset = meta.node_fields.indexOf('native_size');
  const start = new Uint32Array(count + 1), ids = new Map<number, number>();
  const nonnegative = (n: number) => Number.isSafeInteger(n) && n >= 0;
  let offset = 0;
  for (let n = 0; n < count; n++) {
    const i = n * width, id = nodes[i + offsets.id], name = nodes[i + offsets.name], type = nodes[i + offsets.type];
    if (![id, name, type, nodes[i + offsets.self_size], nodes[i + offsets.edge_count]].every(nonnegative) ||
      name >= strings.length || type >= types.length || (ids.has(id) && id !== 0)) throw Error('HEAP_NODE');
    if (nativeOffset >= 0 && !nonnegative(nodes[i + nativeOffset])) throw Error('HEAP_NATIVE_SIZE');
    // HarmonyOS snapshots use id 0 for every root handle; keep the first mapping for lookups.
    if (!ids.has(id)) ids.set(id, n);
    start[n] = offset; offset += nodes[i + offsets.edge_count] * edgeWidth;
    if (offset > edges.length) throw Error('HEAP_EDGES');
  }
  start[count] = offset;
  if (offset !== edges.length) throw Error('HEAP_EDGES');
  for (let e = 0; e < edges.length; e += edgeWidth) {
    const to = edges[e + edgeOffsets.to_node], type = edges[e + edgeOffsets.type], name = edges[e + edgeOffsets.name_or_index];
    if (![to, type, name].every(nonnegative) || to % width || to >= nodes.length || type >= edgeTypes.length ||
      !['element', 'hidden'].includes(edgeTypes[type]) && name >= strings.length) throw Error('HEAP_EDGE_RANGE');
  }
  const describe = (n: number) => {
    const i = n * width, type = types[nodes[i + offsets.type]];
    return { id: nodes[i + offsets.id], type,
      name: /string/i.test(type) ? '(string)' : redact(strings[nodes[i + offsets.name]]).slice(0, 200),
      selfBytes: nodes[i + offsets.self_size], nativeBytes: nativeOffset < 0 ? 0 : nodes[i + nativeOffset] };
  };
  const root = describe(0);
  const hasV8GcRoot = () => {
    for (let e = 0; e < start[1]; e += edgeWidth) {
      if (edgeTypes[edges[e + edgeOffsets.type]] !== 'element') continue;
      const target = edges[e + edgeOffsets.to_node];
      if (types[nodes[target + offsets.type]] === 'synthetic' &&
        strings[nodes[target + offsets.name]] === '(GC roots)') return true;
    }
    return false;
  };
  // Node's V8 writer can emit an unnamed root wrapping the named GC roots.
  if (root.type !== 'synthetic' || (!/\(root\)|GC roots|SyntheticRoot/i.test(root.name) &&
    !(root.name === '' && hasV8GcRoot()))) throw Error('HEAP_ROOT');
  const parents = new Int32Array(count).fill(-1), parentEdges = new Int32Array(count).fill(-1);
  const queue = new Uint32Array(count); let size = 1;
  queue[0] = 0; parents[0] = 0;
  for (let cursor = 0; cursor < size; cursor++) {
    const n = queue[cursor];
    for (let e = start[n]; e < start[n + 1]; e += edgeWidth) {
      if (edgeTypes[edges[e + edgeOffsets.type]] === 'weak') continue;
      const to = edges[e + edgeOffsets.to_node] / width;
      if (parents[to] !== -1) continue;
      parents[to] = n; parentEdges[to] = e; queue[size++] = to;
    }
  }
  const classes = new Map<string, HeapClass>();
  let totalBytes = 0, nativeBytes = 0;
  for (let n = 0; n < count; n++) {
    const node = describe(n), key = `${node.type}:${node.name}`;
    const item = classes.get(key) ?? { name: node.name, type: node.type, count: 0, selfBytes: 0, nativeBytes: 0, reachableCount: 0, representative: node.id };
    item.count++; item.selfBytes += node.selfBytes; totalBytes += node.selfBytes;
    item.nativeBytes += node.nativeBytes; nativeBytes += node.nativeBytes;
    if (!Number.isSafeInteger(totalBytes) || !Number.isSafeInteger(nativeBytes)) throw Error('HEAP_SIZE_OVERFLOW');
    if (parents[n] !== -1) { item.reachableCount++; item.representative = node.id; }
    classes.set(key, item);
  }
  const retainingPath = (id: number) => {
    const index = ids.get(id), chain: number[] = [], labels: string[] = [];
    if (index === undefined || parents[index] < 0) return { id, status: index === undefined ? 'not-found' : 'unreachable', nodes: [], edges: [] };
    let current = index;
    while (current !== 0 && chain.length < 128) {
      chain.push(current);
      const edge = parentEdges[current], type = edgeTypes[edges[edge + edgeOffsets.type]], label = edges[edge + edgeOffsets.name_or_index];
      labels.push(['element', 'hidden'].includes(type) ? `[${label}]` : redact(strings[label]).slice(0, 200));
      current = parents[current];
    }
    if (current !== 0) return { id, status: 'truncated', nodes: [], edges: [] };
    chain.push(0);
    const nodes = chain.reverse().map(describe), rootName = nodes[1]?.name ?? '';
    const rootKind = /GlobalHandle|napi_ref/.test(rootName) ? 'global-handle' : /LocalHandle/.test(rootName) ? 'local-handle' :
      /SourceTextModule|Source_Text_Module_Record|global_env|GlobalEnv/.test(rootName) ? 'vm' : /(?:Stack)?Frame/.test(rootName) ? 'frame' : 'unknown';
    return { id, status: 'found', nodes, edges: labels.reverse(), rootKind };
  };
  return { classes, retainingPath, metrics: { nodes: count, edges: edgeCount, reachableNodes: size, selfBytes: totalBytes,
    nativeBytes, nativeSizeAvailable: nativeOffset >= 0 } };
}
export function analyzeHeap(text: string, options: { baseline?: string; nodeIds?: number[] } = {}) {
  if (options.nodeIds && (!Array.isArray(options.nodeIds) || options.nodeIds.length > 16 ||
    options.nodeIds.some(n => !Number.isSafeInteger(n) || n < 0))) throw Error('HEAP_NODE_IDS');
  const current = graph(text), before = options.baseline === undefined ? undefined : graph(options.baseline);
  const classes = [...new Set([...current.classes.keys(), ...(before?.classes.keys() ?? [])])].map(key => {
    const now = current.classes.get(key), old = before?.classes.get(key);
    return { ...(now ?? { ...old!, count: 0, selfBytes: 0, nativeBytes: 0, reachableCount: 0 }),
      ...(before ? { deltaCount: (now?.count ?? 0) - (old?.count ?? 0), deltaBytes: (now?.selfBytes ?? 0) - (old?.selfBytes ?? 0),
        deltaNativeBytes: current.metrics.nativeSizeAvailable && before.metrics.nativeSizeAvailable ?
          (now?.nativeBytes ?? 0) - (old?.nativeBytes ?? 0) : null } : {}) };
  }).sort((a, b) => (b.deltaBytes ?? b.selfBytes) - (a.deltaBytes ?? a.selfBytes));
  const selected = options.nodeIds ?? classes.filter(c => c.reachableCount && ['object', 'closure', 'native', 'array'].includes(c.type))
    .slice(0, 8).map(c => c.representative);
  const paths = selected.map(current.retainingPath), missing: string[] = [];
  if (paths.some(p => p.status === 'truncated')) missing.push('引用链超过128层；缩小目标范围后复核');
  if (paths.some(p => p.status === 'not-found')) missing.push('部分指定对象 ID 不在当前快照');
  return { status: missing.length ? 'incomplete' as const : 'completed' as const, missing, paths,
    summary: `已分析 ${current.metrics.nodes} 个对象节点，${current.metrics.reachableNodes} 个可从根强引用到达`,
    metrics: current.metrics, classes: classes.slice(0, 100), totalClasses: classes.length,
    notes: ['selfBytes 为对象自身大小，不是支配树保留大小；强引用链仅证明本次快照的可达性。', '跳过 weak 边；普通字符串内容不进入报告。',
      'nativeBytes 单列快照报告的 native_size，不等于进程Native总内存；字段缺失时不进行Native差异比较。',
      '引用来源分类取根的下一跳名称，仅是持有来源线索；GlobalHandle本身不是GC根，Native申请栈需地址及数据库另行关联。',
      ...(before ? ['差异按类型/名称聚合，不用跨快照 ID 推断同一对象；请核对采集场景、生命周期与 GC 条件。'] : [])] };
}
