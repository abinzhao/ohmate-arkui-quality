---
name: "harmonyos-ui-rendering-control"
description: "提供鸿蒙UI范式渲染控制的完整开发指南，包括条件渲染、循环渲染、数据懒加载、Repeat组件和混合开发。在用户编写鸿蒙应用、ArkUI组件、 ArkTS 代码过程中，开发鸿蒙应用UI渲染逻辑时，调用此技能。"
---

# 鸿蒙UI范式渲染控制开发指南

本技能提供鸿蒙应用 UI 范式渲染控制的完整开发指导，帮助开发者掌握 ArkUI 框架的渲染控制能力。内容依据历史文档快照（原文已下线，需按事实来源裁决链复核）、历史文档快照（原文已下线，需按事实来源裁决链复核）和历史文档快照（原文已下线，需按事实来源裁决链复核）中对应章节整理；指南02和 API12 是 Repeat、LazyForEach、DataOperation 和 ContentSlot 的补充来源。

## 文档依据与项目边界

- 本技能承接 `if/else`、`ForEach`、`LazyForEach`、`Repeat`、`ContentSlot` 和循环渲染迁移。
- 新增状态驱动 UI 使用状态管理 V2；原文中的 `@Link`、`@Observed`、`@ObjectLink` 等只用于 V1 迁移说明。
- `@Reusable`、`@ReusableV2`、复用池和组件冻结转 `harmonyos-arkui-component-reuse`。
- `ContentSlot` 的 Native 节点管理、`NodeContent` 和自定义节点挂载转 `harmonyos-custom-ability`。
- 文档未定义的渲染更新机制、键值算法、动画支持和设备行为不推断。

## 文档切片索引

| 切片 | 主题 |
| --- | --- |
| [00-index.md](./text/00-index.md) | 全量加载、懒加载、复用和路由 |
| [01-conditional-rendering.md](./text/01-conditional-rendering.md) | if/else 条件渲染 |
| [02-foreach.md](./text/02-foreach.md) | ForEach 与 key |
| [03-lazy-foreach.md](./text/03-lazy-foreach.md) | LazyForEach、IDataSource、DataChangeListener |
| [04-repeat.md](./text/04-repeat.md) | Repeat、模板、虚拟滚动、节点复用 |
| [05-repeat-advanced.md](./text/05-repeat-advanced.md) | 精准懒加载、拖拽排序、前插保持、动画 |
| [06-content-slot-boundary.md](./text/06-content-slot-boundary.md) | ContentSlot 与 Native 混合开发边界 |
| [07-migration-and-v2.md](./text/07-migration-and-v2.md) | LazyForEach 到 Repeat、V1/V2 迁移 |
| [08-performance-and-faq.md](./text/08-performance-and-faq.md) | 选型、性能和常见问题 |
| [09-api12-rendering-and-data-operations.md](./text/09-api12-rendering-and-data-operations.md) | API12 数据操作、版本增量与错误边界 |

## 核心渲染控制能力

### 1. 条件渲染（if/else）

**基本概念**
- 根据应用状态使用if、else、else if渲染相应的UI内容
- 支持从API version 9开始在ArkTS卡片中使用

**使用规则**
- 支持if、else和else if语句
- 条件语句可使用状态变量或常规变量
- 允许在容器组件内使用，构建不同子组件
- 条件渲染语句在父子关系中是"透明"的

**更新机制**
当状态变量值变化时：
1. 评估if和else if的状态判断条件
2. 如果分支有变化，移除此前构建的所有子组件
3. 执行新分支的构造函数，将生成的子组件添加到if父容器中

**状态保留策略**
- if分支切换时，子组件状态不会保留
- 如需保留状态，应将状态变量提升到父组件；V1 代码可使用 `@Link`，新增 V2 代码应按 `@Param`、`@Event` 或 `@Provider` / `@Consumer` 的职责选择。

**嵌套if语句**
- 嵌套条件语句不影响父组件的相关规则
- 可以多层嵌套使用

### 2. 循环渲染（ForEach）

