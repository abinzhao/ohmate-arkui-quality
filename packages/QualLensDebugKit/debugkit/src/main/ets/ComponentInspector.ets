import { FrameNode, UIContext, inspector } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';
import { EventStore, redact } from './EventStore';
import { StateRegistry } from './Registries';
import { HeaderEntry, errorText } from './RuntimeTypes';

export class ComponentRecord {
  uniqueId: number = 0;
  componentId: string = '';
  windowId: string = '';
  parentId: number = 0;
  parentUniqueId: number = 0;
  depth: number = 0;
  type: string = '';
  x: number = 0;
  y: number = 0;
  width: number = 0;
  height: number = 0;
  opacity: number = 1;
  visible: boolean = false;
  clipped: boolean = false;
  childrenCount: number = 0;
  watched: boolean = false;
  layouts: number = 0;
  draws: number = 0;
  lastDrawAt: number = 0;
  attributes: HeaderEntry[] = [];
  styles: HeaderEntry[] = [];
  customProperties: HeaderEntry[] = [];
}
export class ComponentTree {
  windowId: string = '';
  capturedAt: number = 0;
  nodes: ComponentRecord[] = [];
  missing: string[] = [];
  rootCount: number = 0;
  truncated: boolean = false;
  profile: string = 'fast';
}
class NodeWatch {
  uniqueId: number;
  observer: inspector.ComponentObserver;
  layout: () => void;
  draw: () => void;
  layouts: number = 0;
  draws: number = 0;
  lastDrawAt: number = 0;
  constructor(id: number, observer: inspector.ComponentObserver, layout: () => void, draw: () => void) {
    this.uniqueId = id; this.observer = observer; this.layout = layout; this.draw = draw;
  }
}

