(() => {
  'use strict';

  // 仅登记评审数据；渲染、草稿、导航和模拟任务全部由现有 app.js 承担。
  const ui = 'adapters/deveco/src/main/kotlin/io/quallens/ui/';
  const service = 'adapters/deveco/src/main/kotlin/io/quallens/service/';
  const core = 'packages/core/src/';
  const sources = {
    review: `${ui}DesignPanels.kt`, design: `${core}ui-design/ui-design.ts`,
    component: `${service}ComponentPreview.kt`, native: `${ui}NativeComponentDialog.kt`,
    gallery: `${ui}AppGalleryPanels.kt`, galleryResult: `${ui}AppGalleryResultPanel.kt`,
    assets: `${core}assets/assets-types.ts`, runtime: `${ui}SecondaryPages.kt`,
    tools: `${ui}ToolCatalog.kt`, settings: `${ui}PreferencesPanel.kt`,
    diagnostics: `${ui}DiagnosticsDialog.kt`, approval: `${ui}ApprovalPanel.kt`,
    preview: `${ui}HtmlPreviewController.kt`, skills: 'packages/core/resources/skills/catalog.json'
  };
  const groups = {
    review: ['设计审阅', 'Design review'], design: ['UI 设计与组件', 'UI design & components'],
    gallery: ['上架审核', 'AppGallery review'], assets: ['宣传素材', 'Store assets'],
    runtime: ['运行与分析', 'Run & analyze'], settings: ['设置', 'Settings'],
    dialogs: ['弹窗与权限边界', 'Dialogs & permission boundaries']
  };
  const B = (id, title, group, source, summary, blocks, actions) =>
    ({ id, host: 'ide', title, group, source, summary, blocks, actions });
  const N = (title, text) => ({ type: 'note', title, text });
  const R = (title, items) => ({ type: 'rows', title, items });
  const F = (title, fields) => ({ type: 'form', title, fields });
  const M = items => ({ type: 'metrics', items });
  const S = (title, items) => ({ type: 'steps', title, items });
  const C = (title, text) => ({ type: 'code', title, text });
  const item = (title, meta, note, target) => ({ title, meta, note, ...(target ? { target } : {}) });
  const field = (id, label, value, extra = {}) => ({ id, label, value, ...extra });
  const choice = (value, zh, en) => ({ value, label: [zh, en] });
  const select = (id, label, value, options, extra = {}) => field(id, label, value, { kind: 'select', options, ...extra });
  const go = (label, target, primary = false) => ({ label, kind: 'navigate', target, primary });
  const act = (label, kind) => ({ label, kind });
  const run = (label, target, result) => ({ label, kind: 'run', target, result, primary: true });
  const simulated = N(['评审边界', 'Review boundary'],
    ['以下为基于源码契约的示例数据，不是扫描、模型、设备或商店审核结果。状态可由顶部控制台切换；不会写入产品。',
      'Source-contract examples, not scan, model, device or store-review results. Inspect states using the top console; the product is not modified.']);
  const draftOnly = N(['保存与关闭', 'Save & close'],
    ['保存仅保留本页评审草稿，不提交产品配置。返回保留草稿；现有壳不实现原生弹窗的取消丢弃语义。',
      'Save retains this review draft only, not product settings. Back keeps the draft; native discard-on-cancel behavior is not implemented by this shell.']);
  const exportOnly = N(['输出边界', 'Output boundary'],
    ['本稿的导出按钮仅下载画板来源与状态摘要 JSON，不输出原生报告、HTML、图片或源码文件。下方产物名称为真实契约，内容为示例。',
      'Export downloads board-source and status summary JSON only, not native reports, HTML, images or source files. Artifact names follow the real contract; contents are illustrative.']);
  const settingsTabs = {
    type: 'tabs', title: ['设置分区', 'Settings sections'], items: [
      { label: ['常规', 'General'], target: 'settings-general' },
      { label: ['模型', 'Models'], target: 'ide-settings-models' },
      { label: ['记忆', 'Memory'], target: 'settings-memory' },
      { label: ['技能 · 源码页签', 'Skills · native tab'], target: 'ide-settings-skills' },
      { label: ['规则 · 源码页签', 'Rules · native tab'], target: 'ide-settings-rules' }
    ]
  };

  // 规则 ID、检测方式和建议来自真实注册表；不编造本工程命中位置或实测数值。
  const designFindings = [
    item(['源码硬编码颜色', 'Hardcoded source colors'], ['DESIGN-HARDCODED-COLOR · 中 · static', 'DESIGN-HARDCODED-COLOR · Medium · static'],
      ['核对语义资源引用；品牌色集中维护，不能把所有固定色一律判错。', 'Check semantic-resource references; centralize brand colors without rejecting every fixed color.']),
    item(['颜色 Token 使用外观命名', 'Appearance-based color token names'], ['DESIGN-TOKEN-NAMING · 低 · heuristic', 'DESIGN-TOKEN-NAMING · Low · heuristic'],
      ['red / gray 等名称是候选；结合用途确认 text_primary 等角色。', 'Names such as red / gray are candidates; confirm semantic roles such as text_primary.']),
    item(['固定颜色缺少深色覆盖', 'Missing dark color overrides'], ['DESIGN-DARK-COLOR-MISSING · 中 · resource', 'DESIGN-DARK-COLOR-MISSING · Medium · resource'],
      ['对照 base/dark 同名资源；固定不变可能是设计意图，需人工判断。', 'Compare matching base/dark resources; an intentionally fixed color requires human review.']),
    item(['语义颜色对比度不足', 'Insufficient semantic-color contrast'], ['DESIGN-CONTRAST · 高 · resource', 'DESIGN-CONTRAST · High · resource'],
      ['正文基线 4.5:1；静态 Token 计算不能代替透明材质上的最终像素测量。', 'Body-text baseline: 4.5:1. Static token calculations do not replace final-pixel measurements over materials.']),
    item(['存量 V1 状态装饰器', 'Legacy V1 state decorators'], ['DESIGN-V1-STATE · 中 · static', 'DESIGN-V1-STATE · Medium · static'],
      ['新增页面使用 V2；存量迁移先评估状态与生命周期，不能直接批量替换。', 'Use V2 for new pages; assess state and lifecycle before migrating existing decorators.']),
    item(['字号使用固定布局单位', 'Fixed layout units for text'], ['DESIGN-FONT-SCALE · 中 · heuristic', 'DESIGN-FONT-SCALE · Medium · heuristic'],
      ['检查 vp/px、系统排版与 maxFontScale；保留大字和长文本复验入口。', 'Review vp/px, system typography and maxFontScale; verify large fonts and long text.']),
    item(['字号低于设备底线', 'Text below the device minimum'], ['DESIGN-FONT-MINIMUM · 高 · heuristic', 'DESIGN-FONT-MINIMUM · High · heuristic'],
      ['手机/折叠/平板 8、电脑/穿戴 10、智慧屏 14；这是设备底线，不是推荐正文字号。', 'Minimums: phone/foldable/tablet 8, PC/wearable 10, TV 14; these are floors, not recommended body sizes.']),
    item(['交互热区偏小', 'Small interaction targets'], ['DESIGN-TOUCH-TARGET · 中 · heuristic', 'DESIGN-TOUCH-TARGET · Medium · heuristic'],
      ['内部底线 40vp，推荐 48vp；扩大可命中区域，不只是放大图标。', 'Internal floor: 40vp; recommendation: 48vp. Enlarge the hit region, not only the icon.']),
    item(['交互节点缺少无障碍名称', 'Missing accessible interaction names'], ['DESIGN-A11Y-NAME · 高 · heuristic', 'DESIGN-A11Y-NAME · High · heuristic'],
      ['静态可读名称只是一层证据；仍需读屏验证角色、状态、顺序与操作。', 'Static readable names are one evidence layer; verify roles, states, order and actions with a screen reader.'])
  ];
  const breakpoints = [
    ['WIDTH_XS', '宽度 XS', 'Width XS', '< 320vp', '紧凑单列，避免横向溢出', 'Compact single column; avoid horizontal overflow'],
    ['WIDTH_SM', '宽度 SM', 'Width SM', '320–600vp', '手机竖屏单列', 'Single column for portrait phones'],
    ['WIDTH_MD', '宽度 MD', 'Width MD', '600–840vp', '折叠展开与小平板，可增列', 'Expanded foldables and small tablets may add columns'],
    ['WIDTH_LG', '宽度 LG', 'Width LG', '840–1440vp', '平板横屏与电脑窗口分栏', 'Split columns for landscape tablets and PC windows'],
    ['WIDTH_XL', '宽度 XL', 'Width XL', '≥ 1440vp', '宽屏限宽阅读，利用侧栏', 'Bound reading width and use a sidebar on large screens'],
    ['HEIGHT_SM', '高度 SM', 'Height SM', 'height / width < 0.8', '横屏或矮窗口压缩纵向装饰', 'Reduce vertical decoration in landscape or short windows'],
    ['HEIGHT_MD', '高度 MD', 'Height MD', 'height / width 0.8–1.2', '接近方形窗口', 'Near-square windows'],
    ['HEIGHT_LG', '高度 LG', 'Height LG', 'height / width ≥ 1.2', '竖屏长窗口保留滚动和底部操作', 'Preserve scrolling and bottom actions in tall portrait windows']
  ].map(([id, zh, en, range, hintZh, hintEn]) => item([zh, en], [`${id} · ${range}`, `${id} · ${range}`],
    [`${hintZh}。来源 design-system/index.ts；仅展示规则槽，未采集覆盖证据。`,
      `${hintEn}. Source: design-system/index.ts; rule-slot display only, without captured coverage evidence.`]));
  const galleryFindings = [
    item(['登录通道与测试账号', 'Login and test access'], ['AG-UR-01 · metadata · 材料缺口', 'AG-UR-01 · metadata · Material gap'],
      ['需确认开放注册或有效测试账号；本稿不收集账号和密码。', 'Confirm registration or valid test access; this board collects no accounts or passwords.']),
    item(['举报与投诉入口', 'Report and complaint entry'], ['AG-UR-02 · heuristic · 待确认', 'AG-UR-02 · heuristic · Candidate'],
      ['反馈不等于举报；核对适用服务、入口可达性与处理链路。', 'Feedback is not reporting; verify applicability, entry reachability and handling.']),
    item(['提交与安装身份不一致', 'Submission and installed identity mismatch'], ['AG-UR-08 · metadata · 待设备', 'AG-UR-08 · metadata · Device review'],
      ['名称、素材与包配置应同步；最终桌面图标需真机核验。', 'Keep names, assets and package configuration aligned; verify the installed icon on a device.']),
    item(['素材与功能不符', 'Store information differs from features'], ['AG-INFO-01 · heuristic / ai · 待确认', 'AG-INFO-01 · heuristic / ai · Candidate'],
      ['核对简介、版本特性、截图与实际功能；AI 文案复核不能代替体验审核。', 'Match descriptions, release features and screenshots to real functions; AI review does not replace product testing.']),
    item(['截图规范', 'Screenshot requirements'], ['AG-INFO-02 · static · 材料缺口', 'AG-INFO-02 · static · Material gap'],
      ['需图片格式、尺寸、数量与重复性证据；内容规范另行人工核验。', 'Supply image-format, dimension, count and duplicate checks; review content requirements separately.']),
    item(['素材含个人身份信息', 'Personal data in store assets'], ['AG-INFO-08 · heuristic / ai · 待确认', 'AG-INFO-08 · heuristic / ai · Candidate'],
      ['逐张排查截图与文案中的个人信息；示例中不填真实敏感数据。', 'Inspect every screenshot and caption for personal data; examples contain no real sensitive information.']),
    item(['同意前收集信息权限', 'Data access before privacy consent'], ['AG-PR-01 · heuristic · 待运行证据', 'AG-PR-01 · heuristic · Runtime evidence needed'],
      ['首启日志、SDK 调用栈与同意时序需关联；静态候选不等于确认违规。', 'Correlate first-launch logs, SDK stacks and consent timing; a static candidate is not a confirmed violation.']),
    item(['权限场景与最小化', 'Permission necessity and declarations'], ['AG-PR-02 · static · 待业务确认', 'AG-PR-02 · static · Business review needed'],
      ['复核权限用途场景、必要性与后台行为；无权限声明不自动证明合规。', 'Review purpose, necessity and background behavior; no permission declaration does not automatically prove compliance.']),
    item(['隐私政策完整性', 'Privacy policy completeness'], ['AG-PR-05 · heuristic · 材料缺口', 'AG-PR-05 · heuristic · Material gap'],
      ['补齐类型、目的、方式、范围及静默后台处理说明。', 'Document data types, purposes, methods, scope and silent background processing.']),
    item(['提交、桌面、最近任务图标', 'Store, desktop and mission icons'], ['AG-FL-07 · metadata / static · 待设备', 'AG-FL-07 · metadata / static · Device review'],
      ['三者需一致；启动页图标不能代替最近任务图标。', 'All three must match; the launch-screen icon does not substitute for the recent-mission icon.'])
  ];
  const shotPages = [
    ['对话复盘', 'Conversation review', 'conversation'], ['照片证据', 'Photo evidence', 'evidence'],
    ['知识实践', 'Knowledge practice', 'knowledge'], ['本地设置', 'Local settings', 'settings']
  ];
  const shotRows = shotPages.flatMap(([zh, en, slug], index) => ['light', 'dark'].map(theme =>
    item([`第 ${index + 1} 页 · ${zh}`, `Page ${index + 1} · ${en}`],
      [theme === 'light' ? '浅色截图 · shots' : '深色截图 · darkShots', theme === 'light' ? 'Light screenshot · shots' : 'Dark screenshot · darkShots'],
      [`示例引用 screenshots/${slug}-${theme}.png；按页序配对，未读取或生成该图片。`,
        `Example reference screenshots/${slug}-${theme}.png; paired by page order. The image was not read or generated.`])));
  const variants = [
    ['phone', '手机', 'Phone', 1080, 1920], ['tablet', '平板', 'Tablet', 1920, 1280], ['pc', '电脑', 'PC', 1920, 1080]
  ].flatMap(([device, zh, en, width, height]) => shotPages.flatMap(([pageZh, pageEn], index) => ['light', 'dark'].map(theme =>
    item([`${zh} · 第 ${index + 1} 页 · ${pageZh}`, `${en} · Page ${index + 1} · ${pageEn}`],
      [`${width} × ${height} · ${theme} · poster`, `${width} × ${height} · ${theme} · poster`],
      [`${device} / page ${index + 1} / ${theme}：同页深浅各一张，示例规格；PNG 与栅格校验尚未执行。`,
        `${device} / page ${index + 1} / ${theme}: separate light/dark outputs for this page. Specification only; PNG and raster checks were not run.`],
      'ide-artifact-dialog'))));
  const toolEntries = [
    ['deep.sourcemap', '还原 JS 崩溃位置', 'Restore JS crash locations', '日志 + SourceMap；可选构建清单与 nameCache', 'Log + SourceMap; optional build manifest and nameCache'],
    ['deep.freeze', '分析卡死日志', 'Analyze freeze logs', '诊断资料；原始文件保持不变', 'Diagnostic input; preserve original files'],
    ['deep.fd', '分析句柄增长', 'Analyze file descriptors', '输入、可选基线与采集条件', 'Input, optional baseline and capture conditions'],
    ['deep.heap', '查看内存持有链', 'Inspect heap retaining paths', '可选对象 ID；下面提供此工具的表单示例', 'Optional node IDs; a form example for this tool is provided below'],
    ['deep.trace', '分析帧耗时', 'Analyze frame timing', '可选 PID、帧预算与同条件基线', 'Optional PID, frame budget and matched baseline'],
    ['govern.impact', '变更影响与回归', 'Change impact & regression', '当前产品、可选变更文件', 'Current product, optional changed files'],
    ['govern.tests', '测试质量', 'Test quality', '可选变更文件与测试报告', 'Optional changed files and test report'],
    ['govern.privacy', '隐私与权限', 'Privacy & permissions', '当前产品、可选检查报告', 'Current product, optional check report'],
    ['govern.size', '构建与包体', 'Build & package size', 'HAP/HSP、基线包及报告', 'HAP/HSP, baseline archive and report'],
    ['govern.dependencies', '依赖与 API', 'Dependencies & APIs', '产品范围的只读检查', 'Read-only checks within product scope'],
    ['govern.accessibility', '无障碍与本地化', 'Accessibility & localization', '可选目标语言列表', 'Optional target-locale list'],
    ['govern.lifecycle', '资源生命周期', 'Resource lifecycle', '可选生命周期实测报告', 'Optional lifecycle measurement report'],
    ['govern.power', '功耗与后台', 'Power & background', '可选报告与同条件基线', 'Optional report and matched baseline'],
    ['govern.release-config', '发布混淆配置', 'Release obfuscation config', '当前产品只读配置检查', 'Read-only product configuration checks'],
    ['govern.multidevice', '多设备适配', 'Multi-device adaptation', '未采集设备证据时明确缺口', 'Expose gaps when device evidence is absent'],
    ['govern.app-config', '应用配置', 'App configuration', '检查产品与模块声明', 'Check product and module declarations'],
    ['govern.migration', '状态管理迁移', 'State migration', '只读迁移评估，不批量改源码', 'Read-only migration assessment, no bulk edits'],
    ['govern.architecture', '架构分层', 'Architecture', '当前产品分层与依赖证据', 'Product layering and dependency evidence'],
    ['govern.web-security', 'Web 安全', 'Web security', '工程内 Web 相关边界', 'Project-local Web boundaries'],
    ['quality.devecoCheck', '官方静态检查', 'Official static checks', 'both / lint / arkts；需 CLI', 'both / lint / arkts; requires CLI'],
    ['quality.devecoCompat', 'API 兼容性定位', 'API compatibility locations', '源/目标 SDK 版本；需 CLI', 'Source/target SDK versions; requires CLI'],
    ['heavy.status', '重型分析工具状态', 'Heavy analyzer status', '随包脚本、Python 与平台支持', 'Bundled scripts, Python and platform support'],
    ['heavy.heap', 'Heap 快照聚类', 'Heap clustering', 'single / batch / multi', 'single / batch / multi'],
    ['heavy.compare', 'Heap 版本对比', 'Heap version comparison', '基线与 standard / experimental', 'Baseline and standard / experimental'],
    ['heavy.native', 'Native 崩溃提取', 'Native crash extraction', '诊断资料，只读提取', 'Diagnostic input, read-only extraction'],
    ['heavy.hilog', '提取故障 HiLog', 'Extract faultlog HiLog', '从已有故障资料提取', 'Extract from existing fault input'],
    ['heavy.rawheap', 'Rawheap 转快照', 'Convert rawheap', '已有 rawheap；不声明转换成功', 'Existing rawheap; no success claim here'],
    ['heavy.nativeStacks', '对象关联 Native 栈', 'Heap object native stacks', '八字段快照、hook DB、文本地址映射', 'Eight-field snapshot, hook DB, text address map'],
    ['heavy.symbolize', 'Native 地址符号化', 'Symbolize native address', '需本机 DevEco LLVM', 'Requires local DevEco LLVM'],
    ['heavy.matchSo', '核对 SO Build ID', 'Verify SO build ID', '需本机 llvm-readelf', 'Requires local llvm-readelf'],
    ['device.list', '已连接设备', 'Connected devices', '只读设备目录；本稿不查询', 'Read-only device catalog; not queried here'],
    ['emulator.list', '已有模拟器', 'Existing emulators', '列出现有实例，不下载镜像', 'List existing instances, no image download'],
    ['emulator.start', '启动模拟器', 'Start emulator', '已停止实例；需任务绑定审批', 'Stopped instance; requires task-bound approval'],
    ['emulator.stop', '停止模拟器', 'Stop emulator', '运行中实例；需审批，不清数据', 'Running instance; approval required, no data clearing'],
    ['device.logs', '采集应用日志', 'Capture app logs', '设备、应用、级别、时间；观察最多 300 秒', 'Device, app, level, time; follow up to 300 seconds']
  ];
  const toolRows = toolEntries.map(([id, zh, en, hintZh, hintEn]) => item([zh, en], [id, id], [hintZh, hintEn],
    id === 'deep.heap' ? 'ide-analysis-form' : undefined));
  const modelChecks = [
    item(['模型数量', 'Catalog size'], ['最多 16 个', 'Up to 16 models'], ['达到上限后不新增；不要以重复空卡充数。', 'Do not add beyond the limit or pad the catalog with empty duplicates.']),
    item(['名称、地址与模型 ID', 'Name, endpoint and model ID'], ['显式确认', 'Explicit confirmation'], ['三个字段需合法；本稿地址留空且不发起请求。', 'All three must be valid; the endpoint stays empty here and no request is sent.']),
    item(['当前模型', 'Active model'], ['单一选择', 'Single selection'], ['只有有效保存才提交当前模型，草稿不改变产品。', 'Only a valid save commits the active model; drafts do not change the product.']),
    item(['协议与地址约束', 'Protocol and endpoint constraints'], ['local / deepseek / openai / anthropic', 'local / deepseek / openai / anthropic'], ['本机协议使用数字回环，远程协议使用安全地址；禁止嵌入凭据。', 'Local protocols use numeric loopback and remote protocols use secure addresses; never embed credentials.']),
    item(['凭据来源', 'Credential source'], ['default / env / keychain', 'default / env / keychain'], ['仅记录引用名称，不展示密钥；本稿不读凭据。', 'Store reference names only, never keys; this board reads no credentials.']),
    item(['原生工具调用', 'Native tool calling'], ['默认 / 启用 / 禁用', 'Default / Enabled / Disabled'], ['配置意图不等于已探测能力；测试结果变化后需重新确认。', 'Configuration intent is not detected capability; changed test results require review.']),
    item(['推理档位', 'Reasoning level'], ['默认 / off / low / medium / high / max', 'Default / off / low / medium / high / max'], ['协议必须支持覆盖档位；Anthropic 签名推理回放未开放。', 'The protocol must support the override; Anthropic signed-reasoning replay is unavailable.']),
    item(['上下文与输出预算', 'Context and output budgets'], ['contextTokens / maxOutputTokens', 'contextTokens / maxOutputTokens'], ['可选正整数；修改字段会使旧连接测试失效。', 'Optional positive integers; editing fields invalidates the previous connection test.'])
  ];
  const skillRows = [
    ['arkts-concurrency-taskpool-worker-skill', '并发与线程', 'Concurrency & threads', 'performance · scan', 'TaskPool / Worker / Sendable'],
    ['arkts-grammar-standards', 'ArkTS 语法规范', 'ArkTS grammar standards', 'arkts · scan', '.ets / struct / arkts-no-*'],
    ['arkts-runtime-fix', '运行时故障修复', 'Runtime fault repair', 'crash · crash', 'faultlog / hilog / hdc'],
    ['arkts-state-management-v2', '状态管理 V2', 'State management V2', 'arkts · scan', '@Local / @Param / @Monitor'],
    ['harmonyos-accessibility-aging', '无障碍与适老化', 'Accessibility & aging', 'ui · govern', 'accessibility / focus / contrast'],
    ['harmonyos-app-config', '应用与模块配置', 'Application & module configuration', 'config · govern', 'app.json5 / module.json5'],
    ['harmonyos-arkdata', '数据持久化', 'Data persistence', 'data · govern', 'ArkData / RDB / ResultSet'],
    ['harmonyos-arkui-common-events-attributes', '通用事件与属性', 'Common events & attributes', 'ui · scan', 'gesture / focus / deprecated']
  ].map(([id, zh, en, category, trigger]) => item([zh, en], [id, id],
    [`${category}；触发词：${trigger}。技能是知识依据，不构成执行权限。`, `${category}; triggers: ${trigger}. Skills provide knowledge, not execution permission.`]));

  // 运行与失败画板共用明确的返回入口；不增加定时器或自定义事件。
  const runningBoard = (id, title, group, source, input, result, steps) => B(id, title, group, source,
    ['本页展示进行中阶段；从表单启动时仅使用壳的本地延迟模拟，取消不会写入，返回保留输入。',
      'Shows the running phase. Starting from the form uses the shell\'s local delay only; cancellation writes nothing and back preserves input.'],
    [simulated, S(['处理阶段', 'Processing stages'], steps)],
    [act(['取消模拟', 'Cancel simulation'], 'cancel'), go(['返回输入', 'Back to input'], input), go(['查看结果画板', 'Inspect result board'], result)]);
  const failedBoard = (id, title, group, source, input, running, result, reason) => B(id, title, group, source,
    ['失败恢复示例：原输入和已有报告仍可阅读，缺失材料不能被成功提示掩盖。',
      'Failure-recovery example: input and existing reports remain readable; a success message must not hide missing evidence.'],
    [simulated, N(['阻塞原因', 'Blocker'], reason), S(['恢复顺序', 'Recovery sequence'], [
      ['返回同一表单补齐输入，不重建任务背景。', 'Return to the same form and supply missing input without rebuilding task context.'],
      ['重新核对来源身份与范围，再模拟重试。', 'Recheck source identity and scope before a simulated retry.'],
      ['顶部可切换失败、取消、缺证、过期或拒绝状态；这些不代表真实执行结果。', 'Use the console to inspect failed, cancelled, incomplete, stale or denied states; none represents a live execution result.']])],
    [go(['恢复原输入', 'Recover input'], input, true), run(['模拟重试', 'Simulate retry'], running, result), act(['清除失败展示', 'Reset failure view'], 'retry')]);

  window.QL_BOARDS_IDE = [
    B('design-form', ['设计审阅 · 范围', 'Design review · Scope'], groups.review, sources.review,
      ['读取当前产品的页面、主题与设计证据。优先核对覆盖，再讨论整改；不是 UI 设计生成入口。',
        'Read page, theme and design evidence for the current product. Review coverage before remediation; this is not UI-design generation.'], [
        simulated,
        N(['与原生入口的差异', 'Native-entry difference'], ['原生通过 /design-preview 启动，没有此独立表单。本画板为参数集中展示提案，字段不是已存在的独立控件。',
          'The native entry is /design-preview and has no standalone form. This board proposes a consolidated parameter view, not existing separate controls.']),
        F(['本轮审阅输入 · 展示提案', 'Review input · presentation proposal'], [
          field('product', ['当前产品', 'Current product'], 'entry', { required: true }),
          field('pages', ['页面范围说明', 'Page scope description'], '当前产品页面 / Current product pages', { kind: 'textarea' }),
          select('focus', ['优先阅读维度', 'Primary reading dimension'], 'coverage', [choice('coverage', '覆盖与缺口', 'Coverage & gaps'), choice('theme', '配色与主题', 'Palette & theme'), choice('findings', '问题组', 'Issue groups')]),
          field('baseline', ['抑制基线', 'Suppression baseline'], '', { note: ['使用抑制基线时不能直接复检对照；本稿不读取文件。', 'Suppression baselines restrict comparison; this board reads no files.'] })
        ]),
        R(['真实设计规则 · 阅读样例', 'Registered design rules · reading examples'], designFindings),
        N(['完成标准', 'Completion criteria'], ['报告包含页面、颜色、深色覆盖、问题组及运行验证缺口；真机、读屏、最终像素对比度和 ATS 仍单独验收。',
          'The report includes pages, colors, dark coverage, issue groups and runtime-evidence gaps. Device, screen-reader, final-pixel contrast and ATS acceptance remain separate.'])
      ], [run(['模拟设计审阅', 'Simulate design review'], 'ide-design-review-running', 'ide-design-review-result'), act(['保存评审草稿', 'Save review draft'], 'save'), go(['打开失败分支', 'Inspect failure branch'], 'ide-design-review-failure')]),
    runningBoard('ide-design-review-running', ['设计审阅 · 进行中', 'Design review · Running'], groups.review, sources.review,
      'design-form', 'ide-design-review-result', [
        ['读取当前产品、页面和资源声明。', 'Read current-product, page and resource declarations.'],
        ['组织颜色角色、深色映射与八档断点覆盖。', 'Organize color roles, dark mappings and eight breakpoint slots.'],
        ['按页面、规则、级别归并问题组。', 'Group findings by page, rule and severity.'],
        ['保留运行验证缺口，生成可复核报告。', 'Retain runtime-evidence gaps and prepare a traceable report.']]),
    B('ide-design-review-result', ['设计审阅 · 结论与证据', 'Design review · Outcome & evidence'], groups.review, sources.review,
      ['示例结论：规则阅读结构已展开，运行覆盖未采集；先确认高风险可读性与操作可达性，不把候选当作已确认缺陷。',
        'Example outcome: rule-reading structure is available, but runtime coverage is not captured. Prioritize readability and action reachability without treating candidates as confirmed defects.'], [
        simulated, M([[['规则样例', 'Rule examples'], '9'], [['断点槽', 'Breakpoint slots'], '8'], [['真实采集', 'Live captures'], '0'], [['宿主验收', 'Host acceptance'], '0']]),
        F(['原生阅读筛选 · 草稿展示', 'Native reading filters · draft view'], [
          field('page', ['页面', 'Page'], '全部 / All'), field('rule', ['规则', 'Rule'], '全部 / All'),
          select('severity', ['级别', 'Severity'], 'all', [choice('all', '全部', 'All'), choice('high', '高', 'High'), choice('medium', '中', 'Medium'), choice('low', '低', 'Low')])
        ]), N(['筛选边界', 'Filter boundary'], ['原生保留阅读筛选、展开项与滚动位置；本数据稿只保留表单草稿，不实际筛选下方记录。',
          'Native code retains filters, expanded items and scroll position. This data board retains field drafts but does not filter the records.']),
        R(['优先整改 · 真实规则示例', 'Priority remediation · registered-rule examples'], designFindings),
        R(['八档覆盖与待采集项', 'Eight coverage slots & capture gaps'], breakpoints), exportOnly
      ], [go(['打开完整报告', 'Open full report'], 'report-dialog', true), go(['复检范围与对照条件', 'Recheck scope & comparison conditions'], 'design-form'), go(['转到 UI 设计', 'Go to UI design'], 'ui-design-form'), act(['导出评审摘要 JSON', 'Export review-summary JSON'], 'export')]),
    failedBoard('ide-design-review-failure', ['设计审阅 · 失败与补证', 'Design review · Failure & evidence'], groups.review, sources.review,
      'design-form', 'ide-design-review-running', 'ide-design-review-result',
      ['示例阻塞：页面或资源声明不足，或复检缺少完整原报告与 reviewOptions。无对照资格时不能宣称“修复已复验”。',
        'Example blocker: insufficient page/resource declarations, or missing complete prior report and reviewOptions. Without comparison eligibility, do not claim a verified repair.']),

    B('ui-design-form', ['UI 设计 · 任务与风格', 'UI design · Task & direction'], groups.design, sources.design,
      ['通过 /design 表达目标用户、页面任务、内容与约束；模型提供结构化规格，HTML 由固定渲染器生成。',
        'Use /design to describe users, page tasks, content and constraints. Models provide structured specifications; a fixed renderer produces HTML.'], [
        simulated,
        F(['设计输入 · 原生参数展示提案', 'Design input · native-parameter presentation proposal'], [
          field('brief', ['产品、用户、主任务与内容', 'Product, users, main task & content'], '知光：看懂这一张，拍好下一张。面向摄影初学者，先看照片证据，再获得可实践建议。 / ZhiGuang: understand this photo and improve the next. For beginners, start with photo evidence, then actionable practice.', { kind: 'textarea', required: true }),
          select('palette', ['色板', 'Palette'], 'harmony', ['harmony', 'sea-blue', 'teal', 'amber', 'coral', 'jade', 'custom', 'project'].map(value => choice(value, value, value))),
          select('theme', ['主题', 'Theme'], 'system', [choice('system', '跟随系统', 'System'), choice('light', '浅色', 'Light'), choice('dark', '深色', 'Dark')]),
          select('style', ['风格', 'Style'], 'native', [choice('native', '原生', 'Native'), choice('spatial', '空间', 'Spatial'), choice('professional', '专业', 'Professional'), choice('immersive', '沉浸', 'Immersive')]),
          field('devices', ['目标设备', 'Target devices'], 'phone,tablet,pc', { note: ['合法设备：phone / foldable / tablet / pc。', 'Valid devices: phone / foldable / tablet / pc.'] }),
          select('scope', ['页面范围', 'Page scope'], 'suite', [choice('auto', '自动', 'Auto'), choice('single', '单页', 'Single'), choice('suite', '多页', 'Suite')]),
          select('pageType', ['页面类型', 'Page type'], 'auto', ['auto', 'home', 'list', 'detail', 'form', 'dashboard', 'settings', 'onboarding'].map(value => choice(value, value, value))),
          select('locale', ['产物语言', 'Artifact language'], 'zh-CN', [choice('zh-CN', '中文', 'Chinese'), choice('en', '英文', 'English')])
        ]),
        N(['参数入口', 'Parameter entry'], ['当前参数经会话入口传递；独立表单是评审提案，不宣称原生已有此页面。输入修改后应重新生成，不能复用旧合同身份。',
          'Current parameters are passed through the composer; this standalone form is a review proposal. Changed input needs regeneration, not reuse of an old contract identity.'])
      ], [run(['模拟生成设计', 'Simulate design generation'], 'ide-ui-design-running', 'ide-ui-design-result'), act(['保存评审草稿', 'Save review draft'], 'save'), go(['查看失败恢复', 'Inspect failure recovery'], 'ide-ui-design-failure')]),
    runningBoard('ide-ui-design-running', ['UI 设计 · 进行中', 'UI design · Running'], groups.design, sources.design,
      'ui-design-form', 'ide-ui-design-result', [
        ['检查产品、对象、主任务、页面内容与约束是否齐全。', 'Check completeness of product, users, main task, page content and constraints.'],
        ['形成结构化规格与设计合同，保留假设。', 'Prepare structured specifications and a design contract while retaining assumptions.'],
        ['固定渲染器组织页面、文档与前后对照。', 'Use the fixed renderer for pages, documentation and before/after comparison.'],
        ['登记受管产物身份；真实写入不在本稿执行。', 'Register managed artifact identity; this board performs no real writes.']]),
    B('ide-ui-design-result', ['UI 设计 · 版本与交接', 'UI design · Versions & handoff'], groups.design, sources.design,
      ['示例设计以照片证据为主线，下一步审阅页面任务与状态，再决定是否生成原生组件；产物预览不等于 ArkTS 编译通过。',
        'The example design follows photo evidence. Review page tasks and states before deciding on native components; artifact previews do not establish ArkTS compilation.'], [
        simulated, M([[['基础产物', 'Base artifacts'], '5'], [['修订附加产物', 'Revision artifact'], '1'], [['真实模型请求', 'Live model requests'], '0'], [['编译验收', 'Compile acceptance'], '0']]),
        F(['版本选择 · 展示样例', 'Version selection · example view'], [select('version', ['设计版本', 'Design version'], 'current', [choice('current', '本轮规格 · 示例', 'Current spec · example'), choice('previous', '修订前快照 · 条件产物', 'Previous snapshot · conditional artifact')])]),
        R(['真实产物与交接检查', 'Actual artifacts & handoff checks'], [
          item(['ui-design.html', 'ui-design.html'], ['页面预览', 'Page preview'], ['固定渲染器输出；本稿不嵌入或生成 HTML。', 'Fixed-renderer output; no HTML is embedded or generated here.'], 'ide-artifact-dialog'),
          item(['ui-design-doc.html', 'ui-design-doc.html'], ['设计文档预览', 'Design-document preview'], ['目标用户、主任务、页面关系与假设。', 'Users, tasks, page relationships and assumptions.'], 'report-dialog'),
          item(['ui-design-spec.json', 'ui-design-spec.json'], ['结构化规格', 'Structured specification'], ['后续读取与修订必须核对受管身份。', 'Subsequent reads and revisions must check managed identity.'], 'ide-artifact-dialog'),
          item(['ui-design.md', 'ui-design.md'], ['可读交接说明', 'Readable handoff'], ['保留设计理由、状态和缺口。', 'Retain design rationale, states and gaps.'], 'report-dialog'),
          item(['design-contract.json', 'design-contract.json'], ['设计合同', 'Design contract'], ['将页面与原生组件生成绑定；不能拿示例当运行合同。', 'Bind pages to native-component generation; this example is not a live contract.'], 'ide-component-dialog'),
          item(['ui-design-before.html', 'ui-design-before.html'], ['仅修订时存在', 'Present only on revision'], ['没有原版本时不伪造前后对照。', 'Do not fabricate a before/after view without a previous version.'], 'ide-artifact-dialog'),
          item(['受管输出目录', 'Managed output directory'], ['.quallens/artifacts/ui-design/<id>', '.quallens/artifacts/ui-design/<id>'], ['真实目录由任务登记；此处 <id> 是占位，不是可打开路径。', 'The live task registers this directory; <id> is a placeholder, not an openable path.']),
          item(['组件与编译交接', 'Component & compile handoff'], ['不是额外产物', 'Not an extra artifact'], ['先查看源码预览、再暂存，编译与设备验证分别进行。', 'Preview source before staging; compile and device verification are separate.'], 'ide-component-preview')
        ]), exportOnly
      ], [go(['查看产物预览', 'Inspect artifact preview'], 'ide-artifact-dialog', true), go(['生成原生组件 · 对话框', 'Native-component dialog'], 'ide-component-dialog'), go(['修改输入', 'Edit input'], 'ui-design-form'), act(['导出评审摘要 JSON', 'Export review-summary JSON'], 'export')]),
    failedBoard('ide-ui-design-failure', ['UI 设计 · 输入不足或版本过期', 'UI design · Missing input or stale version'], groups.design, sources.design,
      'ui-design-form', 'ide-ui-design-running', 'ide-ui-design-result',
      ['示例阻塞：缺少目标用户、任务或真实内容；或旧规格身份与当前输入不匹配。保留假设和已有版本，不自动写入源码。',
        'Example blocker: missing users, task or real content, or an old specification identity no longer matches input. Keep assumptions and existing versions; do not write source automatically.']),
    B('ide-component-preview', ['组件预览 · 来源与运行边界', 'Component preview · Source & execution boundary'], groups.design, sources.component,
      ['受管示例只在用户点击后执行预览；未保存来源与过期哈希必须阻断。这里仅展示源码契约，不启动 DevEco 预览器。',
        'Managed examples run only after an explicit click; unsaved sources and stale hashes must block execution. This board shows the contract without starting the DevEco previewer.'], [
        simulated,
        R(['预览前检查', 'Pre-preview checks'], [
          item(['来源身份', 'Source identity'], ['文档示例 / 原生组件', 'Documentation example / native component'], ['先确认来源类型与所属任务。', 'Confirm source type and owning task first.']),
          item(['源文件保存', 'Saved source file'], ['未保存应阻断', 'Unsaved input blocks preview'], ['不得用编辑器未保存文本冒充磁盘来源。', 'Do not treat unsaved editor text as the on-disk source.']),
          item(['内容哈希', 'Content hash'], ['过期应阻断', 'Stale input blocks preview'], ['输入变化后重新读取并生成。', 'Reload and regenerate after input changes.']),
          item(['受管示例目录', 'Managed example directory'], ['src/main/ets/quallens_examples', 'src/main/ets/quallens_examples'], ['不覆盖业务页面，不创建任意工程外文件。', 'Do not overwrite business pages or create arbitrary external files.']),
          item(['文件命名', 'File naming'], ['QualLens_<id12>.ets', 'QualLens_<id12>.ets'], ['示例身份前 12 位；本稿不生成该文件。', 'Uses the first 12 identity characters; no file is generated here.']),
          item(['页面入口与预览声明', 'Entry & preview declarations'], ['@Entry / @Preview / @ComponentV2', '@Entry / @Preview / @ComponentV2'], ['展示声明不等于已编译。', 'Showing declarations does not establish compilation.']),
          item(['方法示例执行', 'Method-example execution'], ['仅显式点击', 'Explicit click only'], ['不在阅读文档时自动执行方法。', 'Do not run methods automatically while reading documentation.']),
          item(['原生预览能力', 'Native preview capability'], ['宿主待核验', 'Host verification pending'], ['需在真实 DevEco 中验证暂存、编译、打开与错误恢复。', 'Verify staging, compilation, opening and error recovery in real DevEco.'], 'ide-capability-missing')
        ]), C(['受管路径示例', 'Managed-path example'], 'src/main/ets/quallens_examples/QualLens_<id12>.ets\nsource: saved file\nidentity: contentHash\nexecution: explicit click only')
      ], [go(['原生组件参数', 'Native-component parameters'], 'ide-component-dialog', true), go(['查看缺能力分支', 'Inspect unavailable capability'], 'ide-capability-missing'), go(['返回设计结果', 'Back to design result'], 'ide-ui-design-result')]),
    B('ide-component-dialog', ['弹窗 · 生成原生组件', 'Dialog · Generate native component'], groups.design, sources.native,
      ['先预览新增源码和示例，再明确暂存；原生对话框的写入确认与编译分开。本稿不会生成、暂存或编译文件。',
        'Preview new source and examples before staging. Native write confirmation is separate from compilation; this board generates, stages and compiles no files.'], [
        simulated, F(['原生参数', 'Native parameters'], [
          field('product', ['目标产品', 'Target product'], 'entry', { required: true }),
          select('template', ['模板', 'Template'], 'empty-state', [choice('empty-state', '空态 / 反馈', 'Empty state / feedback'), choice('list-item', '列表项', 'List item'), choice('form-field', '表单字段', 'Form field')]),
          field('name', ['组件名 · UpperCamelCase', 'Component name · UpperCamelCase'], 'PhotoEvidenceEmpty', { required: true }),
          field('page', ['设计页 · 合同关联', 'Design page · contract link'], 'evidence'), field('component', ['合同组件', 'Contract component'], 'PhotoEvidenceEmpty')
        ]), N(['暂存边界', 'Staging boundary'], ['更改模板、名称、产品或合同组件后，旧 previewHash 失效。确认只保存到暂存目录，不证明业务集成或编译成功。',
          'Changing template, name, product or contract component invalidates previewHash. Confirmation stages files only; it does not prove integration or compilation.']),
        draftOnly
      ], [go(['查看源码预览契约', 'Inspect source-preview contract'], 'ide-component-preview', true), act(['保存参数草稿', 'Save parameter draft'], 'save'), go(['关闭 · 返回设计结果', 'Close · Back to design result'], 'ide-ui-design-result')]),

    B('appgallery-form', ['上架审核 · 材料与范围', 'AppGallery review · Materials & scope'], groups.gallery, sources.gallery,
      ['默认审核当前产品依赖链，排除开发、测试、Mock、fixture 与生成代码；材料可选，缺证会保留，不操作 AGC。',
        'Review the current product dependency chain by default, excluding development, tests, mocks, fixtures and generated code. Materials are optional and gaps remain visible; AGC is not operated.'], [
        simulated, F(['本轮材料 · 工程内相对路径', 'Run materials · project-relative paths'], [
          field('artifact', ['HAP / HSP · 可选', 'HAP / HSP · optional'], '', { note: ['留空可发现 entry/build 下的 HAP；本稿不读取构建目录。', 'Empty input may discover HAP under entry/build; this board reads no build directory.'] }),
          field('appanalyzer', ['官方 AppAnalyzer JSON · 可选', 'Official AppAnalyzer JSON · optional'], ''),
          field('metadata', ['提交元数据 · 可选', 'Submission metadata · optional'], ''),
          field('privacyPolicy', ['隐私政策 · 可选', 'Privacy policy · optional'], ''),
          field('portfolio', ['审核材料清单 · 可选', 'Review portfolio · optional'], ''),
          field('screenshots', ['截图路径 · 每行一项', 'Screenshot paths · one per line'], '', { kind: 'textarea', note: ['最多 20 项；不接受绝对路径或上级路径。', 'Up to 20 paths; absolute and parent-directory paths are rejected.'] }),
          field('includeDevelopmentModules', ['包含开发 / 测试模块', 'Include development / test modules'], false, { kind: 'check' }),
          field('aiReview', ['本轮增加 AI 语义复核', 'Add AI semantic review this run'], false, { kind: 'check', note: ['原生需模型和任务 AI 辅助都可用；本稿始终不调用模型。', 'Native execution requires both a model and task AI assistance; this board never calls a model.'] })
        ]), R(['真实审核规则与材料准备', 'Registered review rules & preparation'], galleryFindings)
      ], [run(['模拟审核当前产品', 'Simulate current-product review'], 'ide-appgallery-running', 'ide-appgallery-result'), go(['截图与宣传素材', 'Screenshots & store assets'], 'assets-form'), go(['查看失败分支', 'Inspect failure branch'], 'ide-appgallery-failure')]),
    runningBoard('ide-appgallery-running', ['上架审核 · 进行中', 'AppGallery review · Running'], groups.gallery, sources.gallery,
      'appgallery-form', 'ide-appgallery-result', [
        ['确认当前产品依赖链与开发模块排除范围。', 'Confirm the product dependency chain and development-module exclusions.'],
        ['读取配置、材料与可选官方报告。', 'Read configuration, materials and optional official reports.'],
        ['区分 static、heuristic、metadata、manual 与可选 ai 证据。', 'Distinguish static, heuristic, metadata, manual and optional ai evidence.'],
        ['按整改、候选、人工、缺口、通过与规则能力组织结果。', 'Organize remediation, candidates, manual checks, gaps, passed checks and rule capabilities.']]),
    B('ide-appgallery-result', ['上架审核 · 结论与材料缺口', 'AppGallery review · Outcome & material gaps'], groups.gallery, sources.galleryResult,
      ['示例结论：材料与运行证据尚未采集，不能宣称可上架。先补隐私时序与提交材料，再核对候选；规则来源数不是已验证检测器数。',
        'Example outcome: materials and runtime evidence are not captured, so release readiness is unproven. Supply consent timing and submission materials first, then review candidates; source-rule counts are not verified-detector counts.'], [
        simulated, M([[['规则记录示例', 'Rule-record examples'], '10'], [['真实材料采集', 'Live material captures'], '0'], [['商店提交', 'Store submissions'], '0'], [['上架结论', 'Release decision'], '—']]),
        F(['原生七组与筛选 · 展示样例', 'Seven native groups & filters · example view'], [
          select('group', ['结果分组', 'Result group'], 'materialGap', [choice('overview', '概览', 'Overview'), choice('fix', '需整改', 'Remediation'), choice('candidate', '待确认', 'Candidates'), choice('manual', '待人工', 'Manual'), choice('materialGap', '材料缺口', 'Material gaps'), choice('pass', '已通过', 'Passed'), choice('rules', '规则与能力', 'Rules & capabilities')]),
          field('query', ['搜索规则、问题或文件', 'Search rules, issues or files'], ''),
          select('detector', ['证据方法', 'Evidence method'], 'all', [choice('all', '全部', 'All'), ...['static', 'heuristic', 'metadata', 'manual', 'ai'].map(value => choice(value, value, value))])
        ]), N(['阅读边界', 'Reading boundary'], ['原生可实际筛选七组；本稿只展示参数与草稿，不据选择改变下方记录。“通过”只覆盖所列校验点，不等于商店批准。',
          'The native view filters seven groups; this board shows parameters and drafts without changing records. Passed checks cover listed points only, not store approval.']),
        R(['审核规则 · 真实能力与缺口样例', 'Review rules · actual capabilities & gap examples'], galleryFindings), exportOnly
      ], [go(['打开完整报告', 'Open full report'], 'report-dialog', true), go(['补充审核材料', 'Supply review materials'], 'appgallery-form'), go(['制作宣传素材', 'Prepare store assets'], 'assets-form'), act(['导出评审摘要 JSON', 'Export review-summary JSON'], 'export')]),
    failedBoard('ide-appgallery-failure', ['上架审核 · 失败与材料恢复', 'AppGallery review · Failure & material recovery'], groups.gallery, sources.gallery,
      'appgallery-form', 'ide-appgallery-running', 'ide-appgallery-result',
      ['示例阻塞：材料路径越界、截图超过 20 项或官方报告格式不匹配。原输入保留，不能吞掉错误改报“审核通过”。',
        'Example blocker: out-of-scope material paths, more than 20 screenshots or an incompatible official report. Keep input; never swallow the error and report approval.']),

    B('assets-form', ['素材制作 · 按设备出图', 'Store assets · Device posters'], groups.assets, sources.assets,
      ['仅按设备生成宣传海报，一页一张、深浅独立；每设备 3–10 页。品牌 kit、通用比例海报和旧截图模板不在当前能力范围。',
        'Device posters only: one image per page with separate light/dark outputs, 3–10 pages per device. Brand kits, generic-ratio posters and old screenshot templates are outside the current capability.'], [
        simulated, F(['海报输入', 'Poster input'], [
          field('shots', ['浅色截图 · 顺序即页序', 'Light screenshots · page order'], shotPages.map(([, , slug]) => `screenshots/${slug}-light.png`).join('\n'), { kind: 'textarea', required: true }),
          field('darkShots', ['对应深色截图', 'Matching dark screenshots'], shotPages.map(([, , slug]) => `screenshots/${slug}-dark.png`).join('\n'), { kind: 'textarea', note: ['必须按页配对；缺省会使用同页浅色图，不代表真深色截图。', 'Pair by page; omitted entries fall back to the light screenshot, which does not establish real dark-mode capture.'] }),
          field('title', ['产品标题', 'Product title'], '知光 / ZhiGuang', { required: true }),
          field('subtitle', ['一句主张', 'One-line proposition'], '看懂这一张，拍好下一张 / Understand this photo; improve the next'),
          field('annotations', ['页注释 · 顺序对应', 'Page annotations · matching order'], '对话复盘 / Conversation review\n照片证据 / Photo evidence\n知识实践 / Knowledge practice\n本地设置 / Local settings', { kind: 'textarea' }),
          select('theme', ['输出主题', 'Output theme'], 'both', [choice('light', '浅色', 'Light'), choice('dark', '深色', 'Dark'), choice('both', '深浅双版', 'Both')]),
          field('devices', ['目标设备', 'Target devices'], 'phone,tablet,pc'), field('fontScale', ['字号倍率', 'Font scale'], '1', { kind: 'number' }),
          field('accent', ['品牌强调色', 'Brand accent'], '#2563EB'), field('logo', ['Logo · PNG / JPEG · 可选', 'Logo · PNG / JPEG · optional'], ''),
          select('locale', ['素材语言', 'Asset language'], 'zh-CN', [choice('zh-CN', '中文', 'Chinese'), choice('en', '英文', 'English')])
        ]), R(['八条截图引用 · 四页深浅配对', 'Eight screenshot references · four light/dark pairs'], shotRows),
        N(['尺寸与受管目录', 'Dimensions & managed directory'], ['手机 1080×1920、平板 1920×1280、电脑 1920×1080。输出在 .quallens/artifacts；没有真实图片和栅格器时保持缺证，绝不上传。',
          'Phone 1080×1920, tablet 1920×1280, PC 1920×1080. Outputs are managed under .quallens/artifacts. Without real images and a rasterizer, remain incomplete and never upload.'])
      ], [run(['模拟素材规格与结果', 'Simulate asset specification & results'], 'ide-assets-running', 'ide-assets-result'), go(['查看栅格器缺失', 'Inspect missing rasterizer'], 'ide-assets-failure'), act(['保存评审草稿', 'Save review draft'], 'save')]),
    runningBoard('ide-assets-running', ['素材制作 · 进行中', 'Store assets · Running'], groups.assets, sources.assets,
      'assets-form', 'ide-assets-result', [
        ['核对页数、格式、同页深浅配对与 Logo。', 'Check page count, format, matching light/dark pairs and logos.'],
        ['组织手机、平板、电脑的逐页规格。', 'Prepare per-page specifications for phone, tablet and PC.'],
        ['校验文案区与设备簇不相交及对比度基线。', 'Check separation of copy and device groups and the contrast baseline.'],
        ['真实栅格输出、尺寸验证和登记未在本稿执行。', 'Real raster output, dimension checks and registration are not executed here.']]),
    B('ide-assets-result', ['素材制作 · 逐设备清单', 'Store assets · Per-device manifest'], groups.assets, sources.assets,
      ['示例规格：4 页 × 3 设备 × 2 主题，共 24 张预期海报。真实栅格文件为 0，不能称为可上传素材。',
        'Example specification: 4 pages × 3 devices × 2 themes, 24 expected posters. There are zero real raster files, so upload-ready assets are not established.'], [
        simulated, M([[['预期变体', 'Expected variants'], '24'], [['每设备页数', 'Pages per device'], '4'], [['真实栅格文件', 'Real raster files'], '0'], [['真实上传', 'Live uploads'], '0']]),
        N(['校验状态', 'Validation status'], ['dimensions / shotFormat / textLength / layout / contrast 均为 not-run；variants 展示为规格数量。单页深浅不能重复累计为截图覆盖页数。',
          'dimensions / shotFormat / textLength / layout / contrast are all not-run; variants shows the specification count. Light/dark variants of one page do not count as additional screenshot-coverage pages.']),
        R(['24 条变体规格 · 并非已生成图片', '24 variant specifications · not generated images'], variants), exportOnly
      ], [go(['预览产物边界', 'Inspect artifact boundary'], 'ide-artifact-dialog', true), go(['完整校验说明', 'Full validation report'], 'report-dialog'), go(['返回素材输入', 'Back to asset input'], 'assets-form'), act(['导出评审摘要 JSON', 'Export review-summary JSON'], 'export')]),
    failedBoard('ide-assets-failure', ['素材制作 · 缺栅格器或输入', 'Store assets · Missing rasterizer or input'], groups.assets, `${core}assets/raster.ts`,
      'assets-form', 'ide-assets-running', 'ide-assets-result',
      ['示例阻塞：栅格器不可用、图片头格式不支持或页数不足。仅有 HTML/规格不算图片产物；补齐依赖与真实截图后才可重新出图。',
        'Example blocker: unavailable rasterizer, unsupported image header or too few pages. HTML/specifications are not image artifacts; supply dependencies and real screenshots before retrying.']),

    B('runtime', ['运行与调试 · 当前会话', 'Run & debug · Current session'], groups.runtime, sources.runtime,
      ['先确认设备与应用，再运行或打开应用内面板。debug 可显示调试入口；release 强制生产排除 Debug Kit。',
        'Confirm device and app before running or opening the in-app panel. Debug can expose the entry; release enforces production exclusion of Debug Kit.'], [
        simulated, F(['原生构建控制', 'Native build controls'], [
          select('buildMode', ['构建模式', 'Build mode'], 'debug', [choice('debug', '本地调试', 'Debug'), choice('release', '生产构建', 'Release')]),
          select('debugKitRequest', ['Debug Kit 请求', 'Debug Kit request'], 'auto', [choice('auto', '跟随工程', 'Auto'), choice('on', '启用请求', 'On request'), choice('off', '关闭请求', 'Off request')])
        ]),
        R(['会话与运行前检查', 'Session & pre-run checks'], [
          item(['工程', 'Project'], ['示例工程 · ZhiGuang', 'Example project · ZhiGuang'], ['不把当前工具仓库当作待运行鸿蒙工程。', 'Do not treat this tool repository as the HarmonyOS project to run.']),
          item(['应用', 'App'], ['com.abinzhao.zhiguang · 示例', 'com.abinzhao.zhiguang · example'], ['仅用于阅读，不连接或安装该应用。', 'For reading only; no connection or installation occurs.']),
          item(['设备目录', 'Device catalog'], ['未查询', 'Not queried'], ['原生刷新支持设备与模拟器；本稿不列虚假已连接设备。', 'Native refresh supports devices and emulators; no fake connected device is listed.']),
          item(['构建模式', 'Build mode'], ['debug / release', 'debug / release'], ['下拉为草稿，不改变真实工程构建。', 'The selector is a draft and changes no real build.']),
          item(['Debug Kit', 'Debug Kit'], ['auto / on / off', 'auto / on / off'], ['release 强制排除，不得绕过生产门。', 'Release enforces exclusion; do not bypass the production gate.']),
          item(['应用内面板', 'In-app panel'], ['仅本地 debug', 'Local debug only'], ['没有真实宿主与设备时走缺能力说明。', 'Use the unavailable-capability view without a real host and device.'], 'ide-capability-missing'),
          item(['日志读取', 'Log reading'], ['device.logs', 'device.logs'], ['空日志不证明没有故障；观察最多 300 秒。', 'Empty logs do not prove absence of faults; follow is bounded at 300 seconds.']),
          item(['环境配置', 'Environment setup'], ['Node / DevEco CLI', 'Node / DevEco CLI'], ['从独立诊断对话框确认路径与依赖。', 'Review paths and dependencies in the separate diagnostics dialog.'], 'ide-diagnostics-dialog')
        ])
      ], [run(['模拟运行流程', 'Simulate run flow'], 'ide-runtime-running', 'ide-runtime-result'), go(['打开应用内面板 · 能力说明', 'In-app panel · capability note'], 'ide-capability-missing'), go(['刷新设备 · 未核验提示', 'Refresh devices · unverified notice'], 'ide-capability-missing'), go(['查看日志与分析工具', 'Inspect logs & analysis tools'], 'ide-analysis-tools')]),
    runningBoard('ide-runtime-running', ['运行与调试 · 进行中', 'Run & debug · Running'], groups.runtime, sources.runtime,
      'runtime', 'ide-runtime-result', [
        ['确认设备、应用与构建模式。', 'Confirm device, app and build mode.'],
        ['检查 Debug Kit 请求与 release 排除边界。', 'Check the Debug Kit request and release-exclusion boundary.'],
        ['真实构建、签名、安装与拉起均不执行。', 'No real build, signing, installation or launch is performed.'],
        ['返回仅展示阶段清单，不记录虚假设备成功。', 'Return a phase checklist only, without a fake device-success record.']]),
    B('ide-runtime-result', ['运行与调试 · 模拟流程结束', 'Run & debug · Simulation ended'], groups.runtime, sources.runtime,
      ['只有评审流程结束，真实应用没有构建、安装或运行；下一步需在 DevEco 与真实设备上完成验证。',
        'Only the review flow ended; the app was not built, installed or run. Verify next in DevEco on a real device.'], [
        simulated, S(['真实验收仍需完成', 'Live acceptance still required'], [
          ['获取设备目录并确认目标唯一。', 'Read the device catalog and confirm the unique target.'],
          ['核对构建、签名、安装、拉起及日志证据。', 'Verify build, signing, install, launch and log evidence.'],
          ['验证 debug 的面板入口与 release 的生产排除。', 'Verify the debug panel entry and production exclusion in release.'],
          ['异常时回到原会话，不伪造零故障结论。', 'Return to the original session on failure without claiming zero faults.']])
      ], [go(['返回运行输入', 'Back to run input'], 'runtime', true), go(['环境与能力缺口', 'Environment & capability gaps'], 'ide-capability-missing'), go(['分析工具', 'Analysis tools'], 'ide-analysis-tools')]),
    B('ide-analysis-tools', ['分析工具 · 深度诊断与治理', 'Analysis tools · Diagnostics & governance'], groups.runtime, sources.tools,
      ['展示实际注册的诊断、治理和设备相关工具；知识与脚手架入口由主工作台负责。工具存在不等于当前宿主已具备依赖。',
        'Shows registered diagnostic, governance and device tools; knowledge and scaffold entries belong to the main workbench. Registration does not establish local dependencies.'], [
        simulated, M([[['本页真实工具', 'Registered tools shown'], String(toolRows.length)], [['真实执行', 'Live executions'], '0'], [['表单示例', 'Form examples'], '1'], [['权限写入', 'Privileged writes'], '0']]),
        R(['真实工具与输入边界', 'Registered tools & input boundaries'], toolRows),
        N(['目录交互边界', 'Catalog interaction boundary'], ['只有 deep.heap 条目打开其表单样例；其余条目用于目录审阅，不自动拼命令、填参数或执行。启动/停止模拟器走明确审批画板。',
          'Only deep.heap opens its matching form example. Other entries are catalog references, not command construction, automatic parameter filling or execution. Emulator start/stop uses an explicit approval board.'])
      ], [go(['内存持有链 · 表单示例', 'Heap retaining paths · form example'], 'ide-analysis-form', true), go(['运行与设备', 'Run & devices'], 'runtime'), go(['模拟器审批样例', 'Emulator approval example'], 'ide-approval-dialog'), go(['工具依赖诊断', 'Tool dependency diagnostics'], 'ide-diagnostics-dialog')]),
    B('ide-analysis-form', ['分析工具 · 内存持有链输入', 'Analysis tools · Heap retaining-path input'], groups.runtime, sources.tools,
      ['deep.heap 读取工程内已有快照，可附基线与采集条件；不需要模型。未提供可比条件时不能将差值当作泄漏证明。',
        'deep.heap reads existing project-local snapshots with optional baseline and capture conditions; no model is required. Without comparable conditions, deltas do not establish a leak.'], [
        simulated, F(['deep.heap · 已注册参数', 'deep.heap · registered parameters'], [
          field('input', ['诊断资料', 'Diagnostic input'], 'diagnostics/current.heapsnapshot', { required: true }),
          field('baseline', ['对照资料 · 可选', 'Baseline · optional'], 'diagnostics/baseline.heapsnapshot'),
          field('identity', ['采集条件清单 · 可选', 'Capture conditions · optional'], 'diagnostics/conditions.json'),
          field('nodeIds', ['对象 ID · 逗号分隔 · 可选', 'Node IDs · comma separated · optional'], '')
        ]), N(['示例引用与来源', 'Example references & source'], ['这些是待选择的相对路径示例，本稿不读取文件、不推断快照格式或对象数量。真实资料需绑定相同版本、设备、场景与采集窗口。',
          'These are project-relative path examples; no file is read and no snapshot format or object count is inferred. Bind real input to matching version, device, scenario and capture window.'])
      ], [run(['模拟只读分析', 'Simulate read-only analysis'], 'ide-analysis-running', 'ide-analysis-result'), go(['返回工具目录', 'Back to tool catalog'], 'ide-analysis-tools'), go(['依赖不足', 'Missing dependencies'], 'ide-capability-missing')]),
    runningBoard('ide-analysis-running', ['分析工具 · 进行中', 'Analysis tools · Running'], groups.runtime, sources.tools,
      'ide-analysis-form', 'ide-analysis-result', [
        ['确认输入边界、快照格式与采集条件。', 'Confirm input scope, snapshot format and capture conditions.'],
        ['读取持有链与可选对象 ID。', 'Read retaining paths and optional node IDs.'],
        ['区分观察、候选与未证明项。', 'Separate observations, candidates and unproven claims.'],
        ['保留原始资料；本稿仅模拟阶段切换。', 'Preserve originals; this board simulates phase transitions only.']]),
    B('ide-analysis-result', ['分析工具 · 证据阅读样例', 'Analysis tools · Evidence-reading example'], groups.runtime, sources.tools,
      ['未读取快照，不输出伪造持有链、堆大小或泄漏根因。下面展示八项真实输入与报告阅读边界。',
        'No snapshot was read, so no retaining path, heap size or leak cause is fabricated. The eight records below describe actual input and report-reading boundaries.'], [
        simulated, R(['证据与未证明项', 'Evidence & unproven claims'], [
          item(['当前快照', 'Current snapshot'], ['input', 'input'], ['未读取，不声明解析成功。', 'Not read; parsing success is not claimed.']),
          item(['基线快照', 'Baseline snapshot'], ['baseline · 可选', 'baseline · optional'], ['缺失时仅看单次观察，不推导增长。', 'Without a baseline, report observations only, not growth.']),
          item(['采集条件', 'Capture conditions'], ['identity · 可选', 'identity · optional'], ['条件不一致时不作等价差值判断。', 'Mismatched conditions prevent equivalent-delta claims.']),
          item(['对象 ID', 'Node IDs'], ['nodeIds · 可选', 'nodeIds · optional'], ['未提供时不虚构特定对象。', 'Do not fabricate target nodes when none is provided.']),
          item(['持有链', 'Retaining paths'], ['待真实解析', 'Requires real parsing'], ['路径说明引用关系，不自动说明对象应被回收。', 'A path shows references, not automatically whether an object should be collected.']),
          item(['原始资料', 'Original evidence'], ['只读', 'Read-only'], ['不更改输入文件，不删除失败证据。', 'Do not modify input or delete failure evidence.']),
          item(['模型', 'Model'], ['不需要', 'Not required'], ['该工具可离线分析；本稿也无模型调用。', 'The tool can analyze offline; this board sends no model requests.']),
          item(['根因确认', 'Root-cause confirmation'], ['未确认', 'Unconfirmed'], ['需真实持有链与生命周期对照后再给修复建议。', 'Require real retaining paths and lifecycle comparisons before recommending a fix.'])
        ])
      ], [go(['补充输入', 'Supply input'], 'ide-analysis-form', true), go(['完整报告阅读', 'Read full report'], 'report-dialog'), go(['返回工具目录', 'Back to tool catalog'], 'ide-analysis-tools')]),

    B('settings-general', ['设置 · 常规', 'Settings · General'], groups.settings, sources.settings,
      ['检查、提醒、AI 辅助和报告保留集中于常规；无模型时本地检查仍可使用。仅保存评审草稿，不改变真实设置。',
        'General contains checks, notifications, AI assistance and report retention. Local checks remain available without a model; saving affects the review draft only.'], [
        settingsTabs, F(['真实常规选项', 'Actual general options'], [
          field('automatic', ['保存文件时自动检查', 'Check on save'], false, { kind: 'check' }),
          field('notifyOnDone', ['检查完成后提醒', 'Notify when finished'], true, { kind: 'check' }),
          field('aiAssist', ['使用 AI 解释与复核', 'Use AI for explanations'], false, { kind: 'check', note: ['本稿不因勾选而发起模型请求。', 'Checking this box sends no model request.'] }),
          select('defaultScope', ['默认检查范围', 'Default check scope'], 'project', [choice('file', '当前文件', 'Current file'), choice('project', '当前产品', 'Current product'), choice('changed', '本次修改', 'Recent changes')]),
          select('reportRetentionDays', ['报告保留', 'Report retention'], '30', [choice('7', '7 天', '7 days'), choice('30', '30 天', '30 days'), choice('90', '90 天', '90 days')])
        ]), N(['工程与模型', 'Project & model'], ['工程信息需由真实宿主读取；此处不猜测 SDK。未配置模型不阻断扫描与组件/方法文档。清理记录、恢复设置是原生确认操作，本稿不执行。',
          'Read project information from the real host; no SDK is guessed here. Missing models do not block scans or component/method docs. Record clearing and reset require native confirmation and are not performed here.']), draftOnly
      ], [act(['保存评审草稿', 'Save review draft'], 'save'), go(['模型配置', 'Model configuration'], 'ide-settings-models', true), go(['配置诊断环境', 'Set up diagnostic environment'], 'ide-diagnostics-dialog')]),
    B('ide-settings-models', ['设置 · 模型', 'Settings · Models'], groups.settings, sources.settings,
      ['真实源码提供 7 类预设，最多 16 个模型；预设与已配置模型不能混算。当前未验证任何连接，也不读取密钥。',
        'Native code provides 7 presets and permits up to 16 models. Presets are not configured models; no connection is verified and no secret is read.'], [
        settingsTabs, M([[['原生预设', 'Native presets'], '7'], [['模型上限', 'Model limit'], '16'], [['连接测试', 'Connection tests'], '0'], [['配置检查', 'Configuration checks'], '8']]),
        F(['预设选择 · 不填地址', 'Preset selection · no endpoint filled'], [select('provider', ['服务商', 'Provider'], 'custom', [
          choice('deepseek', 'DeepSeek 官方', 'DeepSeek'), choice('openai', 'OpenAI', 'OpenAI'), choice('anthropic', 'Anthropic', 'Anthropic'),
          choice('ollama', 'Ollama', 'Ollama'), choice('lmstudio', 'LM Studio', 'LM Studio'), choice('vllm', 'vLLM', 'vLLM'), choice('custom', '自定义地址', 'Custom endpoint')
        ])]), R(['八项真实配置校验', 'Eight actual configuration checks'], modelChecks), draftOnly
      ], [go(['添加 / 编辑模型 · 弹窗', 'Add / edit model · dialog'], 'ide-model-dialog', true), go(['查看缺能力说明', 'Inspect unavailable capability'], 'ide-capability-missing'), act(['保存评审草稿', 'Save review draft'], 'save')]),
    B('settings-memory', ['设置 · 记忆', 'Settings · Memory'], groups.settings, sources.settings,
      ['区分跨工程个人记忆与项目记忆，预算和静默提取独立表达；记忆是可审阅上下文，不是执行授权。',
        'Separate cross-project personal memory from project memory, with distinct budget and silent-extraction controls. Memory is reviewable context, not execution authorization.'], [
        settingsTabs, F(['真实记忆选项 · 示例草稿', 'Actual memory options · example draft'], [
          field('globalMemoryEnabled', ['启用全局记忆', 'Enable global memory'], false, { kind: 'check' }),
          field('memoryEnabled', ['在模型建议中使用记忆', 'Use memory in model suggestions'], false, { kind: 'check' }),
          field('autoExtract', ['任务完成后静默提取项目记忆', 'Silently extract project memory after tasks'], false, { kind: 'check' }),
          select('memoryBudget', ['注入预算', 'Injection budget'], 'standard', [choice('standard', '标准 32 KiB', 'Standard 32 KiB'), choice('compact', '紧凑 16 KiB', 'Compact 16 KiB'), choice('minimal', '最小 8 KiB', 'Minimal 8 KiB')]),
          field('globalMemory', ['个人记忆 · 最多 64 KiB', 'Personal memory · up to 64 KiB'], '优先说明证据与未验证项 / Prioritize evidence and unverified items', { kind: 'textarea' }),
          field('memory', ['项目记忆 · 最多 16 KiB', 'Project memory · up to 16 KiB'], '示例：离线照片复盘，先证据后建议 / Example: offline photo review, evidence before advice', { kind: 'textarea' })
        ]), N(['预算与撤销', 'Budget & undo'], ['注入预算不等于单项存储上限。无模型时跳过静默提取；原生可以撤销最近自动记忆，本稿不使用专用于修复的 undo 处理器来冒充记忆撤销。',
          'Injection budget differs from per-item storage limits. Silent extraction is skipped without a model. Native code can undo the latest auto memory; this board does not misuse the fix-specific undo handler.']), draftOnly
      ], [act(['保存评审草稿', 'Save review draft'], 'save'), go(['规则与上下文边界', 'Rules & context boundaries'], 'ide-settings-rules', true), go(['技能选择', 'Skill routing'], 'ide-settings-skills')]),
    B('ide-settings-skills', ['设置 · 技能 · 源码页签', 'Settings · Skills · native tab'], groups.settings, sources.settings,
      ['原生支持自动、手动、关闭三种技能路由；目录来自随包快照。本稿列出真实目录的八条记录，不读取外部技能或替代权限审批。',
        'Native routing supports auto, manual and off modes using the bundled catalog snapshot. Eight actual entries are shown; external skills are not read and approval is not replaced.'], [
        settingsTabs, F(['路由与搜索 · 展示草稿', 'Routing & search · draft view'], [
          select('mode', ['技能选择方式', 'Skill routing'], 'auto', [choice('auto', '自动', 'Auto'), choice('manual', '手动', 'Manual'), choice('off', '关闭', 'Off')]),
          field('query', ['搜索技能、分类或触发词', 'Search skills, categories or triggers'], '')
        ]), R(['真实随包技能 · 八条目录记录', 'Actual bundled skills · eight catalog records'], skillRows),
        N(['原生与原型的保存差异', 'Native vs prototype persistence'], ['目录依据 packages/core/resources/skills/catalog.json。原生路由与开关会按 revision 保存；本稿保存仅是草稿，搜索也不筛选目录。',
          'Catalog source: packages/core/resources/skills/catalog.json. Native routing and switches save against a revision; this board saves drafts only and does not filter its catalog.'])
      ], [act(['保存路由草稿', 'Save routing draft'], 'save'), go(['查看规则页签', 'Inspect rules tab'], 'ide-settings-rules', true)]),
    B('ide-settings-rules', ['设置 · 规则 · 源码页签', 'Settings · Rules · native tab'], groups.settings, sources.settings,
      ['原生区分个人/默认规则和工程规则，可新增、导入并配置长度；这些上下文规则不等于设计检测规则或工具授权。',
        'Native settings separate personal/default rules from project rules, with creation, import and length controls. Context rules are not design detectors or tool authorization.'], [
        settingsTabs, F(['规则长度与编辑草稿', 'Rule length & editing draft'], [
          select('rulesLength', ['规则长度限制', 'Rules length'], 'full', [choice('full', '效果优先', 'Effect first'), choice('compact', '精简优先', 'Compact')]),
          field('title', ['规则标题', 'Rule title'], '证据与验证 / Evidence & verification'),
          field('content', ['工程规则示例 · 不写入', 'Example project rule · not persisted'], '修改前核对真实来源；未验证项保持明确 / Verify actual sources before editing; disclose unverified items', { kind: 'textarea' })
        ]), R(['真实规则管理边界', 'Actual rule-management boundaries'], [
          item(['内置默认规则', 'Built-in default rules'], ['查看', 'View'], ['原生提供默认正文入口；本稿不伪造正文。', 'Native code exposes the default text; this board does not fabricate it.']),
          item(['个人规则', 'Personal rules'], ['globalRules', 'globalRules'], ['跨工程上下文，单独管理。', 'Cross-project context managed separately.']),
          item(['工程规则', 'Project rules'], ['rules', 'rules'], ['与当前工程关联，不混入个人全局项。', 'Project-bound rules are not mixed with personal global entries.']),
          item(['新增规则', 'Create rule'], ['显式编辑确认', 'Explicit editor confirmation'], ['输入标题与正文后再提交。', 'Submit after entering a title and text.']),
          item(['导入规则', 'Import rules'], ['Markdown / 文本 · 最多 16 KiB', 'Markdown / text · up to 16 KiB'], ['需字符与长度校验；本稿不读取文件。', 'Validate characters and length; this board reads no files.']),
          item(['分组数量上限', 'Per-group entry limit'], ['每组最多 64 条', 'Up to 64 rules per group'], ['个人与工程组分别核对。', 'Check personal and project groups separately.']),
          item(['分组字节上限', 'Per-group byte limit'], ['每组最多 64 KiB', 'Up to 64 KiB per group'], ['按 UTF-8 字节，不按可见字符数计算。', 'Measure UTF-8 bytes, not visible character count.']),
          item(['精简模式影响', 'Compact-mode impact'], ['只注入必要规则', 'Inject essential rules only'], ['减少 Token，也可能缺少复杂工程约束。', 'Reduces tokens but may omit constraints for complex projects.'])
        ]), draftOnly
      ], [act(['保存规则草稿', 'Save rule draft'], 'save'), go(['返回记忆', 'Back to memory'], 'settings-memory'), go(['真实设计检测规则', 'Registered design detectors'], 'ide-design-review-result')]),

    B('ide-model-dialog', ['弹窗 · 模型配置与测试', 'Dialog · Model configuration & test'], groups.dialogs, sources.settings,
      ['填写名称、模型 ID 与协议，凭据仅保留引用。测试使用当前未保存输入；本稿只显示“未核验”，不发起连接。',
        'Enter name, model ID and protocol; credentials remain references only. Native tests use current unsaved input; this board shows unverified status without connecting.'], [
        F(['模型参数 · 地址故意留空', 'Model parameters · endpoint intentionally empty'], [
          field('name', ['模型显示名', 'Model display name'], '本机模型 / Local model', { required: true }),
          field('endpoint', ['API 地址', 'API endpoint'], '', { required: true, note: ['遵循零网络合同；不提供地址、不发送请求。', 'Zero-network contract: no endpoint supplied and no request sent.'] }),
          field('model', ['模型 ID', 'Model ID'], 'example-model', { required: true }),
          field('active', ['设为当前模型', 'Use as active model'], true, { kind: 'check' }),
          select('protocol', ['接口协议', 'API protocol'], 'local', ['local', 'deepseek', 'openai', 'anthropic'].map(value => choice(value, value, value))),
          select('credentialSource', ['凭据来源', 'Credential source'], 'default', [choice('default', '默认', 'Default'), choice('env', '环境变量引用', 'Environment reference'), choice('keychain', '钥匙串引用', 'Keychain reference')]),
          field('credentialName', ['凭据引用名 · 不是密钥', 'Credential reference name · not a key'], ''),
          select('tools', ['原生工具调用', 'Native tool calling'], 'default', [choice('default', '默认', 'Default'), choice('on', '启用', 'Enabled'), choice('off', '禁用', 'Disabled')]),
          select('reasoning', ['推理档位', 'Reasoning level'], 'default', [choice('default', '默认', 'Default'), choice('off', '关闭', 'Off'), ...['low', 'medium', 'high', 'max'].map(value => choice(value, value, value))]),
          field('contextTokens', ['上下文窗口 · 可选', 'Context window · optional'], '', { kind: 'number' }),
          field('maxOutputTokens', ['最大输出 · 可选', 'Maximum output · optional'], '', { kind: 'number' })
        ]), R(['确认前校验', 'Checks before confirmation'], modelChecks), draftOnly
      ], [act(['连接测试 · 仅提示未核验', 'Connection test · unverified notice only'], 'probe'), act(['保存参数草稿 · 不提交', 'Save parameter draft · no commit'], 'save'), go(['关闭 · 返回模型页', 'Close · Back to models'], 'ide-settings-models')]),
    B('ide-diagnostics-dialog', ['弹窗 · 配置诊断环境', 'Dialog · Set up diagnostic environment'], groups.dialogs, sources.diagnostics,
      ['原生独立对话框负责 Node/CLI 路径、依赖引导、离线与取消；工具、知识和工程接入仍走各自页面。',
        'The native standalone dialog owns Node/CLI paths, dependency bootstrap, offline import and cancellation; tools, knowledge and project setup remain separate.'], [
        F(['运行路径 · 未识别', 'Runtime paths · not detected'], [
          field('nodePath', ['Node 运行路径', 'Node runtime path'], '', { note: ['原生可自动识别或选择本机可执行文件；本稿不探测磁盘。', 'Native code detects or selects a local executable; this board performs no disk discovery.'] }),
          field('cliPath', ['DevEco CLI 路径', 'DevEco CLI path'], '')
        ]), R(['八项诊断环境检查', 'Eight diagnostic-environment checks'], [
          item(['Node 识别', 'Node detection'], ['未核验', 'Unverified'], ['检查可执行文件与实际版本，不据路径猜测成功。', 'Check the executable and actual version, not just its path.']),
          item(['Node 缺失引导', 'Missing Node bootstrap'], ['源码推荐 22.22.0', 'Source recommendation: 22.22.0'], ['仅显示源码建议，本稿不下载。', 'Displays the source recommendation only; no download occurs.']),
          item(['CLI 识别', 'CLI detection'], ['未核验', 'Unverified'], ['推荐稳定版以原生依赖配置为准。', 'Use the stable recommendation from native dependency configuration.']),
          item(['重新识别', 'Rediscovery'], ['discover(nodePath)', 'discover(nodePath)'], ['真实探测由宿主执行，本稿 probe 仅给未核验提示。', 'Real detection belongs to the host; prototype probe shows unverified status only.']),
          item(['依赖目录', 'Dependency directory'], ['~/.quallens/toolchains', '~/.quallens/toolchains'], ['原生受管依赖目录，不是本稿创建的目录。', 'Native managed-dependency directory, not created by this board.']),
          item(['磁盘空间', 'Disk space'], ['源码要求至少 2 GiB', 'Source requirement: at least 2 GiB'], ['未读取磁盘容量，不能声称满足。', 'Disk capacity is not read, so sufficiency is not claimed.']),
          item(['离线导入', 'Offline import'], ['environment-offline', 'environment-offline'], ['来源与包身份需真实核对；本稿不导入。', 'Verify provenance and package identity; no import occurs here.']),
          item(['失败与取消', 'Failure & cancellation'], ['原生保存错误保留', 'Native save errors retained'], ['依赖失败不掩盖；取消不冒充安装完成。', 'Do not conceal dependency failure or treat cancellation as installation success.'])
        ]), draftOnly
      ], [act(['重新识别 · 仅未核验提示', 'Detect again · unverified notice only'], 'probe'), act(['保存路径草稿', 'Save path draft'], 'save'), go(['依赖与能力详情', 'Dependencies & capability details'], 'ide-capability-missing', true), go(['关闭 · 返回分析工具', 'Close · Back to analysis tools'], 'ide-analysis-tools')]),
    B('ide-capability-missing', ['能力缺失 · 不绕过宿主边界', 'Unavailable capability · Respect host boundaries'], groups.dialogs, sources.preview,
      ['原型不提供 Swing/JCEF、模型、CLI、设备或栅格器能力。缺能力不等于可绕过审批；应回到可信只读入口补齐证据。',
        'This prototype provides no Swing/JCEF, model, CLI, device or rasterizer capability. Missing capability never bypasses approval; return to a trusted read-only path and supply evidence.'], [
        R(['真实宿主差异与替代入口', 'Actual host differences & recovery entries'], [
          item(['JCEF HTML 预览', 'JCEF HTML preview'], ['HtmlPreviewController.kt · 待宿主', 'HtmlPreviewController.kt · Host pending'], ['需受管 hash 与大小校验；本稿不嵌入真实 HTML。', 'Requires managed hash and size validation; this board embeds no real HTML.'], 'ide-artifact-dialog'),
          item(['Swing 原生弹窗', 'Swing native dialogs'], ['DialogWrapper · 待宿主', 'DialogWrapper · Host pending'], ['本稿弹窗是画板，不能证明模态焦点与取消语义。', 'Dialogs here are boards; modal focus and discard semantics are not verified.'], 'ide-diagnostics-dialog'),
          item(['组件预览', 'Component preview'], ['ComponentPreview.kt · 待宿主', 'ComponentPreview.kt · Host pending'], ['需真实暂存、编译与预览器验证。', 'Requires real staging, compilation and previewer verification.'], 'ide-component-preview'),
          item(['模型连接', 'Model connection'], ['未请求', 'Not requested'], ['只读配置说明；保留本地检查替代。', 'Read-only configuration guidance; local checks remain available.'], 'ide-model-dialog'),
          item(['设备与应用', 'Device & app'], ['未查询、未运行', 'Not queried or run'], ['回到运行页确认目标，不能编造设备目录。', 'Return to the run view and confirm the target; do not fabricate a device catalog.'], 'runtime'),
          item(['CLI 与重型分析器', 'CLI & heavy analyzers'], ['依赖未核验', 'Dependencies unverified'], ['使用已登记只读工具；本稿不执行 CLI。', 'Use registered read-only tools; this board executes no CLI.'], 'ide-analysis-tools'),
          item(['图片栅格器', 'Image rasterizer'], ['未执行', 'Not executed'], ['只有规格或 HTML 不构成上传素材。', 'Specifications or HTML alone are not upload assets.'], 'ide-assets-failure'),
          item(['任务绑定审批', 'Task-bound approval'], ['不可绕过', 'Cannot be bypassed'], ['绑定任务、范围、actionHash 与有效期；缺宿主时不批准真实操作。', 'Bind task, scope, actionHash and expiry; without the host, approve no real action.'], 'ide-approval-dialog')
        ]), N(['只读替代', 'Read-only alternative'], ['在具备真实 CLI 的场景使用已登记只读入口；涉及写入仍经原生确认或 CLI TTY 审批。本稿只提供导航，不生成或运行命令。',
          'Where a real CLI is available, use registered read-only entries. Writes still require native confirmation or CLI TTY approval. This board navigates only and neither generates nor executes commands.'])
      ], [go(['环境诊断', 'Environment diagnostics'], 'ide-diagnostics-dialog', true), go(['返回分析工具', 'Back to analysis tools'], 'ide-analysis-tools'), go(['返回设计结果', 'Back to design result'], 'ide-ui-design-result')]),
    B('ide-approval-dialog', ['弹窗 · 本次操作审批', 'Dialog · Approve this action'], groups.dialogs, sources.approval,
      ['示例为 emulator.start 的范围确认；原生审批绑定正在运行的非归档任务与有效票据。本稿仅展示分支，不提交审批。',
        'Example scope review for emulator.start. Native approval requires a running, non-archived task and valid ticket. This board shows branches without submitting approval.'], [
        simulated, R(['八项真实审批校验', 'Eight actual approval checks'], [
          item(['工具', 'Tool'], ['emulator.start', 'emulator.start'], ['仅启动指定的已有停止实例；不下载镜像。', 'Start only the specified existing stopped instance; no image download.']),
          item(['参数', 'Parameters'], ['name: <existing-stopped-instance>', 'name: <existing-stopped-instance>'], ['显式目标占位，不伪造已识别实例。', 'Explicit target placeholder, not a fabricated detected instance.']),
          item(['所属任务', 'Owning task'], ['running / not archived', 'running / not archived'], ['历史任务不能批准当前操作。', 'A historical task cannot approve the current action.']),
          item(['审批 ID', 'Approval ID'], ['任务内唯一', 'Unique within the task'], ['切换历史不能把决定提交给另一个任务。', 'Switching history must not send a decision to another task.']),
          item(['工程与目标范围', 'Project & target scope'], ['action.projectRoot / targets', 'action.projectRoot / targets'], ['原生展示实际范围；本稿不带真实磁盘或设备路径。', 'Native code displays the actual scope; no real disk or device target appears here.']),
          item(['能力声明', 'Capabilities'], ['action.capabilities', 'action.capabilities'], ['工具权限来自动作，不来自技能或记忆文本。', 'Permissions come from the action, not skill or memory text.']),
          item(['动作身份', 'Action identity'], ['actionHash', 'actionHash'], ['输入或工具变化应再次核验。', 'Changed input or tool requires revalidation.']),
          item(['有效期与审阅长度', 'Expiry & review length'], ['expiresAt / 64,000 字符', 'expiresAt / 64,000 characters'], ['缺有效期或已过期不能批准；参数过长需拒绝并缩小范围。', 'Missing or expired expiry blocks approval; oversized parameters require denial and a smaller scope.'])
        ]), N(['决定边界', 'Decision boundary'], ['下面两个按钮只切换画板，不调用 apply、不提交票据、不启动设备。真实审批还需等待宿主回执。',
          'The two buttons below navigate only: no apply handler, ticket submission or device start. A real approval still requires a host receipt.'])
      ], [go(['查看允许分支 · 不执行', 'Inspect allow branch · no execution'], 'ide-approval-allowed', true), go(['查看拒绝分支 · 不执行', 'Inspect deny branch · no execution'], 'ide-approval-denied'), go(['取消 · 返回目录', 'Cancel · Back to catalog'], 'ide-analysis-tools')]),
    B('ide-approval-allowed', ['审批 · 允许分支展示', 'Approval · Allow branch view'], groups.dialogs, sources.approval,
      ['示例决定选择了“允许”，但没有真实票据、回执或执行。不能把本画板当成权限授权凭证。',
        'The example selects allow, but there is no live ticket, receipt or execution. This board is not an authorization credential.'], [
        simulated, S(['原生允许后仍需核验', 'Checks still required after a native allow'], [
          ['审批 ID 与 actionHash 对应原任务与范围。', 'Approval ID and actionHash match the original task and scope.'],
          ['有效期与输入身份未发生变化。', 'Expiry and input identity remain valid.'],
          ['宿主回执确认之后，才进入真实工具执行。', 'Only after a host receipt may real tool execution begin.'],
          ['执行结果与失败恢复回到同一任务。', 'Return execution results and failure recovery to the same task.']])
      ], [go(['返回审批内容', 'Back to approval details'], 'ide-approval-dialog', true), go(['回到运行与调试', 'Back to run & debug'], 'runtime')]),
    B('ide-approval-denied', ['审批 · 拒绝与恢复', 'Approval · Denial & recovery'], groups.dialogs, sources.approval,
      ['拒绝分支：未执行操作、未更改设备，已有报告仍可查看。需要新范围时重新发起，不复用被拒绝或过期票据。',
        'Denial branch: no action executed and no device changed; existing reports remain readable. Start again for a new scope rather than reusing denied or expired tickets.'], [
        simulated, N(['可检视状态', 'Inspectable state'], ['顶部可切换 denied / cancelled / stale / unsupported。此画板是拒绝语义示例；真实宿主回执与任务状态尚未验证。',
          'Inspect denied / cancelled / stale / unsupported with the console. This board illustrates denial semantics; live host receipts and task states are not verified.'])
      ], [go(['重新审阅范围', 'Review scope again'], 'ide-approval-dialog'), go(['返回只读工具', 'Back to read-only tools'], 'ide-analysis-tools', true), go(['查看已有证据', 'Inspect existing evidence'], 'ide-analysis-result')]),
    B('ide-artifact-dialog', ['弹窗 · 产物预览与身份', 'Dialog · Artifact preview & identity'], groups.dialogs, sources.preview,
      ['预览前先确认来源、角色、哈希、大小与受管路径。真实 HTML 使用 JCEF；本稿仅展示预览契约，不加载真实产物。',
        'Check source, role, hash, size and managed path before preview. Real HTML uses JCEF; this board shows the preview contract without loading artifacts.'], [
        R(['八项真实预览与交付检查', 'Eight actual preview & handoff checks'], [
          item(['产物角色', 'Artifact role'], ['html / json / markdown / poster', 'html / json / markdown / poster'], ['UI 设计与素材各用自己的契约，不混用产物身份。', 'Use separate UI-design and asset contracts; do not mix identities.']),
          item(['受管路径', 'Managed path'], ['.quallens/artifacts', '.quallens/artifacts'], ['来自任务登记，而不是任意外部链接。', 'Use task registration, not an arbitrary external link.']),
          item(['内容哈希', 'Content hash'], ['预览前核验', 'Verify before preview'], ['过期或变化时重新读取，不继续旧预览。', 'Reload changed or stale input rather than continuing the old preview.']),
          item(['内容大小', 'Content size'], ['宿主上限校验', 'Host size-limit validation'], ['不能绕过原生大小限制；本稿不虚构字节数。', 'Respect native size limits; no byte count is fabricated here.']),
          item(['UI 页面预览', 'UI page preview'], ['ui-design.html', 'ui-design.html'], ['固定渲染器产物，不等同 ArkTS 页面。', 'Fixed-renderer artifact, not an ArkTS page.']),
          item(['前后对照', 'Before/after comparison'], ['ui-design-before.html · 条件产物', 'ui-design-before.html · conditional artifact'], ['仅修订时存在；缺原版本要明确说明。', 'Only exists on revision; disclose an absent previous version.']),
          item(['原生预览宽度', 'Native preview widths'], ['390 / 768 / 1180', '390 / 768 / 1180'], ['这是原生 HTML 预览宽度，不替代外层工具窗六档矩阵。', 'These native HTML widths do not replace the six-width outer-toolwindow matrix.']),
          item(['素材预览', 'Poster preview'], ['设备 / 页码 / 深浅', 'Device / page / theme'], ['必须有真实栅格文件；本稿只有 24 条规格。', 'Requires real raster files; this board has only 24 specifications.'])
        ]), C(['产物引用样例 · 非真实描述符', 'Artifact-reference example · not a live descriptor'], '{\n  "illustrative": true,\n  "name": "ui-design.html",\n  "role": "html",\n  "contentHash": "<verified-by-host>",\n  "root": ".quallens/artifacts/ui-design/<id>"\n}'), exportOnly
      ], [go(['返回 UI 设计产物', 'Back to UI-design artifacts'], 'ide-ui-design-result', true), go(['返回素材清单', 'Back to poster manifest'], 'ide-assets-result'), go(['完整报告', 'Full report'], 'report-dialog'), act(['复制本画板摘要', 'Copy this board summary'], 'copy')]),
    B('report-dialog', ['弹窗 · 完整报告与缺口', 'Dialog · Full report & gaps'], groups.dialogs, sources.review,
      ['统一的完整报告阅读画板：先看任务与结论，再读覆盖、证据、缺口和后续动作。下方是不同报告的契约索引，不是合并的真实报告。',
        'Shared full-report reading board: task and outcome first, then coverage, evidence, gaps and next actions. The records below index separate report contracts; they are not a merged live report.'], [
        simulated, R(['报告章节 · 真实契约索引', 'Report sections · actual contract index'], [
          item(['代码检查与修复证据', 'Code-check & repair evidence'], ['检查范围 / 发现 / 定位 / 差异 / 复扫', 'Scope / findings / locations / diff / recheck'], ['返回主画板查看同一输入的覆盖、证据和修复预览；静态风险不能直接判作运行故障。', 'Return to the main boards for coverage, evidence and repair preview for the same input; static risks are not automatically runtime faults.'], 'check-result'),
          item(['故障事件与补证', 'Fault event & evidence capture'], ['事件 / 版本 / 堆栈 / 缺口 / 复现', 'Event / version / stack / gaps / reproduction'], ['返回主画板保留原事件身份，补齐同版本源码与日志；候选不等于唯一根因。', 'Return to the main boards retaining event identity; supply matching source and logs. A candidate is not a unique root cause.'], 'fault-result'),
          item(['设计概况', 'Design profile'], ['profile.product / devices / pages', 'profile.product / devices / pages'], ['当前产品、设备与页面；没有扫描时不填假页面数。', 'Product, devices and pages; no fabricated page count without a scan.'], 'ide-design-review-result'),
          item(['配色与主题', 'Palette & theme'], ['visualSystem.colors / semanticRoles', 'visualSystem.colors / semanticRoles'], ['颜色角色与深色状态分别阅读。', 'Read color roles and dark-mode status separately.'], 'ide-design-review-result'),
          item(['问题与建议', 'Findings & recommendations'], ['audit.groups / findings / recommendations', 'audit.groups / findings / recommendations'], ['按页面、规则、级别定位；候选保留置信边界。', 'Locate by page, rule and severity; retain candidate-confidence boundaries.'], 'ide-design-review-result'),
          item(['覆盖与运行验证', 'Coverage & runtime verification'], ['breakpointCoverage / verification / missing', 'breakpointCoverage / verification / missing'], ['八档覆盖、真机、读屏、对比度和 ATS 不以示例替代。', 'Do not substitute examples for eight-slot coverage, device, screen-reader, contrast or ATS verification.'], 'ide-design-review-result'),
          item(['复检对照', 'Recheck comparison'], ['comparisonEligible / reviewOptions', 'comparisonEligible / reviewOptions'], ['本次未检出不等于已修复；抑制基线限制对照资格。', 'Not detected does not mean fixed; suppression baselines restrict comparison eligibility.'], 'design-form'),
          item(['UI 设计交接', 'UI-design handoff'], ['规格 / 文档 / 合同 / 修订', 'Spec / document / contract / revision'], ['固定渲染器与原生组件暂存、编译、验收分别说明。', 'Separate fixed rendering from native staging, compilation and acceptance.'], 'ide-ui-design-result'),
          item(['上架审核七组', 'Seven AppGallery groups'], ['overview / fix / candidate / manual / materialGap / pass / rules', 'overview / fix / candidate / manual / materialGap / pass / rules'], ['规则来源数不是已验证检测器数；通过点不等于批准。', 'Source-rule counts are not verified-detector counts; passed points are not approval.'], 'ide-appgallery-result'),
          item(['素材验证', 'Asset validation'], ['dimensions / shotFormat / textLength / layout / contrast', 'dimensions / shotFormat / textLength / layout / contrast'], ['变体规格、实际栅格文件和逐设备上传清单分层呈现。', 'Separate variant specifications, actual raster files and per-device upload checklists.'], 'ide-assets-result'),
          item(['诊断分析', 'Diagnostic analysis'], ['输入 / 基线 / 采集条件 / 持有链', 'Input / baseline / capture conditions / retaining paths'], ['资料未读取，根因保持未确认；不捏造结果。', 'Evidence was not read, so causes remain unconfirmed; no result is fabricated.'], 'ide-analysis-result')
        ]), N(['下一步', 'Next actions'], ['确认参数表单提案后，再核验真实宿主、弹窗焦点、原生筛选、模型测试、设备、栅格器与多文件导出。源码依据不替代这些验收。',
          'After approving the proposed parameter forms, verify real hosts, modal focus, native filters, model tests, devices, rasterizers and multi-file exports. Source references do not replace that acceptance.']), exportOnly
      ], [go(['返回设计审阅', 'Back to design review'], 'ide-design-review-result', true), go(['返回上架审核', 'Back to AppGallery review'], 'ide-appgallery-result'), go(['产物身份与预览', 'Artifact identity & preview'], 'ide-artifact-dialog'), act(['导出评审摘要 JSON', 'Export review-summary JSON'], 'export')])
  ];
})();
