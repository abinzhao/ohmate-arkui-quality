(() => {
  'use strict';

  // 本文件只提供画板数据；导航、状态、草稿和模拟延迟均由公共 app.js 处理。
  // 样例不是宿主截图或运行证据；路径、数量、设备、报告和审批均未实际生成。
  const L = (zh, en) => [zh, en];
  const D = slug => `dsh-${slug}`;
  const client = 'packages/dsh-plugin/src/client/';
  const contract = 'docs/internals/iteration-0.8.0-m3-design-contract.md';
  const groups = {
    sidebar: L('六页侧栏', 'Six sidebar pages'),
    cards: L('工具卡与会话', 'Tool cards and session'),
    check: L('检查与修复评审', 'Check and repair review'),
    fault: L('故障与补证', 'Fault and evidence'),
    design: L('设计与明确输出', 'Design and explicit output'),
    preview: L('Diff、代码与产物', 'Diff, code and artifacts'),
    approval: L('PTY 与审批边界', 'PTY and approval boundary'),
    proposals: L('M3 新工具提案', 'M3 tool proposals'),
    recovery: L('状态与恢复', 'States and recovery'),
  };
  const note = (title, text) => ({ type: 'note', title, text });
  const rows = (title, items) => ({ type: 'rows', title, items });
  const metrics = items => ({ type: 'metrics', items });
  const code = (title, text) => ({ type: 'code', title, text });
  const steps = items => ({ type: 'steps', items });
  const form = fields => ({ type: 'form', fields });
  const field = (slug, label, value, extra = {}) => ({ id: D(slug), label, value, ...extra });
  const option = (value, label) => ({ value, label });
  const row = (title, meta, text, target) => ({ title, meta, note: text, ...(target ? { target: D(target) } : {}) });
  const go = (label, target, primary = false) => ({ label, kind: 'navigate', target: D(target), primary });
  const run = (label, target, result) => ({ label, kind: 'run', target: D(target), result: D(result), primary: true });
  const cancel = () => ({ label: L('取消模拟，保留草稿', 'Cancel simulation; keep draft'), kind: 'cancel' });
  const save = () => ({ label: L('保存评审草稿', 'Save review draft'), kind: 'save' });
  const home = () => go(L('回到概览', 'Back to overview'), 'overview');
  const boundary = note(L('评审示例与安全边界', 'Illustrative review and safety boundary'), L(
    '全部内容为设计示例，非真实 DSH 宿主取证。派发只模拟，不调用会话模型、HTTP、CLI、设备或构建，不写产品文件。侧栏不是第二聊天；真实操作经当前会话控制器。写入仍须 DSH 审批与 CLI TTY，不以点击、复制或降级代替授权。',
    'All content is illustrative, not evidence captured from DSH. Dispatch is simulated: no session model, HTTP, CLI, device, build or product writes. The sidebar is not a second chat; real work goes through the active session controller. Writes still require DSH approval and CLI TTY; clicks, copies and fallback are not authorization.'
  ));
  const sidebar = () => ({ type: 'tabs', items: [
    { label: L('概览', 'Overview'), target: D('overview') },
    { label: L('UI 设计', 'UI design'), target: D('ui') },
    { label: L('设计审阅', 'Design review'), target: D('design') },
    { label: L('素材', 'Assets'), target: D('assets') },
    { label: L('设备', 'Device'), target: D('device') },
    { label: L('上架预检', 'AppGallery'), target: D('appgallery') },
  ] });
  const board = (slug, title, group, source, summary, blocks, actions) => ({
    id: D(slug), host: 'dsh', title, group: groups[group],
    source: `${source} | 设计示例 / Illustrative design`,
    summary: L(`示例：${summary[0]}`, `Illustrative: ${summary[1]}`),
    blocks: [sidebar(), ...blocks, boundary], actions,
  });
  const proposal = note(L('提案，不代表工具已注册', 'Proposal, not a registered tool'), L(
    '这是 M3 合同要求的新工具设计。当前 client/index.tsx 只登记 13 个既有 quallens_* 工具；此入口尚未注册。参数、返回契约和能力协商待确认，不能用静态成功画板宣称可调用。',
    'This is an M3 tool proposal. client/index.tsx currently registers only 13 existing quallens_* tools; this entry is not registered. Parameters, result contracts and capability negotiation remain unconfirmed. A static success board does not prove callability.'
  ));
  const stateHelp = note(L('状态选择与恢复说明', 'State selection and recovery'), L(
    '顶部可切换 11 种状态。导航进入画板时公共壳会设为就绪，画板标题与正文表达目标分支；失败、拒绝和缺能力不会由导航自动触发。取消会清除模拟计时；重试只重置状态，重新运行须再次点击模拟按钮。',
    'Use the toolbar for 11 states. Navigation resets the shared shell to Ready; titles and content describe each branch. Navigation does not automatically set Failed, Denied or Unavailable. Cancel clears the mock timer. Retry only resets state; click a simulation action again to rerun.'
  ));
  const taskSteps = [
    L('读取当前会话与工程根：只显示同工程结果', 'Read active session and project root; show matching results only'),
    L('确认输入与范围：示例快照，不扫描磁盘', 'Confirm input and scope; illustrative snapshot, no disk scan'),
    L('核对能力与只读边界：未探测宿主', 'Check capabilities and read-only scope; host not probed'),
    L('模拟排队派发：真实入口是会话控制器', 'Simulate queued dispatch; real entry is the session controller'),
    L('展示覆盖与缺口：不以样例数量代替全量', 'Show coverage and gaps; sample counts are not full coverage'),
    L('展示有界卡片：完整结果由产物入口承接', 'Show bounded cards; full results belong in artifacts'),
    L('保留取消与失败分支：不补做设备或写入', 'Keep cancel and failure branches; no device or write fallback'),
    L('回到当前任务：保持原输入与报告关系', 'Return to the task; preserve input and report linkage'),
  ];
  const findings = [
    row(L('照片页：可点击图标缺少读屏名称', 'Photo page: clickable icon lacks an accessible name'), L('高 · dsh-rule-example-01 · entry/src/main/ets/pages/Photo.ets:42', 'High · dsh-rule-example-01 · entry/src/main/ets/pages/Photo.ets:42'), L('仅样例；读取位置后才能评审修复。', 'Illustrative only; inspect the location before reviewing a fix.'), 'finding'),
    row(L('证据列表：循环键与条目身份不一致', 'Evidence list: loop key differs from item identity'), L('高 · dsh-rule-example-02 · EvidenceList.ets:68', 'High · dsh-rule-example-02 · EvidenceList.ets:68'), L('不假定可自动修复。', 'Do not assume an automatic fix exists.'), 'code'),
    row(L('工具按钮：圆角与同组操作不一致', 'Tool button: radius differs within the action group'), L('中 · dsh-rule-example-03 · ToolActions.ets:31', 'Medium · dsh-rule-example-03 · ToolActions.ets:31'), L('设计静态线索，不是像素验收。', 'Static design clue, not pixel acceptance.'), 'design-preview'),
    row(L('报告标题：深色资源缺失', 'Report heading: dark resource missing'), L('中 · dsh-rule-example-04 · color.json', 'Medium · dsh-rule-example-04 · color.json'), L('只标缺口，不伪造主题令牌。', 'Flag the gap; do not invent theme tokens.'), 'coverage'),
    row(L('记录页：长文案挤压操作区', 'History page: long copy compresses actions'), L('中 · dsh-rule-example-05 · History.ets:96', 'Medium · dsh-rule-example-05 · History.ets:96'), L('待真实 320/460 宿主尺寸核验。', 'Pending real 320/460 host-size verification.'), 'layout-review'),
    row(L('设备页：包名过滤证据不完整', 'Device page: bundle-filter evidence incomplete'), L('缺证 · dsh-rule-example-06 · 日志窗口', 'Incomplete · dsh-rule-example-06 · Log window'), L('不能据混合日志归因。', 'Mixed logs cannot establish attribution.'), 'fault-gaps'),
    row(L('素材页：浅深色截图配对缺一项', 'Assets page: one light/dark screenshot pair missing'), L('缺证 · dsh-rule-example-07 · 截图清单', 'Incomplete · dsh-rule-example-07 · Screenshot manifest'), L('缺截图时不生成替代实机图。', 'Do not fabricate device screenshots.'), 'assets-result'),
    row(L('上架页：隐私说明待人工核对', 'AppGallery page: privacy copy needs manual review'), L('人工 · dsh-rule-example-08 · privacy.md', 'Manual · dsh-rule-example-08 · privacy.md'), L('完成预检不等于平台批准。', 'Completed precheck is not store approval.'), 'appgallery-result'),
  ];
  const coverage = [
    row(L('工程归属', 'Project ownership'), L('已匹配 · samples/m3-dsh-example', 'Matched · samples/m3-dsh-example'), L('会话与 project.root 共同隔离。', 'Scoped by both session and project.root.'), 'session-isolation'),
    row(L('静态文件', 'Static files'), L('示例 24/28', 'Illustrative 24/28'), L('四个排除文件仍在分母中说明。', 'Explain the four excluded files rather than hiding them.'), 'report'),
    row(L('测试与配置排除', 'Test and config exclusions'), L('示例 2 + 2', 'Illustrative 2 + 2'), L('excluded.test/configured 与 reasons 分开呈现。', 'Separate excluded.test/configured from reasons.'), 'report'),
    row(L('规则结果', 'Rule results'), L('示例 8 条有界样本', 'Illustrative 8 bounded samples'), L('counts 与列表截断必须同时说明。', 'Show both counts and list truncation.'), 'check-result'),
    row(L('源码定位', 'Source location'), L('示例 6/8 可定位', 'Illustrative 6/8 locatable'), L('无 file/line 的项不虚构跳转。', 'Do not invent locations for missing file/line.'), 'finding'),
    row(L('设计设备', 'Design devices'), L('phone / tablet / pc', 'phone / tablet / pc'), L('仅设计目标，不是已连接设备。', 'Design targets, not connected devices.'), 'device-evidence'),
    row(L('运行证据', 'Runtime evidence'), L('缺少同事件日志窗口', 'Same-event log window missing'), L('保留不完整结论并补证。', 'Keep the conclusion incomplete and add evidence.'), 'fault-evidence'),
    row(L('主题与语言', 'Theme and language'), L('待核验 · 浅/深/高对比 · 中/英', 'Pending · Light/dark/high contrast · ZH/EN'), L('静态画板不计为真实宿主验收。', 'Static boards do not count as real-host acceptance.'), 'layout-review'),
  ];
  const artifacts = [
    row(L('检查报告', 'Check report'), L('report · samples/m3-dsh-example/check/report.html', 'report · samples/m3-dsh-example/check/report.html'), L('设计路径，文件未生成；先结论后覆盖。', 'Design path; file not generated. Outcome before coverage.'), 'report'),
    row(L('结构化结果', 'Structured result'), L('data · samples/m3-dsh-example/check/result.json', 'data · samples/m3-dsh-example/check/result.json'), L('完整列表入口；当前仅显示有界样例。', 'Full-list entry; this view contains bounded samples only.'), 'output-preview'),
    row(L('差异候选', 'Diff candidate'), L('diff · samples/m3-dsh-example/check/candidate.diff', 'diff · samples/m3-dsh-example/check/candidate.diff'), L('非已应用补丁。', 'Not an applied patch.'), 'diff'),
    row(L('源码片段', 'Source fragment'), L('source · entry/src/main/ets/pages/Photo.ets', 'source · entry/src/main/ets/pages/Photo.ets'), L('片段示例，未读取目标工程。', 'Illustrative fragment; target project not read.'), 'code'),
    row(L('UI 设计稿', 'UI design'), L('preview · samples/m3-dsh-example/ui/preview.html', 'preview · samples/m3-dsh-example/ui/preview.html'), L('文本规格预览，不加载网页。', 'Text specification preview; no page loaded.'), 'design-preview'),
    row(L('设计说明', 'Design brief'), L('document · samples/m3-dsh-example/ui/brief.md', 'document · samples/m3-dsh-example/ui/brief.md'), L('需确认输出目标后才进入结果分支。', 'Confirm the output destination before the result branch.'), 'output-preview'),
    row(L('海报清单', 'Poster manifest'), L('manifest · samples/m3-dsh-example/assets/manifest.json', 'manifest · samples/m3-dsh-example/assets/manifest.json'), L('不展示占位图片，不声称已截图。', 'No placeholder images; no claim of capture.'), 'assets-result'),
    row(L('上架预检', 'AppGallery precheck'), L('report · samples/m3-dsh-example/appgallery/report.html', 'report · samples/m3-dsh-example/appgallery/report.html'), L('本地预检设计，不上传平台。', 'Local precheck design; no store upload.'), 'appgallery-result'),
  ];
  const devices = [
    row(L('手机设计目标', 'Phone design target'), L('dsh-device-example-01 · phone', 'dsh-device-example-01 · phone'), L('非连接状态；窄屏布局待验。', 'Not connected; narrow layout pending.'), 'device-evidence'),
    row(L('折叠外屏设计目标', 'Foldable outer-screen target'), L('dsh-device-example-02 · foldable', 'dsh-device-example-02 · foldable'), L('仅目标；折叠连续性待验。', 'Target only; fold continuity pending.'), 'device-evidence'),
    row(L('折叠内屏设计目标', 'Foldable inner-screen target'), L('dsh-device-example-03 · foldable', 'dsh-device-example-03 · foldable'), L('仅目标；中轴避让待验。', 'Target only; crease avoidance pending.'), 'device-evidence'),
    row(L('平板设计目标', 'Tablet design target'), L('dsh-device-example-04 · tablet', 'dsh-device-example-04 · tablet'), L('仅目标；横竖切换待验。', 'Target only; orientation changes pending.'), 'device-evidence'),
    row(L('PC 设计目标', 'PC design target'), L('dsh-device-example-05 · pc', 'dsh-device-example-05 · pc'), L('仅目标；键盘与宽窗待验。', 'Target only; keyboard and wide window pending.'), 'device-evidence'),
    row(L('穿戴设计目标', 'Wearable design target'), L('dsh-device-example-06 · wearable', 'dsh-device-example-06 · wearable'), L('设计审阅页支持的筛选项，不代表设备能力。', 'Review filter, not verified hardware capability.'), 'device-evidence'),
    row(L('TV 设计目标', 'TV design target'), L('dsh-device-example-07 · tv', 'dsh-device-example-07 · tv'), L('设计审阅页支持的筛选项，未运行。', 'Review filter; not run.'), 'device-evidence'),
    row(L('模拟器配置样例', 'Emulator profile example'), L('dsh-device-example-08 · profile', 'dsh-device-example-08 · profile'), L('未启动；start/stop 仍走审批。', 'Not started; start/stop still require approval.'), 'approval'),
  ];
  const pages = [
    row(L('照片复盘', 'Photo review'), L('pages/Photo · 内容页', 'pages/Photo · Content page'), L('当前照片、结论、证据与下一步；非运行页面。', 'Current photo, outcome, evidence and next step; not a running page.'), 'design-preview'),
    row(L('证据列表', 'Evidence list'), L('pages/Evidence · 列表页', 'pages/Evidence · List page'), L('定位与缺口并列；保留长文案样例。', 'Location and gaps together; keep long-copy examples.'), 'coverage'),
    row(L('检查输入', 'Check input'), L('pages/Check · 表单页', 'pages/Check · Form page'), L('范围与必填标签，返回保留草稿。', 'Scope and required labels; preserve drafts on return.'), 'check-input'),
    row(L('故障事件', 'Fault event'), L('pages/Fault · 事件页', 'pages/Fault · Event page'), L('同事件补证，不跨事件拼接结论。', 'Same-event evidence; never splice event conclusions.'), 'fault-input'),
    row(L('任务历史', 'Task history'), L('pages/History · 历史页', 'pages/History · History page'), L('只列同会话同工程结果。', 'Same-session and same-project results only.'), 'task-history'),
    row(L('设备证据', 'Device evidence'), L('pages/Device · 证据页', 'pages/Device · Evidence page'), L('设计目标与真实来源分开。', 'Separate design targets and real provenance.'), 'device-evidence'),
    row(L('素材计划', 'Asset plan'), L('pages/Assets · 产物页', 'pages/Assets · Artifact page'), L('缺图不补造，明确输出路径。', 'Never fabricate missing shots; state output paths.'), 'assets'),
    row(L('上架材料', 'Store materials'), L('pages/AppGallery · 预检页', 'pages/AppGallery · Precheck page'), L('本地预检不等于平台批准。', 'Local precheck is not store approval.'), 'appgallery'),
  ];

  // 与真实 client/index.tsx 的 TOOL_NAMES 一一对应；不把新提案混入既有工具。
  const tools = [
    ['status', L('工程状态', 'Project status'), 'metrics', L('读取工程识别与就绪信息', 'Read project identification and readiness'), L('示例工程已识别，设备能力未核验', 'Example project identified; device capability unverified'), L('识别 1 · 缺口 2', 'Identified 1 · Gaps 2'), L('project.root 与状态报告', 'project.root and status report'), L('尚无真实宿主能力证据', 'No real-host capability evidence'), 'overview'],
    ['scan', L('代码扫描', 'Code scan'), 'findings', L('只读静态发现与覆盖', 'Read-only static findings and coverage'), L('示例发现 8 条，报告仍有排除项', '8 sample findings; report includes exclusions'), L('高 2 · 中 3 · 缺证 2 · 人工 1', 'High 2 · Medium 3 · Incomplete 2 · Manual 1'), L('findings.file/line 与 coverage', 'findings.file/line and coverage'), L('未扫描运行时行为', 'Runtime behavior not scanned'), 'check-result'],
    ['query', L('规则查询', 'Rule query'), 'text', L('查询既有规则依据', 'Query existing rule references'), L('示例规则有位置依据，不保证自动修复', 'Sample rule has source references, not guaranteed autofix'), L('规则 1 · 依据 3', 'Rule 1 · References 3'), L('规则说明与输入上下文', 'Rule description and input context'), L('示例规则名称不代表真实规则库', 'Sample names are not the real rule catalog'), 'fault-rules'],
    ['diagnose', L('故障诊断', 'Diagnosis'), 'timeline', L('分析已有故障输入和缺口', 'Analyze existing fault input and gaps'), L('同事件日志缺失，结论不完整', 'Same-event logs missing; conclusion incomplete'), L('线索 3 · 缺口 5', 'Clues 3 · Gaps 5'), L('timeline.refs 与原事件', 'timeline.refs and original event'), L('需要同事件时间窗与符号信息', 'Needs same-event window and symbols'), 'fault-gaps'],
    ['govern', L('治理评估', 'Governance'), 'metrics', L('阅读静态治理评估', 'Read static governance assessment'), L('示例治理建议待人工审阅', 'Sample governance recommendations need review'), L('建议 8 · 未应用 8', 'Recommendations 8 · Not applied 8'), L('counts 与治理报告', 'counts and governance report'), L('不得视为 fix/init/build/sync 工具', 'Not a fix/init/build/sync tool'), 'report'],
    ['deep', L('深度分析', 'Deep analysis'), 'tree', L('阅读已有跨模块线索', 'Read existing cross-module clues'), L('示例依赖树只包含有界节点', 'Sample dependency tree contains bounded nodes'), L('节点样本 8 · 截断 1', 'Sample nodes 8 · Truncated 1'), L('有界树与完整产物', 'Bounded tree and full artifact'), L('未读取所有消费方，不宣称全量影响', 'Not all consumers read; no full-impact claim'), 'artifacts'],
    ['design_review', L('设计审阅', 'Design review'), 'findings', L('读取页面、颜色、维度与组件证据', 'Read page, color, dimension and component evidence'), L('示例 8 页存在深色与长文案缺口', '8 sample pages include dark-mode and long-copy gaps'), L('页面 8 · 组件 12 · 分组 8', 'Pages 8 · Components 12 · Groups 8'), L('design.pages/colors/groups/dimensions', 'design.pages/colors/groups/dimensions'), L('静态线索不能证明 UX 达标', 'Static clues do not prove UX acceptance'), 'design'],
    ['ui_design', L('UI 设计生成', 'UI design generation'), 'preview', L('在会话内组织设计任务', 'Organize a design task in the session'), L('示例设计版本 2，尚未输出文件', 'Sample design version 2; files not written'), L('页面 8 · 目标端 3 · 缺口 2', 'Pages 8 · Targets 3 · Gaps 2'), L('ui.designId/version/pages/html/doc/markdown', 'ui.designId/version/pages/html/doc/markdown'), L('目标端不是实测设备，设计不是编译结果', 'Targets are not tested devices; design is not compilation'), 'ui-result'],
    ['appgallery', L('上架预检', 'AppGallery precheck'), 'findings', L('本地规则与材料预检', 'Local rule and material precheck'), L('示例预检完成但不等于市场批准', 'Sample precheck complete, not store approval'), L('高 1 · 人工 2 · 缺少 2 · 合规 3', 'High 1 · Manual 2 · Missing 2 · Compliant 3'), L('counts 与上架报告', 'counts and store precheck report'), L('没有平台审核或上传动作', 'No store review or upload action'), 'appgallery-result'],
    ['assets', L('素材生成', 'Asset generation'), 'preview', L('使用已有截图组织素材预览', 'Organize asset previews from existing screenshots'), L('示例 8 变体，缺截图不补造', '8 sample variants; missing shots are not fabricated'), L('变体 8 · 已导出 0', 'Variants 8 · Exported 0'), L('assets.variants/validation/root/exported', 'assets.variants/validation/root/exported'), L('先抓图时仍需审批，不能悄悄启动设备', 'Capture still needs approval; never silently start devices'), 'assets-result'],
    ['device', L('设备与日志', 'Device and logs'), 'timeline', L('列表与已有故障分析只读', 'Read-only inventory and existing fault analysis'), L('示例目标 8 项，未连接或采集', '8 sample targets; none connected or collected'), L('目标 8 · 采集 0', 'Targets 8 · Collected 0'), L('device.action/items/faultlog/hilogLines', 'device.action/items/faultlog/hilogLines'), L('capture/start/stop/logs/crash_collect 需审批', 'capture/start/stop/logs/crash_collect require approval'), 'device'],
    ['heavy', L('重型分析', 'Heavy analysis'), 'metrics', L('呈现有界分析摘要', 'Present a bounded analysis summary'), L('示例摘要只承接已声明分析范围', 'Sample summary covers only the declared scope'), L('摘要项 8 · 实际执行 0', 'Summary items 8 · Real executions 0'), L('卡片摘要与报告产物', 'Card summary and report artifacts'), L('不得据名称推断已构建或启动性能采集', 'Name does not imply a build or performance capture'), 'report'],
    ['check', L('综合检查', 'Combined check'), 'findings', L('确认范围后呈现综合检查结果', 'Show combined check results after scope confirmation'), L('示例综合检查保留覆盖边界', 'Sample combined check retains coverage boundaries'), L('发现样本 8 · 未验目标 3', 'Sample findings 8 · Unverified targets 3'), L('counts/coverage/findings/artifacts', 'counts/coverage/findings/artifacts'), L('检查完成不代表运行或修复验收', 'Check completion is not runtime or repair acceptance'), 'check-input'],
  ];
  const catalog = tools.map(([op, title, intent, scope, conclusion]) => row(
    title, L(`quallens_${op} · ${intent}`, `quallens_${op} · ${intent}`),
    L(`${scope[0]}；${conclusion[0]}。`, `${scope[1]}; ${conclusion[1]}.`), `tool-${op}`
  ));
  const toolBoards = tools.map(([op, title, intent, scope, conclusion, counts, evidence, gap, target]) => board(
    `tool-${op}`, L(`${title[0]}工具卡`, `${title[1]} tool card`), 'cards',
    `${client}index.tsx:20-24; ${client}card.tsx; ${client}store.ts:75-97`, conclusion,
    [metrics([[L('工具', 'Tool'), `quallens_${op}`], [L('卡片意图示例', 'Sample card intent'), intent], [L('实际调用', 'Real calls'), 0]]),
      rows(L('当前动作默认展开 · 有界字段', 'Current action expanded · Bounded fields'), [
        row(L('工程与会话', 'Project and session'), L('dsh-session-example · samples/m3-dsh-example', 'dsh-session-example · samples/m3-dsh-example'), L('只承接当前工程；切换后隐藏旧卡。', 'Current project only; hide old cards after switching.'), 'session-isolation'),
        row(L('执行范围', 'Scope'), scope, L('这是设计范围说明，不是实际执行回执。', 'Design scope description, not an execution receipt.'), 'dispatch-receipt'),
        row(L('一句结论', 'Outcome'), conclusion, L('先读结论，再展开证据。', 'Read the outcome before expanding evidence.'), target),
        row(L('数量摘要', 'Counts'), counts, L('数量为手写样例，不由真实工具输出。', 'Hand-authored counts, not real tool output.'), 'report'),
        row(L('首要证据', 'Primary evidence'), evidence, L('点击进入示例详情，不打开真实文件。', 'Open illustrative detail, not a real file.'), target),
        row(L('覆盖缺口', 'Coverage gaps'), gap, L('证据不足时维持不完整，不补造成功。', 'Keep incomplete results; never fabricate success.'), 'coverage'),
        row(L('完整内容与预览', 'Full content and preview'), L('artifacts · 按需打开', 'artifacts · Open on demand'), L('卡片列表有界，完整报告与样例列表分开。', 'Cards are bounded; full reports and samples are distinct.'), 'artifacts'),
        row(L('历史与下一步', 'History and next step'), L('同 op 与 project.root', 'Same op and project.root'), L('会话内最多 12 个 op，每 op 最多 5 个旧结果。', 'Up to 12 ops per session and 5 older results per op.'), 'task-history'),
      ]), note(L('真实渲染依据', 'Real rendering basis'), L(
        'CardMeta v1/v2 支持 findings/timeline/diff/tree/preview/metrics/empty/text；这里展示的是字段映射示意，不能代替真实卡片模板、流式进度或全量结果。',
        'CardMeta v1/v2 supports findings/timeline/diff/tree/preview/metrics/empty/text. This is a field-mapping illustration, not the real card template, streaming progress or full results.'
      ))],
    [go(L('查看对应侧栏或结果', 'Open related sidebar or result'), target, true), go(L('模拟派发回执', 'Simulated dispatch receipt'), 'dispatch-receipt'), go(L('全部工具', 'All tools'), 'tool-catalog'), home()]
  ));

  const boards = [
    board('overview', L('概览 · 当前工程与任务', 'Overview · Project and task'), 'sidebar', `${client}panel/overview.tsx; ${client}panel/index.tsx`,
      L('当前工程 → 任务结论 → 覆盖缺口 → 首要行动；保持真实六页入口。', 'Project → task outcome → coverage gaps → primary action; preserve all six real tabs.'), [
        metrics([[L('示例工程', 'Sample project'), 'm3-dsh-example'], [L('当前任务', 'Current task'), 'dsh-task-check'], [L('检查发现样本', 'Sample findings'), 8], [L('缺口', 'Gaps'), 2]]),
        note(L('当前结论', 'Current outcome'), L('最近 check 卡片有 8 条发现样本；运行与主题证据未齐。先看覆盖，不以健康分数掩盖缺证。', 'The latest sample check card has 8 findings; runtime and theme evidence is incomplete. Read coverage before relying on a health score.')),
        rows(L('最近结果 · 8 个不同 op', 'Recent results · 8 different ops'), tools.slice(0, 8).map(([op, title, intent, scope, conclusion]) => row(title, L(`quallens_${op} · 当前工程`, `quallens_${op} · Current project`), conclusion, `tool-${op}`))),
        rows(L('覆盖与下一步', 'Coverage and next steps'), coverage),
        note(L('健康、差异与趋势', 'Health, diff and trend'), L('真实概览从最新 diagnose/scan/status/check 读取健康摘要，并呈现 coverage、Diff、trend、next 与 artifacts；数字和趋势在本稿均为示意。', 'The real overview derives health from the latest diagnose/scan/status/check and shows coverage, Diff, trend, next and artifacts. All numbers and trends here are illustrative.')),
      ], [go(L('开始综合检查', 'Start combined check'), 'check-input', true), go(L('回到后台任务', 'Return to background task'), 'task-progress'), go(L('工具卡目录', 'Tool card catalog'), 'tool-catalog'), go(L('历史与重开', 'History and reopen'), 'task-history')]),
    board('ui', L('UI 设计 · 需求与范围', 'UI design · Requirement and scope'), 'sidebar', `${client}panel/ui-design.tsx; ${client}dispatch.ts:UiDesignForm`,
      L('表单映射真实 UI 设计字段；先预览，再明确输出。', 'Form maps real UI design fields; preview before choosing an output destination.'), [
        form([
          field('requirement', L('设计需求', 'Design requirement'), '照片复盘与证据列表 / Photo review and evidence list', { kind: 'textarea', required: true, note: L('必填只用于评审表单；不发送模型。', 'Required for the review form only; no model request.') }),
          field('scope', L('范围', 'Scope'), 'suite', { kind: 'select', options: [option('auto', L('自动判断', 'Automatic')), option('single', L('单页', 'Single page')), option('suite', L('页面组', 'Page suite'))] }),
          field('devices', L('目标设备', 'Target devices'), 'phone,tablet,pc', { note: L('真实多选在公共数据壳中以逗号文本表达；不代表连接状态。', 'Real multi-select is represented as comma-separated text; not connection status.') }),
          field('theme', L('主题', 'Theme'), 'system', { kind: 'select', options: [option('system', L('跟随系统', 'Follow system')), option('light', L('浅色', 'Light')), option('dark', L('深色', 'Dark'))] }),
          field('style', L('设计风格', 'Design style'), 'native', { kind: 'select', options: [option('native', L('原生', 'Native')), option('spatial', L('空间', 'Spatial')), option('professional', L('专业', 'Professional')), option('immersive', L('沉浸', 'Immersive'))] }),
          field('palette', L('色板', 'Palette'), 'harmony'),
        ]), rows(L('页面组 · 8 页示例', 'Page suite · 8 examples'), pages),
        note(L('真实派发', 'Real dispatch'), L('侧栏组合指令，由当前 session.prompt(..., queue) 承接；表单与示例设计不是第二聊天、模型实现或 ArkTS 编译结果。', 'The sidebar composes an instruction for the active session.prompt(..., queue). The form and sample design are not another chat, a model implementation or an ArkTS build.')),
      ], [run(L('模拟设计任务', 'Simulate design task'), 'ui-progress', 'ui-result'), save(), go(L('已有设计预览', 'Existing design preview'), 'design-preview'), go(L('缺能力恢复', 'Capability recovery'), 'unsupported')]),
    board('design', L('设计审阅 · 证据与维度', 'Design review · Evidence and dimensions'), 'sidebar', `${client}panel/design.tsx`,
      L('页面、颜色、分组、维度和组件均承接已有审阅证据。', 'Pages, colors, groups, dimensions and components use existing review evidence.'), [
        metrics([[L('页面样本', 'Sample pages'), 8], [L('组件样本', 'Sample components'), 12], [L('问题分组', 'Issue groups'), 8], [L('硬编码颜色样本', 'Sample hardcoded colors'), 3]]),
        form([field('pages', L('页面筛选', 'Page filter'), 'pages/Photo,pages/Evidence', { note: L('真实入口按换行或逗号拆分。', 'Real entry splits by newline or comma.') }), field('review-devices', L('设备筛选', 'Device filter'), 'phone,foldable,tablet,pc,wearable,tv')]),
        rows(L('页面清单 · 8 页示例', 'Page list · 8 examples'), pages),
        rows(L('问题分组 · 8 条示例', 'Issue groups · 8 examples'), findings),
        rows(L('颜色角色、维度与组件 · 8 条示例', 'Color roles, dimensions and components · 8 examples'), [
          row(L('主操作颜色', 'Primary action color'), L('colors · role=primary · 浅深配对待核验', 'colors · role=primary · Light/dark pair pending'), L('不伪造宿主 token。', 'No fabricated host token.'), 'layout-review'),
          row(L('正文颜色', 'Body text color'), L('colors · role=text · partial', 'colors · role=text · partial'), L('contrast 待实测。', 'Contrast measurement pending.'), 'layout-review'),
          row(L('容器颜色', 'Surface color'), L('colors · role=surface · missingDark', 'colors · role=surface · missingDark'), L('显示缺色，不自行补值。', 'Show the missing color; do not invent values.'), 'coverage'),
          row(L('信息层级', 'Information hierarchy'), L('dimensions · checked（示例）', 'dimensions · checked (sample)'), L('先结论，再证据，最后完整内容。', 'Outcome, evidence, then full content.'), 'design-preview'),
          row(L('多端适配', 'Adaptive layout'), L('dimensions · partial（示例）', 'dimensions · partial (sample)'), L('目标端不是设备取证。', 'Targets are not device evidence.'), 'device-evidence'),
          row(L('按钮组', 'Action group'), L('components · ToolActions', 'components · ToolActions'), L('统一圆角和内容定宽由公共壳承接。', 'Shared shell owns uniform radius and content-width buttons.'), 'layout-review'),
          row(L('证据行', 'Evidence row'), L('components · EvidenceRow', 'components · EvidenceRow'), L('可访问名称与定位入口均待宿主验证。', 'Accessible name and location entry need host verification.'), 'finding'),
          row(L('状态组件', 'Status component'), L('components · ResultStatus', 'components · ResultStatus'), L('文字状态不单靠颜色表达。', 'Use text, not color alone.'), 'component-contract'),
        ]),
      ], [run(L('模拟重新审阅', 'Simulate review again'), 'task-progress', 'design-preview'), go(L('设计说明预览', 'Design brief preview'), 'design-preview'), go(L('完整审阅报告', 'Full review report'), 'report'), save()]),
    board('assets', L('素材 · 输入与截图边界', 'Assets · Input and capture boundary'), 'sidebar', `${client}panel/assets.tsx; ${client}dispatch.ts:AssetsForm`,
      L('已有截图可以预览素材计划；先抓图必须经过审批。', 'Existing shots can preview an asset plan; capture first requires approval.'), [
        form([
          field('title', L('标题', 'Title'), '看懂这一张 / Understand this photo'),
          field('subtitle', L('副标题', 'Subtitle'), '证据与下一步 / Evidence and next steps'),
          field('cta', L('行动文案', 'CTA'), '开始复盘 / Start review'),
          field('asset-theme', L('浅深主题', 'Light/dark theme'), 'both', { kind: 'select', options: [option('light', L('浅色', 'Light')), option('dark', L('深色', 'Dark')), option('both', L('浅深双版', 'Both'))] }),
          field('asset-devices', L('目标设备', 'Target devices'), 'phone,tablet,pc'),
          field('locale', L('语言区域', 'Locale'), 'zh-CN,en-US'),
          field('shots', L('浅色截图路径', 'Light screenshot paths'), 'samples/m3-dsh-example/shots/phone-light.png', { kind: 'textarea' }),
          field('dark-shots', L('深色截图路径', 'Dark screenshot paths'), 'samples/m3-dsh-example/shots/phone-dark.png', { kind: 'textarea' }),
          field('asset-output', L('输出目录', 'Output directory'), 'samples/m3-dsh-example/assets'),
          field('asset-device', L('采集目标', 'Capture target'), 'dsh-device-example-01'),
          field('asset-labels', L('截图标记', 'Screenshot labels'), 'photo,evidence'),
          field('asset-launch', L('允许启动（实际仍需审批）', 'Launch requested (approval still required)'), true, { kind: 'check' }),
          field('asset-reinstall', L('请求重装（实际仍需审批）', 'Reinstall requested (approval still required)'), false, { kind: 'check' }),
        ]), rows(L('素材与产物计划 · 8 项', 'Asset and artifact plan · 8 items'), artifacts),
        note(L('输入不会被执行', 'Input is not executed'), L('这些截图路径未被读取，图片未加载。截图为空时只进入审批设计分支；拒绝或能力缺失不生成素材，也不自动切换采集方法。', 'Paths are not read and images are not loaded. Empty shots lead only to the approval design branch. Denial or missing capabilities produce no assets and no automatic alternative capture.')),
      ], [run(L('模拟已有截图素材计划', 'Simulate plan from existing shots'), 'assets-progress', 'assets-result'), go(L('先抓图审批分支', 'Capture-first approval branch'), 'approval'), save(), go(L('产物预览', 'Artifact preview'), 'artifacts')]),
    board('device', L('设备 · 列表、日志与故障输入', 'Device · Inventory, logs and fault input'), 'sidebar', `${client}panel/device.tsx; ${client}dispatch.ts:DeviceForm`,
      L('list/emulator_list/crash_analyze 只读；其余采集操作保持 PTY 审批。', 'list/emulator_list/crash_analyze are read-only; capture operations keep PTY approval.'), [
        form([
          field('serial', L('设备序列号', 'Device serial'), 'dsh-device-example-01'), field('bundle', L('应用包名', 'Bundle name'), 'com.example.m3review'),
          field('path', L('已有故障文件', 'Existing fault file'), 'samples/m3-dsh-example/fault/dsh-event-photo.log'),
          field('name', L('模拟器名称', 'Emulator name'), 'dsh-emulator-example'),
          field('tail', L('日志尾部行数', 'Tail lines'), '400', { kind: 'number' }),
          field('level', L('日志级别', 'Log level'), 'I', { kind: 'select', options: ['D', 'I', 'W', 'E', 'F'].map(value => option(value, L(value, value))) }),
          field('follow', L('持续窗口（秒）', 'Follow window (seconds)'), '0', { kind: 'number' }),
          field('max-fault-logs', L('最多故障文件', 'Maximum fault files'), '2', { kind: 'number' }),
        ]), rows(L('目标清单 · 不是在线设备', 'Target list · Not online devices'), devices),
        note(L('只读与采集分开', 'Separate read-only analysis and capture'), L('本稿不查询设备。真实 list/emulator_list/crash_analyze 走会话工具；capture、emulator_start、emulator_stop、logs、crash_collect 必须经审批，表单勾选不构成授权。', 'No device queries occur here. Real list/emulator_list/crash_analyze go through session tools; capture, emulator_start, emulator_stop, logs and crash_collect require approval. A form checkbox is not authorization.')),
      ], [run(L('模拟只读清单', 'Simulate read-only inventory'), 'task-progress', 'device-evidence'), go(L('分析已有故障输入', 'Analyze existing fault input'), 'fault-input'), go(L('采集、启动与停止审批边界', 'Capture, start and stop approval boundary'), 'approval'), save()]),
    board('appgallery', L('上架预检 · 材料与规则', 'AppGallery · Materials and rules'), 'sidebar', `${client}panel/appgallery.tsx; ${client}dispatch.ts:AppGalleryForm`,
      L('预检完成不代表平台批准；不上传、不发布、不构建。', 'Completed precheck is not store approval; no upload, release or build.'), [
        form([
          field('metadata', L('应用元数据（可选）', 'App metadata (optional)'), 'AppScope/app.json5'),
          field('privacy-policy', L('隐私说明（可选）', 'Privacy policy (optional)'), 'samples/m3-dsh-example/privacy.md'),
          field('screenshots', L('截图路径（可选）', 'Screenshot paths (optional)'), 'samples/m3-dsh-example/shots/phone-light.png', { kind: 'textarea' }),
          field('artifact', L('已有包路径（可选）', 'Existing package path (optional)'), 'samples/m3-dsh-example/artifacts/example-signed.hap'),
          field('gallery-device', L('采集目标', 'Capture target'), 'dsh-device-example-01'),
          field('gallery-labels', L('截图标记', 'Screenshot labels'), 'photo,evidence'),
          field('gallery-launch', L('启动请求（仍需审批）', 'Launch request (approval still required)'), true, { kind: 'check' }),
          field('gallery-reinstall', L('重装请求（仍需审批）', 'Reinstall request (approval still required)'), false, { kind: 'check' }),
        ]), rows(L('材料预检 · 8 项示例', 'Material precheck · 8 examples'), [
          row(L('应用名称', 'App name'), L('示例合规', 'Sample compliant'), L('字段示例，未读取真实元数据。', 'Example field; real metadata not read.'), 'appgallery-result'),
          row(L('包名与主体', 'Bundle and publisher'), L('示例待人工核对', 'Sample manual review'), L('不确认个人开发者准入。', 'Does not establish individual developer eligibility.'), 'appgallery-result'),
          row(L('隐私说明', 'Privacy policy'), L('示例缺少权限用途说明', 'Sample permission-purpose text missing'), L('待人工补齐，非法律判断。', 'Manual completion needed; not legal advice.'), 'appgallery-result'),
          row(L('浅色截图', 'Light screenshots'), L('示例清单 4 项', 'Sample manifest: 4 items'), L('图片文件未核验。', 'Image files unverified.'), 'assets-result'),
          row(L('深色截图', 'Dark screenshots'), L('示例缺 1 项', 'Sample missing: 1 item'), L('不得生成假实机图补缺。', 'Never fill gaps with fabricated device shots.'), 'assets-result'),
          row(L('已有 HAP', 'Existing HAP'), L('示例路径，未验签', 'Sample path; signature unverified'), L('没有构建或签名操作。', 'No build or signing action.'), 'output-preview'),
          row(L('权限声明', 'Permission declarations'), L('示例高风险 1 项', 'Sample high-risk: 1 item'), L('只提示核对，不修改配置。', 'Review hint only; no config change.'), 'report'),
          row(L('商店结论', 'Store decision'), L('未提交 · 未批准', 'Not submitted · Not approved'), L('本地预检和商店审核严格区分。', 'Keep local precheck separate from store review.'), 'appgallery-result'),
        ]),
      ], [run(L('模拟已有材料预检', 'Simulate existing-material precheck'), 'appgallery-progress', 'appgallery-result'), go(L('无截图：审批分支', 'No screenshots: approval branch'), 'approval'), go(L('规则预检设计', 'Rule preflight design'), 'fault-rules'), save()]),

    board('tool-catalog', L('13 个真实工具入口', '13 real tool entries'), 'cards', `${client}index.tsx:20-24; ${client}card.tsx`,
      L('既有工具全部可点开示例卡；新工具单列为 M3 提案。', 'Every existing tool opens a sample card; new tools are separate M3 proposals.'), [
        metrics([[L('既有注册工具', 'Registered tools'), 13], [L('真实调用', 'Real calls'), 0], [L('新提案已注册', 'Registered proposals'), 0]]), rows(L('工具目录 · 全部 13 项', 'Tool catalog · All 13 entries'), catalog),
        note(L('明确不包装的操作', 'Operations not wrapped'), L('fix/init/build/sync 不在这 13 个 DSH 工具包装面内。修复确认只画流程，不新增工具；需要写入的真实行为必须另经 CLI TTY 与授权。', 'fix/init/build/sync are not wrapped by these 13 DSH tools. Repair confirmation only illustrates a flow, not a new tool; real writes separately require CLI TTY and authorization.')),
      ], [go(L('M3 只读 preflight', 'M3 read-only preflight'), 'preflight'), go(L('进度与取消提案', 'Progress and cancel proposal'), 'progress-control'), home()]),
    ...toolBoards,
    board('task-progress', L('当前任务 · 步骤与后台进度', 'Current task · Steps and background progress'), 'cards', `${client}card.tsx:timelineBlock; ${client}reading.tsx; ${contract}`,
      L('公共 run 的 1100ms 延迟仅模拟进度；返回不取消，取消才清除计时。', 'The shared run delay of 1100ms only simulates progress; navigation keeps it running, Cancel clears it.'), [
        metrics([[L('示例任务', 'Sample task'), 'dsh-task-check'], [L('示例阶段', 'Sample stage'), '4/8'], [L('实际工具执行', 'Real tool executions'), 0]]), steps(taskSteps),
        note(L('保持任务归属', 'Keep task ownership'), L('真实 timeline 是有界步骤摘要，非本稿百分比的来源。公共壳仅跟踪一个 pending；不模拟并发任务管理器。返回概览后可再次进入此板，取消后使用原输入恢复入口。', 'The real timeline is a bounded step summary, not a source for this mock progress. The shared shell tracks one pending task, not concurrent task management. Return from overview to this board; recover the original input after cancellation.')),
      ], [cancel(), go(L('返回概览，保留后台任务', 'Overview; keep task in background'), 'overview'), go(L('原检查输入', 'Original check input'), 'check-input'), go(L('进度控制提案', 'Progress control proposal'), 'progress-control')]),
    board('task-history', L('历史 · 同会话同工程结果', 'History · Same session and project'), 'cards', `${client}store.ts:127-192; ${client}results.ts; ${client}panel/overview.tsx`,
      L('8 个不同操作的结果样本；不突破每 op 5 个旧结果上限。', '8 sample results from different operations; keep the limit of 5 older results per op.'), [
        rows(L('最近任务 · 8 个 op 示例', 'Recent tasks · 8 sample ops'), tools.slice(0, 8).map(([op, title, intent, scope, conclusion], index) => row(title,
          L(`dsh-history-${op} · ${index + 1}/8 · samples/m3-dsh-example`, `dsh-history-${op} · ${index + 1}/8 · samples/m3-dsh-example`), conclusion, 'task-reopened'))),
        note(L('缓存与恢复', 'Cache and recovery'), L('store 按 sessionId 保留最近 op，panel 再按 project.root 过滤；缓存与结果读取可恢复已有结果，不表示本稿写入持久化历史。未同工程匹配的卡不可混入趋势。', 'store retains recent ops by sessionId; panel filters by project.root. Cache and result reads may restore existing results; this mock writes no persistent history. Cards from another project must not enter trends.')),
      ], [go(L('重开原检查报告', 'Reopen original check report'), 'task-reopened', true), go(L('空历史分支', 'Empty-history branch'), 'empty'), go(L('切换工程示意', 'Project switch illustration'), 'session-isolation'), home()]),
    board('task-reopened', L('重开结果 · 不重新执行', 'Reopened result · No rerun'), 'cards', `${client}results.ts; ${client}panel/index.tsx:hydrateResults`,
      L('已有报告与当前草稿分开；重开不自动扫描或采集。', 'Keep existing reports separate from drafts; reopening never automatically scans or captures.'), [
        metrics([[L('原任务', 'Original task'), 'dsh-task-check'], [L('结果版本', 'Result version'), 2], [L('重开时执行', 'Executions on reopen'), 0]]), rows(L('报告引用与产物', 'Report references and artifacts'), artifacts),
        note(L('输入快照', 'Input snapshot'), L('原输入示例为 Photo/Evidence 页面组；当前输入若变化，预览标为过期。重新生成必须主动发起，不复用旧审批。', 'Original sample input is the Photo/Evidence suite. Changed input makes the preview stale. Regeneration is explicit and never reuses old approval.')),
      ], [go(L('继续原输入', 'Continue original input'), 'check-input', true), go(L('原报告', 'Original report'), 'report'), go(L('过期分支', 'Stale branch'), 'stale'), home()]),
    board('dispatch-receipt', L('派发回执 · 会话控制器', 'Dispatch receipt · Session controller'), 'cards', `${client}dispatch.ts:dispatch; ${client}panel/index.tsx:send`,
      L('sent/copied/failed 是真实派发回执边界；这里不调用控制器。', 'sent/copied/failed define real dispatch outcomes; no controller is called here.'), [
        rows(L('派发检查点 · 8 项', 'Dispatch checkpoints · 8 items'), [
          row(L('当前工程', 'Current project'), L('harmony=true（示例）', 'harmony=true (sample)'), L('未核验工程时禁用真实派发。', 'Block real dispatch for an unverified project.'), 'no-project'),
          row(L('会话身份', 'Session identity'), L('dsh-session-example', 'dsh-session-example'), L('不跨会话复用卡片或批准。', 'Never reuse cards or approval across sessions.'), 'session-isolation'),
          row(L('控制器来源', 'Controller source'), L('sessions.using · controllerOperation', 'sessions.using · controllerOperation'), L('真实 dispatch 唯一出口。', 'Only real dispatch entry.'), 'tool-catalog'),
          row(L('排队请求', 'Queued request'), L('session.prompt · queue', 'session.prompt · queue'), L('让宿主模型调用工具，而不是面板执行 CLI。', 'Host model calls tools; panel does not execute CLI.'), 'task-progress'),
          row(L('成功派发', 'Sent receipt'), L('sent（示例）', 'sent (sample)'), L('派发成功不等于工具完成。', 'Sent is not tool completion.'), 'task-progress'),
          row(L('复制回退', 'Copy fallback'), L('copied（示例）', 'copied (sample)'), L('只能人工粘贴到会话，不授予写权限。', 'Manual paste to session; grants no write permission.'), 'dispatch-fallback'),
          row(L('无法复制', 'Copy unavailable'), L('failed + manualText（示例）', 'failed + manualText (sample)'), L('显示可选择文本，不自动重试执行。', 'Show selectable text; no automatic execution retry.'), 'dispatch-fallback'),
          row(L('重复与晚到回执', 'Duplicate and late receipts'), L('key / dispatching guard', 'key / dispatching guard'), L('工程切换后晚到回执不污染当前视图。', 'Late receipts after switching must not contaminate the view.'), 'session-isolation'),
        ]), code(L('手动指令示例 · 不执行', 'Manual instruction example · Not executed'), '只读检查当前工程 Photo/Evidence 页面组，说明覆盖与缺口。\nRead-only check of the current Photo/Evidence suite; explain coverage and gaps.'),
      ], [run(L('模拟只读派发', 'Simulate read-only dispatch'), 'task-progress', 'check-result'), go(L('控制器缺失回退', 'Controller missing fallback'), 'dispatch-fallback'), home()]),
    board('dispatch-fallback', L('派发降级 · 可选择的手动文本', 'Dispatch fallback · Selectable manual text'), 'cards', `${client}dispatch.ts; ${client}receipt.ts`,
      L('控制器不可用时保留指令，不直接执行 CLI 或偷偷切到设备路径。', 'Keep the instruction when the controller is unavailable; never execute CLI or silently use a device path.'), [
        code(L('人工会话指令 · 不含批准命令', 'Manual session instruction · No approval command'), '请在当前工程只读检查已有证据并说明缺口。\nReview existing evidence read-only in the active project; report gaps.\n任何采集、启动、重装或写入，另走宿主审批与 CLI TTY。\nCapture, launch, reinstall and writes separately require host approval and CLI TTY.'),
        note(L('复制能力也可能缺失', 'Clipboard may also be unavailable'), L('公共 copy 只复制画板标题、摘要与来源，不复制此代码块。手动指令从代码块选择；本板未触发系统剪贴板，也不声称已派发。', 'Shared copy copies only board title, summary and source, not this code block. Select the instruction manually. This board has not accessed the clipboard and does not claim dispatch.')),
        stateHelp,
      ], [go(L('恢复检查草稿', 'Recover check draft'), 'check-input', true), go(L('审批边界', 'Approval boundary'), 'approval'), { label: L('仅复制画板摘要', 'Copy board summary only'), kind: 'copy' }, home()]),

    board('check-input', L('检查 · 输入、范围与边界', 'Check · Input, scope and boundary'), 'check', `${client}index.tsx:quallens_check; ${client}dispatch.ts; ${contract}`,
      L('M3 输入评审；只模拟结果，不扩展真实工具参数。', 'M3 input review; only simulated results, no real tool-parameter expansion.'), [
        form([
          field('check-project', L('当前工程（示例）', 'Current project (sample)'), 'samples/m3-dsh-example', { required: true }),
          field('check-scope', L('评审范围', 'Review scope'), 'entry/src/main/ets/pages/Photo.ets,entry/src/main/ets/pages/Evidence.ets', { kind: 'textarea', required: true }),
          field('check-question', L('本次关注点', 'Review focus'), '覆盖、源码位置与修复候选 / Coverage, location and fix candidate'),
        ]), rows(L('预期覆盖与未验证项', 'Expected coverage and unverified items'), coverage),
        note(L('表单不是新 schema', 'Form is not a new schema'), L('本表单用于明确评审范围。实际参数以工具 schema 与会话指令为准；不假定已存在这些字段，也不添加 fix/build 模式。', 'This form clarifies review scope. Actual parameters follow tool schemas and session instructions. These fields are not assumed to exist in the tool, and no fix/build mode is added.')),
      ], [run(L('模拟检查', 'Simulate check'), 'check-progress', 'check-result'), save(), go(L('失败分支', 'Failure branch'), 'failed'), go(L('取消分支', 'Cancel branch'), 'cancelled')]),
    board('check-progress', L('检查 · 进行中与取消', 'Check · In progress and cancel'), 'check', `${client}card.tsx; ${client}reading.tsx; ${contract}`,
      L('当前任务只做模拟延迟；返回保持任务，取消保留原检查输入。', 'Only a mock delay; navigation keeps the task, cancellation preserves check input.'), [steps(taskSteps), stateHelp],
      [cancel(), go(L('原检查输入', 'Original check input'), 'check-input'), go(L('返回概览，不取消', 'Overview without cancelling'), 'overview'), go(L('失败分支', 'Failure branch'), 'failed')]),
    board('check-result', L('检查结果 · 先结论后证据', 'Check result · Outcome then evidence'), 'check', `${client}card.tsx:findings; ${client}store.ts:CardMeta`,
      L('8 条发现是有界样例；覆盖与缺证不可省略。', '8 findings are bounded examples; coverage and gaps remain visible.'), [
        metrics([[L('发现样本', 'Sample findings'), 8], [L('高', 'High'), 2], [L('中', 'Medium'), 3], [L('缺证', 'Incomplete'), 2], [L('人工', 'Manual'), 1]]),
        note(L('首要行动', 'Primary action'), L('先打开覆盖，再定位照片页读屏名称；候选 Diff 不等于修复已应用。总数与样本数必须独立，不能把卡片截断当作全部发现。', 'Open coverage, then locate the photo-page accessible-name issue. A candidate Diff is not an applied fix. Keep total and sample counts distinct; truncated cards are not all findings.')),
        rows(L('发现样本 · 8 条', 'Sample findings · 8 items'), findings),
      ], [go(L('覆盖与证据', 'Coverage and evidence'), 'coverage', true), go(L('定位首要发现', 'Locate primary finding'), 'finding'), go(L('完整报告', 'Full report'), 'report'), go(L('重新检查原输入', 'Recheck original input'), 'check-input')]),
    board('coverage', L('覆盖详情 · 缺证仍计入', 'Coverage · Keep gaps visible'), 'check', `${client}store.ts:coverage/excluded; ${client}card.tsx:excludedExtras; ${client}panel/overview.tsx`,
      L('已覆盖、排除、未验证分开，不以静态样例冒充运行覆盖。', 'Separate covered, excluded and unverified; static examples are not runtime coverage.'), [rows(L('覆盖证据 · 8 项', 'Coverage evidence · 8 items'), coverage)],
      [go(L('定位首要证据', 'Locate primary evidence'), 'finding', true), go(L('补充运行证据', 'Add runtime evidence'), 'fault-evidence'), go(L('返回检查结果', 'Back to check result'), 'check-result')]),
    board('finding', L('发现详情 · 位置与修复能力', 'Finding · Location and fix capability'), 'check', `${client}store.ts:findings; ${client}diff.ts; ${client}card.tsx`,
      L('只定位示例 Photo.ets:42；是否可修必须读 fixCapability 与证据。', 'Locate sample Photo.ets:42 only; fixability requires fixCapability and evidence.'), [
        metrics([[L('样例规则', 'Sample rule'), 'dsh-rule-example-01'], [L('位置', 'Location'), 'Photo.ets:42'], [L('实际写入', 'Real writes'), 0]]),
        note(L('证据判断', 'Evidence assessment'), L('示例可点击 Image 没有读屏名称；diffFragment 仅为候选片段。此问题、规则 ID 与源文件是演示数据，未对产品做发现判定。', 'Sample clickable Image lacks an accessible name; diffFragment is only a candidate. This issue, rule ID and file are illustrative, not findings against the product.')),
        code(L('示例源码位置', 'Illustrative source location'), '// 示例：非产品源码 / Illustrative, not product source\nImage($r("app.media.photo"))\n  .onClick(() => { this.openPhoto(); })'),
        note(L('定位降级', 'Location fallback'), L('真实宿主优先文件预览；失败后可保留路径。此板只展示文本，不打开编辑器或添加不存在的跳转能力。', 'Real host prefers file preview, then retains the path on failure. This board only shows text; no editor is opened and no navigation capability is invented.')),
      ], [go(L('修复候选预览', 'Fix candidate preview'), 'fix-preview', true), go(L('完整代码预览', 'Full code preview'), 'code'), go(L('返回覆盖', 'Back to coverage'), 'coverage')]),
    board('fix-preview', L('修复预览 · 不派发写入', 'Fix preview · No write dispatch'), 'check', `${client}diff.ts; ${client}index.tsx:TOOL_NAMES; ${contract}`,
      L('M3 修复评审分支，不新增 quallens_fix；确认只切换设计画板。', 'M3 repair-review branch; no quallens_fix added. Confirmation only changes design boards.'), [
        code(L('候选 Diff · 未应用', 'Candidate Diff · Not applied'), '--- a/entry/src/main/ets/pages/Photo.ets\n+++ b/entry/src/main/ets/pages/Photo.ets\n@@ illustrative candidate only @@\n Image($r("app.media.photo"))\n+  .accessibilityText($r("app.string.open_photo"))\n   .onClick(() => { this.openPhoto(); })'),
        note(L('确认前边界', 'Before confirmation'), L('示例资源 open_photo 未创建、未核验 API、未编译。DSH 不包装 fix/init/build/sync；实际修复必须另走经授权的 CLI TTY。这里的确认和撤销都是画板导航，不使用公共 apply 弹窗伪装 PTY 批准。', 'The sample open_photo resource is not created; API and compilation are unverified. DSH does not wrap fix/init/build/sync. Real repair separately requires authorized CLI TTY. Confirmation and undo here are board navigation, not shared apply dialogs posing as PTY approval.')),
      ], [go(L('查看模拟确认分支（不写入）', 'Open mock confirmation branch (no write)'), 'fix-confirmed', true), go(L('取消候选，回到原输入', 'Cancel candidate; return to input'), 'check-input'), go(L('过期预览分支', 'Stale preview branch'), 'stale'), go(L('拒绝分支', 'Denied branch'), 'approval-denied')]),
    board('fix-confirmed', L('确认评审 · 仍未修复产品', 'Review confirmed · Product unchanged'), 'check', `${contract}; ${client}index.tsx:TOOL_NAMES`,
      L('仅记录设计分支选择；真实确认、执行和复扫证据尚未发生。', 'Only a design branch selection; real approval, execution and recheck have not occurred.'), [
        note(L('模拟确认', 'Mock confirmation'), L('候选已在评审中确认，但没有源码写入、资源创建或 TTY 操作。下一步只是样例复扫，不可作为已修复证据。', 'Candidate confirmed for review, but no source write, resource creation or TTY action. Next is only a mock recheck, not repair evidence.')), steps(taskSteps),
      ], [run(L('模拟复扫，不执行 CLI', 'Simulate recheck; no CLI'), 'check-progress', 'recheck-result'), go(L('撤销评审选择', 'Undo review selection'), 'fix-undone'), go(L('返回候选', 'Back to candidate'), 'fix-preview')]),
    board('recheck-result', L('复扫示例 · 前后对照与保留缺口', 'Mock recheck · Compare and keep gaps'), 'check', `${client}diff.ts; ${client}panel/overview.tsx; ${contract}`,
      L('样例前后差异 8 项，不声称已修改、复扫或验收通过。', '8 sample before/after comparisons; no claim of modification, recheck or acceptance.'), [
        rows(L('前后对照 · 8 项示例', 'Before/after comparison · 8 examples'), findings.map((item, index) => row(item.title,
          index === 0 ? L('前：缺名称 → 后：候选包含名称（示例）', 'Before: missing name → After: candidate includes name (sample)') : L('前后不变 · 尚未处理', 'Unchanged · Not addressed'),
          index === 0 ? L('没有实际执行证据，不记为修复完成。', 'No execution evidence; not a completed fix.') : item.note, index === 0 ? 'diff' : item.target.slice(4)))),
        note(L('未通过的项保持可见', 'Keep unaccepted items visible'), L('其余 7 项和运行缺口均未闭合。确认过设计并不提升功能验收率；实际复扫结果与原报告需保持关联。', 'The remaining 7 items and runtime gaps are unresolved. Design confirmation does not improve acceptance rates; real recheck results must link to the original report.')),
      ], [go(L('撤销评审选择', 'Undo review selection'), 'fix-undone', true), go(L('继续原检查', 'Continue original check'), 'check-input'), go(L('原发现', 'Original finding'), 'finding')]),
    board('fix-undone', L('撤销评审 · 原报告保留', 'Review undone · Original report retained'), 'check', `${contract}; ${client}diff.ts`,
      L('撤销的是评审选择，不是文件回滚；原报告与草稿仍可查看。', 'Undo affects the review selection, not files; original report and draft remain accessible.'), [
        note(L('无产品回滚', 'No product rollback'), L('本稿从未写入源码，所以不执行回滚。原候选、发现和输入仍登记；真实撤销须先核对文件变化和授权，不凭此画板执行。', 'No source was written, so no rollback occurs. Candidate, finding and input remain registered. Real undo requires checking file changes and authorization, not executing from this board.')),
      ], [go(L('回到原输入', 'Back to original input'), 'check-input', true), go(L('原检查结果', 'Original check result'), 'check-result'), go(L('重新评审候选', 'Review candidate again'), 'fix-preview')]),

    board('fault-input', L('故障 · 原事件输入', 'Fault · Original event input'), 'fault', `${client}panel/device.tsx; ${client}dispatch.ts; ${contract}`,
      L('dsh-event-photo 是手写故障事件；不读取日志、不运行诊断。', 'dsh-event-photo is a hand-authored event; no logs read and no diagnosis run.'), [
        form([
          field('event', L('事件 ID', 'Event ID'), 'dsh-event-photo', { required: true }),
          field('fault-path', L('已有故障路径', 'Existing fault path'), 'samples/m3-dsh-example/fault/dsh-event-photo.log', { required: true }),
          field('fault-time', L('事件时间窗', 'Event window'), '2026-12-17T10:00:00+08:00 / +30s'),
          field('fault-context', L('复现上下文', 'Reproduction context'), '打开照片后出现异常 / Error after opening a photo', { kind: 'textarea', required: true }),
        ]), note(L('既有能力与 M3 输入', 'Existing capability and M3 input'), L('真实 crash_analyze 分析已有 path；事件 ID 与时间窗是 M3 评审关联字段，不冒充已注册参数。需要采集时另进入审批，不能为补证直接抓日志。', 'Real crash_analyze analyzes an existing path. Event ID and window are M3 review linkage fields, not claimed registered parameters. Capture requires a separate approval branch; never silently collect logs.')),
      ], [run(L('模拟故障阅读', 'Simulate fault reading'), 'fault-progress', 'fault-gaps'), save(), go(L('故障规则预检', 'Fault rule preflight'), 'fault-rules'), go(L('采集审批边界', 'Capture approval boundary'), 'approval')]),
    board('fault-progress', L('故障 · 进行中与原事件', 'Fault · In progress and original event'), 'fault', `${client}reading.tsx; ${client}store.ts:TimelineStepView; ${contract}`,
      L('读取路径只作示意；进度与取消必须回到同一原事件。', 'Path reading is illustrative; progress and cancellation link back to the same event.'), [
        metrics([[L('原事件', 'Original event'), 'dsh-event-photo'], [L('真实日志读取', 'Real log reads'), 0]]), steps(taskSteps), stateHelp,
      ], [cancel(), go(L('回到原故障输入', 'Back to original fault input'), 'fault-input'), go(L('缺证分支', 'Evidence-gap branch'), 'fault-gaps'), go(L('失败分支', 'Failure branch'), 'failed')]),
    board('fault-gaps', L('故障 · 缺证与补齐入口', 'Fault · Gaps and evidence entry'), 'fault', `${client}store.ts:gaps/timeline/device; ${client}reading.tsx; ${contract}`,
      L('三条示例线索、五项缺口；不输出确定根因。', 'Three sample clues and five gaps; no definitive root cause.'), [
        rows(L('原事件证据 · 8 项', 'Original-event evidence · 8 items'), [
          row(L('原事件关联', 'Original event link'), L('已记录 · dsh-event-photo', 'Recorded · dsh-event-photo'), L('补证后返回同一事件，不另起无关联报告。', 'Return to the same event after adding evidence.'), 'fault-input'),
          row(L('错误消息线索', 'Error message clue'), L('示例 · Error after photo open', 'Sample · Error after photo open'), L('无完整栈时不能据消息断定根因。', 'A message without a full stack cannot prove cause.'), 'fault-result'),
          row(L('输入路径线索', 'Input-path clue'), L('示例 · fault/dsh-event-photo.log', 'Sample · fault/dsh-event-photo.log'), L('路径存在性尚未核验。', 'Path existence unverified.'), 'fault-evidence'),
          row(L('同事件日志窗口', 'Same-event log window'), L('缺少', 'Missing'), L('不能用不同时间日志补齐。', 'Logs from another time do not fill this gap.'), 'fault-evidence'),
          row(L('完整调用栈', 'Full call stack'), L('缺少', 'Missing'), L('缺栈时保留候选，不给唯一根因。', 'Keep hypotheses; no unique cause without a stack.'), 'fault-evidence'),
          row(L('符号与版本', 'Symbols and version'), L('缺少', 'Missing'), L('代码版本必须与故障版本一致。', 'Code version must match the fault version.'), 'fault-evidence'),
          row(L('目标应用过滤', 'Target-app filter'), L('缺少', 'Missing'), L('hilogLines/hilogBundleLines 与混合标记需保留。', 'Keep hilogLines/hilogBundleLines and mixed-log markers.'), 'device-evidence'),
          row(L('设备与来源', 'Device and provenance'), L('缺少', 'Missing'), L('真实设备证据不可由设计目标替代。', 'Design targets cannot replace device evidence.'), 'device-evidence'),
        ]),
      ], [go(L('补充同事件证据', 'Add same-event evidence'), 'fault-evidence', true), go(L('回到原事件', 'Back to original event'), 'fault-input'), go(L('拒绝采集后继续只读', 'Continue read-only after capture denial'), 'approval-denied')]),
    board('fault-evidence', L('补证 · 保持原事件身份', 'Add evidence · Preserve event identity'), 'fault', `${contract}; ${client}panel/device.tsx`,
      L('只选择已有证据；需要新采集时停在审批边界。', 'Select existing evidence only; new capture stops at the approval boundary.'), [
        form([
          field('evidence-event', L('原事件 ID', 'Original event ID'), 'dsh-event-photo', { required: true }),
          field('evidence-log', L('同事件已有日志路径', 'Existing same-event log path'), 'samples/m3-dsh-example/fault/dsh-event-photo-window.log', { required: true }),
          field('evidence-symbols', L('匹配版本符号路径', 'Matching-version symbol path'), 'samples/m3-dsh-example/fault/symbols'),
          field('evidence-window', L('原时间窗口', 'Original time window'), '2026-12-17T10:00:00+08:00 / +30s'),
          field('evidence-description', L('补证说明', 'Evidence note'), '同一事件，已有文件 / Same event, existing files', { kind: 'textarea' }),
        ]), note(L('不伪装证据完整', 'Do not fabricate completeness'), L('表单必填仅校验非空，不能证明文件、事件或版本匹配。示例补证结果仍有设备来源缺口；真正事件关联校验是待实现的 M3 合同。', 'Required fields only validate non-empty input, not file, event or version matching. The sample supplemented result still lacks device provenance. Real event-link validation remains an M3 contract to implement.')),
      ], [run(L('模拟补证复查原事件', 'Simulate re-review of original event'), 'fault-progress', 'fault-result'), go(L('无已有证据：查看审批', 'No existing evidence: view approval'), 'approval'), save(), go(L('回到原事件', 'Back to original event'), 'fault-input')]),
    board('fault-result', L('原事件复查 · 候选与剩余缺口', 'Original-event review · Hypotheses and remaining gaps'), 'fault', `${client}reading.tsx; ${client}store.ts:timeline; ${contract}`,
      L('补证示例回到 dsh-event-photo；仍不宣布唯一根因。', 'Sample evidence returns to dsh-event-photo; no unique root cause declared.'), [
        metrics([[L('原事件', 'Original event'), 'dsh-event-photo'], [L('已补证样本', 'Added sample evidence'), 4], [L('剩余缺口', 'Remaining gaps'), 1]]),
        rows(L('复查记录 · 8 项', 'Review record · 8 items'), [
          row(L('事件身份', 'Event identity'), L('dsh-event-photo', 'dsh-event-photo'), L('设计中保持一致；实际关联未校验。', 'Consistent in design; real linkage unverified.'), 'fault-input'),
          row(L('时间窗', 'Time window'), L('示例匹配原窗口', 'Sample matches original window'), L('没有读取文件时间戳。', 'No file timestamps read.'), 'fault-evidence'),
          row(L('栈片段', 'Stack fragment'), L('示例补齐', 'Sample supplemented'), L('仅文本规格，不反解真实堆栈。', 'Text specification only; no real stack decoding.'), 'code'),
          row(L('版本符号', 'Version symbols'), L('示例声明一致', 'Sample declares a match'), L('尚无版本核验。', 'Version matching not verified.'), 'fault-evidence'),
          row(L('应用过滤', 'App filtering'), L('示例保留混合日志标记', 'Sample keeps mixed-log marker'), L('不把系统日志归因于应用。', 'Do not attribute system logs to the app.'), 'device-evidence'),
          row(L('候选一', 'Hypothesis one'), L('页面初始化异常（示例）', 'Page initialization failure (sample)'), L('缺设备来源，不能确认。', 'Cannot confirm without device provenance.'), 'report'),
          row(L('候选二', 'Hypothesis two'), L('输入资源异常（示例）', 'Input resource failure (sample)'), L('缺实际资源与调用证据。', 'Missing real resource and call evidence.'), 'report'),
          row(L('剩余缺口', 'Remaining gap'), L('设备来源未核验', 'Device provenance unverified'), L('结论保持不完整，不算故障已修复。', 'Conclusion remains incomplete; fault not counted as fixed.'), 'fault-gaps'),
        ]),
      ], [go(L('继续补证同一事件', 'Continue evidence for same event'), 'fault-evidence', true), go(L('返回原事件', 'Back to original event'), 'fault-input'), go(L('故障报告预览', 'Fault report preview'), 'report')]),

    board('ui-progress', L('设计 · 进行中与失败恢复', 'Design · Progress and failure recovery'), 'design', `${client}card.tsx:uiExtras; ${contract}`,
      L('预览生成只走模拟；可取消并回到设计表单。', 'Preview generation is simulated; cancel and return to the design form.'), [steps(taskSteps), stateHelp],
      [cancel(), go(L('回到设计输入', 'Back to design input'), 'ui'), go(L('失败恢复', 'Failure recovery'), 'failed'), go(L('缺能力分支', 'Unavailable branch'), 'unsupported')]),
    board('ui-result', L('UI 设计结果 · 版本与预览', 'UI design result · Version and preview'), 'design', `${client}store.ts:UiBlock; ${client}card.tsx:uiExtras; ${client}panel/ui-design.tsx`,
      L('dsh-design-example v2 的八页规格是示例，不是模型或编译产物。', 'Eight-page specification for dsh-design-example v2 is illustrative, not model or build output.'), [
        metrics([[L('设计 ID', 'Design ID'), 'dsh-design-example'], [L('版本', 'Version'), 2], [L('页面', 'Pages'), 8], [L('目标端', 'Targets'), 3], [L('缺口', 'Gaps'), 2]]), rows(L('页面规格 · 8 页', 'Page specification · 8 pages'), pages),
        note(L('假设与缺口', 'Assumptions and gaps'), L('假设为 phone/tablet/pc 目标与浅深主题；未测设备、宿主令牌、文案溢出和编译。html/doc/markdown 只作输出字段说明，不加载页面或生成文件。', 'Assumptions include phone/tablet/pc and light/dark themes. Devices, host tokens, copy overflow and compilation are untested. html/doc/markdown only describe output fields; no page loading or file generation.')),
      ], [go(L('查看设计规格预览', 'Open design specification preview'), 'design-preview', true), go(L('明确输出目标', 'Choose output destination'), 'output-preview'), go(L('返回原设计输入', 'Back to design input'), 'ui')]),
    board('design-preview', L('设计预览 · 页面与组件规格', 'Design preview · Page and component specification'), 'design', `${client}panel/design.tsx; ${client}panel/ui-design.tsx; ${client}report.ts; ${contract}`,
      L('仅用合同 blocks 展示规格；不新增 HTML 渲染器、图片或公共样式。', 'Use contract blocks for specifications only; no new HTML renderer, images or shared styles.'), [
        rows(L('预览检查项 · 8 项', 'Preview checklist · 8 items'), [
          row(L('当前工程与任务', 'Current project and task'), L('首屏固定阅读顺序', 'First-view reading order'), L('先当前任务，再结论与首要行动。', 'Task, outcome and primary action first.'), 'overview'),
          row(L('按钮与布局', 'Buttons and layout'), L('内容定宽 · 6px 圆角 · 自动换行', 'Content width · 6px radius · Wrap'), L('由公共壳实现，本文件不覆盖 CSS。', 'Shared shell owns styling; no CSS override here.'), 'layout-review'),
          row(L('证据与缺口', 'Evidence and gaps'), L('独立区域，不用成功色隐藏', 'Distinct area; success color never hides gaps'), L('样本和完整内容分开。', 'Separate samples and full content.'), 'coverage'),
          row(L('组件身份', 'Component identity'), L('Button / EvidenceRow / Status / Form', 'Button / EvidenceRow / Status / Form'), L('同一设计语言，不自建第二产品壳。', 'One visual language; no second product shell.'), 'component-contract'),
          row(L('主题', 'Theme'), L('浅 / 深 / 高对比', 'Light / Dark / High contrast'), L('公共工具栏切换；真实 token 待测。', 'Toolbar switching; real tokens unverified.'), 'layout-review'),
          row(L('语言', 'Language'), L('中文 / English', '中文 / English'), L('长文案样本与路径允许局部滚动。', 'Long-copy examples and paths allow local scrolling.'), 'layout-review'),
          row(L('文档说明', 'Document brief'), L('brief.md（设计路径）', 'brief.md (design path)'), L('不构造虚假的文档工具注册项。', 'Do not invent a registered document tool.'), 'output-preview'),
          row(L('输出选择', 'Output selection'), L('先预览，再目标，再结果', 'Preview, destination, then result'), L('未授权不导出或写入。', 'No export or write without authorization.'), 'output-preview'),
        ]), note(L('真实预览与本稿差异', 'Real preview versus this mock'), L('真实 host 可尝试 Browser 标签、文件资源与 openFile；本次禁止浏览器，故仅给出有界文本规格。不把此板称为真实截图、像素复刻或渲染验收。', 'Real host may try Browser tab, file resource and openFile. Browser use is forbidden for this task, so only bounded text specifications are provided. This is not a real screenshot, pixel replica or rendering acceptance.')),
      ], [go(L('确认明确输出目标', 'Choose explicit output destination'), 'output-preview', true), go(L('返回设计输入', 'Back to design input'), 'ui'), go(L('失败分支', 'Failure branch'), 'failed'), go(L('取消分支', 'Cancel branch'), 'cancelled')]),
    board('output-preview', L('明确输出 · 路径、格式与边界', 'Explicit output · Path, format and boundary'), 'design', `${client}store.ts:artifacts/UiBlock; ${client}report.ts; ${contract}`,
      L('输出路径先确认；本稿仅导航到示例清单，不写入或下载。', 'Confirm the destination first; this mock only navigates to a sample list, with no write or download.'), [
        form([
          field('output-root', L('输出目录（设计路径）', 'Output directory (design path)'), 'samples/m3-dsh-example/ui', { required: true }),
          field('output-format', L('预期格式', 'Expected format'), 'markdown', { kind: 'select', options: [option('markdown', L('设计说明 Markdown', 'Design brief Markdown')), option('html', L('UI 预览 HTML', 'UI preview HTML')), option('json', L('结果 JSON', 'Result JSON'))] }),
          field('output-name', L('文件名（设计用）', 'File name (design only)'), 'brief.md', { required: true }),
        ]), rows(L('计划产物 · 未生成', 'Planned artifacts · Not generated'), artifacts),
        note(L('确认不触发输出', 'Confirmation does not output'), L('格式选择不驱动真实生成，文件名与扩展名也尚无匹配校验。本稿不使用 export；公共 export 只下载示例元数据，不是报告或素材导出。实际文件写入、覆盖和导出另需明确授权。', 'Format selection does not generate files; file-name and extension matching are not validated. No export action is used here. Shared export only downloads sample metadata, not reports or assets. Real writing, overwrite and export need separate authorization.')),
      ], [go(L('查看输出结果示例（不写入）', 'View output-result example (no write)'), 'artifacts', true), save(), go(L('取消，返回预览', 'Cancel; back to preview'), 'design-preview'), go(L('输出失败分支', 'Output failure branch'), 'failed')]),
    board('assets-progress', L('素材 · 模拟计划进度', 'Assets · Mock planning progress'), 'design', `${client}card.tsx:assetExtras; ${contract}`,
      L('仅预览已有截图计划，不加载、生成或导出图片。', 'Preview existing-shot plans only; no image loading, generation or export.'), [steps(taskSteps), stateHelp],
      [cancel(), go(L('返回素材输入', 'Back to asset input'), 'assets'), go(L('失败分支', 'Failure branch'), 'failed'), go(L('缺截图分支', 'Missing-shot branch'), 'assets-result')]),
    board('assets-result', L('素材结果 · 八变体与缺图', 'Asset result · Eight variants and missing shots'), 'design', `${client}store.ts:AssetsBlock; ${client}card.tsx:assetExtras; ${client}panel/assets.tsx`,
      L('八项清单为设计示例；exported=0，不展示假图片。', 'Eight manifest items are illustrative; exported=0, no fake images.'), [
        metrics([[L('变体计划', 'Planned variants'), 8], [L('已导出', 'Exported'), 0], [L('缺截图', 'Missing shots'), 1]]),
        rows(L('素材变体清单 · 8 项', 'Asset variant manifest · 8 items'), [
          ['phone', 'light', L('手机浅色', 'Phone light')], ['phone', 'dark', L('手机深色', 'Phone dark')],
          ['tablet', 'light', L('平板浅色', 'Tablet light')], ['tablet', 'dark', L('平板深色', 'Tablet dark')],
          ['pc', 'light', L('PC 浅色', 'PC light')], ['pc', 'dark', L('PC 深色', 'PC dark')],
          ['foldable', 'light', L('折叠屏浅色', 'Foldable light')], ['foldable', 'dark', L('折叠屏深色', 'Foldable dark')],
        ].map(([device, theme, title], index) => row(title, L(`variants[${index}] · ${device}/${theme}`, `variants[${index}] · ${device}/${theme}`),
          index === 7 ? L('缺截图；不生成、不导出。', 'Shot missing; no generation or export.') : L('路径为设计占位记录，不加载图片。', 'Path is a design record; no image loaded.'), 'output-preview'))),
        note(L('变体与能力不混淆', 'Variants are not capability evidence'), L('foldable 变体仅表示评审扩展的计划项，不宣称真实素材表单已支持该选项。真实 assets.variants/validation/root/exported 与本稿计划清单分开。', 'The foldable variant is a proposed review-plan item, not a claim that the real form supports it. Keep real assets.variants/validation/root/exported separate from this mock plan.')),
      ], [go(L('明确输出目标', 'Choose output destination'), 'output-preview', true), go(L('返回素材输入', 'Back to asset input'), 'assets'), go(L('缺图：查看采集审批', 'Missing shot: view capture approval'), 'approval')]),
    board('appgallery-progress', L('上架预检 · 模拟进行中', 'AppGallery · Mock precheck in progress'), 'design', `${client}panel/appgallery.tsx; ${contract}`,
      L('检查已有材料的设计分支；没有平台请求或构建。', 'Design branch for existing-material checks; no store request or build.'), [steps(taskSteps), stateHelp],
      [cancel(), go(L('返回原材料表单', 'Back to material form'), 'appgallery'), go(L('失败分支', 'Failure branch'), 'failed'), go(L('审批拒绝分支', 'Approval-denied branch'), 'approval-denied')]),
    board('appgallery-result', L('上架预检结果 · 非市场批准', 'AppGallery result · Not store approval'), 'design', `${client}panel/appgallery.tsx; ${client}card.tsx; ${client}store.ts:counts`,
      L('只展示本地预检计数示例，平台未提交、未批准。', 'Only illustrative local-precheck counts; not submitted to or approved by the store.'), [
        metrics([[L('高风险', 'High risk'), 1], [L('人工', 'Manual'), 2], [L('缺少', 'Missing'), 2], [L('合规', 'Compliant'), 3], [L('平台提交', 'Store submissions'), 0]]), rows(L('报告与材料 · 8 项', 'Report and materials · 8 items'), artifacts),
        note(L('计数与平台结论', 'Counts and store outcome'), L('真实 counts.high/manual/missing/triggeredRules/compliant 是预检结果，不是市场判断。本稿没有验证 HAP、签名、隐私合规或材料文件。', 'Real counts.high/manual/missing/triggeredRules/compliant describe prechecks, not store decisions. This mock has not verified HAP, signature, privacy compliance or material files.')),
      ], [go(L('完整报告预览', 'Full report preview'), 'report', true), go(L('回到原材料', 'Back to original materials'), 'appgallery'), go(L('素材缺口', 'Asset gaps'), 'assets-result')]),

    board('diff', L('Diff · 有界候选与结果差异', 'Diff · Bounded candidate and result changes'), 'preview', `${client}diff.ts; ${client}card.tsx:INTENT_RENDERERS`,
      L('候选文本和发现前后对照分开；不替代宿主 Diff 编辑器。', 'Separate candidate text and finding comparisons; not a replacement host Diff editor.'), [
        code(L('候选文本 · 仅设计', 'Candidate text · Design only'), '--- illustrative/Photo.ets\n+++ illustrative/Photo.ets\n-Image($r("app.media.photo")).onClick(() => { this.openPhoto(); })\n+Image($r("app.media.photo"))\n+  .accessibilityText($r("app.string.open_photo"))\n+  .onClick(() => { this.openPhoto(); })'),
        rows(L('发现变化对照 · 8 项', 'Finding comparisons · 8 items'), findings),
        note(L('不提供真实合并能力', 'No real merge capability'), L('公共 code block 没有 Diff 高亮、逐行选择、应用或编辑功能。路径是样例，不生成补丁文件。', 'The shared code block has no Diff highlighting, line selection, application or editing. Paths are illustrative; no patch file generated.')),
      ], [go(L('候选确认与取消', 'Candidate confirmation and cancel'), 'fix-preview', true), go(L('源码预览', 'Source preview'), 'code'), go(L('返回检查结果', 'Back to check result'), 'check-result')]),
    board('code', L('代码 · 文件位置与只读片段', 'Code · File location and read-only fragment'), 'preview', `${client}panel/index.tsx:openPath; ${client}index.tsx:file provider; ${contract}`,
      L('文件定位只画读取路径，不打开宿主或改产品代码。', 'Illustrate file-location reading only; no host opening or product-code change.'), [
        code(L('Photo.ets:42 · 非真实源码', 'Photo.ets:42 · Not real source'), '// 示例位置，未读取目标文件 / Sample location, target file not read\nImage($r("app.media.photo"))\n  .onClick(() => { this.openPhoto(); })\n\n// 候选资源与 API 均待核验 / Candidate resource and API are unverified'),
        note(L('文件读取权限', 'File-read permission'), L('真实 file provider 与 sessionId 绑定，路径由宿主授权读取。公共壳只呈现字符串，不请求 dsh-resource，也不打开文件。', 'The real file provider binds reads to sessionId under host authorization. The shared shell only shows strings; no resource request or file opening.')),
      ], [go(L('返回发现位置', 'Back to finding location'), 'finding', true), go(L('候选 Diff', 'Candidate Diff'), 'diff'), go(L('缺能力降级', 'Capability fallback'), 'unsupported')]),
    board('report', L('报告 · 结论、覆盖与完整内容', 'Report · Outcome, coverage and full content'), 'preview', `${client}report.ts; ${client}panel/index.tsx:openReport/openPath; ${client}reading.tsx`,
      L('文本化报告结构示意，不加载 HTML 或浏览器。', 'Text-only report structure; no HTML or browser loading.'), [
        note(L('一句结论与不确定性', 'Outcome and uncertainty'), L('示例发现 8 条，运行证据与宿主主题尚未核验。不能把工具 completed、样例数量或卡片颜色写成产品通过。', '8 sample findings; runtime evidence and host theme unverified. Tool completed, sample counts and card colors are not product acceptance.')),
        rows(L('覆盖证据与完整内容入口 · 8 项', 'Coverage and full-content entries · 8 items'), coverage),
        note(L('真实报告预览回退顺序', 'Real report preview fallback'), L('宿主 Browser 标签 → tab.actions.openResource 文件预览 → props.openFile → 复制路径/手动文本。显式选文件后尊重该偏好。这里全部是设计说明，不检测宿主、不打开浏览器。', 'Host Browser tab → tab.actions.openResource file preview → props.openFile → copied path/manual text. Honor explicit file-preview preference. All are design descriptions; no host probing or browser opening.')),
      ], [go(L('完整产物清单', 'Full artifact list'), 'artifacts', true), go(L('回到原检查', 'Back to original check'), 'check-input'), go(L('原故障事件', 'Original fault event'), 'fault-input'), go(L('预览缺能力', 'Preview unavailable'), 'unsupported')]),
    board('artifacts', L('产物 · 结果与路径清单', 'Artifacts · Results and paths'), 'preview', `${client}store.ts:artifacts; ${client}panel/overview.tsx; ${client}report.ts`,
      L('8 项设计产物路径未生成；只提供可点通的示例预览。', '8 illustrative artifact paths are not generated; only navigable sample previews.'), [rows(L('产物清单 · 8 项示例', 'Artifact list · 8 examples'), artifacts)],
      [go(L('报告预览', 'Report preview'), 'report', true), go(L('输出目标与格式', 'Output destination and format'), 'output-preview'), go(L('返回 UI 设计结果', 'Back to UI design result'), 'ui-result'), home()]),

    board('approval', L('待审批 · 仅绘制授权边界', 'Awaiting approval · Boundary illustration only'), 'approval', 'packages/dsh-plugin/src/service.ts:748-847; packages/dsh-plugin/src/client/panel/device.tsx',
      L('写入与采集需要 Agent、ctx.approval、真实 PTY 和当前 requestId；本稿均不调用。', 'Writes and capture need Agent, ctx.approval, real PTY and current requestId; none are called here.'), [
        rows(L('授权检查点 · 8 项', 'Authorization checkpoints · 8 items'), [
          row(L('操作范围', 'Operation scope'), L('device.capture（示例）', 'device.capture (sample)'), L('还包括 start/stop/logs/crash_collect；每次独立授权。', 'Also start/stop/logs/crash_collect; authorize each request independently.'), 'device'),
          row(L('目标与动作', 'Target and action'), L('dsh-device-example-01 · 启动与截图请求', 'dsh-device-example-01 · Launch and capture request'), L('列明操作，不扩展到重装或任意命令。', 'State the action; do not expand to reinstall or arbitrary commands.'), 'pty'),
          row(L('Agent 会话', 'Agent session'), L('待核验', 'Unverified'), L('缺 Agent 时失败关闭。', 'Fail closed without Agent.'), 'unsupported'),
          row(L('宿主批准接口', 'Host approval interface'), L('ctx.approval · 待核验', 'ctx.approval · Unverified'), L('缺接口时默认拒绝。', 'Default deny without the interface.'), 'unsupported'),
          row(L('终端能力', 'Terminal capability'), L('subprocess.spawnTerminal · 待核验', 'subprocess.spawnTerminal · Unverified'), L('必须真实 PTY，不以普通子进程代替。', 'Requires real PTY, not an ordinary subprocess.'), 'pty'),
          row(L('请求身份', 'Request identity'), L('dsh-request-example · 非真实请求', 'dsh-request-example · Not a real request'), L('只接受当前 CLI 提示中的 requestId。', 'Only the current CLI prompt requestId is accepted.'), 'pty'),
          row(L('批准有效性', 'Approval validity'), L('allowed-once · 不缓存', 'allowed-once · Not cached'), L('不是永久允许；超时不复用。', 'Not permanent allow; never reused after expiry.'), 'approval-expired'),
          row(L('拒绝与取消', 'Denial and cancellation'), L('未执行设备操作', 'No device operation executed'), L('保留已有报告，只读阅读可继续。', 'Keep existing reports; read-only review can continue.'), 'approval-denied'),
        ]), note(L('模拟批准不是授权', 'Mock approval is not authorization'), L('下面只打开批准路径说明，不产生 allowed-once、不传 approve 指令、不启动 PTY。状态需用顶部选择器查看待审批；本稿没有真实审批弹窗。', 'The button only opens the allowed-path illustration. It does not produce allowed-once, relay approve or start PTY. Select Awaiting approval in the toolbar; this mock has no real approval dialog.')),
      ], [go(L('查看批准后 PTY 路径（仅示意）', 'View allowed PTY path (illustration only)'), 'pty', true), go(L('拒绝：不执行', 'Deny: no execution'), 'approval-denied'), go(L('审批过期', 'Approval expired'), 'approval-expired'), go(L('返回原设备输入', 'Back to device input'), 'device'), go(L('返回素材输入', 'Back to asset input'), 'assets'), go(L('返回上架材料', 'Back to store materials'), 'appgallery')]),
    board('pty', L('PTY · 当前请求与终端边界', 'PTY · Current request and terminal boundary'), 'approval', 'packages/dsh-plugin/src/service.ts:runWithApproval',
      L('终端输出是文本设计示意；未启动进程，批准只对当次请求有效。', 'Terminal output is a text illustration; no process started, approval is request-scoped.'), [
        code(L('终端顺序示意 · 不是可执行脚本', 'Terminal sequence · Not an executable script'), '[illustrative] Agent / ctx.approval / subprocess.spawnTerminal: UNVERIFIED\n[illustrative] requestId: dsh-request-example\n[illustrative] await DSH approval for the current CLI request\n[illustrative] allowed-once -> relay current request approval via PTY\n[illustrative] deny / timeout / abort -> reject current request\n[illustrative] actual terminal output: NONE\n[illustrative] actual device operation: NONE\n[illustrative] approvals are never cached or replayed'),
        note(L('错误与输出边界', 'Errors and output boundaries'), L('QUALLENS_SUBPROCESS/QUALLENS_APPROVAL/QUALLENS_TERMINAL/QUALLENS_APPROVAL_REJECTED/QUALLENS_TIMEOUT/QUALLENS_OUTPUT 都可能失败关闭。真实输出有界、会脱敏；截断、超时或请求消失不伪装成功。终止也不能撤销已完成的设备副作用。', 'QUALLENS_SUBPROCESS/QUALLENS_APPROVAL/QUALLENS_TERMINAL/QUALLENS_APPROVAL_REJECTED/QUALLENS_TIMEOUT/QUALLENS_OUTPUT can fail closed. Real output is bounded and redacted. Truncation, timeout or a vanished request never imply success. Termination cannot undo device side effects already completed.')),
      ], [go(L('缺能力：失败关闭', 'Unavailable: fail closed'), 'unsupported', true), go(L('拒绝恢复', 'Denied recovery'), 'approval-denied'), go(L('审批过期', 'Approval expired'), 'approval-expired'), go(L('返回审批说明', 'Back to approval description'), 'approval')]),
    board('approval-denied', L('已拒绝 · 无采集、无写入', 'Denied · No capture, no write'), 'approval', 'packages/dsh-plugin/src/service.ts:829-832; packages/dsh-plugin/src/client/dispatch.ts',
      L('拒绝后只恢复输入与已有报告；不走重试绕过审批。', 'After denial, recover input and existing reports only; retry never bypasses approval.'), [
        note(L('拒绝结论', 'Denied outcome'), L('设计分支表示未获批准，设备操作未执行。不能用 copied、字段勾选、重开任务或旧 requestId 继续写入；真实 service 只在 allowed-once 时继续当前 TTY 请求。', 'This branch represents no approval and no device execution. copied, checkboxes, reopening or an old requestId cannot continue writes. Real service continues the current TTY request only for allowed-once.')), stateHelp,
      ], [go(L('恢复设备表单', 'Recover device form'), 'device', true), go(L('使用已有故障证据', 'Use existing fault evidence'), 'fault-evidence'), go(L('查看已有报告', 'View existing report'), 'report'), go(L('恢复素材表单', 'Recover asset form'), 'assets'), go(L('恢复上架材料', 'Recover store materials'), 'appgallery')]),

    board('preflight', L('只读 preflight · M3 提案', 'Read-only preflight · M3 proposal'), 'proposals', `${contract}; ${client}index.tsx:20-24`,
      L('在任何派发前展示能力与输入缺口；工具尚未注册。', 'Show capabilities and input gaps before dispatch; tool not registered.'), [proposal,
        rows(L('只读预检输出 · 8 项设计字段', 'Read-only preflight output · 8 proposed fields'), [
          row(L('工程识别', 'Project identification'), L('待确认 · project.root', 'Pending · project.root'), L('无工程则停止，不猜目录。', 'Stop without a project; never guess a directory.'), 'no-project'),
          row(L('会话控制器', 'Session controller'), L('待确认 · sessions.using', 'Pending · sessions.using'), L('缺控制器提供手动文本。', 'Manual text when controller is absent.'), 'dispatch-fallback'),
          row(L('输入快照', 'Input snapshot'), L('待确认 · 原输入版本', 'Pending · Input version'), L('不把非空字段等同证据存在。', 'Non-empty fields do not prove evidence exists.'), 'check-input'),
          row(L('报告读取', 'Report reading'), L('待确认 · 授权路径', 'Pending · Authorized path'), L('只列可读范围，不扫描敏感文件。', 'List readable scope only; no sensitive-file scan.'), 'report'),
          row(L('设备能力', 'Device capability'), L('待确认 · 未探测', 'Pending · Not probed'), L('不启动或采集。', 'No start or capture.'), 'device-evidence'),
          row(L('规则依据', 'Rule references'), L('待确认 · 规则适用性', 'Pending · Rule applicability'), L('故障类型不明时不猜规则。', 'Do not guess rules for an unknown fault type.'), 'fault-rules'),
          row(L('技能预检', 'Skill preflight'), L('待确认 · 输入与权限', 'Pending · Input and permission'), L('只给预检结果，不执行技能脚本。', 'Preflight only; no skill script execution.'), 'skill-preflight'),
          row(L('进度控制', 'Progress control'), L('待确认 · 任务身份', 'Pending · Task identity'), L('取消必须限定当前任务。', 'Cancel must scope to the current task.'), 'progress-control'),
        ]),
      ], [go(L('查看缺能力分支', 'View unavailable branch'), 'unsupported', true), go(L('恢复已有检查输入', 'Recover check input'), 'check-input'), home()]),
    board('device-evidence', L('设计设备证据验证 · M3 提案', 'Design-device evidence validation · M3 proposal'), 'proposals', `${contract}; ${client}store.ts:DeviceBlock/DesignBlock; ${client}panel/device.tsx`,
      L('验证设计目标与已有证据是否对应，不调用设备或伪造通过率。', 'Validate target-to-evidence linkage; no device call or fabricated pass rate.'), [proposal,
        rows(L('目标与来源 · 8 项', 'Targets and provenance · 8 items'), devices),
        note(L('有界输出设计', 'Bounded output design'), L('建议输出目标、来源、窗口、版本、缺口与截断标记。hilogLines/hilogBundleLines/hilogWindowSeconds/hilogTruncated 已是卡片字段，但新的关联校验、匹配规则和接口尚未确认。', 'Proposed output includes target, provenance, window, version, gaps and truncation. hilogLines/hilogBundleLines/hilogWindowSeconds/hilogTruncated already exist on cards; new linkage validation, matching rules and interface remain unconfirmed.')),
      ], [go(L('缺证：补充已有证据', 'Incomplete: add existing evidence'), 'fault-evidence', true), go(L('真实既有设备入口', 'Existing device entry'), 'device'), go(L('只读预检提案', 'Read-only preflight proposal'), 'preflight')]),
    board('fault-rules', L('故障规则预检 · M3 提案', 'Fault-rule preflight · M3 proposal'), 'proposals', `${contract}; ${client}index.tsx:quallens_query/quallens_diagnose`,
      L('预检适用依据，不自动诊断、选唯一根因或补造日志。', 'Preflight applicable references; no automatic diagnosis, unique cause or fabricated logs.'), [proposal,
        rows(L('预检依据 · 8 项设计输出', 'Preflight references · 8 proposed outputs'), [
          row(L('事件身份', 'Event identity'), L('dsh-event-photo', 'dsh-event-photo'), L('保持同一事件，不跨报告拼接。', 'Keep one event; do not splice reports.'), 'fault-input'),
          row(L('故障类型', 'Fault type'), L('待识别', 'Unclassified'), L('无 JS/Native/Freeze 证据时不先定类型。', 'Do not classify without JS/Native/Freeze evidence.'), 'fault-gaps'),
          row(L('错误消息', 'Error message'), L('示例上下文', 'Illustrative context'), L('不能只凭消息映射确定根因。', 'Message mapping alone cannot establish cause.'), 'fault-result'),
          row(L('规则引用', 'Rule reference'), L('既有 query 入口', 'Existing query entry'), L('新预检入口尚未注册，query 不是它的别名。', 'New preflight is unregistered; query is not an alias.'), 'tool-query'),
          row(L('版本适用性', 'Version applicability'), L('未核验', 'Unverified'), L('需要目标版本和规则版本对应。', 'Target and rule versions must align.'), 'fault-evidence'),
          row(L('证据需求', 'Evidence requirements'), L('同事件窗口与完整栈', 'Same-event window and full stack'), L('缺项不计算通过。', 'Missing items cannot pass.'), 'fault-gaps'),
          row(L('不适用条目', 'Inapplicable entries'), L('排除原因待确认', 'Exclusion reasons pending'), L('输出原因而不是无声删除。', 'Explain exclusions instead of silently deleting them.'), 'report'),
          row(L('后续动作', 'Next action'), L('补证或既有诊断', 'Evidence or existing diagnosis'), L('不得用新入口绕过采集审批。', 'New entry cannot bypass capture approval.'), 'fault-evidence'),
        ]),
      ], [go(L('回到原故障输入', 'Back to original fault input'), 'fault-input', true), go(L('技能预检提案', 'Skill preflight proposal'), 'skill-preflight'), go(L('既有规则查询卡', 'Existing query card'), 'tool-query')]),
    board('skill-preflight', L('技能预检 · M3 提案', 'Skill preflight · M3 proposal'), 'proposals', `${contract}; ${client}index.tsx:TOOL_NAMES`,
      L('只呈现输入、权限与适用条件，不加载或执行技能。', 'Show input, permission and applicability only; no skill loading or execution.'), [proposal,
        rows(L('技能预检清单 · 8 项', 'Skill preflight checklist · 8 items'), [
          row(L('技能来源', 'Skill provenance'), L('待确认 · 本地已有清单', 'Pending · Existing local manifest'), L('不安装依赖或下载技能。', 'No dependency installation or skill download.'), 'preflight'),
          row(L('目标类型', 'Target type'), L('故障/设计/检查', 'Fault/design/check'), L('不根据文件名猜路由。', 'Do not route from file names alone.'), 'fault-rules'),
          row(L('必需输入', 'Required input'), L('已有证据与原任务', 'Existing evidence and original task'), L('输入缺失直接报告缺口。', 'Report missing input as a gap.'), 'fault-gaps'),
          row(L('版本条件', 'Version conditions'), L('待核验', 'Unverified'), L('不假设技能兼容当前工具版本。', 'Do not assume tool-version compatibility.'), 'preflight'),
          row(L('只读能力', 'Read-only capability'), L('声明待确认', 'Declaration pending'), L('未知副作用不能判为安全只读。', 'Unknown side effects cannot be classified read-only.'), 'unsupported'),
          row(L('写入请求', 'Write request'), L('阻塞 · 需另行审批', 'Blocked · Separate approval required'), L('预检通过不是写入授权。', 'Passing preflight grants no write authorization.'), 'approval'),
          row(L('输出上限', 'Output limit'), L('有界摘要 + 完整产物路径', 'Bounded summary + Full-artifact path'), L('新 schema 上限未定，不虚构数值保证。', 'New schema limits undefined; no numeric guarantee invented.'), 'artifacts'),
          row(L('拒绝恢复', 'Denied recovery'), L('保留原输入与报告', 'Preserve input and report'), L('不自动换技能绕过权限。', 'Do not switch skills to bypass permissions.'), 'approval-denied'),
        ]),
      ], [go(L('返回原检查', 'Back to original check'), 'check-input', true), go(L('缺能力说明', 'Unavailable explanation'), 'unsupported'), go(L('故障规则预检', 'Fault-rule preflight'), 'fault-rules')]),
    board('progress-control', L('任务进度与取消 · M3 提案', 'Task progress and cancel · M3 proposal'), 'proposals', `${contract}; ${client}store.ts:TimelineStepView; packages/dsh-plugin/src/service.ts:exec.signal`,
      L('只读进度与任务级取消待实现；本稿取消只清公共模拟计时。', 'Read-only progress and task-scoped cancel remain proposals; this mock cancels only the shared timer.'), [proposal,
        rows(L('进度控制契约 · 8 项', 'Progress-control contract · 8 items'), [
          row(L('任务身份', 'Task identity'), L('dsh-task-check', 'dsh-task-check'), L('需 session/project/task 三者对应。', 'Requires session/project/task linkage.'), 'session-isolation'),
          row(L('当前阶段', 'Current stage'), L('示例 4/8', 'Illustrative 4/8'), L('不是宿主测得百分比。', 'Not a measured host percentage.'), 'task-progress'),
          row(L('已有 timeline', 'Existing timeline'), L('done/warn/missing', 'done/warn/missing'), L('卡片步骤状态与活跃任务控制分开。', 'Separate card-step state from active-task control.'), 'tool-diagnose'),
          row(L('进度读取', 'Progress reading'), L('只读提案', 'Read-only proposal'), L('不轮询远端、不创建 HTTP 接口。', 'No remote polling or HTTP interface.'), 'preflight'),
          row(L('取消请求', 'Cancel request'), L('任务级控制提案', 'Task-scoped control proposal'), L('取消不是任意进程终止，也不是普通只读查询。', 'Cancel is neither arbitrary process termination nor a read-only query.'), 'cancelled'),
          row(L('终端中止', 'Terminal abort'), L('真实 exec.signal 与 terminate', 'Real exec.signal and terminate'), L('本稿不调用；终止不保证回滚已发生副作用。', 'Not called here; termination does not guarantee side-effect rollback.'), 'pty'),
          row(L('晚到结果', 'Late result'), L('需身份校验', 'Identity validation required'), L('被取消或换工程后的结果不得覆盖当前任务。', 'Cancelled or foreign-project results must not replace the task.'), 'session-isolation'),
          row(L('恢复', 'Recovery'), L('原输入保留', 'Input preserved'), L('重新运行须主动操作，不复用旧审批。', 'Explicit rerun required; old approval never reused.'), 'check-input'),
        ]),
      ], [cancel(), go(L('恢复原检查输入', 'Recover check input'), 'check-input', true), go(L('当前任务进度', 'Current task progress'), 'task-progress'), home()]),

    board('no-project', L('无工程或会话 · 禁止派发', 'No project or session · Dispatch blocked'), 'recovery', `${client}panel/index.tsx:fetchProjectContext/EMPTY/send`,
      L('无法确认 Harmony 工程时不展示其他工程卡片，不猜路径。', 'Without a confirmed Harmony project, hide foreign cards and never guess paths.'), [
        note(L('恢复前提', 'Recovery prerequisite'), L('真实 panel 在缺 session/root 或非 Harmony 工程时使用 EMPTY 并阻止 send。下方仅打开示例工程概览，不能把该导航当作工程识别成功。', 'Real panel uses EMPTY and blocks send without session/root or for a non-Harmony project. The button only opens an example overview, not successful project identification.')), stateHelp,
      ], [go(L('查看示例工程概览', 'View illustrative project overview'), 'overview', true), go(L('只读预检提案', 'Read-only preflight proposal'), 'preflight'), go(L('手动文本降级', 'Manual-text fallback'), 'dispatch-fallback')]),
    board('empty', L('首次使用与空历史', 'First use and empty history'), 'recovery', `${client}store.ts:EMPTY; ${client}panel/overview.tsx; ${client}card.tsx:empty`,
      L('空态没有发现或健康分；从明确输入开始。', 'Empty state has no findings or health score; begin with explicit input.'), [
        note(L('空态', 'Empty state'), L('当前工程没有已有结果。此板故意不填满 8 条假历史；只有真正的主要列表提供至少 8 个设计样例。顶部 empty 状态可检查公共空态，原输入恢复入口仍保留。', 'No existing results in the current project. This board intentionally does not fabricate 8 history entries. Actual major lists have at least 8 illustrative items. Toolbar Empty tests the shared blank state with input recovery retained.')), stateHelp,
      ], [go(L('开始只读检查', 'Start read-only check'), 'check-input', true), go(L('设计需求输入', 'Enter design requirement'), 'ui'), go(L('全部既有工具', 'All existing tools'), 'tool-catalog')]),
    board('failed', L('任务失败 · 输入与证据保留', 'Task failed · Input and evidence retained'), 'recovery', `${client}dispatch.ts; ${client}card.tsx; ${contract}`,
      L('失败是独立评审分支，不声称已复现产品错误。', 'Failure is a separate review branch, not a reproduced product error.'), [
        note(L('失败原因示例', 'Sample failure reason'), L('示例为报告不可读或派发失败，不吞异常、不伪造成功。公共重试只重置当前状态；先回原输入，再主动运行。写入失败不能降级为无审批执行。', 'Sample causes are unreadable report or failed dispatch. Do not swallow errors or fake success. Shared retry only resets state; recover input and rerun explicitly. Failed writes must never fall back to unapproved execution.')), stateHelp,
      ], [{ label: L('重置评审状态（不执行）', 'Reset review state (no execution)'), kind: 'retry' }, go(L('恢复检查输入', 'Recover check input'), 'check-input', true), go(L('恢复故障事件', 'Recover fault event'), 'fault-input'), go(L('恢复设计输入', 'Recover design input'), 'ui'), go(L('恢复素材输入', 'Recover asset input'), 'assets'), go(L('恢复上架材料', 'Recover store materials'), 'appgallery')]),
    board('cancelled', L('已取消 · 草稿与原任务可恢复', 'Cancelled · Recover draft and task'), 'recovery', `${contract}; docs/internals/iteration-0.8.0-m3-prototype/app.js:perform(cancel)`,
      L('取消模拟不会应用候选；原检查、事件与设计输入仍登记。', 'Canceling simulation applies no candidate; check, event and design inputs remain registered.'), [
        note(L('取消行为', 'Cancellation behavior'), L('公共 cancel 清除计时并递增 generation，阻止该模拟延迟完成；不清空 drafts。真实进程取消、审批撤销和终端清理不是此模拟能力，须在宿主验证。', 'Shared cancel clears the timer and increments generation, preventing delayed mock completion without clearing drafts. Real process cancellation, approval revocation and terminal cleanup are not simulated capabilities and require host verification.')), stateHelp,
      ], [go(L('恢复检查草稿', 'Recover check draft'), 'check-input', true), go(L('恢复原故障事件', 'Recover original fault event'), 'fault-input'), go(L('恢复设计需求', 'Recover design requirement'), 'ui'), go(L('恢复素材草稿', 'Recover asset draft'), 'assets'), go(L('恢复上架材料', 'Recover store materials'), 'appgallery')]),
    board('stale', L('预览过期 · 重新读取原输入', 'Stale preview · Reload original input'), 'recovery', `${contract}; ${client}panel/index.tsx:currentKey; ${client}diff.ts`,
      L('版本、工程或输入变化后不能复用旧候选和审批。', 'Changes to version, project or input invalidate old candidates and approval.'), [
        note(L('过期判断待实现', 'Stale detection pending'), L('这是 M3 过期设计分支，公共壳未实现内容哈希或自动版本比较；只能通过状态选择器检视。回原输入重新预览，禁止由旧画板确认继续实际写入。', 'This is the M3 stale-design branch. The shared shell has no content hash or automatic version comparison; inspect it through the state selector. Re-preview from the input; old boards must not authorize real writes.')), stateHelp,
      ], [go(L('回到原检查重新预览', 'Return to check for new preview'), 'check-input', true), go(L('回到原设计输入', 'Back to design input'), 'ui'), go(L('查看历史版本', 'View historical version'), 'task-reopened')]),
    board('unsupported', L('缺能力 · 安全降级', 'Unavailable · Safe fallback'), 'recovery', `${client}dispatch.ts; ${client}panel/index.tsx:openPath/openReport; packages/dsh-plugin/src/service.ts:748-760`,
      L('缺控制器、预览、审批或 PTY 时分开恢复，不以普通进程或复制绕过 TTY。', 'Recover separately from missing controller, preview, approval or PTY; no ordinary-process or clipboard TTY bypass.'), [
        rows(L('能力缺失与降级 · 8 项', 'Missing capabilities and fallback · 8 items'), [
          row(L('工程上下文', 'Project context'), L('缺失则 EMPTY', 'Missing means EMPTY'), L('不展示旧工程结果。', 'Do not show old-project results.'), 'no-project'),
          row(L('会话控制器', 'Session controller'), L('缺失则手动指令', 'Missing means manual instruction'), L('不直接 CLI 执行。', 'No direct CLI execution.'), 'dispatch-fallback'),
          row(L('剪贴板', 'Clipboard'), L('缺失则可选择文本', 'Missing means selectable text'), L('显示 manualText，用户自行选择。', 'Show manualText for user selection.'), 'dispatch-fallback'),
          row(L('Browser 预览', 'Browser preview'), L('缺失则文件预览', 'Missing means file preview'), L('真实偏好跟随，不反复开 Browser。', 'Honor real preference; avoid repeated Browser attempts.'), 'report'),
          row(L('openResource', 'openResource'), L('缺失则 openFile', 'Missing means openFile'), L('本稿不调用任一宿主接口。', 'Neither host interface called here.'), 'code'),
          row(L('openFile', 'openFile'), L('缺失则路径文本', 'Missing means path text'), L('保留路径，不声称已打开。', 'Keep path; do not claim opening.'), 'artifacts'),
          row(L('ctx.approval 或 Agent', 'ctx.approval or Agent'), L('缺失则拒绝', 'Missing means denied'), L('不缓存永久批准，不复制批准命令。', 'No permanent approval cache or copied approval command.'), 'approval-denied'),
          row(L('subprocess.spawnTerminal', 'subprocess.spawnTerminal'), L('缺失则停止设备操作', 'Missing stops device operations'), L('普通 spawn 不是 TTY 降级方案。', 'Ordinary spawn is not a TTY fallback.'), 'pty'),
        ]), stateHelp,
      ], [{ label: L('标记未核验能力（仅模拟）', 'Mark capability unverified (mock only)'), kind: 'probe' }, go(L('只读手动文本', 'Read-only manual text'), 'dispatch-fallback', true), go(L('恢复原设备表单', 'Recover device form'), 'device'), home()]),
    board('approval-expired', L('审批过期 · 不重放旧请求', 'Approval expired · Never replay old requests'), 'recovery', 'packages/dsh-plugin/src/service.ts:approvalTtlMs/approvalDeadline; docs/internals/iteration-0.8.0-m3-design-contract.md',
      L('超时或请求消失后失败关闭；重新申请必须是新请求，不自动重试。', 'Fail closed on timeout or vanished request; a new request needs new approval, never automatic retry.'), [
        note(L('有效期边界', 'Expiry boundary'), L('真实批准窗口按工具 deadline 计算并由 service 处理；这里不运行计时、写 reject/approve 或创建终端。旧 requestId 无效，已有报告保留，写入操作未执行的结论须依据真实回执。', 'Real approval TTL follows the tool deadline and service handling. No timer, reject/approve relay or terminal is created here. Old requestId is invalid; existing reports remain. Claims of no write execution must rely on real receipts.')), stateHelp,
      ], [go(L('恢复原设备输入', 'Recover device input'), 'device', true), go(L('查看新审批边界', 'View new-approval boundary'), 'approval'), go(L('继续已有证据阅读', 'Continue existing evidence review'), 'report'), go(L('恢复素材输入', 'Recover asset input'), 'assets'), go(L('恢复上架材料', 'Recover store materials'), 'appgallery')]),
    board('session-isolation', L('会话与工程切换 · 结果隔离', 'Session and project switch · Result isolation'), 'recovery', `${client}panel/index.tsx:matches/currentKey/reset forms; ${client}store.ts; ${client}results.ts`,
      L('只显示同工程卡片；真实切换会重置表单，不冒充跨会话草稿持久化。', 'Show same-project cards only; real switching resets forms, not cross-session draft persistence.'), [
        rows(L('隔离规则 · 8 项', 'Isolation rules · 8 items'), [
          row(L('当前会话', 'Current session'), L('dsh-session-example', 'dsh-session-example'), L('只有该会话授权的读取。', 'Only reads authorized by this session.'), 'overview'),
          row(L('当前工程根', 'Current project root'), L('samples/m3-dsh-example', 'samples/m3-dsh-example'), L('与 CardMeta.project.root 精确匹配。', 'Exact match with CardMeta.project.root.'), 'overview'),
          row(L('其他工程卡片', 'Foreign-project cards'), L('隐藏', 'Hidden'), L('不计入健康与趋势。', 'Excluded from health and trends.'), 'no-project'),
          row(L('旧输入草稿', 'Old input drafts'), L('真实切换时重置', 'Reset on real switching'), L('公共评审 drafts 只是内存，不能承诺真实跨工程保留。', 'Review drafts are in memory; no cross-project persistence promise.'), 'check-input'),
          row(L('晚到回执', 'Late receipt'), L('key 不一致则丢弃', 'Discard mismatched key'), L('不污染当前工程。', 'Do not contaminate the current project.'), 'dispatch-receipt'),
          row(L('历史上限', 'History limits'), L('12 个 op / 每 op 5 个旧结果', '12 ops / 5 older results per op'), L('示例 8 项来自不同 op。', 'The 8 examples come from different ops.'), 'task-history'),
          row(L('重开报告', 'Reopen report'), L('授权路径 + 同工程', 'Authorized path + Same project'), L('不自动重新执行工具。', 'No automatic tool rerun.'), 'task-reopened'),
          row(L('审批身份', 'Approval identity'), L('当前 callId/requestId', 'Current callId/requestId'), L('不能跨任务或跨会话复用。', 'No reuse across tasks or sessions.'), 'approval'),
        ]),
      ], [go(L('返回当前工程示例', 'Back to current project example'), 'overview', true), go(L('恢复原检查入口', 'Recover check entry'), 'check-input'), go(L('无工程分支', 'No-project branch'), 'no-project')]),
    board('component-contract', L('组件与旧版结构对照', 'Components and legacy structure comparison'), 'recovery', `${client}ui.tsx; ${client}styles.ts; ${client}card.tsx; ${contract}`,
      L('旧版只按源码结构示意；新稿复用唯一公共壳，不宣称像素复刻。', 'Legacy is a source-structure illustration; the new design reuses one shared shell, not a pixel replica.'), [
        rows(L('组件与状态对照 · 8 项', 'Component and state comparison · 8 items'), [
          row(L('标题与返回', 'Title and back'), L('旧：panel header → 新：公共工具窗壳', 'Old: panel header → New: shared tool-window shell'), L('不新增割裂头部。', 'No detached extra header.'), 'overview'),
          row(L('六页切换', 'Six-page switching'), L('overview/ui/design/assets/device/appgallery', 'overview/ui/design/assets/device/appgallery'), L('真实入口保留；公共 tabs 表达结构。', 'Preserve real entries; shared tabs express the structure.'), 'overview'),
          row(L('工具卡', 'Tool card'), L('CardMeta → 有界 rows/metrics', 'CardMeta → Bounded rows/metrics'), L('不是实际自定义卡片模板。', 'Not the actual custom card template.'), 'tool-catalog'),
          row(L('状态', 'State'), L('ready/running/completed/failed/incomplete', 'ready/running/completed/failed/incomplete'), L('文字与语义状态由公共 app.js 提供。', 'Shared app.js supplies text and semantic status.'), 'failed'),
          row(L('恢复状态', 'Recovery states'), L('cancelled/stale/approval/denied/unsupported/empty', 'cancelled/stale/approval/denied/unsupported/empty'), L('合计 11 个状态；分支仍需顶部选择。', '11 states total; branch state uses the toolbar.'), 'cancelled'),
          row(L('表单', 'Form'), L('真实多选 → 标量表单表示', 'Real multi-select → Scalar form representation'), L('必填校验只有 run 触发，导航不提交配置。', 'Only run triggers required checks; navigation submits no config.'), 'ui'),
          row(L('Diff 与预览', 'Diff and preview'), L('真实宿主视图 → 只读 code/rows', 'Real host views → Read-only code/rows'), L('无高亮、图片、Browser 或编辑器。', 'No highlighting, images, Browser or editor.'), 'diff'),
          row(L('审批', 'Approval'), L('真实 PTY + requestId → 说明画板', 'Real PTY + requestId → Explanatory boards'), L('不使用通用修复确认模拟宿主授权。', 'Generic repair confirmation never simulates host authorization.'), 'approval'),
        ]),
      ], [go(L('尺寸与主题评审矩阵', 'Size and theme review matrix'), 'layout-review', true), go(L('六页概览', 'Six-page overview'), 'overview'), go(L('完整工具目录', 'Full tool catalog'), 'tool-catalog')]),
    board('layout-review', L('窄宽栏 · 主题、语言与未核验矩阵', 'Narrow/wide sidebar · Theme, language and pending matrix'), 'recovery', `${contract}; ${client}styles.ts`,
      L('DSH 320/460 仅暂定设计宽度；真实宿主尺寸、令牌和屏占比待测。', 'DSH 320/460 are provisional design widths; real host sizes, tokens and space utilization are unmeasured.'), [
        rows(L('静态矩阵计划 · 8 项', 'Static matrix plan · 8 items'), [
          row(L('窄栏', 'Narrow sidebar'), L('暂定 320px', 'Provisional 320px'), L('通过公共尺寸选择器检视；本次不打开浏览器。', 'Inspect with shared width control; no browser opened in this task.'), 'overview'),
          row(L('宽栏', 'Wide sidebar'), L('暂定 460px', 'Provisional 460px'), L('不复制整套宽栏数据或新增样式壳。', 'No duplicated wide-board dataset or new style shell.'), 'design'),
          row(L('极窄压力', 'Very narrow stress'), L('260px · 仅评审', '260px · Review only'), L('来自共同合同，不冒充 DSH 实测。', 'Shared-contract case, not measured DSH width.'), 'device'),
          row(L('字号', 'Font scale'), L('100/125/150%', '100/125/150%'), L('长文案与表单标签待渲染走查。', 'Long copy and form labels await rendering review.'), 'appgallery'),
          row(L('主题', 'Theme'), L('浅/深/高对比/跟随系统', 'Light/dark/high contrast/follow system'), L('公共壳支持前三种；跟随系统与 host token 尚未验证。', 'Shell supports the first three; system following and host tokens unverified.'), 'component-contract'),
          row(L('语言', 'Language'), L('中/英成对数据', 'Paired ZH/EN data'), L('标量输入含中英或中性路径，不自动翻译草稿。', 'Scalar inputs contain bilingual text or neutral paths; drafts are not auto-translated.'), 'ui'),
          row(L('量化 UX', 'Quantitative UX'), L('屏占比 ≥82% · 对比度 ≥4.5:1', 'Utilization ≥82% · Contrast ≥4.5:1'), L('只是合同阈值，未测量、不宣称达标。', 'Contract thresholds only; not measured or claimed passed.'), 'report'),
          row(L('键盘与溢出', 'Keyboard and overflow'), L('可达/命名/无遮挡/无整页横向溢出', 'Reachable/named/no occlusion/no page overflow'), L('静态数据检查不代替真实渲染与宿主验收。', 'Static data checks do not replace rendering and host acceptance.'), 'component-contract'),
        ]),
      ], [go(L('窄宽共用概览', 'Shared narrow/wide overview'), 'overview', true), go(L('长表单压力页', 'Long-form stress page'), 'assets'), go(L('长列表压力页', 'Long-list stress page'), 'tool-catalog'), go(L('长代码压力页', 'Long-code stress page'), 'diff')]),
  ];

  // 只公开合同指定数组，不登记新工具、不替换公共状态机或导航处理器。
  window.QL_BOARDS_DSH = boards;
})();
