import sources from '../resources/official/best-practices/sources.json' with { type: 'json' };
import type { FaultRule } from './fault-rule-types.js';

// Catalog entries name the real detector and its evidence boundary; these strings are never evaluated as code.
const rows: [string, string, string, string, string, string, string][] = [
  ['ARKUI-NESTING-DEPTH', '组件嵌套超过审查阈值', 'nesting', '嵌套 EtsComponentExpression 深度超过 maxDepth', '过多测量和布局层次可能放大更新成本', '检查布局职责，保留命中/焦点/尺寸语义后减少层次', 'bpta-component-nesting-optimization'],
  ['ARKUI-BUILD-COMPLEXITY', 'build 组件构造过多', 'nesting', 'build 内组件构造数超过 maxBuildComponents', '单个构建函数承担过多 UI 更新责任', '拆分职责并比较相同场景 Trace；阈值不是 SDK 上限', 'bpta-component-nesting-optimization'],
  ['ARKUI-STATE-SELF-ASSIGN', '响应式状态无效赋值', 'state', 'BinaryExpression: this.state = this.state', '没有值变化却重复走状态写入路径', '核对更新意图，移除无意义赋值', 'bpta-ui-component-performance-optimization'],
  ['ARKUI-STATE-COPY-ONLY', '仅浅复制响应式状态', 'state', 'this.state = [...this.state] 或 {...this.state}，且被渲染消费', '对象身份替换可能扩大更新范围', '核对身份和列表依赖，仅在业务需要时替换对象', 'bpta-ui-component-performance-optimization'],
  ['ARKUI-STATE-FANOUT', '状态被大量组件消费', 'state', '直接 SDK 构造消费同字段的数量超过 maxStateConsumers', '粗粒度状态可能触发不必要的组件求值', '按依赖拆分状态，以 Trace 验证更新范围', 'bpta-ui-component-performance-optimization'],
  ['ARKUI-STATE-RENDER-WRITE', '渲染中写状态', 'state', 'build 求值中直接写响应式字段，排除延迟回调', '状态写入可能再次触发渲染', '将状态更新移到事件或数据边界', 'bpta-ui-component-performance-optimization'],
  ['ARKUI-RENDER-JSON-PARSE', '渲染中解析 JSON', 'serialization', 'build/Builder 求值中调用全局 JSON.parse', '同步解析随渲染重复执行', '数据到达时解析并保存有类型结果', 'bpta-high-performance-json-parsing'],
  ['ARKUI-RENDER-SERIALIZATION', '渲染中序列化', 'serialization', 'build/Builder 求值中调用全局 JSON.stringify', '同步序列化随状态更新重复执行', '在明确的数据变化边界计算展示值', 'bpta-high-performance-json-parsing'],
  ['ARKUI-RENDER-SYNC-IO', '渲染中同步文件操作', 'io', 'SDK fileIo 导入绑定在渲染中调用 *Sync 文件 API', 'I/O 阻塞 UI 线程', '使用异步 I/O 并在完成后更新状态', 'bpta-time-optimization-of-the-main-thread'],
  ['ARKUI-HIGH-FREQUENCY-SYNC-WORK', '高频回调同步重工作', 'state', 'SDK 滚动/触摸/尺寸回调直接调用 JSON 或文件同步 API', '事件频率放大主线程同步成本', '核对输入规模，将必要工作移至数据边界或异步任务', 'bpta-time-optimization-of-the-main-thread'],
  ['ARKUI-EMPTY-HIGH-FREQUENCY-CALLBACK', '高频空回调', 'state', 'SDK 高频事件注册空 Block 回调', '无业务作用的回调仍可能产生通知成本', '移除无用途注册；特殊触发由人工确认', 'bpta-ui-component-performance-optimization'],
  ['ARKUI-EAGER-DYNAMIC-LIST', '列表全量创建', 'list', 'List/Grid/WaterFlow/Swiper 中 ForEach 项数静态可见且超过 8 项，或实际规模未知', '静态可见超过阈值时值得检查；规模未知只作提示，不证明卡顿', '大数据评估 LazyForEach/Repeat，小数据可保留；用 Trace 验证', 'bpta-best-practices-long-list'],
  ['ARKUI-KEY-SERIALIZATION', '列表键重复序列化', 'list', 'ForEach/LazyForEach key 回调调用 JSON.stringify', '键生成引入重复同步计算', '改用唯一稳定业务 ID', 'bpta-best-practices-long-list'],
  ['ARKUI-ITERATION-CONSTANT-KEY', '列表键固定', 'list', 'key 回调返回固定字面量', '多个项目键冲突，复用关联异常', '为每项提供唯一稳定 ID', 'bpta-best-practices-long-list'],
  ['ARKUI-ITERATION-INDEX-KEY', '列表键仅使用索引', 'list', 'key 回调仅返回第二个参数或其 toString()', '重排和增删使键对应错误业务项', '使用业务 ID；固定顺序场景人工确认', 'bpta-best-practices-long-list'],
  ['ARKUI-STATELESS-COMPONENT', '无状态组件可评估 Builder', 'nesting', '非入口组件仅有 build，无字段/生命周期/其它装饰器', '独立组件身份可能引入可避免的节点成本', '比较 Builder，保留公共契约和复用身份', 'bpta-component-nesting-optimization'],
  ['ARKUI-CUSTOM-COMPONENT-ATTRIBUTE', '自定义组件外部属性包装', 'nesting', '已解析自定义组件第一层通用布局属性', '外部属性可能产生包装节点', '评估将参数传入内部根组件，保持交互语义', 'bpta-component-nesting-optimization'],
  ['ARKUI-REDUNDANT-CONTAINER', '单子项容器职责不足', 'nesting', 'Row 单子项，仅允许 width，无其它布局事件', '无额外职责的容器增加布局层次', '核对宽度、焦点及无障碍后减少容器', 'bpta-component-nesting-optimization'],
  ['ARKUI-TEXT-OVERLAY-CONTAINER', '纯文本叠层容器', 'nesting', '无属性 Stack 仅包含 Image 和无交互 Text', '静态叠层可评估降低容器成本', '评估 overlay，保持尺寸、对齐和读屏语义', 'bpta-component-nesting-optimization'],
  ['ARKUI-COLOR-LAYER-NODES', '重复颜色绘制节点', 'nesting', 'Stack 两个同尺寸空颜色容器', '多余节点只用于颜色叠加', '评估颜色混合并验证透明度和层叠顺序', 'bpta-component-nesting-optimization'],
  ['ARKUI-GRIDITEM-UNBOUNDED', '懒加载单项尺寸不明确', 'list', '纵向 Grid 的 LazyForEach/GridItem 局部子树无明确高度', '测量范围可能扩大，按需加载收益降低', '设置稳定单项尺寸或比例，用布局 Trace 核对', 'bpta-lazyforeach-optimization'],
  ['ARKUI-GRID-INDEX-TRAVERSAL', '不规则 Grid 索引跳转', 'list', '同一 Scroller.scrollToIndex 与单项跨行列定位并用，无 layoutOptions', '远距定位可能遍历前序布局', '评估 GridLayoutOptions 并测量远距离跳转', 'bpta-improve_grid_performance'],
  ['ARKUI-WATERFLOW-LATE-LOAD', '瀑布流触底才加载', 'list', '非空 onReachEnd，当前组件无索引/滚动预取回调', '若此处请求数据，加载时机可能过晚', '提前按可见范围预取，防止重复请求', 'bpta-waterflow-performance-optimization'],
  ['ARKUI-LONG-TRANSITION', '切换动画时延较长', 'animation', 'Tabs/Swiper.animationDuration 数值超过内部 500ms 阈值', '动画完成时延可能超过交互预期', '结合交互意图和减弱动效设置调整，500ms 不是 SDK 限制', 'bpta-application-latency-optimization-cases'],
  ['ARKUI-GESTURE-DISTANCE', '起滑距离较大', 'animation', '已解析 PanGestureOptions.setDistance 超过内部 32vp 阈值', '手势被识别前需要较大移动', '根据输入设备与误触要求调整，32vp 不是 SDK 上限', 'bpta-application-latency-optimization-cases'],
  ['ARKUI-IMAGE-DECODE-SIZE', '位图未设置解码缩放', 'image', '位图字面量来源且无 sourceSize/autoResize(true)', '大图原分辨率解码可能占用过多内存', '按显示与清晰度要求设置 sourceSize/autoResize；SDK 实际名称为 autoResize', 'bpta-stability-coding-standard-api'],
  ['ARKUI-ANIMATION-LAYOUT', '动画驱动布局属性', 'animation', 'UIContext 动画闭包写入被布局属性消费的同一响应式字段', '持续尺寸变化增加测量和布局工作', '纯视觉变化评估 scale/translate，不能改变布局语义', 'bpta-animation-frame'],
  ['ARKUI-INTERVAL-NOT-CLEARED', '周期定时器保留组件', 'memory', 'setInterval 捕获 this，aboutToDisappear 及直接清理方法无同句柄 clearInterval', '活动回调可能持续引用组件', '保存句柄、成对清理并检查重复注册和异常分支', 'bpta-stability-leak-opt'],
  ['ARKUI-EMITTER-NOT-RELEASED', '事件订阅保留组件', 'memory', 'Emitter.on 捕获 this，无相同 eventId/回调身份的销毁取消', '事件总线持有回调及其组件闭包', '在销毁时 off 相同事件和回调，避免新匿名函数', 'bpta-stability-leak-opt'],
  ['ARKUI-LIFECYCLE-ANIMATION', '动画生命周期时机错误', 'lifecycle', 'aboutToAppear/aboutToDisappear 直接调用 UIContext 或全局动画', '内部组件尚未创建或即将销毁，动画时机不成立', '在组件已创建且有效时调用动画', 'bpta-stability-coding-standard-api'],
  ['ARKUI-DISAPPEAR-STATE-WRITE', '销毁中写响应式状态', 'lifecycle', 'aboutToDisappear 直接赋值/自增响应式字段', '销毁时状态同步可能引起不稳定行为', '销毁仅清理资源；状态更新置于有效事件', 'bpta-stability-coding-standard-api'],
  ['ARKUI-DISAPPEAR-ASYNC', '异步销毁延长组件存活', 'lifecycle', 'aboutToDisappear 声明 async', 'Promise 闭包可能保留组件直至异步操作结束', '异步任务归属可取消的服务，销毁同步断开引用', 'bpta-stability-leak-opt'],
  ['ARKUI-UNSUPPORTED-COMMON-ATTRIBUTE', '通用属性不被组件支持', 'attributes', '属性在 CommonMethod 存在，但实际 SDK 组件继承图明确不支持', '组件属性契约不兼容', '移到支持属性的子组件，编译并验证实际效果', 'bpta-ui-component-performance-optimization'],
  ['OHPM-DUPLICATE-VERSIONS', '同依赖多个锁定版本', 'ohpm', '已读 oh-package-lock 的同名包存在不同 version', '重复打包和运行时契约不一致的可能性增加', '核对兼容性后统一版本，不据此认定已发生 Crash', 'bpta-memory-optimization'],
  ['OHPM-LOCAL-CYCLE', '本地模块循环依赖', 'ohpm', 'file: 模块有向图存在回到起点的路径', '初始化顺序与模块职责耦合', '按公共接口解除循环，补充初始化检查', 'bpta-scenario-stability-jscrash']
];
export const STATIC_FAULT_RULES: FaultRule[] = rows.map(([id, title, tag, pattern, rootCause, fix, slug]) => {
  const src = sources.find(s => s.slug === slug);
  if (!src) throw Error(`FAULT_RULE_SOURCE: ${slug}`);
  return { id, title, domain: tag === 'ohpm' || tag === 'attributes' || tag === 'lifecycle' ? 'quality' : 'performance',
    classification: 'static-risk', detector: id, tags: [tag], phenomenon: title,
    triggerConditions: [pattern], rootCause, locate: ['定位报告中的原始源码范围，核对实际 SDK 和完整调用上下文',
      '同场景采集 Trace/堆快照或编译诊断；静态线索不等于实际性能或根因已确认'],
    fix: [fix], reproduce: [], impactScope: [],
    codeFeatures: [{ kind: 'ast', pattern }],
    osVersions: 'HarmonyOS ArkUI V1/V2；SDK 依赖项以扫描报告读取的声明版本为准，API20 真机兼容需单独验证',
    severity: 'medium', references: [{ source: src.url, contentHash: src.textHash, section: src.title }],
    examples: [] };
});
// Exact lifecycle and emitter specifications supplement broad best-practice articles.
for (const rule of STATIC_FAULT_RULES) {
  if (rule.id.includes('DISAPPEAR')) rule.references.push({
    source: 'hmos-arkui-knowledge-retriever/references/knowledges/01-basics/arkts-page-custom-components-lifecycle.md',
    contentHash: '1be8fd99d822920bade8ad74c5827438ceb6ac7679cd3a1e252b25ab80972746', section: 'aboutToDisappear / 异步操作' });
  if (rule.id === 'ARKUI-EMITTER-NOT-RELEASED') rule.references.push({
    source: 'hmos-memleak-analysis/references/HarmonyOS_App_MemoryLeak_Specifications_arkts_js_api.md',
    contentHash: 'dc9f3e1d63109b184c1b81f71e0ea288f3d4cda5848f554989ec65a491ceb2c7', section: '7. emitter.on' });
}