**基本概念**
- 基于数组循环渲染，需与容器组件配合使用
- 接口返回的组件必须是允许包含在ForEach父容器中的子组件

**键值生成规则**
- 系统为每个数组元素生成唯一且持久的键值
- 可通过keyGenerator参数自定义键值生成规则
- 默认生成函数：`(item: Object, index: number) => { return index + '__' + JSON.stringify(item); }`

**键值生成原则**
- 键值必须唯一，重复键值会导致运行时警告和渲染异常
- 不建议在键值中包含数据项索引index
- 如果itemGenerator声明了index参数，keyGenerator也必须声明index参数
- 建议使用与UI界面相关的数据属性作为键值

**组件创建规则**

首次渲染：
- 根据键值生成规则为每个数组项生成唯一键值
- 创建相应的组件并渲染到界面

非首次渲染：
- 检查新生成的键值是否在上次渲染中已存在
- 键值不存在则创建新组件
- 键值存在则复用已有组件

**使用场景**

1. 数据源不变：如骨架屏列表渲染
2. 数据源数组项变化：插入、删除、交换操作
3. 数据源数组项子属性变化：使用对象数组，通过唯一ID作为键值

**性能边界**
- 数据量较少且全量加载不是性能瓶颈时，`ForEach` 代码更简单。
- 长列表、大量网格、瀑布流或 Swiper 大量页面场景不应一次性全量渲染，应优先评估 `LazyForEach` 或 `Repeat`。
- 默认键值生成包含 `JSON.stringify(item)`，复杂对象列表中应主动提供稳定业务键，避免序列化开销和键值不稳定。

### 3. 数据懒加载（LazyForEach）

**基本概念**
- 从API version 7开始支持
- 基于数据源按需迭代数据，每次迭代创建相应组件
- 用于滚动容器时，根据可视区域按需创建/销毁组件

**使用限制**
- 必须在容器组件内使用（List、ListItemGroup、Grid、Swiper、WaterFlow）
- 容器组件内只能包含一个LazyForEach
- 每次迭代必须创建且只允许创建一个子组件
- 键值生成器必须针对每个数据生成唯一值
- 必须使用DataChangeListener对象进行更新
- 重新赋值dataSource会导致异常

**数据源管理**
需要实现IDataSource接口：
- totalCount()：返回数据总数
- getData(index)：获取指定索引的数据
- registerDataChangeListener(listener)：注册数据变化监听器
- unregisterDataChangeListener(listener)：注销数据变化监听器

**数据更新操作**

1. 添加数据：调用notifyDataAdd()
2. 删除数据：调用notifyDataDelete()
3. 交换数据：调用notifyDataMove()
4. 改变单个数据：调用notifyDataChange()
5. 改变多个数据：调用notifyDataReload()

**性能优化**
- 与缓存列表项、动态预加载、组件复用配合使用
- 使用@Reusable或@ReusableV2装饰器触发节点复用
- 子节点离开可视区域和预加载区域时，不会立即被析构或回收
- `keyGenerator` 不推荐使用 `JSON.stringify` 处理复杂对象，优先使用唯一业务 ID。
- `itemGenerator`、`keyGenerator`、`IDataSource.getData` 会在滑动中频繁调用，禁止执行复杂计算、同步 I/O 或大对象序列化。
- `cachedCount` 不是越大越好；过小容易白块，过大会增加首屏加载、CPU 与内存开销。
- 弱网、大量在线图片或快速滑动场景，可联动滚动组件文档中的动态预加载能力。

### 4. 可复用的循环渲染（Repeat）

**基本概念**
- 从API version 12开始支持
- 基于数组类型数据循环渲染
- 直接监听状态变量变化，无需实现IDataSource接口
- 增强节点复用能力，提高长列表性能

**与LazyForEach的区别**
- Repeat直接监听状态变量变化，无需手动管理IDataSource
- Repeat增强节点复用能力
- Repeat支持渲染模板（template）能力
- Repeat不支持V1装饰器

