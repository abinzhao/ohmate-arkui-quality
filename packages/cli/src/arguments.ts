const definitions: Record<string, { about: string; flags?: string; values?: string; min?: number; max?: number; arg?: string }> = {
  help: { about: '显示全局帮助；quallens help <command> 查看单条命令用法', min: 0, max: 2, arg: '命令' },
  explain: { about: '解释错误码的含义与下一步动作', min: 1, max: 1, arg: '错误码' },
  doctor: { about: '检查 Node、DevEco CLI 与本地依赖可用性' },
  project: { about: '读取 HarmonyOS 工程上下文（产品、模块、SDK），不执行扫描' },
  status: { about: '查看当前工程的 Debug Kit 接入范围、设备限制与替代方式' },
  check: { about: '运行官方 DevEco CLI 静态检查（lint/arkts）', values: 'path check-mode' },
  'check compat': { about: '检查 API 兼容性并定位代码位置；quallens check compat versions 列出可用 SDK 版本',
    values: 'source-version target-version', min: 0, max: 1, arg: 'versions' },
  'check scanner': { about: '运行 DevEco CodeScanner 资源泄漏扫描（ArkTS/C++），返回可定位发现；退出码 0 不代表通过',
    values: 'mode' },
  scan: { about: '扫描当前文件或整个工程；--cache 复用未变文件，--batch 分批补扫大工程，--official 合并官方 lint/arkts 检查，--codescanner 合并 CodeScanner 资源泄漏规则，--compat-target 追加官方 API 兼容性维度，--baseline 只保留新增发现',
    values: 'file product batch baseline-file output report-format compat-source compat-target', flags: 'cache baseline archive official codescanner' },
  'baseline write': { about: '把当前工程发现写成问题基线；之后 scan/ci 只对新增发现生效',
    values: 'file product expires reason', flags: 'dry-run' },
  'fix preview': { about: '预览安全本地修复计划，不写源码', values: 'file rule' },
  'fix apply': { about: '应用一条安全本地修复；--apply 需真实 TTY 批准', values: 'file rule', flags: 'apply' },
  'fix revert': { about: '撤销最近一次 CLI 修复；--apply 需真实 TTY 批准', values: 'file', flags: 'apply' },
  'fix verify': { about: '复跑修复后源码，核对目标发现消失、无新增发现并绑定源码/计划 hash', values: 'file' },
  init: { about: '预览并应用质量接入；--apply 需真实 TTY 批准', values: 'action product kit-modules plan-hash', flags: 'apply' },
  ci: { about: '生成 CI 质量门禁结果；--official 对本次产品源码追加官方 ArkTS 签名检查，缺证退出 2；--baseline 仅拦截新增发现，--gate high|high+medium 选择阻断级别', values: 'output report-format product baseline-file gate', flags: 'baseline archive official' },
  diagnose: { about: '统一诊断：静态、生命周期与依赖，可追加崩溃、Freeze 补证与深度分析', values: 'product changed input fault-log freeze-sample freeze-proof artifact artifact-input baseline output report-format', flags: 'compact' },
  preflight: { about: '发布前体检：代码、设计、上架与故障证据一页汇总；不伪造官方体检或审核结论',
    values: 'product appanalyzer output report-format' },
  'skill inspect': { about: 'Skill/Agent 上架材料静态预检：清单、AgentCard、intents、AIGC 标识与安全材料缺口；不判定审核结论',
    min: 1, max: 1, arg: '目录' },
  'appgallery prepare-images': { about: '创建离线截图编辑页，逐图预览、裁剪和遮盖，仅保存本地 PNG 副本',
    values: 'output' },
  'appgallery check': { about: '上架审核自查；默认不使用模型，--ai 仅授权文本；--ai-images <图1,图2> 另选最多3张图片，须在终端核对用途、接收端与文件并批准；completed不代表审核通过；--appanalyzer 导入官方 AppAnalyzer JSON 报告',
    values: 'metadata privacy-policy screenshots ai-images portfolio artifact output product device labels appanalyzer',
    flags: 'ai include-development-modules capture launch no-launch reinstall' },
  'appgallery rules': { about: '列出本地预检规则、主政策定位线索与论坛辅证；不是审核全章覆盖', values: 'offset limit' },
  'appgallery rule': { about: '读取单条上架审核规则', min: 1, max: 1, arg: '规则ID' },
  'design preview': { about: '审阅当前工程的 UI；--evidence/--contract 合并证据与合同，--baseline 抑制已接受发现，--previous 对比同范围的完整审阅',
    values: 'product pages devices output evidence contract previous', flags: 'baseline include-tests' },
  'design generate': { about: '用项目内置设计系统把结构化 UI 文档渲染成可预览的 HTML、说明文档与规格 JSON',
    values: 'input' },
  'design brief': { about: '检查 UI 设计需求是否完整，返回缺失项、填写模板与推断范围',
    values: 'input' },
  'design component': { about: '预览原生 ArkUI V2 组件及示例；--apply 后在终端确认写入项目暂存目录',
    values: 'name template product contract page component preview-hash', flags: 'apply' },
  'design verify': { about: '在已连接设备上读取 ui layout 生成设计真机证据；--labels 逐页点击采集，--fold 逐折叠态采集，--theme 采集浅色/深色；需要 --apply 与真实 TTY',
    values: 'device density labels fold theme', flags: 'apply launch no-launch' },
  'verify run': { about: '在设备上按自然语言测试计划执行功能验证，返回步骤结论、设备日志与截图；--network/--location 先设置环境并在结束后恢复；需要 --apply 与真实 TTY',
    values: 'test-plan plan-file bundle device log-keywords network location', flags: 'apply no-fresh-start' },
  'assets poster': { about: '抓取真机/模拟器截图并生成按设备出图的宣传海报（SVG/HTML/PNG 与 manifest）',
    values: 'shots dark-shots title subtitle cta annotations font-scale theme devices accent surface text font logo logo-light logo-dark locale output device labels',
    flags: 'capture no-capture launch no-launch reinstall' },
  'assets validate': { about: '校验设备海报的页数、尺寸、文案边界与对比度',
    values: 'shots dark-shots title subtitle cta annotations font-scale theme devices accent surface text font logo logo-light logo-dark locale' },
  'docs catalog': { about: '列出内置或 DevEco 文档目录', values: 'source offset limit' },
  'docs search': { about: '检索文档', values: 'source', min: 1, max: 1, arg: '查询' },
  'docs read': { about: '读取文档正文，id 来自 catalog/search', values: 'source hash start end', min: 1, max: 1, arg: '文档ID' },
  'docs generate': { about: '提取单个文件的组件与方法契约；不生成多页站点', values: 'file' },
  'report summary': { about: '汇总已有 QualityRun 或诊断报告；--rule-id 只查看已有扫描中的该规则', values: 'input rule-id' },
  'report trend': { about: '读取本地质量趋势', values: 'limit' },
  'report list': { about: '列出已归档的本机报告', values: 'limit' },
  'report show': { about: '读取已归档的本机报告', min: 1, max: 1, arg: '运行ID' },
  'report compare': { about: '比较归档报告与上一份同任务、同范围、同规则身份的报告；不可比退出2', min: 1, max: 1, arg: '运行ID' },
  'report archive': { about: '归档一份终态质量报告（检查/设计审阅/上架/发布前体检）；不写入检查缓存', values: 'input' },
  'rules catalog': { about: '列出内置故障规则', values: 'offset limit' },
  'rules read': { about: '读取单条内置故障规则', values: 'hash', min: 1, max: 1, arg: '规则ID' },
  analyze: { about: '分析崩溃日志、问题包、诊断文本或构建输出（--kind）；纯文本崩溃日志可显式选择 --model',
    values: 'input kind freeze-sample freeze-proof native-log source-map symbol-identity name-cache device-retest static-rescan hstack hstack-mapping model', flags: 'no-model' },
  probe: { about: '校验当前模型端点、凭据与能力声明', values: 'model' },
  'model settings': { about: '管理本机共用的模型配置；录入或清除 Key 需 --apply 和真实终端', min: 1, max: 1,
    arg: 'status|save|import|set|clear', values: 'model input revision', flags: 'apply' },
  'model list': { about: '读取所选提供方的模型目录', values: 'model' },
  'context compact': { about: '压缩指定会话，保留原始记录', min: 1, max: 1, arg: '会话 UUID', values: 'model' },
  agent: { about: '运行一次 Agent 任务；--events 输出 Bridge2.1 NDJSON', flags: 'events',
    values: 'prompt model thread image reasoning conversation' },
  build: { about: '预览并审批构建', values: 'product mode', flags: 'apply' },
  'test run': { about: '执行 Local/Instrument Test 并生成 quallens.tests/1 报告；--apply 需真实 TTY 批准',
    values: 'module type coverage scope', flags: 'apply asan' },
  'test service': { about: 'DevEco Testing 检测服务：list 列出服务，run 执行检测并返回报告目录；退出码 0 不代表通过，run 需 --apply 与真实 TTY',
    min: 1, max: 1, arg: '动作', values: 'service bundle device duration type', flags: 'apply' },
  sync: { about: '预览并审批依赖同步', values: 'product mode', flags: 'apply' },
  'device list': { about: '列出已连接设备' },
  'device capture': { about: '在已连接设备或模拟器上启动应用并抓取首屏/指定入口截图；--theme 可一次产出浅色与深色两套，--reset-state 在抓图前重置应用，--display 指定显示器；需要 --apply 与真实 TTY',
    values: 'device labels theme reset-state display', flags: 'apply launch no-launch reinstall stabilize no-stabilize' },
  'device displays': { about: '列出设备显示器与分辨率；display ID 供 device capture --display 使用', values: 'device' },
  'serve mcp': { about: '以 stdio 启动只读 MCP 服务，供 Claude Code、Cursor、Codex 等 Agent 调用 QualLens 只读工具；设备写入仍需 CLI 批准' },
  'device network': { about: '弱网模拟：start --id <场景ID> / stop / list；修改设备全局状态，--apply 需真实 TTY',
    min: 1, max: 1, arg: '动作', values: 'id device', flags: 'apply' },
  'device location': { about: '定位模拟：set --lat --lng / clear；修改设备全局状态，--apply 需真实 TTY',
    min: 1, max: 1, arg: '动作', values: 'lat lng device', flags: 'apply' },
  'emulator create': { about: '用本地已下载镜像创建模拟器实例；不下载镜像，--apply 需真实 TTY',
    min: 1, max: 1, arg: '名称', values: 'image-root screen-profile storage memory', flags: 'apply force' },
  'emulator list': { about: '列出已有模拟器' },
  'emulator start': { about: '启动指定模拟器', values: 'name', flags: 'apply' },
  'emulator stop': { about: '停止指定模拟器', values: 'name', flags: 'apply' },
  logs: { about: '采集指定设备与 bundle 的日志', values: 'device bundle tail level from to follow', flags: 'apply' },
  'crash collect': { about: '采集设备 faultlog 与最近时间窗内的本应用 hilog；需要 --device 与 --bundle',
    values: 'device bundle max-faultlogs from to', flags: 'apply' },
  'crash analyze': { about: '用官方 devecocli log 分析工程内 faultlog 或采样栈文件，输出可定位的崩溃栈', values: 'path mode limit' },
  'crash compare': { about: '默认只跑规则；--model 在终端批准后复核，无终端用 --plan 预览和 --confirm-plan <哈希> 确认；show <报告ID> 读取摘要',
    arg: 'show 报告ID', min: 0, max: 2, values: 'input manifest model output report-format confirm-plan',
    flags: 'save compact plan dsh-approval dsh-review' },
  'scaffold preview': { about: '预览新工程脚手架参数，不创建工程', values: 'name target api bundle device-type' },
  'config show': { about: '显示当前工程 Agent 配置（脱敏）' },
  'config update': { about: '预览并审批配置更新', values: 'input revision', flags: 'apply' },
  'memory show': { about: '显示全局/项目记忆、规则与预算状态', values: 'scope' },
  'memory path': { about: '显示全局或项目记忆文件路径', values: 'scope' },
  'memory migrate': { about: '预览并迁移旧配置到全局/项目记忆文件', flags: 'apply' },
  'memory sync': { about: '预览并同步个人风格到其他 Agent 工具全局文件', values: 'target', flags: 'apply' },
  'memory extract': { about: '显示静默提取状态（提取在任务完成后自动执行）' },
  'memory learnings': { about: '显示本机历史报告积累的工程经验' },
  'memory review': { about: '预览并审批记忆或规则复核', min: 1, max: 1, arg: 'memory|rules', values: 'revision sources', flags: 'apply' },
  'skills list': { about: '列出运行时技能与启用状态' },
  'skills mode': { about: '设置技能路由模式 auto/manual/off', min: 1, max: 1, arg: '模式' },
  'skills enable': { about: '启用运行时技能', min: 1, max: 1, arg: '技能ID' },
  'skills disable': { about: '停用运行时技能', min: 1, max: 1, arg: '技能ID' },
  'evolution list': { about: '列出改进候选' },
  'evolution enable': { about: '开启改进候选', flags: 'apply' },
  'evolution disable': { about: '关闭改进候选', flags: 'apply' },
  'evolution extract': { about: '从已完成 Agent 任务提取候选', values: 'thread turn name trigger input', flags: 'apply' },
  'evolution replay': { about: '回放候选来源观察', min: 1, max: 1, arg: '候选ID', flags: 'apply' },
  'evolution activate': { about: '采纳候选', min: 1, max: 1, arg: '候选ID', flags: 'apply' },
  'evolution reject': { about: '拒绝候选', min: 1, max: 1, arg: '候选ID', flags: 'apply' },
  'evolution withdraw': { about: '撤回候选并保留版本', min: 1, max: 1, arg: '候选ID', flags: 'apply' },
  'runtime check': { about: '检查受管运行时状态', values: 'home' },
  'environment check': { about: '检查诊断工具链环境' },
  'heavy status': { about: '查看重型分析工具状态' },
  'deep sourcemap': { about: '使用 SourceMap 反解堆栈', values: 'input map identity name-cache' },
  'deep freeze': { about: '分析 Freeze 日志', values: 'input' },
  'deep fd': { about: '分析 FD 泄漏日志', values: 'input baseline identity' },
  'deep heap': { about: '分析 Heap 快照并输出最短强引用链', values: 'input baseline identity node-ids' },
  'deep trace': { about: '分析 hitrace 文本帧', values: 'input baseline identity pid frame-budget' },
  'deep native-mem': { about: '分析 smaps/sample 的 PSS、DMA、GPU、SO 与映射分布；--baseline 追加同名映射差值', values: 'input baseline' },
  'deep memory-compare': { about: '对比两份 smaps 的内存分布与增长映射；必须提供 --baseline', values: 'input baseline' },
  'govern impact': { about: '分析变更影响面', values: 'changed product' },
  'govern tests': { about: '关联变更与测试报告', values: 'changed report product' },
  'govern privacy': { about: '检查隐私与权限数据流', values: 'report product' },
  'govern size': { about: '分析包体积', values: 'archive report baseline baseline-archive product' },
  'govern dependencies': { about: '检查依赖质量', values: 'product' },
  'govern accessibility': { about: '检查无障碍与本地化；按设备或页面筛选待验体验矩阵', values: 'locales product matrix-device matrix-source' },
  'govern lifecycle': { about: '检查资源生命周期', values: 'report product' },
  'govern power': { about: '关联功耗时钟与 Trace', values: 'report baseline product' },
  'govern release-config': { about: '检查 release 构建的混淆开关与 keep 规则', values: 'product' },
  'govern multidevice': { about: '检查断点、避让区、方向与设备声明', values: 'product' },
  'govern pc': { about: 'PC/2in1 质量画像：设备声明、窗口模式、断点与键鼠线索；静态结果不证明真机行为', values: 'product' },
  'govern app-config': { about: '检查 app.json5 / module.json5 结构与资源引用', values: 'product' },
  'govern migration': { about: '生成 V1→V2 状态管理迁移清单', values: 'product' },
  'govern architecture': { about: '检查分层、跨层导入与导入环', values: 'product' },
  'govern web-security': { about: '检查 ArkWeb 明文、混合内容、JSBridge 与调试开关', values: 'product' },
  'govern napi': { about: '检查 NAPI so 加载期构造函数、模块注册、全局初始化与引用配对', values: 'product' },
  'heavy heap': { about: '深度解析 Heap 快照', values: 'input analysis-mode' },
  'heavy compare': { about: '对比两份 Heap 快照', values: 'input baseline analysis-mode' },
  'heavy native': { about: '解析 Native 崩溃日志', values: 'input' },
  'heavy hilog': { about: '汇总 HiLog', values: 'input' },
  'heavy rawheap': { about: '转换 rawheap', values: 'input' },
  'heavy native-stacks': { about: '结合数据库与映射解析 Native 栈', values: 'input database map node-ids' },
  'heavy symbolize': { about: '符号化地址', values: 'input offset' },
  'heavy match-so': { about: '匹配 SO 与 BuildID', values: 'input build-id' },
  'environment install': { about: '预览并审批安装推荐稳定版（可用 --version 指定准确版本）', values: 'offline version', flags: 'apply' },
  'environment download': { about: '下载推荐稳定版的官方归档与固定依赖清单', min: 1, max: 1, arg: '归档目录', flags: 'apply' },
  'runtime install': { about: '安装本地已解包发行目录', values: 'home release manifest-hash', flags: 'apply', min: 1, max: 1, arg: '已解包目录' },
  'runtime use': { about: '切换活动运行时版本', values: 'home', flags: 'apply', min: 1, max: 1, arg: '版本hash' },
  'runtime remove': { about: '解除活动运行时版本', values: 'home', flags: 'apply' },
  'runtime recover': { about: '恢复未完成运行时事务', values: 'home', flags: 'apply' },
  'threads list': { about: '列出会话与临时线程记录' },
  'threads prune': { about: '删除过期临时线程并保留会话；--apply 需真实 TTY 批准', values: 'older-than', flags: 'apply' }
};
/** 帮助分组：按工作流排序；新命令未命中规则时自动落入「其他」，不会被漏掉。 */
const groupRules: [string, (name: string) => boolean][] = [
  ['入门与环境', name => ['help', 'explain', 'version', 'doctor', 'project', 'status', 'environment check', 'config show', 'config update'].includes(name)],
  ['检查与修复', name => ['check', 'check scanner', 'check compat', 'scan', 'diagnose', 'ci', 'baseline write'].includes(name) || name.startsWith('fix ')],
  ['故障与深度分析', name => ['analyze', 'probe'].includes(name) || name.startsWith('crash ') || name.startsWith('deep ') || name.startsWith('heavy ')],
  ['质量治理', name => name.startsWith('govern ')],
  ['报告与历史', name => name.startsWith('report ')],
  ['设计与上架', name => name.startsWith('design ') || name.startsWith('assets ') || name.startsWith('appgallery ') || name.startsWith('skill ')],
  ['文档与规则', name => name.startsWith('docs ') || name.startsWith('rules ')],
  ['工程与设备', name => ['init', 'build', 'sync', 'test run', 'test service', 'scaffold preview', 'device list', 'device displays', 'device capture',
    'verify run', 'emulator list', 'emulator start', 'emulator stop', 'emulator create',
    'device network', 'device location', 'logs', 'threads list', 'threads prune'].includes(name)],
  ['Agent 与记忆', name => name === 'agent' || name === 'serve mcp' || name === 'context compact' ||
    name.startsWith('model ') || name.startsWith('memory ') ||
    name.startsWith('skills ') || name.startsWith('evolution ')],
  ['运行时', name => name.startsWith('runtime ') || name.startsWith('environment ')]
];
export const commandGroups: { title: string; commands: string[] }[] = (() => {
  const names = Object.keys(definitions), groups = groupRules.map(([title]) => ({ title, commands: [] as string[] }));
  const other = { title: '其他', commands: [] as string[] };
  for (const name of names) {
    const index = groupRules.findIndex(([, match]) => match(name));
    (index >= 0 ? groups[index] : other).commands.push(name);
  }
  return [...groups, other].filter(group => group.commands.length);
})();
export const commonCommands = ['doctor', 'scan', 'diagnose', 'fix preview', 'test run', 'docs search'];
export const commands = Object.keys(definitions);
const reportValues = (name: string, current = '') => name.startsWith('govern ') ? `${current} offset limit page-key`.trim() :
  (name.startsWith('deep ') || (name.startsWith('heavy ') && name !== 'heavy status')) ? `${current} output report-format`.trim() : current;
