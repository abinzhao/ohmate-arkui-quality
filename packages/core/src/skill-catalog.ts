/**
 * 运行时技能目录：只描述“何时该用哪个技能”，正文仍来自内置知识库。
 * 这里不读取外部 skill 目录，也不把技能声明为工具权限。
 */
export type SkillCategory = 'arkts' | 'ui' | 'performance' | 'crash' | 'api';

export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  category: SkillCategory;
  triggers: string[];
  /** 相对技能目录的入口文件；知识库中的路径为 `<id>/<entry>`。 */
  entry: string;
  files: string[];
}

export const SKILL_CATALOG: readonly SkillCatalogEntry[] = Object.freeze([
  {
    id: 'arkts-grammar-standards', name: 'ArkTS 语法与组件契约', category: 'arkts',
    description: 'ArkTS 语法约束、ArkUI 组件结构、TypeScript 迁移和 .ets 编写规范。',
    triggers: ['arkts', 'arkui', '.ets', 'struct', '@component', '@state', '语法', '编译', '类型', 'typescript', '迁移', 'arkts-no-'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/quick-rules/00-arkts-syntax.md', 'references/quick-rules/03-component.md']
  },
  {
    id: 'harmonyos-ui-rendering-control', name: 'ArkUI 渲染控制', category: 'ui',
    description: '条件渲染、ForEach、LazyForEach、Repeat、数据懒加载与循环渲染。',
    triggers: ['foreach', 'lazyforeach', 'repeat', '渲染', '循环', '条件渲染', 'datasource', 'keygenerator', '列表渲染'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/02-foreach.md', 'text/03-lazy-foreach.md', 'text/04-repeat.md']
  },
  {
    id: 'harmonyos-arkui-scrollable-components', name: 'ArkUI 滚动容器', category: 'ui',
    description: 'List、Grid、WaterFlow、Scroll 等滚动容器的子组件约束与性能。',
    triggers: ['list', 'grid', 'waterflow', 'scroll', '滚动', '瀑布流', '列表', 'griditem', 'flowitem'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/01-list-and-items.md', 'text/02-grid-and-items.md', 'text/05-waterflow-and-flowitem.md']
  },
  {
    id: 'harmonyos-arkui-component-reuse', name: 'ArkUI 组件复用', category: 'ui',
    description: '@Reusable、复用池、aboutToReuse 与组件复用诊断。',
    triggers: ['reusable', '复用', '组件复用', 'abouttoreuse', 'reuseid', '复用池'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/05-diagnostics.md']
  },
  {
    id: 'arkts-state-management-v2', name: 'ArkTS 状态管理 V2', category: 'arkts',
    description: '@Local、@Param、@Monitor、@ComponentV2 与 V1/V2 迁移边界。',
    triggers: ['@local', '@param', '@monitor', '@componentv2', '状态管理', 'state management', 'v2', 'observable', '双向绑定'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/01-v2-decorators.md', 'text/02-observation-and-monitor.md']
  },
  {
    id: 'harmonyos-ui-dev-debug-tuning', name: 'ArkUI 性能调试', category: 'performance',
    description: '启动、布局、渲染、列表性能与 UI 调试调优。',
    triggers: ['性能', '卡顿', '掉帧', '启动', '布局', '调试', '渲染性能', 'profile', 'frame', '耗时'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/07-high-performance.md', 'text/17-rendering-list-performance.md', 'text/18-startup-resource-performance.md']
  },
  {
    id: 'harmonyos-arkui-common-events-attributes', name: 'ArkUI 事件与通用属性', category: 'ui',
    description: '点击、手势、拖拽、焦点、布局与废弃属性/版本规则。',
    triggers: ['事件', '手势', '拖拽', '属性', 'deprecated', '废弃', '版本', 'preventdefault', '焦点'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/12-deprecated-and-version-rules.md']
  },
  {
    id: 'harmonyos-performance-analysis-kit', name: 'HarmonyOS 性能分析', category: 'performance',
    description: 'HiAppEvent、HiTrace、耗时链路与性能分析工具。',
    triggers: ['hitrace', 'hiappevent', '性能分析', 'trace', '耗时', '链路', 'watcher'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/08-hiapp-event-core.md', 'text/11-hitrace-chain.md']
  },
  {
    id: 'arkts-concurrency-taskpool-worker-skill', name: 'ArkTS 并发与线程', category: 'performance',
    description: 'TaskPool、Worker、@Concurrent、Sendable 与线程通信边界。',
    triggers: ['taskpool', 'worker', '@concurrent', 'sendable', '并发', '线程', '序列化', '长任务'],
    entry: 'SKILL.md', files: ['SKILL.md', 'text/02-taskpool-rules.md', 'text/03-worker-rules.md', 'text/05-communication-sendable.md', 'text/07-boundaries.md']
  },
  {
    id: 'hmos-jscrash-analysis', name: 'JS Crash 分析', category: 'crash',
    description: 'JS 崩溃日志、TypeError、undefined、调用栈与根因候选。',
    triggers: ['jscrash', 'js crash', '崩溃', 'typeerror', 'undefined', '堆栈', 'stacktrace', 'error message'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/fault-mode-library.md', 'references/jscrash-patterns.md']
  },
  {
    id: 'hmos-cppcrash-analysis', name: 'Native Crash 分析', category: 'crash',
    description: 'CppCrash、Native 栈、SO、tombstone 与地址符号化。',
    triggers: ['cppcrash', 'native crash', 'native', 'so', 'tombstone', '符号化', 'sigsegv', 'sigabrt'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/fault_mode.md']
  },
  {
    id: 'hmos-appfreeze-analysis', name: 'AppFreeze 分析', category: 'crash',
    description: '冻屏、卡死、无响应、主线程阻塞与 Freeze 等待链。',
    triggers: ['freeze', '冻屏', '卡死', '无响应', 'appfreeze', '主线程', '等待链', 'anr'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/fault-mode-library.md']
  },
  {
    id: 'hmos-fdleak-analysis', name: 'FD 泄漏分析', category: 'crash',
    description: '文件描述符、句柄泄漏、申请热点与基线对比。',
    triggers: ['fd', '句柄', '文件描述符', '泄漏', 'fd leak', 'handle'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/fault-mode-library.md']
  },
  {
    id: 'hmos-jsleak-analysis', name: 'JS 内存泄漏分析', category: 'crash',
    description: 'rawheap、heapsnapshot、内存聚类、最短强引用链与版本对比。',
    triggers: ['jsleak', '内存泄漏', 'heap', 'rawheap', 'heapsnapshot', '内存', '引用链', 'oom'],
    entry: 'SKILL.md', files: ['SKILL.md']
  },
  {
    id: 'hmos-apifault-analysis', name: 'API 错误码分析', category: 'api',
    description: '错误码、BusinessError、权限、模块与 API 调用失败定位。',
    triggers: ['错误码', 'error code', 'api', '权限', 'businesserror', '调用失败', '401', '201', '5400'],
    entry: 'SKILL.md', files: ['SKILL.md', 'references/report_template.md']
  },
  {
    id: 'arkts-runtime-fix', name: '运行时故障采集与修复', category: 'crash',
    description: 'faultlog、hilog、设备信息采集与崩溃复现分析。',
    triggers: ['faultlog', 'hilog', '日志采集', '复现', '运行时修复', 'hdc', '设备日志'],
    entry: 'SKILL.md', files: ['SKILL.md', 'scripts/fetch-faultlog.mjs', 'scripts/jscrash-report.mjs']
  }
]);

export function skillById(id: string): SkillCatalogEntry | undefined {
  return SKILL_CATALOG.find(skill => skill.id === id);
}