**使用限制**
- 必须在滚动类容器组件内使用（List、ListItemGroup、Grid、Swiper、WaterFlow）
- 循环渲染只允许创建一个子组件
- 不支持V1装饰器
- API version 24 起，父容器为 List 时支持通过 `animateTo` 为显示区域内子组件设置过渡动画；其他父容器和显示区域外子组件的动画行为未定义。
- 滚动容器组件内只能包含一个Repeat

**循环渲染能力**

.each()：适用于只需要循环渲染一种子组件的场景

.template()：支持多个渲染模板，根据template type渲染不同子组件

**节点更新/复用能力**

四种节点操作：
1. 节点创建：创建新的组件节点
2. 节点更新：节点不销毁，状态变量驱动节点属性更新
3. 节点复用：旧节点存储在空闲节点缓存池，需要时直接复用
4. 节点销毁：销毁不再使用的节点

**键值生成函数**
- 通过.key()属性为每个子组件生成键值
- 键值与索引（index）的区别：键值是数据项的唯一标识符，索引只标识位置
- 键值生成必须保证唯一性和一致性
- 建议键值生成与index无关，避免不必要的刷新

**数据精准懒加载**
- 从API version 19开始支持
- 设置virtualScroll的totalCount或onTotalCount
- 实现onLazyLoading方法实现数据精准懒加载
- 支持无限懒加载场景

**拖拽排序**
- 从API version 19开始支持
- 在List组件下使用，设置onMove事件
- 每次迭代都生成一个ListItem时使能拖拽排序
- 需要在onMove事件中修改数据源

**前插保持**
- 从API version 20开始支持
- 在显示区域之前插入或删除数据后，保持显示区域位置不变
- 仅当父容器为List且maintainVisibleContentPosition属性为true时生效

### 5. 混合开发（ContentSlot）

**基本概念**
- 从API version 12开始支持
- 用于渲染并管理Native层使用C-API创建的组件
- 当容器为ArkTS组件，子组件在Native侧创建时使用
- `ContentSlot` 的占位节点、`Content`/`NodeContent` 管理器、Native C-API 上下树回调与节点管理细节，主路由到 `harmonyos-custom-ability`

**ArkTS侧接口**
- ContentSlot(content: Content)：Content作为ContentSlot的管理器
- abstract class Content：抽象类，用于管理Native组件

**Native侧接口**
- OH_ArkUI_NodeContent_RegisterCallback：注册事件
- OH_ArkUI_NodeContent_AddNode：添加子组件
- OH_ArkUI_NodeContent_InsertNode：插入子组件
- OH_ArkUI_NodeContent_RemoveNode：移除子组件
- OH_ArkUI_GetNodeContentFromNapiValue：获取NodeContent对象

**绑定规则**
- Content与ContentSlot节点具有一对一绑定关系
- 同一Content不能同时关联多个ContentSlot节点
- 若需在多个ContentSlot显示相同内容，每个节点需创建单独的Content
- 文档未定义 `ContentSlot` 可直接承载声明式 ArkTS 子组件；此类场景不在本技能实现

## 迁移指南：LazyForEach → Repeat

### 基础用法迁移

**步骤1：使用状态管理V2装饰器**
```typescript
// 迁移前
@Component
struct MyComponent { }

// 迁移后
@ComponentV2
struct MyComponent { }
```

**步骤2：迁移数据源**
```typescript
// 迁移前
class MyDataSource implements IDataSource {
  private dataArray: string[] = [];
  // ... 实现IDataSource接口
}

// 迁移后
@Local data: Array<string> = [];
```

**步骤3：迁移组件生成函数和键值生成函数**
```typescript
// 迁移前
LazyForEach(this.data, (item: string, index: number) => {
  ListItem() { Text(item) }
}, (item: string, index: number) => item)

// 迁移后
Repeat(this.data)
  .each((repeatItem: RepeatItem<string>) => {
    ListItem() { Text(repeatItem.item) }
  })
  .key((item: string) => item)
```

**步骤4：配置懒加载**
```typescript
// 迁移前
LazyForEach(data, (item) => {...}, (item) => item)

// 迁移后
Repeat(data)
  .virtualScroll()
```

### 数据更新操作迁移