export const commandOptions = Object.fromEntries(Object.entries(definitions).map(([name, definition]) =>
  [name, { flags: (definition.flags ?? '').split(' ').filter(Boolean),
    values: reportValues(name, definition.values).split(' ').filter(Boolean), positional: { min: definition.min ?? 0, max: definition.max ?? 0 } }]));
const knownFlags = new Set(['help', 'version', ...Object.values(commandOptions).flatMap(option => option.flags)]);
export const commandAbout = Object.fromEntries(Object.entries(definitions).map(([name, definition]) => [name, definition.about]));
/** 逐命令 usage；位置参数名称缺失时只用数量表达，不猜测语义。 */
export function commandUsage(name: string): string {
  const definition = definitions[name];
  if (!definition) return `quallens ${name}`;
  const parts = [`quallens ${name}`];
  for (const value of commandOptions[name].values) parts.push(`[--${value} <值>]`);
  for (const flag of (definition.flags ?? '').split(' ').filter(Boolean)) parts.push(`[--${flag}]`);
  const min = definition.min ?? 0, max = definition.max ?? 0;
  if (max > 0) {
    const label = definition.arg ?? '参数';
    parts.push(min === max ? `<${label}>`.repeat(min) : `<${label}>×${min}–${max}`);
  }
  return parts.join(' ');
}
export interface Command { name: string; options: Record<string, string | boolean>; args: string[] }
const argument = (message: string): never => { throw Error(`CLI_ARGUMENT: ${message}`); };
/** 只对长度接近的命令做有界编辑距离，避免把无关长命令当成候选。 */
function nearest(word: string): string | undefined {
  const distance = (a: string, b: string): number => {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      const current = [i];
      for (let j = 1; j <= b.length; j++)
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
    return previous[b.length];
  };
  let best: { name: string; score: number } | undefined;
  for (const name of Object.keys(definitions)) {
    if (name.includes(' ') || Math.abs(name.length - word.length) > 3) continue;
    const score = distance(word, name);
    if (score <= 2 && (!best || score < best.score)) best = { name, score };
  }
  return best?.name;
}
export function parseArguments(argv: string[]): Command {
  if (argv[0] === 'model' && argv[1] === 'vault' || argv.some(word => /^--unlock-models(?:=|$)/.test(word)))
    throw Error('MODEL_SETTINGS_UPGRADE: 请改用 model settings，并重新录入一次 API Key');
  if (argv.length > 64 || argv.some(s => typeof s !== 'string' || s.includes('\0') || s.length > 32000))
    argument('参数超过限制');
  const options: Command['options'] = {}, words: string[] = [];
  let positional = false;
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (!positional && word === '--') { positional = true; continue; }
    if (positional || !word.startsWith('--')) { words.push(word); continue; }
    const match = /^--([a-z][a-z-]*)(?:=(.*))?$/.exec(word);
    if (!match) argument('无效选项');
    const [, name, inline] = match!;
    if (Object.hasOwn(options, name)) argument(`重复选项 --${name}`);
    const command = words.slice(0, 2).join(' ');
    const expectsValue = reportValues(command, definitions[command]?.values).split(' ').includes(name);
    if (knownFlags.has(name) && !expectsValue) {
      if (inline !== undefined) argument(`--${name} 不接受值`);
      options[name] = true;
    } else {
      const value = inline ?? argv[++i];
      if (!value || value.startsWith('--')) argument(`--${name} 缺少值`);
      options[name] = value;
    }
  }
  let name = definitions[words.slice(0, 2).join(' ')] ? words.splice(0, 2).join(' ') :
    definitions[words[0]] ? words.shift()! : '';
  if (!name) {
    if (words.length) {
      const guess = nearest(words[0]);
      argument(`未知命令：${words[0]}；${guess ? `是否想输入 ${guess}？` : ''}使用 --help 查看入口`);
    }
    name = options.help ? 'help' : options.version ? 'version' : '';
  }
  if (!name) argument('未知命令；使用 --help 查看入口');
  const definition = definitions[name] ?? {};
  const valueOptions = reportValues(name, definition.values).split(' ');
  const allowed = new Set(['format', 'project', 'help', 'version',
    ...(definition.flags ?? '').split(' '), ...valueOptions]);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) argument(`不支持 --${key}`);
    if (valueOptions.includes(key) && options[key] === true) argument(`--${key} 缺少值`);
  }
  if (options.format !== undefined && !['json', 'text'].includes(String(options.format))) argument('--format 仅支持 json/text');
  if (!options.help && (words.length < (definition.min ?? 0) || words.length > (definition.max ?? 0))) argument('位置参数数量不符');
  if (options.mode !== undefined && ['build', 'sync'].includes(name) && !['debug', 'release'].includes(String(options.mode)))
    argument('--mode 仅支持 debug/release');
  if (options.mode !== undefined && name === 'crash analyze' && !['crash', 'stack'].includes(String(options.mode)))
    argument('--mode 仅支持 crash/stack');
  if (options.source !== undefined && !['builtin', 'deveco'].includes(String(options.source))) argument('--source 仅支持 builtin/deveco');
  if (options.kind !== undefined && !['crash', 'diagnostics', 'build'].includes(String(options.kind))) argument('--kind 仅支持 crash/diagnostics/build');
  if (options.gate !== undefined && name === 'ci' && !['high', 'high+medium'].includes(String(options.gate)))
    argument('--gate 仅支持 high/high+medium');
  const exportable = reportValues(name, definition.values).split(' ').includes('report-format');
  const report = options['report-format'];
  if (exportable && options.output === '-' && options.format !== undefined)
    argument('--output - 不能与 --format 同用；用 --report-format 选择报告格式');
  if (exportable && name === 'ci' && options.output === '-' && report === undefined)
    argument('ci --output - 需要 --report-format json|sarif|junit|markdown|html');
  if (report !== undefined && (options.output === undefined || (name === 'ci' && options.output !== '-') ||
    !(name === 'ci' ? ['json', 'sarif', 'junit', 'markdown', 'md', 'html'] : name === 'scan' ? ['json', 'sarif', 'markdown', 'md', 'html'] : ['json', 'markdown', 'md', 'html']).includes(String(report))))
    argument('--report-format 与命令或 --output 不匹配');
  if (name === 'crash compare' && report !== undefined && !['json', 'markdown', 'md'].includes(String(report)))
    argument('crash compare 仅支持 JSON 或 Markdown 报告');
  return { name: options.version === true ? 'version' : name, options, args: words };
}
export function required(command: Command, key: string): string {
  const value = command.options[key];
  if (typeof value !== 'string' || !value.trim()) argument(`需要 --${key}`);
  return value as string;
}
export function integer(command: Command, key: string, min: number, max: number, fallback?: number): number | undefined {
  const value = command.options[key];
  if (value === undefined) return fallback;
  const result = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(result) || result < min || result > max)
    argument(`--${key} 必须在 ${min}–${max} 范围内`);
  return result;
}
/** Parse a seconds/minutes duration (`600`, `600s`, `10m`) into bounded whole seconds. */
export function duration(command: Command, key: string, min: number, max: number, fallback?: number): number | undefined {
  const value = command.options[key];
  if (value === undefined) return fallback;
  const match = /^(\d+)(s|m)?$/.exec(String(value).trim());
  const amount = match ? Number(match[1]) * (match[2] === 'm' ? 60 : 1) : Number.NaN;
  if (!match || !Number.isSafeInteger(amount) || amount < min || amount > max)
    argument(`--${key} 必须是 ${min}–${max} 范围内的秒数或分钟数（如 600、600s、10m）`);
  return amount;
}
