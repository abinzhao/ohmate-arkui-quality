(() => {
  const ui = 'adapters/deveco/src/main/kotlin/io/quallens/ui/';
  const nav = (label, target, primary = false) => ({ label, target, primary, kind: 'navigate' });
  const action = (label, kind, extra = {}) => ({ label, kind, ...extra });
  const metrics = items => ({ type: 'metrics', items });
  const rows = (title, items) => ({ type: 'rows', title, items });
  const note = (title, text) => ({ type: 'note', title, text });
  const form = fields => ({ type: 'form', fields });
  const code = text => ({ type: 'code', text });
  const steps = items => ({ type: 'steps', items });
  const board = (id, title, group, file, summary, blocks, actions) => ({ id, host: 'ide', title, group, source: ui + file, summary, blocks, actions });
  // 同一份评审数据贯穿检查、证据、历史与复扫；示例不计入发现率或宿主验收。
  const findings = [
    { title: ['大图解码未限定尺寸', 'Large image decode has no size bound'], meta: 'entry/src/main/ets/pages/Gallery.ets:42 · ARKUI-IMAGE-DECODE-SIZE', note: ['显示区域 80×80，建议核实原图尺寸后设置 sourceSize。', 'The display is 80×80. Check the original dimensions before setting sourceSize.'], target: 'check-detail' },
    { title: ['定时器释放线索不足', 'Timer release evidence is incomplete'], meta: 'entry/src/main/ets/components/Countdown.ets:28 · ARKUI-INTERVAL-NOT-CLEARED', note: ['需要核对页面退出时的同一 timer 句柄。', 'Verify the same timer handle is cleared on page exit.'], target: 'check-detail' },
    { title: ['生命周期内启动布局动画', 'Layout animation starts in a lifecycle callback'], meta: 'entry/src/main/ets/components/Profile.ets:63 · ARKUI-LIFECYCLE-ANIMATION', note: ['建议在明确交互后触发，使用实际 UIContext。', 'Trigger from explicit interaction with the actual UIContext.'], target: 'check-detail' },
    { title: ['退出时写入响应状态', 'Reactive state is written during disappearance'], meta: 'entry/src/main/ets/pages/Detail.ets:91 · ARKUI-DISAPPEAR-STATE-WRITE', note: ['先确认是否仅清理非响应资源。', 'Check whether cleanup can use nonreactive resources.'], target: 'check-detail' },
    { title: ['事件订阅缺少匹配释放', 'Event subscription has no matching release'], meta: 'entry/src/main/ets/components/Feed.ets:37 · ARKUI-EMITTER-NOT-RELEASED', note: ['核对 eventId 与 callback 身份。', 'Verify eventId and callback identity.'], target: 'check-detail' },
    { title: ['异步退出逻辑需要复核', 'Asynchronous cleanup needs review'], meta: 'entry/src/main/ets/pages/Editor.ets:104 · ARKUI-DISAPPEAR-ASYNC', note: ['页面销毁后不继续改变视图状态。', 'Do not update view state after disposal.'], target: 'check-detail' },
    { title: ['动画修改布局属性', 'Animation changes layout properties'], meta: 'entry/src/main/ets/pages/Welcome.ets:56 · ARKUI-ANIMATION-LAYOUT', note: ['确认是否可改为 transform，并用 Trace 验证。', 'Check whether transform is suitable and verify with a trace.'], target: 'check-detail' },
    { title: ['SDK 成员适用范围待确认', 'SDK member applicability needs verification'], meta: 'entry/src/main/ets/pages/Settings.ets:76 · SDK API 26', note: ['只依据实际声明，不把未知签名判为违规。', 'Use the actual declaration; an unknown signature is not a violation.'], target: 'check-detail' }
  ];
  const context = note(['工程与证据身份', 'Project and evidence identity'], ['QualLensDebugKit · API20 最低兼容 / API26 分析目标。下列数字为评审示例；旧报告身份与当前输入分开显示。', 'QualLensDebugKit · API20 compatibility / API26 analysis target. Figures below are illustrative; archived report identity stays separate from current input.']);
  const coverage = metrics([[['检查文件', 'Checked files'], '83 / 83'], [['风险', 'Findings'], '8'], [['证据', 'Evidence'], '12'], [['缺口', 'Gaps'], '1']]);
  const boards = [
    board('home', ['工作台', 'Workbench'], ['会话与任务', 'Conversation & tasks'], 'TaskHomePanel.kt',
      ['看清当前问题，再确认下一步。固定分析离线可用，模型仅在显式选择后参与。', 'Understand the current issue, then confirm the next step. Deterministic analysis works offline; models require explicit selection.'],
      [context, rows(['开始一项任务', 'Start a task'], [
        { title: ['检查代码', 'Check code'], note: ['范围、证据与源码位置在同一阅读路径。', 'Scope, evidence and source positions share one reading path.'], target: 'check-form' },
        { title: ['分析故障', 'Analyze a fault'], note: ['导入日志，先显示缺口，再进入补证。', 'Import logs, inspect gaps, then collect evidence.'], target: 'fault-form' },
        { title: ['生成组件文档', 'Generate component docs'], note: ['预览、逐示例编译与导出。', 'Preview, compile each example and export.'], target: 'docs' },
        { title: ['设计与发布', 'Design & release'], note: ['审阅、UI 设计、素材及上架预检。', 'Review, UI design, assets and AppGallery prechecks.'], target: 'design-form' }
      ]), rows(['最近任务', 'Recent tasks'], findings.slice(0, 2).map(item => ({ ...item, target: 'check-result' })))],
      [nav(['检查当前文件', 'Check current file'], 'check-form', true), nav(['查看历史', 'View history'], 'history'), nav(['设置', 'Settings'], 'settings-general')]),
    board('conversation', ['对话', 'Conversation'], ['会话与任务', 'Conversation & tasks'], 'ConversationPanel.kt',
      ['补充目标与证据，继续同一任务。建议必须引用可回读的证据。', 'Add goals and evidence to continue the same task. Suggestions must cite readable evidence.'],
      [note(['当前问题', 'Current question'], ['这张图片为什么会导致首屏内存增加？', 'Why does this image increase first-view memory?']),
        note(['已有证据与缺口', 'Available evidence and gaps'], ['已定位 Gallery.ets:42 的 Image 调用。尚未提供图片原始像素、解码配置和运行采样，不能确定峰值归属。', 'Image is located at Gallery.ets:42. Original dimensions, decode configuration and runtime samples are missing, so peak ownership remains unverified.']),
        rows(['可回读引用', 'Readable citations'], [findings[0]]), steps([['读取当前输入与哈希', 'Read current input and hash'], ['确认建议与证据的支持关系', 'Verify that evidence supports the suggestion'], ['缺证时保持不完整', 'Keep the result incomplete when evidence is missing']])],
      [nav(['打开证据', 'Open evidence'], 'check-detail', true), nav(['补充故障材料', 'Add fault evidence'], 'fault-supplement'), action(['取消', 'Cancel'], 'cancel')]),
    board('tools', ['工具', 'Tools'], ['会话与任务', 'Conversation & tasks'], 'RuntimeToolsPanel.kt',
      ['常用工具就近归位；读取与写入边界明确。', 'Common tools stay close to their tasks; read and write boundaries remain explicit.'],
      [rows(['工具目录', 'Tool catalog'], [
        ...[['扫描与规范', 'Scan & specifications', 'check-form'], ['故障分析', 'Fault analysis', 'fault-form'], ['组件文档', 'Component docs', 'docs'], ['设计审阅', 'Design review', 'design-form'], ['UI 设计', 'UI design', 'ui-design-form'], ['上架预检', 'AppGallery precheck', 'appgallery-form'], ['发布素材', 'Release assets', 'assets-form'], ['运行与调试', 'Run & debug', 'runtime']].map(([zh, en, target]) => ({ title: [zh, en], note: ['返回后保留原输入，写入需要显式确认。', 'Input is preserved on return; writes need explicit approval.'], target }))
      ])], [nav(['运行与调试', 'Run & debug'], 'runtime', true)]),
    board('candidates', ['改进候选', 'Improvement candidates'], ['会话与任务', 'Conversation & tasks'], 'EvolutionPanel.kt',
      ['候选保留来源与适用条件，未经确认不自动提升为规则或事实。', 'Candidates retain provenance and applicability; unconfirmed content never becomes a rule or fact automatically.'],
      [rows(['待复核候选', 'Candidates for review'], findings.map((item, index) => ({ ...item, title: [`候选 ${index + 1} · ${item.title[0]}`, `Candidate ${index + 1} · ${item.title[1]}`] }))),
        note(['确认边界', 'Confirmation boundary'], ['采纳只作用于所选候选；手写规则和记忆保持原内容。', 'Adoption affects only the selected candidate; handwritten rules and memory remain unchanged.'])],
      [action(['保存评审选择', 'Save review selection'], 'save'), nav(['规则与记忆', 'Rules & memory'], 'settings-memory')]),
    board('history', ['历史报告', 'History'], ['会话与任务', 'Conversation & tasks'], 'SecondaryPages.kt',
      ['历史报告按原始身份打开，不重绑为当前候选的验收结果。', 'Archived reports open with their original identity and never become current candidate acceptance.'],
      [form([{ id: 'filter', label: ['筛选任务', 'Filter tasks'], value: '全部', kind: 'select', options: [['全部', 'All'], ['检查代码', 'Check code'], ['故障', 'Faults'], ['文档', 'Docs']] }]),
        rows(['最近报告', 'Recent reports'], findings.map((item, index) => ({ title: [`${String(index + 1).padStart(2, '0')} · ${item.title[0]}`, `${String(index + 1).padStart(2, '0')} · ${item.title[1]}`], meta: `2026-12-17 · illustrative-${index + 1} · original identity`, note: ['成功 / 不完整均保留，展开后可查看覆盖与缺口。', 'Completed and incomplete results remain readable with coverage and gaps.'], target: index === 1 ? 'fault-result' : 'check-result' })))],
      [nav(['重开最近报告', 'Reopen latest report'], 'check-result', true), action(['刷新', 'Refresh'], 'retry')]),
    board('check-form', ['检查代码', 'Check code'], ['检查与修复', 'Scan & fix'], 'CheckPanels.kt',
      ['明确范围与 API，再运行检查。覆盖不足会保留缺口。', 'Choose the scope and API before checking. Missing coverage remains visible.'],
      [form([
        { id: 'scope', label: ['检查范围', 'Scan scope'], kind: 'select', value: '当前文件', options: [['当前文件', 'Current file'], ['选定模块', 'Selected module'], ['整个工程', 'Project']] },
        { id: 'file', label: ['当前文件', 'Current file'], value: 'entry/src/main/ets/pages/Gallery.ets', required: true },
        { id: 'api', label: ['目标 API', 'Target API'], kind: 'select', value: '26', options: [{ value: '20', label: ['API20', 'API20'] }, { value: '26', label: ['API26', 'API26'] }] },
        { id: 'excluded', label: ['排除路径', 'Excluded paths'], value: 'build/**', note: ['排除配置作为输入身份的一部分。', 'Exclusions are part of input identity.'] }
      ]), context], [action(['开始检查', 'Start check'], 'run', { target: 'check-running', result: 'check-result', primary: true }), nav(['最近结果', 'Recent result'], 'check-result')]),
    board('check-running', ['正在检查', 'Checking'], ['检查与修复', 'Scan & fix'], 'TaskResultPanel.kt',
      ['逐文件处理；可以返回并在后台继续。', 'Processing each file; return while the task continues in the background.'],
      [steps([['读取工程与范围', 'Read project and scope'], ['核对输入与 SDK 身份', 'Verify input and SDK identity'], ['扫描与证据登记', 'Scan and register evidence'], ['汇总覆盖及缺口', 'Summarize coverage and gaps']]), coverage],
      [action(['取消检查', 'Cancel check'], 'cancel'), nav(['返回输入', 'Return to input'], 'check-form')]),
    board('check-result', ['检查结果', 'Check results'], ['检查与修复', 'Scan & fix'], 'CheckPanels.kt',
      ['优先核实大图解码风险；其余发现逐项对应源码与验证方法。', 'Review the image decode risk first; each finding retains its source and verification method.'],
      [coverage, note(['缺口', 'Gap'], ['运行时图片尺寸尚未提供；静态风险不能直接等同于内存泄漏。', 'Runtime image dimensions are missing; a static risk is not a memory leak conclusion.']),
        rows(['发现与证据', 'Findings and evidence'], findings)],
      [nav(['定位首要发现', 'Open primary finding'], 'check-detail', true), action(['复扫', 'Recheck'], 'run', { target: 'check-running', result: 'check-result' }), action(['撤销修复', 'Undo fix'], 'undo'), action(['导出报告', 'Export report'], 'export')]),
    board('check-detail', ['发现详情', 'Finding details'], ['检查与修复', 'Scan & fix'], 'EvidencePanel.kt',
      ['大图解码未限定尺寸 · Gallery.ets:42。先核实原图，再预览局部修复。', 'Unbounded image decode · Gallery.ets:42. Verify the original dimensions before previewing a local fix.'],
      [metrics([[['严重度', 'Severity'], 'Medium'], [['适用目标', 'Target'], 'API26'], [['依据', 'Evidence'], '2']]),
        code('41  Column() {\n42    Image($r("app.media.cover"))\n43      .width(80).height(80)\n44  }'),
        rows(['证据', 'Evidence'], [findings[0], { title: ['SDK 成员声明', 'SDK member declaration'], meta: 'image.d.ts · sourceSize · hash: illustrative-sdk', note: ['声明可用只说明接口适用，实际像素仍需核对。', 'An available declaration confirms API applicability, not actual pixel dimensions.' ] }]),
        note(['验证方法', 'How to verify'], ['对照设置前后相同场景的解码和内存采样；保留原输入和操作路径。', 'Compare decode and memory samples in the same scene, retaining input and interaction identity.'])],
      [nav(['预览修复', 'Preview fix'], 'fix-preview', true), action(['定位源码', 'Locate source'], 'copy'), nav(['查看完整报告', 'Read full report'], 'report-dialog')]),
    board('fix-preview', ['修复预览', 'Fix preview'], ['检查与修复', 'Scan & fix'], 'CheckPanels.kt',
      ['先审查差异，确认后才应用。输入变化或后续编辑会阻止旧预览覆盖。', 'Review the diff before approval. Changed input or later edits block an outdated preview.'],
      [code('- Image($r("app.media.cover")).width(80).height(80)\n+ Image($r("app.media.cover")).sourceSize({ width: 80, height: 80 }).width(80).height(80)'),
        note(['范围与身份', 'Scope and identity'], ['仅 Gallery.ets 的所选表达式；当前输入哈希必须与预览一致。本画板不会实际改动文件。', 'Only the selected Gallery.ets expression; the current input hash must match the preview. This board never edits a real file.'])],
      [action(['确认应用', 'Apply reviewed fix'], 'apply', { result: 'check-result', primary: true }), action(['取消预览', 'Cancel preview'], 'cancel'), nav(['返回详情', 'Back to finding'], 'check-detail')]),
    board('fault-form', ['分析故障', 'Analyze a fault'], ['故障与补证', 'Faults & evidence'], 'FaultPanels.kt',
      ['导入日志，核对事件与证据来源。无模型也能生成基础复现报告。', 'Import logs and verify event provenance. A basic reproduction report is available without a model.'],
      [form([{ id: 'log', label: ['日志文件', 'Log file'], value: 'faults/illustrative-jscrash.txt', required: true },
        { id: 'symptom', label: ['现象与操作', 'Symptom and steps'], kind: 'textarea', value: '打开相册 → 进入详情 → 点击封面后退出', required: true },
        { id: 'ai', label: ['使用可选模型复核', 'Use an optional model for review'], kind: 'check', value: false, note: ['默认关闭；无引用不生成确定根因。', 'Off by default; no definitive cause without supporting citations.'] }]), context],
      [action(['开始分析', 'Analyze'], 'run', { target: 'fault-running', result: 'fault-result', primary: true })]),
    board('fault-running', ['正在分析故障', 'Analyzing fault'], ['故障与补证', 'Faults & evidence'], 'TaskResultPanel.kt',
      ['解析错误与堆栈，核对版本和源码，再列出缺口。', 'Parse the error and stack, verify versions and source, then list gaps.'],
      [steps([['识别 JS / Native / Freeze 类型', 'Identify JS / Native / Freeze'], ['提取错误与线程证据', 'Extract error and thread evidence'], ['核对符号及源码身份', 'Verify symbols and source identity'], ['生成复现报告与补证入口', 'Create reproduction report and evidence options']])],
      [action(['取消分析', 'Cancel analysis'], 'cancel'), nav(['返回输入', 'Return to input'], 'fault-form')]),
    board('fault-result', ['故障报告', 'Fault report'], ['故障与补证', 'Faults & evidence'], 'FaultPanels.kt',
      ['错误已定位到页面回调，源码版本尚缺，当前保留根因候选。', 'The error is located in a page callback; source version is missing, so the cause remains a candidate.'],
      [metrics([[['证据', 'Evidence'], '4'], [['缺口', 'Gaps'], '2'], [['模型', 'Model'], 'Off']]),
        rows(['事件与复现', 'Event and reproduction'], [
          { title: ['错误信息', 'Error'], meta: 'TypeError · illustrative-event-01', note: ['Cannot read properties of undefined · 点击封面', 'Cannot read properties of undefined · cover clicked'] },
          { title: ['首要位置', 'Primary position'], meta: 'entry/src/main/ets/pages/Gallery.ets:42', note: ['堆栈位置待源码哈希复核。', 'Stack location awaits source hash verification.'], target: 'check-detail' },
          { title: ['复现条件', 'Reproduction conditions'], note: ['相册进入详情，再点击未加载完的封面。', 'Open photo details and click a cover before loading completes.'] },
          { title: ['已有材料', 'Available material'], note: ['错误消息、操作步骤与截断堆栈。', 'Error message, steps and a truncated stack.'] },
          { title: ['缺少材料', 'Missing material'], note: ['同版本源码与完整 FaultLog。', 'Matching source and a complete FaultLog.'], target: 'fault-supplement' },
          { title: ['根因候选', 'Cause candidate'], note: ['回调读取尚未就绪对象，未确认唯一根因。', 'A callback may read an object before initialization; the unique cause is unverified.'] },
          { title: ['建议验证', 'Verification'], note: ['记录加载状态，并用相同操作复跑。', 'Record loading state and replay the same steps.'] },
          { title: ['安全边界', 'Boundary'], note: ['未提供材料保持缺证，不代替真实重现。', 'Missing material stays missing; this does not replace a real reproduction.'] }
        ])], [nav(['补充证据', 'Add evidence'], 'fault-supplement', true), action(['重新分析', 'Analyze again'], 'run', { target: 'fault-running', result: 'fault-result' }), action(['导出复现报告', 'Export reproduction report'], 'export')]),
    board('fault-supplement', ['补充原事件证据', 'Supplement the same event'], ['故障与补证', 'Faults & evidence'], 'FaultPanels.kt',
      ['材料关联同一事件，不创建无来源的新结论。', 'Evidence belongs to the same event and never creates an unsupported conclusion.'],
      [form([{ id: 'event', label: ['关联事件', 'Related event'], value: 'illustrative-event-01', required: true },
        { id: 'source', label: ['源码或符号文件', 'Source or symbol file'], value: 'entry/src/main/ets/pages/Gallery.ets', required: true },
        { id: 'faultlog', label: ['完整日志', 'Complete log'], value: 'faults/illustrative-jscrash-full.txt', required: true },
        { id: 'steps', label: ['追加观察', 'Additional observation'], kind: 'textarea', value: '封面尚未就绪时快速点击，正常加载后未出现。' }]),
        note(['返回保留', 'Preserved on return'], ['取消会保留输入，原报告和缺口继续可读。', 'Cancellation preserves input; the original report and gaps remain readable.'])],
      [action(['补证并复查', 'Supplement and recheck'], 'run', { target: 'fault-running', result: 'fault-result', primary: true }), action(['取消补证', 'Cancel supplementation'], 'cancel'), nav(['返回原事件', 'Return to event'], 'fault-result')]),
    board('docs', ['组件与方法文档', 'Component & method docs'], ['文档与示例', 'Docs & examples'], 'DocsPanels.kt',
      ['从真实入口生成文档；每个示例单独标记编译状态。', 'Generate docs from actual entries; track compilation for each example.'],
      [form([{ id: 'module', label: ['模块范围', 'Module scope'], value: 'entry', required: true }, { id: 'name', label: ['名称筛选', 'Name filter'], value: '' }]),
        rows(['公共组件与方法', 'Public components and methods'], ['PhotoCard', 'GalleryHeader', 'FilterBar', 'ImagePreview', 'FilePicker', 'StatusBanner', 'CaptureButton', 'formatEvidence'].map((name, index) => ({ title: [name, name], meta: `entry/src/main/ets/components/${name}.ets · ${index === 0 ? '2 examples' : '1 example'}`, note: ['参数、用途、适用版本与编译回执。', 'Parameters, purpose, applicability and compilation receipt.'], target: 'docs-detail' })))],
      [action(['生成文档', 'Generate docs'], 'run', { target: 'docs-running', result: 'docs-detail', primary: true }), nav(['预览站点', 'Preview site'], 'docs-preview')]),
    board('docs-detail', ['PhotoCard 文档', 'PhotoCard documentation'], ['文档与示例', 'Docs & examples'], 'DocsPanels.kt',
      ['PhotoCard 展示封面与说明。编译失败只点名对应示例，不隐藏其他结果。', 'PhotoCard displays the cover and caption. A compilation failure names only the affected example.'],
      [metrics([[['公共入口', 'Public entries'], '1'], [['示例', 'Examples'], '2'], [['实编回执', 'Compile receipts'], 'Pending']]),
        code('@ComponentV2\nexport struct PhotoCard {\n  @Param caption: string = "";\n  build() { Text(this.caption) }\n}'),
        rows(['参数与示例', 'Parameters and examples'], [{ title: ['caption: string', 'caption: string'], note: ['封面说明，默认空文本。', 'Cover caption; defaults to an empty string.'] }, { title: ['基础使用', 'Basic usage'], meta: 'PhotoCard({ caption: "河谷" })', note: ['评审示例，真实编译待执行。', 'Illustrative example; real compilation is pending.'], target: 'docs-preview' }, { title: ['长说明与字号', 'Long caption and font size'], note: ['需要窄窗和实际宿主编译验证。', 'Requires narrow-window and actual host compilation checks.'], target: 'docs-preview' }])],
      [nav(['预览示例', 'Preview example'], 'docs-preview', true), action(['验证示例', 'Verify example'], 'run', { target: 'docs-running', result: 'docs-detail' }), nav(['导出选项', 'Export options'], 'docs-export')]),
    board('docs-running', ['生成与编译', 'Generate & compile'], ['文档与示例', 'Docs & examples'], 'TaskResultPanel.kt',
      ['生成与实编分开计状态，进度关联同一份输入。', 'Generation and compilation have separate states tied to the same input.'],
      [steps([['核对公共入口', 'Verify public entries'], ['生成参数与用途', 'Generate parameters and purpose'], ['编译每份示例', 'Compile each example'], ['保存回执与过期状态', 'Retain receipts and stale status']])],
      [action(['取消', 'Cancel'], 'cancel'), nav(['返回文档', 'Back to docs'], 'docs')]),
    board('docs-preview', ['文档与示例预览', 'Docs & example preview'], ['文档与示例', 'Docs & examples'], 'DocumentPreviewController.kt',
      ['预览与文档使用同一身份；宿主嵌入预览缺失时保留离线站点入口。', 'Preview and docs share one identity; an offline site remains available when embedded preview is missing.'],
      [note(['PhotoCard', 'PhotoCard'], ['河谷 · 一张照片，清晰说明。这里仅为文本组件的评审示意。', 'River valley · A photo with a clear caption. This is a text-component design illustration.']), code('PhotoCard({ caption: "河谷 · 清晨" })'),
        note(['编译状态', 'Compilation status'], ['未执行真实编译，不以预览可见代替实编回执。', 'Real compilation has not run. A visible preview does not replace its receipt.'])],
      [nav(['明确导出目标', 'Choose export target'], 'docs-export', true), nav(['返回详情', 'Back to detail'], 'docs-detail')]),
    board('docs-export', ['导出文档', 'Export docs'], ['文档与示例', 'Docs & examples'], 'DocsPanels.kt',
      ['确认范围、输出目标与未编译示例，再导出。', 'Confirm scope, destination and uncompiled examples before exporting.'],
      [form([{ id: 'target', label: ['输出目录', 'Output directory'], value: '.quallens/exports/docs', required: true }, { id: 'format', label: ['格式', 'Format'], kind: 'select', value: '离线 HTML', options: [['离线 HTML', 'Offline HTML'], ['Markdown', 'Markdown']] }]),
        note(['包含内容', 'Included content'], ['8 个公共入口、9 份示例及编译状态。未编译示例明确标注，不自动发布站点。', '8 public entries, 9 examples and compilation status. Uncompiled examples stay marked; no site is published automatically.'])],
      [action(['导出评审示例', 'Export design example'], 'export', { primary: true }), nav(['返回文档', 'Back to docs'], 'docs')]),
    board('components', ['组件与状态', 'Components & states'], ['设计系统', 'Design system'], 'WorkbenchStyles.kt',
      ['两端消费统一语义，具体令牌由实际宿主适配。', 'Both hosts share semantics; actual host adapters supply their tokens.'],
      [metrics([[['按钮圆角', 'Button radius'], '6 px'], [['间距基准', 'Spacing unit'], '4 px'], [['正文', 'Body'], '13 px'], [['主题', 'Themes'], '3']]),
        form([{ id: 'text', label: ['文本输入与焦点', 'Text input and focus'], value: '输入内容会保留', required: true }, { id: 'select', label: ['选择器', 'Selector'], kind: 'select', options: [['第一项', 'First option'], ['第二项', 'Second option']] }, { id: 'switch', label: ['开关', 'Switch'], kind: 'check', value: true }]),
        rows(['组件规范', 'Component specifications'], ['按钮 / Button', '输入 / Input', 'Chip / Tab', '状态横幅 / Status banner', '列表 / Table', '空态与恢复 / Empty & recovery', '代码与 Markdown / Code & Markdown', '对话框与 Toast / Dialog & Toast'].map(title => ({ title: [title, title], note: ['统一字号、间距、颜色与焦点；通过顶部状态选择器检查异常分支。', 'Shared typography, spacing, color and focus. Inspect exception branches with the state selector.'] }))),
        code('Code block: long paths and wide code scroll here.\nentry/src/main/ets/components/a/long/nested/path/Component.ets'),
        note(['可检视矩阵', 'Inspectable matrix'], ['260/320/460/600/920/1440；100/125/150%；中英文；浅、深、高对比。宿主键盘与令牌仍需独立验收。', '260/320/460/600/920/1440; 100/125/150%; Chinese/English; light/dark/high contrast. Host keyboard behavior and tokens require separate acceptance.'])],
      [nav(['进入检查路径', 'Open scan journey'], 'check-form', true), action(['打开确认弹窗', 'Open confirmation'], 'apply', { result: 'components' }), action(['显示提示', 'Show notification'], 'save')])
  ];
  window.QL_BOARDS_CORE = boards;
})();
