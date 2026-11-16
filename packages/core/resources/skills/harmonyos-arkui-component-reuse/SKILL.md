---
name: "harmonyos-arkui-component-reuse"
description: "提供 ArkUI 组件复用指南：@Reusable/reuseId、@ComponentReuse/@ComponentRecycle、ReusableOptions、全局复用池、跨列表 NodePool(BuilderNode) 复用、onIdle 预创建与复用性能排查。长列表卡顿、频繁创建销毁或组件复用生命周期问题时调用。"
---

# 鸿蒙 ArkUI 组件复用开发指南

组件复用指：自定义组件从组件树移除后进入缓存池，后续创建相同类型节点时直接复用缓存对象并绑定新数据，从而减少频繁创建/销毁与GC压力，提升滑动与切换流畅度。

本技能吸收历史文档快照（原文已下线，需按事实来源裁决链复核）中关于 `@Reusable`、`@ReusableV2`、`@ComponentReuse`、`@ComponentRecycle`、组件冻结、全局复用池和复用迁移的内容，并补充历史文档快照（原文已下线，需按事实来源裁决链复核）中推荐生命周期、`ComponentOptions`、`ReusableOptions` 和组件复用参数事实，以及历史文档快照（原文已下线，需按事实来源裁决链复核）中 LazyForEach/Repeat 的冻结、资源释放和内存优化策略。

## 文档依据与项目边界

- 本技能只承接组件复用、复用池、复用生命周期、组件冻结和复用性能排查。
- 原文中的 V1 `@Reusable` 示例只用于兼容和迁移；项目新增自定义 UI 仍必须使用状态管理 V2。
- V2 状态装饰器、`@Monitor`、`@SyncMonitor` 和 `@Param` 语义转 `arkts-state-management-v2`。
- `BuilderNode`、`NodeContainer`、`FrameNode` 和节点挂载关系转 `harmonyos-custom-ability`。
- `LazyForEach`、`Repeat` 和循环渲染迁移转 `harmonyos-ui-rendering-control`。
- 文档未定义的复用池淘汰策略、内存阈值、设备行为和性能收益不实现。

