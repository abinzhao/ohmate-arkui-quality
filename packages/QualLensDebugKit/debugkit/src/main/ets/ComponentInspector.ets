import { FrameNode, UIContext, inspector } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';
import { EventStore, redact } from './EventStore';
import { StateRegistry } from './Registries';
import { HeaderEntry, errorText } from './RuntimeTypes';

export class ComponentRecord {
  uniqueId: number = 0;
  instanceId: number = 0;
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
// SDK 可以返回不同的 FrameNode 代理；旧代理仍绑定且挂树，是复用数字 ID 时不能省略的条件。
function sameLiveFrame(saved: FrameNode, live: FrameNode): boolean {
  return saved === live || (!saved.isDisposed() && saved.isAttached() && saved.getUniqueId() === live.getUniqueId());
}
class NodeAnchor {
  private static sequence: number = 0;
  readonly instanceId: number = ++NodeAnchor.sequence;
  readonly frame: FrameNode;
  readonly root: FrameNode;
  readonly rootId: string;
  readonly componentId: string;
  readonly type: string;
  constructor(frame: FrameNode, root: FrameNode, rootId: string, componentId: string, type: string) {
    this.frame = frame;
    this.root = root;
    this.rootId = rootId;
    this.componentId = componentId;
    this.type = type;
  }
}
class NodeWatch {
  anchor: NodeAnchor;
  observer: inspector.ComponentObserver;
  layout: () => void;
  draw: () => void;
  layouts: number = 0;
  draws: number = 0;
  lastDrawAt: number = 0;
  constructor(anchor: NodeAnchor, observer: inspector.ComponentObserver, layout: () => void, draw: () => void) {
    this.anchor = anchor;
    this.observer = observer;
    this.layout = layout;
    this.draw = draw;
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
  private selected?: NodeAnchor;
  private active: boolean = false;
  private known: Map<number, NodeAnchor> = new Map();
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
    const previous = this.known;
    this.known = new Map();
    tree.rootCount = this.roots.length;
    for (const rootId of this.roots) {
      if (tree.nodes.length >= this.maxNodes) { tree.truncated = true; break; }
      const root = this.ui.getFrameNodeById(rootId);
      if (!root || root.isDisposed() || !root.isAttached()) {
        tree.missing.push('已注册根节点未挂树: ' + rootId);
        continue;
      }
      this.visit(root, 0, 0, tree, root, rootId, previous);
    }
    if (this.selected && !this.current(this.selected)) { this.select(0); }
    this.watches.forEach((watch: NodeWatch, id: number) => {
      if (!this.current(watch.anchor)) { this.stopWatch(id, watch); }
    });
    tree.truncated = tree.truncated || tree.nodes.length >= this.maxNodes;
    if (tree.truncated) { tree.missing.push('已按 ' + this.maxNodes + ' 节点上限截断'); }
    tree.missing.push('尺寸为布局测量值(vp)，位置含绘制变换；旋转/缩放节点的框不等于完整绘制边界');
    return tree;
  }
  private visit(node: FrameNode, parentId: number, depth: number, tree: ComponentTree,
    root: FrameNode, rootId: string, previous: Map<number, NodeAnchor>): void {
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
    try {
      const key = node.getId();
      const type = node.getNodeType();
      const old = previous.get(id);
      const keep = old && old.rootId === rootId && old.componentId === key && old.type === type &&
        sameLiveFrame(old.frame, node) && sameLiveFrame(old.root, root);
      const anchor = old && keep ? old : new NodeAnchor(node, root, rootId, key, type);
      this.known.set(id, anchor);
      const record = this.describe(node, anchor);
      record.parentId = parentId; record.parentUniqueId = parentId; record.depth = depth;
      record.childrenCount = node.getChildrenCount();
      tree.nodes.push(record);
      for (let i = 0; i < Math.min(node.getChildrenCount(), 300); i++) {
        const child = node.getChild(i);
        if (child) { this.visit(child, id, depth + 1, tree, root, rootId, previous); }
      }
    } catch (error) { tree.missing.push(redact(errorText(error as Error)).slice(0, 256)); }
  }
  private describe(node: FrameNode, anchor: NodeAnchor): ComponentRecord {
    const result = new ComponentRecord();
    const size = node.getMeasuredSize(), position = node.getPositionToWindowWithTransform();
    result.uniqueId = node.getUniqueId();
    result.instanceId = anchor.instanceId;
    result.componentId = redact(anchor.componentId).slice(0, 128);
    result.windowId = this.windowId;
    result.type = anchor.type;
    result.x = position.x; result.y = position.y;
    result.width = this.ui.px2vp(size.width); result.height = this.ui.px2vp(size.height);
    result.opacity = node.getOpacity(); result.visible = node.isVisible(); result.clipped = node.isClipToFrame();
    const watch = this.watches.get(result.uniqueId);
    if (watch && watch.anchor === anchor) {
      result.watched = true;
      result.layouts = watch.layouts;
      result.draws = watch.draws;
      result.lastDrawAt = watch.lastDrawAt;
    }
    return result;
  }
  private current(anchor: NodeAnchor): boolean {
    const frame = anchor.frame;
    if (!this.active || frame.isDisposed() || !frame.isAttached() || anchor.root.isDisposed() ||
      !anchor.root.isAttached()) { return false; }
    const live = this.ui.getFrameNodeByUniqueId(frame.getUniqueId());
    const root = this.ui.getFrameNodeById(anchor.rootId);
    if (!live || live.isDisposed() || !live.isAttached() || live.getUniqueId() !== frame.getUniqueId() ||
      live.getId() !== anchor.componentId || live.getNodeType() !== anchor.type ||
      !root || root.isDisposed() || !root.isAttached() || !sameLiveFrame(anchor.root, root)) { return false; }
    let parent: FrameNode | null = frame;
    for (let depth = 0; parent && depth <= 64; depth++) {
      if (parent.isDisposed() || !parent.isAttached()) { return false; }
      if (parent.getUniqueId() === root.getUniqueId()) { return true; }
      parent = parent.getParent();
    }
    return false;
  }
  private target(id: number, expected?: ComponentRecord): NodeAnchor {
    const anchor = this.known.get(id);
    if (!anchor || (expected && (expected.uniqueId !== id || expected.windowId !== this.windowId ||
      expected.instanceId !== anchor.instanceId)) || !this.current(anchor)) {
      throw new Error(expected ? 'COMPONENT_STALE' : 'COMPONENT_OUT_OF_SCOPE');
    }
    return anchor;
  }
  /** @internal 退场前只校验当前快照，不读取属性或提交高亮。 */
  assertCurrent(expected: ComponentRecord): void { this.target(expected.uniqueId, expected); }
  /** 只对选中节点读取 getInspectorInfo；结果归一化为属性/样式键值行。 */
  detail(uniqueId: number, expected?: ComponentRecord): ComponentRecord {
    const anchor = this.target(uniqueId, expected);
    const node = anchor.frame;
    const record = this.describe(node, anchor);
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
  select(id: number, expected?: ComponentRecord): void {
    if (!id && !expected) {
      this.selected = undefined;
      this.selection(undefined);
      return;
    }
    const anchor = this.target(id, expected);
    const record = this.describe(anchor.frame, anchor);
    this.selected = anchor;
    this.selection(record);
  }
  private stopWatch(id: number, watch: NodeWatch): void {
    this.watches.delete(id);
    watch.observer.off('layout', watch.layout);
    watch.observer.off('draw', watch.draw);
  }
  private watchCurrent(id: number, watch: NodeWatch): boolean {
    if (!this.active || this.watches.get(id) !== watch) { return false; }
    if (this.current(watch.anchor)) { return true; }
    this.stopWatch(id, watch);
    if (this.selected === watch.anchor) { this.select(0); }
    return false;
  }
  watch(id: number, enabled: boolean, expected?: ComponentRecord): void {
    const previous = this.watches.get(id);
    if (!enabled && !expected) {
      if (previous) { this.stopWatch(id, previous); }
      return;
    }
    const anchor = this.target(id, expected);
    if (previous) { this.stopWatch(id, previous); }
    if (!enabled) { return; }
    if (this.watches.size >= 16) { throw new Error('COMPONENT_WATCH_SCOPE'); }
    const componentId = anchor.componentId;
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
    const watch = new NodeWatch(anchor, observer, () => {}, () => {});
    let lastEventAt = 0;
    watch.layout = () => {
      if (!this.watchCurrent(id, watch)) { return; }
      watch.layouts++; this.states.recordLayout(componentId);
      if (this.selected === anchor) { this.selection(this.describe(anchor.frame, anchor)); }
    };
    watch.draw = () => {
      if (!this.watchCurrent(id, watch)) { return; }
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
    this.watches.clear();
    this.known.clear();
    this.selected = undefined;
    this.selection(undefined);
  }
  dispose(): void { this.active = false; this.clear(); }
}
