(() => {
  'use strict';
  const boards = [...(window.QL_BOARDS_CORE || []), ...(window.QL_BOARDS_IDE || []), ...(window.QL_BOARDS_DSH || [])];
  const byId = new Map(boards.map(board => [board.id, board]));
  const states = {
    ready: ['就绪', 'Ready'], running: ['进行中', 'Running'], completed: ['成功', 'Completed'],
    failed: ['失败', 'Failed'], incomplete: ['缺证', 'Incomplete'], cancelled: ['取消', 'Cancelled'],
    stale: ['过期', 'Outdated'], approval: ['待审批', 'Awaiting approval'], denied: ['拒绝', 'Denied'],
    unsupported: ['缺能力', 'Unavailable'], empty: ['空态', 'Empty']
  };
  const view = { id: byId.has(location.hash.slice(1)) ? location.hash.slice(1) : 'home', status: 'ready', lang: 'zh',
    history: [], drafts: new Map(), promptDrafts: new Map(), submittedPrompts: [], pending: undefined, applied: false,
    generation: 0, timer: undefined };
  const $ = id => document.getElementById(id);
  const T = value => Array.isArray(value) ? value[view.lang === 'en' ? 1 : 0] : String(value ?? '');
  const E = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tr = (zh, en) => T([zh, en]);
  const current = () => byId.get(view.id);
  const icon = tone => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/>${tone === 'success' ? '<path d="m8 12 3 3 5-6"/>' : '<path d="M12 7v6m0 3v1"/>'}</svg>`;
  const startTargets = new Set(['check-form', 'fault-form', 'design-form', 'ui-design-form', 'appgallery-form', 'assets-form', 'runtime', 'docs']);
  function rowCta(target) {
    if (startTargets.has(target)) return tr('开始', 'Start');
    if (target === 'check-result') return tr('查看结果', 'Open result');
    if (target === 'fault-result') return tr('打开报告', 'Open report');
    if (target === 'docs-detail') return tr('查看文档', 'Open docs');
    if (target === 'fault-supplement') return tr('补充证据', 'Add evidence');
    if (target === 'check-detail') return tr('查看依据', 'Open evidence');
    return tr('查看详情', 'Open details');
  }
  function announce(message) {
    $('toast').textContent = message; $('toast').hidden = false;
    clearTimeout(view.toastTimer); view.toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2800);
  }
  function saveDrafts() {
    const values = Object.fromEntries([...$('content').querySelectorAll('[data-field]')].map(input =>
      [input.dataset.field, input.type === 'checkbox' ? input.checked : input.value]));
    if (Object.keys(values).length) view.drafts.set(view.id, values);
    view.promptDrafts.set(view.id, $('prompt').value);
  }
  function navigate(id, push = true) {
    if (!byId.has(id)) { announce(tr('画板未登记', 'Board is not registered')); return; }
    saveDrafts();
    if (push && view.id !== id) view.history.push(view.id);
    view.id = id; view.status = 'ready';
    if (location.hash.slice(1) !== id) location.hash = id;
    render();
    $('content').focus({ preventScroll: true });
  }
  function actionMarkup(action, index) {
    return `<button type="button" data-action="${index}" class="${action.primary ? 'primary' : ''}">${E(T(action.label))}</button>`;
  }
  function fieldsMarkup(block) {
    const draft = view.drafts.get(view.id) || {};
    return `<form class="form" onsubmit="return false">${block.fields.map(field => {
      const key = `${view.id}-${field.id}`, value = draft[field.id] ?? field.value ?? '';
      const attrs = `id="${E(key)}" data-field="${E(field.id)}" aria-label="${E(T(field.label))}" ${field.required ? 'required' : ''}`;
      let input;
      if (field.kind === 'select') input = `<select ${attrs}>${(field.options || []).map(option => {
        const entry = Array.isArray(option) ? { label: option, value: option[0] } : option;
        return `<option value="${E(entry.value)}" ${String(value) === String(entry.value) ? 'selected' : ''}>${E(T(entry.label))}</option>`;
      }).join('')}</select>`;
      else if (field.kind === 'textarea') input = `<textarea ${attrs} rows="3">${E(value)}</textarea>`;
      else if (field.kind === 'check') input = `<input ${attrs} type="checkbox" ${value ? 'checked' : ''}>`;
      else input = `<input ${attrs} type="${field.kind === 'number' ? 'number' : 'text'}" value="${E(value)}">`;
      return `<label class="field ${field.kind === 'check' ? 'check' : ''}" for="${E(key)}"><span>${E(T(field.label))}${field.required ? ' *' : ''}</span>${input}${field.note ? `<small>${E(T(field.note))}</small>` : ''}</label>`;
    }).join('')}</form>`;
  }
  function rowMarkup(row) {
    const title = `<strong>${E(T(row.title))}</strong>`;
    const meta = row.meta ? `<span class="meta">${E(T(row.meta))}</span>` : '';
    const note = row.note ? `<span class="note">${E(T(row.note))}</span>` : '';
    if (!row.target) return `<div class="row">${title}${meta}${note}</div>`;
    return `<button type="button" class="row row-link" data-target="${E(row.target)}">${title}${meta}${note}<span class="row-cta">${E(rowCta(row.target))} <span aria-hidden="true">→</span></span></button>`;
  }
  function blockMarkup(block) {
    const heading = block.title ? `<h2>${E(T(block.title))}</h2>` : '';
    let body = '';
    if (block.type === 'metrics') body = `<div class="metrics">${block.items.map(([title, value]) => `<div class="metric"><strong>${E(value)}</strong><small>${E(T(title))}</small></div>`).join('')}</div>`;
    else if (block.type === 'rows') body = `<div class="list">${block.items.map(rowMarkup).join('')}</div>`;
    else if (block.type === 'form') body = fieldsMarkup(block);
    else if (block.type === 'code') body = `<div class="code-wrap" tabindex="0" aria-label="${E(tr('代码与差异，可横向滚动', 'Code and diff, scroll horizontally'))}"><pre><code>${E(block.text)}</code></pre></div>`;
    else if (block.type === 'note') body = `<div class="note-box"><p>${E(T(block.text))}</p></div>`;
    else if (block.type === 'steps') body = `<ol class="steps">${block.items.map(item => `<li>${E(T(item))}</li>`).join('')}</ol>`;
    else if (block.type === 'tabs') body = `<div class="tabs" role="group" aria-label="${E(tr('相关页面', 'Related views'))}">${block.items.map(item => `<button type="button" class="${item.target === view.id ? 'active' : ''}" data-target="${E(item.target)}">${E(T(item.label))}</button>`).join('')}</div>`;
    return `<section class="block">${heading}${body}</section>`;
  }
  function statusMarkup(board) {
    const messages = {
      ready: ['当前输入可继续核对；示例数据仅用于评审。', 'Current inputs remain available; sample data is illustrative only.'],
      running: ['正在处理当前输入，离开页面不会中断任务。', 'Working on the current input. Leaving this view keeps the task running.'],
      completed: [view.applied ? '修复已模拟应用，复扫结果可查看；仍可撤销。' : '任务已完成。先看结论与覆盖，再定位首要证据。', view.applied ? 'The reviewed fix was simulated. Recheck results and undo remain available.' : 'Task complete. Review the outcome, coverage and primary evidence.'],
      failed: ['未完成本次任务。原输入已保留，可重试或补充信息。', 'The task did not finish. Input is preserved for retry or clarification.'],
      incomplete: ['现有证据不足，结论保持不完整；下方列出补证入口。', 'Evidence is insufficient. The result remains incomplete; capture options are listed below.'],
      cancelled: ['任务已取消，未确认的操作未应用。输入与筛选已保留。', 'Task cancelled. Unconfirmed actions were not applied. Input and filters are preserved.'],
      stale: ['输入已变化，此预览不能继续应用。请重新读取并生成预览。', 'Input changed. This preview cannot be applied. Reload and regenerate the preview.'],
      approval: ['等待确认。仅确认列明的操作，拒绝不会影响已有报告。', 'Awaiting approval for the listed action. Denial leaves existing reports unchanged.'],
      denied: ['本次操作已拒绝，未执行写入；可以继续查看已有证据。', 'Action denied. Nothing was written. Existing evidence remains readable.'],
      unsupported: ['宿主能力未核验或不可用。可使用 CLI 只读入口，写入仍需 TTY 审批。', 'Host capability is unverified or unavailable. Use the read-only CLI path; writes still require TTY approval.'],
      empty: ['当前没有可展示的结果。选择输入或打开最近一次任务。', 'No result to display. Select input or reopen a recent task.']
    };
    const tone = view.status === 'completed' ? 'success' : ['failed', 'denied'].includes(view.status) ? 'danger' :
      ['incomplete', 'stale', 'unsupported', 'approval'].includes(view.status) ? 'warning' : 'neutral';
    return `<div class="status" role="status" data-tone="${tone}">${icon(tone)}<div><strong>${E(T(states[view.status]))}</strong> · ${E(T(messages[view.status]))}</div></div>`;
  }
  const shellText = {
    contract: ['设计合同', 'Design contract'], board: ['画板', 'Board'], state: ['状态', 'State'],
    width: ['宽度', 'Width'], font: ['字号', 'Font size'], theme: ['主题', 'Theme'], language: ['语言', 'Language'],
    themeLight: ['浅色', 'Light'], themeDark: ['深色', 'Dark'], themeContrast: ['高对比', 'High contrast'],
    langZh: ['中文', '中文'], langEn: ['English', 'English'], compare: ['新旧对照', 'Compare legacy'],
    gallery: ['组件与状态', 'Components & states'], compareTitle: ['旧版结构示意', 'Legacy structure sketch'],
    compareNote: ['依据现有源码整理，非真实宿主截图。功能和审批语义保持一致。', 'Derived from current source; not a real host screenshot. Functions and approval semantics remain aligned.'],
    composerLabel: ['继续当前任务', 'Continue this task'],
    composerHint: ['Enter 发送 · Shift+Enter 换行', 'Enter to send · Shift+Enter for a new line'],
    localSim: ['本地评审模拟', 'Local review simulation'],
    stageFoot: ['画板可直接切换。示例仅用于评审，不生成产品验收结论。DSH 宽度与令牌仍待真实宿主核验。', 'Boards switch directly. Samples are for review and do not create product acceptance. DSH width and tokens still require real-host verification.']
  };
  function applyShellText() {
    for (const [key, value] of Object.entries(shellText))
      document.querySelectorAll(`[data-i18n="${key}"]`).forEach(node => { node.textContent = T(value); });
    document.documentElement.lang = view.lang === 'en' ? 'en' : 'zh-CN';
    document.title = tr('QualLens 0.8.0 · 双端高保真评审', 'QualLens 0.8.0 · Dual-host design review');
    $('review-controls').setAttribute('aria-label', tr('评审控制台', 'Review controls'));
    $('board-nav').setAttribute('aria-label', tr('全量画板', 'All boards'));
    $('board-select').setAttribute('aria-label', tr('画板', 'Board'));
    $('state-select').setAttribute('aria-label', tr('状态', 'State'));
    $('width-select').setAttribute('aria-label', tr('宽度', 'Width'));
    $('font-select').setAttribute('aria-label', tr('字号', 'Font size'));
    $('theme-select').setAttribute('aria-label', tr('主题', 'Theme'));
    $('lang-select').setAttribute('aria-label', tr('语言', 'Language'));
  }
  function refreshControls() {
    $('board-select').innerHTML = boards.map(board => `<option value="${E(board.id)}">${board.host.toUpperCase()} · ${E(T(board.title))}</option>`).join('');
    $('board-select').value = view.id;
    $('state-select').innerHTML = Object.entries(states).map(([key, label]) => `<option value="${key}">${E(T(label))}</option>`).join('');
    $('state-select').value = view.status;
    const groups = new Map();
    for (const board of boards) { const key = `${board.host} · ${T(board.group)}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(board); }
    $('board-nav').innerHTML = [...groups].map(([group, entries]) => `<h2><span>${E(group)}</span><span class="nav-count" aria-hidden="true">${entries.length}</span></h2>${entries.map(board => `<button type="button" data-target="${E(board.id)}" ${view.id === board.id ? 'aria-current="page"' : ''}>${E(T(board.title))}</button>`).join('')}`).join('');
    $('review-note').textContent = tr('双端高保真评审 · 示例数据 · 宿主验收待完成', 'Dual-host design review · Illustrative data · Host acceptance pending');
    $('board-count').textContent = tr(`${boards.length} 个画板 · ${Object.keys(states).length} 种可检视状态`, `${boards.length} boards · ${Object.keys(states).length} inspectable states`);
    applyShellText();
  }
  function render() {
    const board = current(); if (!board) return;
    $('frame').dataset.board = board.id; $('frame').dataset.host = board.host;
    document.body.dataset.host = board.host;
    $('page-title').textContent = T(board.title);
    $('host-label').textContent = board.host === 'ide' ? 'DevEco Studio · QualLens' : 'DSH Desktop · QualLens';
    const sourcePath = board.source.split(' | ')[0];
    $('source-label').textContent = sourcePath.length > 46 ? `…/${sourcePath.split('/').slice(-2).join('/')}` : sourcePath;
    $('source-label').title = board.source;
    $('source-label').setAttribute('aria-label', tr('来源：', 'Source: ') + board.source);
    const empty = view.status === 'empty';
    const submitted = view.id === 'conversation' && view.submittedPrompts.length
      ? `<section class="block submitted"><h2>${E(tr('本次补充', 'Added input'))}</h2>${view.submittedPrompts.map(text => `<div class="note-box"><p>${E(text)}</p></div>`).join('')}</section>` : '';
    $('content').innerHTML = `<div class="eyebrow">${E(T(board.group))}</div><p class="summary">${E(T(board.summary))}</p>${statusMarkup(board)}${view.status === 'running' ? '<div class="progress" aria-label="进度"><span></span></div>' : ''}${empty ? `<div class="blank"><h2>${E(tr('从一份输入开始', 'Start with input'))}</h2><p>${E(tr('当前状态无结果；返回后草稿仍在。', 'No result in this state. Your draft remains available.'))}</p></div>` : submitted + board.blocks.map(blockMarkup).join('')}<div class="actions">${(board.actions || []).map(actionMarkup).join('')}${['failed', 'incomplete', 'cancelled', 'stale', 'unsupported', 'denied', 'empty'].includes(view.status) ? `<button type="button" data-recover>${E(tr('恢复到原输入', 'Recover input'))}</button>` : ''}</div>`;
    $('prompt').value = view.promptDrafts.get(view.id) ?? '';
    $('prompt').placeholder = tr('描述问题，或补充一份证据…', 'Describe the issue or add evidence…');
    $('submit-prompt').textContent = tr('发送', 'Send'); $('current-task').textContent = tr('返回当前任务', 'Return to current task');
    $('back-button').setAttribute('aria-label', tr('返回', 'Back')); $('home-button').setAttribute('aria-label', tr('回到首页', 'Go to home'));
    $('old-view').innerHTML = `<strong>${E(T(board.title))}</strong><ul><li>${E(tr('标题与任务选择', 'Title and task selection'))}</li><li>${E(tr('完整结果逐段排列', 'Full result shown sequentially'))}</li><li>${E(tr('证据与操作位于详细报告内', 'Evidence and actions inside the detailed report'))}</li></ul><div>${E(tr('新版首屏：一句结论 → 覆盖与缺口 → 首要证据 → 行动', 'New first view: outcome → coverage and gaps → primary evidence → action'))}</div>`;
    refreshControls();
    fitStage();
  }
  function fitStage() {
    const frame = $('frame'); if (!frame) return;
    const documentTop = frame.getBoundingClientRect().top + window.scrollY;
    const minimum = window.innerWidth <= 780 ? 420 : 460;
    const available = window.innerHeight - documentTop - 20;
    frame.style.height = `${Math.max(minimum, Math.min(840, available))}px`;
  }
  function run(action) {
    const invalid = [...$('content').querySelectorAll('[required]')].find(input => !input.checkValidity());
    if (invalid) { invalid.reportValidity(); return; }
    saveDrafts();
    view.generation++; clearTimeout(view.timer);
    const inputBoard = view.id;
    const runningBoard = action.target || view.id;
    const destination = action.result || action.target || view.id;
    view.pending = { input: inputBoard, result: destination, runningBoard, generation: view.generation, done: false };
    if (action.target) navigate(action.target);
    view.status = 'running'; render();
    const generation = view.generation;
    // 本地模拟仅用于画板评审；没有模型、文件系统或设备调用。
    view.timer = setTimeout(() => {
      if (generation !== view.generation) return;
      const pending = view.pending;
      pending.done = true;
      if (view.id === runningBoard) {
        navigate(pending.result, false);
        view.status = 'completed'; render();
        announce(tr('评审任务已完成', 'Review task completed'));
      } else {
        // 离开运行页不劫持当前页面，后台完成后由“返回当前任务”进入结果。
        announce(tr('评审任务已在后台完成，可返回当前任务查看', 'Review task completed in the background; return to the task to view it'));
      }
    }, 1100);
  }
  function perform(action) {
    if (action.kind === 'navigate') return navigate(action.target);
    if (action.kind === 'back') return navigate(view.history.pop() || 'home', false);
    if (action.kind === 'run') return run(action);
    if (action.kind === 'cancel') {
      saveDrafts(); view.generation++; clearTimeout(view.timer); if (view.pending) view.pending.done = false;
      view.status = 'cancelled'; render();
      return announce(tr('已取消，草稿保留', 'Cancelled; draft preserved'));
    }
    if (action.kind === 'retry') { saveDrafts(); view.status = 'ready'; render(); return; }
    if (action.kind === 'apply') {
      if (['stale', 'denied', 'unsupported', 'cancelled', 'running', 'failed'].includes(view.status)) return announce(tr('当前状态禁止应用，请重新读取输入', 'Application is blocked; reload the input'));
      view.confirmAction = action; $('confirm-title').textContent = tr('确认应用修复', 'Apply the reviewed fix?');
      $('confirm-note').textContent = tr('仅模拟已预览的局部修改；不会写入源码。', 'Simulate only the reviewed local change. No source file is written.');
      $('dialog-cancel').textContent = tr('取消', 'Cancel'); $('dialog-confirm').textContent = tr('确认', 'Confirm');
      $('confirm-dialog').showModal(); return;
    }
    if (action.kind === 'undo') {
      if (!view.applied) return announce(tr('当前没有已应用的模拟修复', 'No simulated fix is applied'));
      view.applied = false; announce(tr('已模拟撤销，报告保留', 'Undo simulated; report preserved')); render(); return;
    }
    if (action.kind === 'export') {
      const text = JSON.stringify({ illustrative: true, board: view.id, status: view.status, source: current().source }, null, 2);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'quallens-design-example.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); announce(tr('已导出评审示例', 'Illustrative review exported')); return;
    }
    if (action.kind === 'copy') {
      const text = `${T(current().title)}\n${T(current().summary)}\n${current().source}`;
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => announce(tr('已复制', 'Copied')), () => announce(tr('复制不可用，请从代码块选择文本', 'Copy unavailable; select text from the code block')));
      else announce(tr('复制不可用，请从代码块选择文本', 'Copy unavailable; select text from the code block'));
      return;
    }
    if (action.kind === 'probe') { view.status = 'unsupported'; render(); announce(tr('模拟：宿主或模型尚未核验', 'Simulation: host or model is not verified')); return; }
    if (action.kind === 'save') { saveDrafts(); announce(tr('评审草稿已保存，不改变产品配置', 'Review draft saved; product configuration unchanged')); return; }
  }
  function recoverTarget() {
    const pending = view.pending;
    if (!pending) return view.id;
    return [pending.runningBoard, pending.result].includes(view.id) ? pending.input : view.id;
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.target) return navigate(button.dataset.target);
    if (button.hasAttribute('data-recover')) { saveDrafts(); navigate(recoverTarget(), false); return; }
    if (button.hasAttribute('data-action')) perform(current().actions[Number(button.dataset.action)]);
  });
  $('board-select').addEventListener('change', event => navigate(event.target.value));
  $('state-select').addEventListener('change', event => {
    saveDrafts(); clearTimeout(view.timer); view.generation++; if (view.pending) view.pending.done = false;
    view.status = event.target.value; render();
  });
  $('width-select').addEventListener('change', event => document.documentElement.style.setProperty('--width', `${event.target.value}px`));
  $('font-select').addEventListener('change', event => document.documentElement.style.setProperty('--font', `${13 * Number(event.target.value)}px`));
  $('theme-select').addEventListener('change', event => { document.body.dataset.theme = event.target.value; });
  $('lang-select').addEventListener('change', event => { saveDrafts(); view.lang = event.target.value; render(); });
  $('compare-toggle').addEventListener('change', event => { $('comparison').hidden = !event.target.checked; fitStage(); });
  $('back-button').addEventListener('click', () => navigate(view.history.pop() || 'home', false));
  $('home-button').addEventListener('click', () => navigate('home'));
  $('gallery-button').addEventListener('click', () => navigate('components'));
  $('current-task').addEventListener('click', () => {
    const pending = view.pending, destination = pending?.result || 'check-result', done = pending?.done;
    navigate(destination);
    if (done) { view.status = 'completed'; render(); }
  });
  $('submit-prompt').addEventListener('click', () => {
    const text = $('prompt').value.trim();
    if (!text) { $('prompt').focus(); announce(tr('请补充问题或证据', 'Add a question or evidence')); return; }
    saveDrafts();
    const sourceBoard = view.id;
    view.submittedPrompts.push(text);
    navigate('conversation');
    view.status = 'incomplete';
    view.promptDrafts.delete('conversation');
    view.promptDrafts.delete(sourceBoard);
    render();
    announce(tr('已加入本次评审输入', 'Input added to this review'));
  });
  $('prompt').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('submit-prompt').click(); }
  });
  $('content').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    if (!event.target.matches('input:not([type=checkbox])')) return;
    const primary = $('content').querySelector('[data-action].primary');
    if (!primary) return;
    event.preventDefault(); primary.click();
  });
  $('content').addEventListener('input', event => { if (event.target.closest('[data-field]')) saveDrafts(); });
  $('content').addEventListener('change', event => { if (event.target.closest('[data-field]')) saveDrafts(); });
  $('prompt').addEventListener('input', saveDrafts);
  $('dialog-cancel').addEventListener('click', () => { $('confirm-dialog').close(); view.status = 'cancelled'; render(); });
  $('dialog-confirm').addEventListener('click', () => {
    $('confirm-dialog').close(); view.applied = true; const action = view.confirmAction;
    navigate(action.result || action.target || 'check-result'); view.status = 'completed'; render();
  });
  $('confirm-dialog').addEventListener('cancel', event => { event.preventDefault(); $('confirm-dialog').close(); view.status = 'cancelled'; render(); });
  window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (byId.has(id) && id !== view.id) { saveDrafts(); view.id = id; render(); } });
  window.addEventListener('resize', fitStage);
  window.QL_REVIEW = { boards, states, view, navigate, render, perform };
  render();
})();