**官方最佳实践**：
- [https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-component-reuse](https://developer.huawei.com/consumer/cn/doc/best-practices/bpta-component-reuse)

## 何时需要组件复用

- 长列表快速滑动导致列表项频繁创建/销毁（List/Grid/WaterFlow/Swiper等滚动容器）
- 条件渲染分支频繁切换，且分支内子组件树复杂，反复“销毁-再创建”
- 多列表/多页面间存在结构相同的列表项，希望跨页面复用，减少切换开销
- `LazyForEach` 已按需加载但仍出现规律性、重复性丢帧，需要用复用降低自定义组件创建/销毁成本

## 基础机制：@Reusable + aboutToReuse() + reuseId

### 核心规则

- 使用 `@Reusable` 标记“可复用自定义组件”
- 复用回调 `aboutToReuse(params)` 在组件从缓存重新加入组件树时触发，构造参数会传入回调，用于刷新/绑定新数据
- 用 `reuseId` 划分复用组别（不设置时默认使用组件名作为reuseId）
- `@Reusable` 组件需要布局在同一个父自定义组件下才能复用
- 不建议在 `@Reusable` 组件中嵌套另一个 `@Reusable` 组件
- `aboutToReuse` 在滑动复用场景中可能被频繁调用，只应做必要数据绑定和轻量状态更新，禁止执行复杂计算、同步 I/O 或网络请求
- 布局结构不同的分支必须用不同 `reuseId` 隔离，否则复用后可能产生额外删除/重建，抵消性能收益

### 最新生命周期与复用池规则

- `@ComponentReuse` 从 API 23 起支持，当可复用自定义组件从缓存重新添加到节点树时触发，即从 `CustomComponentLifecycleState.RECYCLED` 到 `CustomComponentLifecycleState.BUILT` 阶段触发。
- `@ComponentRecycle` 从 API 23 起支持，当组件被回收后触发，即从 `CustomComponentLifecycleState.BUILT` 到 `CustomComponentLifecycleState.RECYCLED` 阶段触发。
- 复用和回收会递归遍历所有子组件，对每个完成复用/回收的子组件调用对应装饰器函数。
- 在状态管理 V1 组件里，`@ComponentReuse` 装饰的函数允许无参或一个 `params` 入参；在状态管理 V2 组件里，`@ComponentReuse` 装饰的函数没有入参。
- `ComponentOptions.freezeWhenInactive` 从 API 11 支持 `@Component`，从 API 12 支持 `@ComponentV2`。
- `ComponentOptions.reusePool` 从 API 26.0.0 起支持，可配置全局复用池持有类型；未传入时全局复用池不生效。
- `ComponentOptions.poolAccepts` 从 API 26.0.0 起支持，当 `reusePool` 被设置时必须为非空数组，用于声明全局复用池接纳的自定义组件名称。
- `ReusePoolOwnership` 取值为 `'shared' | 'perInstance'`，从 API 26.0.0 起支持，仅 Stage 模型。
- `ReusableOptions.memoryOptimizationStrategy` 从 API 26.0.0 起支持，创建可复用自定义组件时设定，不支持动态修改。
- `ReusableMemOptStrategy.ENABLE_AUTO_CACHE_OPTIMIZATION` 会在应用退后台、复用池所在组件不可见、整机低内存、同 `reuseId` 缓存数量长期超过 8 等场景释放复用池内组件；释放节点时会触发自定义组件生命周期。

## V2 组件复用：`@ReusableV2`

- 从 API version 18 起支持，可用于 `@ComponentV2` 自定义组件。
- `@ReusableV2` 只能作为 V2 自定义组件的子组件使用；在 V1 自定义组件中使用会产生编译或运行时问题。
- 提供 `aboutToRecycle` 和 `aboutToReuse` 生命周期，V2 的 `aboutToReuse` 不接收 V1 复用参数。
- 回收和复用会递归调用子组件对应的生命周期，即使子组件没有标记为可复用。
- 组件复用期间会保持冻结；复用时框架会按文档规则重置组件状态、重新计算相关 `@Computed` 和监听关系。
- 不建议在 `aboutToRecycle` 中修改组件状态，也不建议过度嵌套 `@ReusableV2`。
- V2 复用组件使用 `.reuse({ reuseId: () => 'group' })` 指定复用组；未指定时使用组件名作为默认复用组。

### V1/V2 复用组件组合边界

- V1 普通组件不能包含 V2 复用组件。
- V2 普通组件不能包含 V1 复用组件。
- V1 复用组件与 V2 普通组件、V2 复用组件的组合存在 API version 和编译/运行时限制，不能凭经验推断。
- V2 复用组件不能直接作为 `Repeat` template 的复用组件使用；需要按原文通过 V2 普通组件承接。

## 全局复用池

从 API version 26.0.0 起，`@Component` 或 `@ComponentV2` 可配置全局复用池：

- `reusePool`：取值为文档定义的 `shared` 或 `perInstance`，决定复用池的所有权范围。
- `poolAccepts`：声明该复用池接纳的可复用组件类型，可按文档同时声明 V1 和 V2 复用组件。
- 全局复用池可跨不同父组件实例共享组件复用对象；未匹配到全局池时回退到父组件默认复用池。
- `IReusableInfo` 可查询并限制缓存数量，`preRender` 可在首次使用前预创建组件。
- 全局复用池的生命周期和 `shared` / `perInstance` 释放时机以原文为准。
- `reusePool`、`poolAccepts` 与组件冻结配置属于 `ComponentOptions`，具体版本和参数必须核对文档。

## 自定义组件冻结

- V1 `@Component` 从 API version 11 起支持 `freezeWhenInactive`。
- V2 `@ComponentV2` 从 API version 12 起支持 `freezeWhenInactive`。
- 冻结只对文档定义的非激活场景生效，不能简单等同于组件不可见。
- 原文定义的场景包括页面路由、`TabContent`、`Navigation`、`Repeat` 和组件复用；V1 还涉及 `LazyForEach` 缓存节点，V2 不支持该场景。
- 非激活组件的状态更新不会立即触发 UI 刷新；组件重新激活时按版本和组件类型执行文档定义的刷新。
- 组件冻结与 `NavDestination` 的 `onActive` / `onInactive` 不是同一概念。
- V1 的 `BuilderNode.inheritFreezeOptions` 从 API version 20 起支持；V2 从 API version 22 起支持，节点级实现转 `harmonyos-custom-ability`。

## V1 到 V2 的复用迁移

- 父组件从 `@Component` 迁移为 `@ComponentV2`。
- 子组件从 `@Reusable` 迁移为 `@ReusableV2`。
- `aboutToRecycle` 通常保留原生命周期职责；`aboutToReuse` 移除 V1 参数，并按 V2 自动状态重置规则重新检查实现。
- `reuseId` 迁移为 `reuse({ reuseId: () => '...' })`。
- 配置冻结时，V1 复用池中的冻结行为与 V2 复用期间自动冻结行为不同，不能直接复制 `freezeWhenInactive` 配置。
- `LazyForEach` 配合 V1 复用迁移到 `Repeat` 时，联动 `harmonyos-ui-rendering-control`。

### V2 项目边界

- 项目自定义代码仍必须遵守状态管理 V2 约束；文档出现的 V1 入参事实只用于兼容说明，不代表新代码推荐 V1。
- 涉及 `@ObservedV2`、`@Trace`、`@Param`、`@Event` 和 `!!` 语义时，联动 `arkts-state-management-v2`。
- 涉及 `BuilderNode.reuse/recycle`、`NodeContainer`、`FrameNode` 的节点级复用时，联动 `harmonyos-custom-ability`。
- 文档未定义的复用池淘汰策略、内存阈值或设备差异，不在本技能中实现。

本文件中的 V1 代码示例用于兼容迁移。新增复用组件应使用 `@ReusableV2` + `@ComponentV2`，并按状态管理 V2 规则定义输入、内部状态和输出。

### 最小示例：条件渲染分支中的复用组件

```arkts
@Entry
@Component
struct Index {
  @State switch: boolean = true;
  @State typeStr: string = 'typeA';

  build() {
    Column() {
      if (this.switch) {
        ReusableComponent({ text: this.typeStr })
          .reuseId(this.typeStr);
      }
    }
  }
}

@Reusable
@Component
struct ReusableComponent {
  @State text: string = '';

  aboutToReuse(params: Record<string, Object>): void {
    this.text = params.text as string;
  }

  build() {
    Text(this.text).fontSize(18);
  }
}
```

## 场景一：同一列表内的组件复用

### 1) 列表项结构类型相同

```arkts
@Component
export struct OneTypeItemPage {
  dataSource: ItemDataSource = new ItemDataSource();

  build() {
    NavDestination() {
      Column() {
        List() {
          LazyForEach(this.dataSource, (item: ItemData) => {
            ItemView({ title: item.title, from: item.from, tail: item.tail })
              .reuseId('item_id');
          }, (item: ItemData) => item.id.toString());
        }
      }
    }
  }
}

@Reusable
@Component
struct ItemView {
  @State title: string | Resource = '';
  @State from: string | Resource = '';
  @State tail: string | Resource = '';

  aboutToReuse(params: Record<string, Object>): void {
    this.title = params.title as string;
    this.from = params.from as string;
    this.tail = params.tail as string;
  }

  build() {
    Row() {
      Column() {
        Text(this.title);
        Text(this.from).fontSize(12).opacity(0.6);
      }.layoutWeight(1);
      Text(this.tail).fontSize(12).opacity(0.6);
    }
    .padding(12)
    .width('100%');
  }
}
```

### 2) 列表项结构类型不同（按类型分缓存池）

```arkts
@Component
export struct MultiTypeItemPage {
  dataSource: ItemDataSource = new ItemDataSource();

  build() {
    NavDestination() {
      Column() {
        List() {
          LazyForEach(this.dataSource, (item: ItemData) => {
            if (item.type === 0) {
              TextTypeItemView({ item: item }).reuseId('text_item_id');
            } else if (item.type === 1) {
              ImageTypeItemView({ item: item }).reuseId('image_item_id');
            } else if (item.type === 2) {
              ThreeImageTypeItemView({ item: item }).reuseId('three_image_item_id');
            }
          }, (item: ItemData) => item.id.toString());
        }
      }
    }
  }
}

@Reusable
@Component
struct TextTypeItemView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text(this.item.title); }
}

@Reusable
@Component
struct ImageTypeItemView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text(this.item.title); }
}

@Reusable
@Component
struct ThreeImageTypeItemView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text(this.item.title); }
}
```

### 3) 列表项内子组件可拆分组合（用@Builder组合，避免缓存池被切分）

要点：缓存池位于自定义组件上，直接嵌套可复用子组件可能导致缓存池被“分割”而复用不生效；使用 `@Builder` 组合可让内部自定义组件仍汇聚在同一个缓存池中，促进相互复用。

```arkts
@Component
export struct ComposableItemPage {
  dataSource: ItemDataSource = new ItemDataSource();

  @Builder
  itemBuilderSingleImage(item: ItemData) {
    TopView({ item: item }).reuseId('top_id');
    MiddleSingleImageView({ item: item }).reuseId('middle_image_id');
    BottomView({ item: item }).reuseId('bottom_id');
  }

  @Builder
  itemBuilderThreeImage(item: ItemData) {
    TopView({ item: item }).reuseId('top_id');
    MiddleThreeImageView({ item: item }).reuseId('middle_three_image_id');
    BottomView({ item: item }).reuseId('bottom_id');
  }

  @Builder
  itemBuilderVideoImage(item: ItemData) {
    TopView({ item: item }).reuseId('top_id');
    MiddleVideoView({ item: item }).reuseId('middle_video_id');
    BottomView({ item: item }).reuseId('bottom_id');
  }

  build() {
    NavDestination() {
      Column() {
        List() {
          LazyForEach(this.dataSource, (item: ItemData) => {
            ListItem() {
              Column() {
                if (item.type === 0) {
                  this.itemBuilderSingleImage(item);
                } else if (item.type === 1) {
                  this.itemBuilderThreeImage(item);
                } else if (item.type === 2) {
                  this.itemBuilderVideoImage(item);
                }
              }
            }
          }, (item: ItemData) => item.id.toString());
        }
      }
    }
  }
}

@Reusable
@Component
struct TopView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text(this.item.title); }
}

@Reusable
@Component
struct BottomView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text(this.item.tail).fontSize(12).opacity(0.6); }
}

@Reusable
@Component
struct MiddleSingleImageView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text('SingleImage'); }
}

@Reusable
@Component
struct MiddleThreeImageView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text('ThreeImage'); }
}

@Reusable
@Component
struct MiddleVideoView {
  @State item: ItemData = new ItemData();
  aboutToReuse(params: Record<string, Object>): void {
    this.item = params.item as ItemData;
  }
  build() { Text('Video'); }
}
```

## 场景二：多个列表间（跨页面）组件复用：NodePool + BuilderNode

当使用 Swiper + List 承载多个页面时，页面切换导致列表项父组件不同，`@Reusable` 的“同一父组件缓存池”约束会让跨页复用难以生效。

可通过自建全局缓存池 `NodePool`，利用 `BuilderNode` 的节点复用能力实现跨列表复用：在需要布局自定义组件的位置用 `NodeContainer` 占位，继承 `NodeController` 管理节点创建/回收/复用。

### 1) NodeItem：占位结点控制器

```arkts
export class NodeItem extends NodeController {
  public builder: WrappedBuilder<ESObject> | null = null;
  public node: BuilderNode<ESObject> | null = null;
  public data: ESObject = {};
  public type: string = '';
  public id: number = 0;

  aboutToDisappear(): void {
    NodePool.getInstance().recycleNode(this.type, this);
  }

  update(data: ESObject) {
    this.data = data;
    this.node?.reuse(data);
  }

  makeNode(uiContext: UIContext): FrameNode | null {
    if (!this.node) {
      this.node = new BuilderNode(uiContext);
      this.node.build(this.builder, this.data);
    } else {
      this.update(this.data);
    }
    return this.node.getFrameNode();
  }
}
```

### 2) NodePool：全局缓存池（按type分组）

```arkts
export class NodePool {
  private static instance: NodePool;
  private idGen: number = 0;
  private nodePool: HashMap<string, LinkedList<NodeItem>> = new HashMap();

  private constructor() {}

  public static getInstance() {
    if (!NodePool.instance) {
      NodePool.instance = new NodePool();
    }
    return NodePool.instance;
  }

  public getNextId(): number {
    this.idGen += 1;
    return this.idGen;
  }

  public getNode(type: string, item: ESObject, builder: WrappedBuilder<ESObject>): NodeItem | undefined {
    let nodeItem: NodeItem | undefined = undefined;

    if (this.nodePool.get(type)) {
      for (let i = 0; i < this.nodePool.get(type)?.length; i++) {
        let tmpItem: NodeItem | undefined = this.nodePool.get(type)?.get(i);
        if (!tmpItem.node?.getFrameNode()?.getParent()) {
          nodeItem = tmpItem;
          this.nodePool.get(type)?.removeByIndex(i);
          break;
        }
      }
    }

    if (!nodeItem) {
      nodeItem = new NodeItem();
      nodeItem.builder = builder;
      nodeItem.type = type;
      nodeItem.data.item = item;
    } else {
      nodeItem.data.item = item;
    }
    return nodeItem;
  }

  public recycleNode(type: string, node: NodeItem) {
    let nodeArray: LinkedList<NodeItem> = this.nodePool.get(type);
    if (!nodeArray) {
      nodeArray = new LinkedList();
      this.nodePool.set(type, nodeArray);
    }
    node.data.item = {};
    nodeArray.add(node);
  }
}
```

### 3) NodeContainer占位组件：取缓存/回收/复用

```arkts
@Component
export struct DiffListItemNode {
  @State type: string = '';
  @State item: ItemData = new ItemData('', 0);
  @State itemHeight: number = 0;
  @State builder: WrappedBuilder<ESObject> | null = null;
  private nodeItem: NodeItem = new NodeItem();

  aboutToAppear(): void {
    this.nodeItem = NodePool.getInstance().getNode(this.type, this.item, this.builder!)!;
  }

  aboutToRecycle(): void {
    this.nodeItem?.node?.recycle();
  }

  aboutToReuse(params: ESObject): void {
    this.nodeItem?.node?.reuse(params);
  }

  build() {
    NodeContainer(this.nodeItem);
  }
}
```

### 4) 列表项视图组件与builder导出（wrapBuilder后传入占位组件）

```arkts
@Builder
export function listItemBuilder(data: ESObject) {
  DiffListItemView({ item: data.item });
}

@Component
export struct DiffListItemView {
  @State item: ItemData = new ItemData('', 0);

  aboutToReuse(params: ESObject): void {
    this.item = params.item;
  }

  build() {
    Row() {
      Text(this.item.title);
    }
    .padding(12)
    .width('100%');
  }
}

export const listItemWrapper: WrappedBuilder<ESObject> = wrapBuilder<ESObject>(listItemBuilder);
```

### 5) Swiper页面内List使用占位组件完成复用布局

```arkts
@Component
export struct TabContentView {
  dataSource: ItemDataSource = new ItemDataSource();

  build() {
    List() {
      LazyForEach(this.dataSource, (item: ItemData) => {
        DiffListItemNode({
          type: 'REUSE_VIEW_TYPE_ITEM',
          item: item,
          builder: listItemWrapper
        });
      }, (item: ItemData) => item.id.toString());
    }
  }
}
```

## 使用 onIdle() 预创建组件（降低首次进入创建峰值）

首次进入页面时缓存池为空，可能出现“首次创建耗时偏高”。可以在帧尾空闲期分批预创建组件对象并放入缓存池。

### 1) NodePool中实现预创建 preBuild()

```arkts
export class NodeItem extends NodeController {
  public builder: WrappedBuilder<ESObject> | null = null;
  public node: BuilderNode<ESObject> | null = null;
  public data: ESObject = {};
  public type: string = '';

  prebuild(uiContext: UIContext) {
    this.node = new BuilderNode(uiContext);
    this.node.build(this.builder, this.data);
  }
}

export class NodePool {
  public preBuild(type: string, item: ESObject, builder: WrappedBuilder<ESObject>, uiContext: UIContext) {
    if (type) {
      let nodeItem: NodeItem | undefined = new NodeItem();
      nodeItem.builder = builder;
      nodeItem.data.item = item;
      nodeItem.type = type;
      nodeItem.prebuild(uiContext);
      this.recycleNode(type, nodeItem);
    }
  }
}
```

### 2) FrameCallback：在 onIdle() 中按剩余空闲时间分批预创建

```arkts
export class IdleCallback extends FrameCallback {
  private uiContext: UIContext;
  private todoCount: number = 0;
  private dataArray: ItemData[] = [];

  constructor(context: UIContext, preBuildData: ItemData[]) {
    super();
    this.uiContext = context;
    this.dataArray = preBuildData;
  }

  onIdle(idleTimeInNano: number): void {
    if (this.todoCount >= this.dataArray.length) {
      return;
    }

    let cur: number = systemDateTime.getTime(true);
    let timeLeft = idleTimeInNano;

    while (timeLeft >= 1000000) {
      NodePool.getInstance().preBuild('reuse_type_', this.dataArray[this.todoCount], listItemWrapper, this.uiContext);
      let now = systemDateTime.getTime(true);
      timeLeft = timeLeft - (now - cur);
      cur = now;
      this.todoCount++;

      if (this.todoCount >= this.dataArray.length) {
        return;
      }

      if (this.todoCount < this.dataArray.length) {
        this.uiContext.postFrameCallback(this);
      }
    }
  }
}
```

### 3) 在合适时机启动预创建

```arkts
@Entry
@Component
struct Index {
  aboutToAppear(): void {
    let dataArray: ItemData[] = [];
    dataArray.push(...genMockItemData(100));
    let context = this.getUIContext();
    context.postFrameCallback(new IdleCallback(context, dataArray));
  }

  build() {
    Column() {}
  }
}
```

## 更多优化方法（复用组件的“刷新与传参”）

### 1) attributeUpdater：实现属性的部分刷新

适用：复用时只需要刷新少量属性，避免状态变量赋值触发更大范围刷新。

```arkts
export class MyTextUpdater extends AttributeUpdater<TextAttribute> {
  private color: string | number | Resource | Color = '';

  constructor(color: string | number | Resource | Color) {
    super();
    this.color = color;
  }

  initializeModifier(instance: TextAttribute): void {
    instance.fontColor(this.color);
  }
}

@Reusable
@Component
export struct UpdaterTextItem {
  @State text: string = '';
  color: string | number | Resource | Color = '';
  textUpdater: MyTextUpdater | null = null;

  aboutToAppear(): void {
    this.textUpdater = new MyTextUpdater(this.color);
  }

  aboutToReuse(params: Record<string, Object>): void {
    this.color = params.color as string;
    this.text = params.text as string;
    this.textUpdater?.attribute?.fontColor(this.color);
  }

  build() {
    Column() {
      Text(this.text)
        .attributeModifier(this.textUpdater);
    }
  }
}
```

### 2) V1 复用代码的输入边界

原文 V1 复用示例比较了 `@Prop`、`@Link` 和 `@ObjectLink` 的数据传递开销。该结论只用于维护 V1 代码时定位深拷贝和引用同步问题。

新增 V2 复用组件应按 `arkts-state-management-v2` 使用 `@Param`、`@Once` 和 `@Event`，不要为了复用性能在新代码中引入 V1 状态装饰器。

### 3) 避免对 @Link/@ObjectLink/@Prop 等自动同步变量在 aboutToReuse() 中重复赋值

要点：自动同步变量本身会刷新；重复赋值会额外触发状态更新与计算，抵消复用收益。

### 4) 对“布局可能变化”的分支使用 reuseId 做隔离

要点：同一段组件代码中通过 if/else 控制布局结构，会造成组件树结构差异；用 `reuseId` 区分分支，让系统分别缓存不同结构的组件，减少复用后删除/重建开销。

```arkts
OneMoment({ moment: moment })
  .reuseId((moment.image !== '') ? 'withImage_id' : 'noImage_id');
```

### 5) 避免使用函数方法作为复用组件的入参

要点：函数入参可能在每次复用时执行，造成重复计算与卡顿；建议先在页面侧计算并存为状态变量，再传入子组件。

### 6) 与 LazyForEach / cachedCount 协同

要点：`LazyForEach` 负责减少一次性创建数量，`cachedCount` 负责预加载可视区外数据，`@Reusable` 负责降低反复创建销毁成本。三者应按问题表现组合使用，不应只通过增大 `cachedCount` 解决白块，否则可能增加首屏加载、CPU 与内存开销。

## 常见问题：如何检查组件复用是否生效

- Code Linter：重点关注 `@performance/hp-arkui-use-reusable-component` 规则
- Profiler Trace：搜索组件名称，通过 `BuildRecycle` 字段识别是否触发复用渲染
- Profiler Trace：观察是否丢帧、以及子组件创建次数是否显著下降（用于复用收益评估）
