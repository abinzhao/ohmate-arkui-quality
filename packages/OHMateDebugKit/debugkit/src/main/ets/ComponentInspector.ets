import { FrameNode, UIContext, inspector } from '@kit.ArkUI';
import { deviceInfo } from '@kit.BasicServicesKit';
import { EventStore, redact } from './EventStore';
import { StateRegistry } from './Registries';
import { errorText } from './RuntimeTypes';

export class ComponentRecord {
  uniqueId: number = 0;
  componentId: string = '';
  windowId: string = '';
  parentId: number = 0;
  depth: number = 0;
  type: string = '';
  x: number = 0;
  y: number = 0;
  width: number = 0;
  height: number = 0;
  opacity: number = 1;
  visible: boolean = false;
  clipped: boolean = false;
  layouts: number = 0;
  draws: number = 0;
  lastDrawAt: number = 0;
}
export class ComponentTree {
  windowId: string = '';
  capturedAt: number = 0;
  nodes: ComponentRecord[] = [];
  missing: string[] = [];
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
  private rootId: string;
  private events: EventStore;
  private states: StateRegistry;
  private watches: Map<number, NodeWatch> = new Map();
  private selected: number = 0;
  private active: boolean = false;
  private known: Set<number> = new Set();
  private selection: (value: ComponentRecord | undefined) => void;
  constructor(ui: UIContext, windowId: string, rootId: string, events: EventStore, states: StateRegistry,
    selection: (value: ComponentRecord | undefined) => void) {
    this.ui = ui; this.windowId = windowId; this.rootId = rootId; this.events = events;
    this.states = states; this.selection = selection;
  }
  setActive(active: boolean): void {
    this.active = active;
    if (!active) { this.clear(); }
  }
  snapshot(): ComponentTree {
    const tree = new ComponentTree();
    tree.windowId = this.windowId; tree.capturedAt = Date.now();
    if (!this.active) { tree.missing.push('组件检查已停止'); return tree; }
    const root = this.ui.getFrameNodeById(this.rootId);
    if (!root || !root.isAttached()) { tree.missing.push('已注册根节点未挂树: ' + this.rootId); return tree; }
    this.known.clear();
    this.visit(root, 0, 0, tree);
    if (this.selected && !this.known.has(this.selected)) { this.select(0); }
    tree.missing.push('尺寸为布局测量值(vp)，位置含绘制变换；旋转/缩放节点的框不等于完整绘制边界');
    return tree;
  }
  private visit(node: FrameNode, parentId: number, depth: number, tree: ComponentTree): void {
    if (tree.nodes.length >= 256 || depth > 32 || Date.now() - tree.capturedAt > 12) {
      if (!tree.missing.includes('节点/深度/12ms预算已截断')) { tree.missing.push('节点/深度/12ms预算已截断'); }
      return;
    }
    if (node.isDisposed() || !node.isAttached()) { return; }
    const id = node.getUniqueId();
    if (this.known.has(id)) { return; }
    this.known.add(id);
    try {
      const record = this.describe(node);
      record.parentId = parentId; record.depth = depth; tree.nodes.push(record);
      for (let i = 0; i < Math.min(node.getChildrenCount(), 256); i++) {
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
    const watch = this.watches.get(result.uniqueId);
    if (watch) { result.layouts = watch.layouts; result.draws = watch.draws; result.lastDrawAt = watch.lastDrawAt; }
    return result;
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
        this.events.record('component-draw', this.windowId + '/' + componentId + ' draws=' + watch.draws);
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