**LazyForEach需要手动通知更新**
```typescript
// 迁移前
public changeData(index: number, data: string): void {
  this.dataArray.splice(index, 1, data);
  this.notifyDataChange(index);
}
```

**Repeat直接修改数据源**
```typescript
// 迁移后
this.data.splice(index, 1, data);
```

### 子属性观测迁移

**LazyForEach使用@Observed和@ObjectLink**
```typescript
@Observed
class StringData {
  message: string;
}

@Component
struct ChildComponent {
  @ObjectLink data: StringData;
}
```

**Repeat使用@ObservedV2和@Trace**
```typescript
@ObservedV2
class StringData {
  @Trace message: string;
}

@ComponentV2
struct ChildComponent {
  // 直接使用@Trace装饰的属性
}
```

迁移时不能只替换循环组件名称，还必须同步检查：

- 数据源是否已经变为 V2 可观测状态。
- 对象数组和嵌套对象是否使用 `@ObservedV2` + `@Trace`。
- key 是否稳定、唯一且与索引解耦。
- `LazyForEach` 的通知式数据更新是否改为 `Repeat` 支持的数据源修改方式。
- 复用组件是否满足 `harmonyos-arkui-component-reuse` 的 V1/V2 父子关系和 template 限制。

## 最佳实践

### 1. 条件渲染最佳实践
- 需要保留状态时，将状态变量提升到父组件
- 避免在条件渲染语句中使用复杂表达式
- 合理使用嵌套if，保持代码可读性

### 2. ForEach最佳实践
- 确保键值唯一且稳定
- 使用与UI相关的数据属性作为键值
- 避免在键值生成函数中使用index
- 对象数组使用唯一ID作为键值

### 3. LazyForEach最佳实践
- 实现完整的IDataSource接口
- 正确调用DataChangeListener接口
- 与@Reusable或@ReusableV2装饰器配合使用
- 合理设置cachedCount参数
- 键值生成函数保持唯一、稳定、低开销
- 避免在懒加载子组件生成、键值生成和数据读取函数中执行耗时逻辑

### 4. Repeat最佳实践
- 优先使用Repeat替代LazyForEach
- 使用状态管理V2装饰器
- 合理设置键值生成函数
- 利用节点复用能力优化性能
- 使用数据精准懒加载处理大数据量

### 5. 性能优化建议
- 长列表优先使用Repeat或LazyForEach
- 合理使用缓存和预加载
- 避免不必要的组件重建
- 使用节点复用减少内存占用
- 大数据量场景使用懒加载

## 常见问题

### Q1: 条件渲染时如何保留子组件状态？
将状态变量提升到父组件；旧 V1 代码可使用 `@Link`，新增代码按状态管理 V2 使用 `@Param`、`@Event` 或 `@Provider` / `@Consumer`。

### Q2: ForEach渲染结果异常怎么办？
检查键值是否唯一，避免使用index作为键值的一部分。

### Q3: LazyForEach不更新UI？
确保调用正确的DataChangeListener接口，不要重新赋值dataSource。

### Q4: Repeat和LazyForEach如何选择？
- 新项目优先使用Repeat
- 需要更简洁API和更好性能时使用Repeat
- 需要兼容旧代码时继续使用LazyForEach

### Q5: 如何查看节点复用情况？
使用DevEco Testing工具的UIViewer查看节点ID信息。

## 学习路径

1. **基础阶段**：掌握条件渲染和ForEach的基本用法
2. **进阶阶段**：学习LazyForEach的数据管理和更新机制
3. **高级阶段**：掌握Repeat的节点复用和性能优化
4. **专家阶段**：了解混合开发和复杂场景优化

## 注意事项

- 从API version 9开始，条件渲染支持在ArkTS卡片中使用
- LazyForEach从API version 7开始支持
- Repeat从API version 12开始支持
- ContentSlot从API version 12开始支持
- 优先使用状态管理V2装饰器
- 避免混用V1和V2装饰器
- 确保键值生成函数的正确性和稳定性
- 合理使用懒加载和节点复用优化性能