/** One instance per registered window. Reads proxies; never changes the host's node properties. */
export class ComponentInspector {
  readonly windowId: string;
  private ui: UIContext;
  private roots: string[];
  private events: EventStore;
  private states: StateRegistry;
  private watches: Map<number, NodeWatch> = new Map();
  private selected: number = 0;
  private active: boolean = false;
  private known: Set<number> = new Set();
  private selection: (value: ComponentRecord | undefined) => void;
  private maxNodes: number = 256;
  private maxDepth: number = 32;
  private budgetMs: number = 12;
  constructor(ui: UIContext, windowId: string, rootId: string, events: EventStore, states: StateRegistry,
    selection: (value: ComponentRecord | undefined) => void, rootIds?: string[]) {
    this.ui = ui; this.windowId = windowId; this.events = events;
    this.states = states; this.selection = selection;
    const roots = rootIds && rootIds.length ? rootIds : [rootId];
    this.roots = roots.slice(0, 4);
  }
  setActive(active: boolean): void {
    this.active = active;
    if (!active) { this.clear(); }
  }
  snapshot(profile: string = 'fast'): ComponentTree {
    const tree = new ComponentTree();
    tree.windowId = this.windowId; tree.capturedAt = Date.now(); tree.profile = profile === 'full' ? 'full' : 'fast';
    this.maxNodes = profile === 'full' ? 2000 : 256;
    this.maxDepth = profile === 'full' ? 64 : 32;
    this.budgetMs = profile === 'full' ? 50 : 12;
    if (!this.active) { tree.missing.push('组件检查已停止'); return tree; }
    this.known.clear();
    tree.rootCount = this.roots.length;
    for (const rootId of this.roots) {
      if (tree.nodes.length >= this.maxNodes) { tree.truncated = true; break; }
      const root = this.ui.getFrameNodeById(rootId);
      if (!root || !root.isAttached()) { tree.missing.push('已注册根节点未挂树: ' + rootId); continue; }
      this.visit(root, 0, 0, tree);
    }
    if (this.selected && !this.known.has(this.selected)) { this.select(0); }
    tree.truncated = tree.truncated || tree.nodes.length >= this.maxNodes;
    if (tree.truncated) { tree.missing.push('已按 ' + this.maxNodes + ' 节点上限截断'); }
    tree.missing.push('尺寸为布局测量值(vp)，位置含绘制变换；旋转/缩放节点的框不等于完整绘制边界');
    return tree;
  }
  private visit(node: FrameNode, parentId: number, depth: number, tree: ComponentTree): void {
    if (tree.nodes.length >= this.maxNodes || depth > this.maxDepth || Date.now() - tree.capturedAt > this.budgetMs) {
      tree.truncated = true;
      const message = '节点/深度/耗时预算已截断（' + this.maxNodes + ' 节点 / ' + this.maxDepth + ' 层 / ' +
        this.budgetMs + 'ms）';
      if (!tree.missing.includes(message)) { tree.missing.push(message); }
      return;
    }
    if (node.isDisposed() || !node.isAttached()) { return; }
    const id = node.getUniqueId();
    if (this.known.has(id)) { return; }
    this.known.add(id);
    try {
      const record = this.describe(node);
      record.parentId = parentId; record.parentUniqueId = parentId; record.depth = depth;
      record.childrenCount = node.getChildrenCount();
      tree.nodes.push(record);
      for (let i = 0; i < Math.min(node.getChildrenCount(), 300); i++) {
        const child = node.getChild(i);
        if (child) { this.visit(child, id, depth + 1, tree); }
      }
    } catch (error) { tree.missing.push(redact(errorText(error as Error)).slice(0, 256)); }
  }
  private describe(node: FrameNode): ComponentRecord {
    const result = new ComponentRecord();
    const size = node.getMeasuredSize(), position = node.getPositionToWindowWithTransform();
    result.uniqueId = node.getUniqueId(); result.componentId = redact(node.getId()).slice(0, 128);
    result.windowId = this.windowId; result.type = node.getNodeType();
    result.x = position.x; result.y = position.y;
    result.width = this.ui.px2vp(size.width); result.height = this.ui.px2vp(size.height);
    result.opacity = node.getOpacity(); result.visible = node.isVisible(); result.clipped = node.isClipToFrame();
    result.watched = this.watches.has(result.uniqueId);
    const watch = this.watches.get(result.uniqueId);
    if (watch) { result.layouts = watch.layouts; result.draws = watch.draws; result.lastDrawAt = watch.lastDrawAt; }
    return result;
  }
  /** 只对选中节点读取 getInspectorInfo；结果归一化为属性/样式键值行。 */
  detail(uniqueId: number): ComponentRecord {
    if (!this.active || !uniqueId) { throw new Error('COMPONENT_OUT_OF_SCOPE'); }
    const node = this.ui.getFrameNodeByUniqueId(uniqueId);
    if (!node || !node.isAttached()) { throw new Error('COMPONENT_MISSING'); }
    const record = this.describe(node);
    record.attributes = []; record.styles = [];
    try {
      this.flattenInfo(node.getInspectorInfo() as Object | null, '$', record.attributes, record.styles, 0);
    } catch (error) { throw new Error('COMPONENT_INSPECTOR: ' + redact(errorText(error as Error)).slice(0, 256)); }
    return record;
  }
  private flattenInfo(value: Object | null, path: string, attrs: HeaderEntry[], styles: HeaderEntry[],
    depth: number): void {
    if (attrs.length + styles.length >= 256 || depth > 8) { return; }
    if (value === null) {
      attrs.push({ key: path, value: 'null' }); return;
    }
    if (Array.isArray(value)) {
      const items = value as Object[];
      for (let i = 0; i < Math.min(items.length, 64); i++) {
        this.flattenInfo(items[i], path + '[' + i + ']', attrs, styles, depth + 1);
        if (attrs.length + styles.length >= 256) { return; }
      }
      return;
    }
    if (typeof value === 'object') {
      const record = value as Record<string, Object | null>;
      const keys = Object.keys(record).slice(0, 64);
      for (const key of keys) {
        this.flattenInfo(record[key], path + '.' + key, attrs, styles, depth + 1);
        if (attrs.length + styles.length >= 256) { return; }
      }
      return;
    }
    const row: HeaderEntry = { key: path.slice(0, 256), value: redact(String(value)).slice(0, 2048) };
    if (/style|color|font|padding|margin|border|background|opacity|shadow|radius|align/i.test(path)) {
      styles.push(row);
    } else {
      attrs.push(row);
    }
  }
  select(id: number): void {
    if (!id) { this.selected = 0; this.selection(undefined); return; }
    if (!this.active || !this.known.has(id)) { throw new Error('COMPONENT_OUT_OF_SCOPE'); }
    this.selected = id; this.refreshSelection();
  }
  private refreshSelection(): void {
    const node = this.ui.getFrameNodeByUniqueId(this.selected);
    if (!node || !node.isAttached()) { this.selected = 0; this.selection(undefined); return; }
    this.selection(this.describe(node));
  }
  watch(id: number, enabled: boolean): void {
    const previous = this.watches.get(id);
    if (previous) {
      previous.observer.off('layout', previous.layout); previous.observer.off('draw', previous.draw);
      this.watches.delete(id);
    }
    if (!enabled) { return; }
    if (!this.active || !this.known.has(id) || this.watches.size >= 16) { throw new Error('COMPONENT_WATCH_SCOPE'); }
    const node = this.ui.getFrameNodeByUniqueId(id);
    if (!node || !node.isAttached()) { throw new Error('COMPONENT_MISSING'); }
    const componentId = node.getId();
    // SDK UIContext: numeric observer IDs require API23; API20–22 need a unique business ID.
    let observer: inspector.ComponentObserver;
    if (deviceInfo.sdkApiVersion >= 23) {
      observer = this.ui.getUIInspector().createComponentObserver(id);
    } else {
      if (!componentId) { throw new Error('COMPONENT_WATCH_REQUIRES_ID_API20'); }
      if (this.ui.getFrameNodeById(componentId)?.getUniqueId() !== id) {
        throw new Error('COMPONENT_WATCH_ID_CONFLICT');
      }
      // 文档依据：UI系统场景化能力.md 布局回调（text/14-uiinspector-layout-check.md）。
      observer = this.ui.getUIInspector().createComponentObserver(componentId);
    }
    const watch = new NodeWatch(id, observer, () => {}, () => {});
    let lastEventAt = 0;
    watch.layout = () => {
      if (!this.active) { return; }
      watch.layouts++; this.states.recordLayout(componentId);
      if (this.selected === id) { this.refreshSelection(); }
    };
    watch.draw = () => {
      if (!this.active) { return; }
      watch.draws++; watch.lastDrawAt = Date.now(); this.states.recordDraw(componentId);
      // Counts can be high frequency; emit at most one correlation event per second.
      if (watch.draws === 1 || watch.lastDrawAt - lastEventAt >= 1000) {
        lastEventAt = watch.lastDrawAt;
        this.events.record('component-draw', this.windowId + '/' + componentId + ' draws=' + watch.draws,
          '', '', 'info', this.events.module, { windowId: this.windowId });
      }
    };
    this.watches.set(id, watch);
    try { observer.on('layout', watch.layout); observer.on('draw', watch.draw); } catch (error) {
      observer.off('layout', watch.layout); observer.off('draw', watch.draw);
      this.watches.delete(id); throw error as Error;
    }
  }
  clear(): void {
    this.watches.forEach((watch: NodeWatch) => {
      try { watch.observer.off('layout', watch.layout); watch.observer.off('draw', watch.draw); } catch (error) {
        this.events.log('warn', 'inspector', errorText(error as Error));
      }
    });
    this.watches.clear(); this.known.clear(); this.selected = 0; this.selection(undefined);
  }
  dispose(): void { this.active = false; this.clear(); }
}
