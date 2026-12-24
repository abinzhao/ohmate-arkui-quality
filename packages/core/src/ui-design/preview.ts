import type { UiDesignOptions, UiDesignPageSpec } from './types.js';

export function demoStates(page: UiDesignPageSpec): string[] {
  const types = {
    home: ['loading', 'empty', 'failure'], list: ['loading', 'empty', 'failure'],
    detail: ['loading', 'failure'], form: ['invalid', 'submitting', 'failure', 'success'],
    settings: ['permission'], dashboard: ['loading', 'empty', 'stale', 'failure'],
    onboarding: ['success']
  };
  if (page.sections.some(section => section.type === 'form')) return ['default', ...types.form];
  return ['default', ...types[page.pageType].filter(state => page.pageType !== 'form' || state === 'failure')];
}

const VIEWPORTS = {
  phone: [['phone', '手机', 'Phone', 360, 780], ['phone-wide', '宽屏手机', 'Wide phone', 412, 860]],
  foldable: [['fold-in', '折叠内屏', 'Fold inner', 688, 882], ['fold-out', '折叠外屏', 'Fold cover', 360, 780]],
  tablet: [['tablet', '平板竖屏', 'Tablet portrait', 800, 1280], ['tablet-wide', '平板横屏', 'Tablet landscape', 1180, 800]],
  pc: [['pc', '电脑大窗', 'Desktop wide', 1280, 800], ['pc-small', '电脑小窗', 'Desktop compact', 640, 760]]
} as const;

export function viewportOptions(options: UiDesignOptions) {
  return options.devices.flatMap(device => VIEWPORTS[device].map(([id, zh, en, width, height]) => ({
    id, device, label: options.locale === 'en' ? en : zh, width, height
  })));
}

// 设备画布以实际可用宽度排版，编辑器缩窄时保留触控尺寸。
export const PREVIEW_STYLE = `
  [hidden]{display:none!important}
  body{overflow-wrap:anywhere}
  .studio-bar{position:relative;min-width:0;align-items:center;z-index:1}
  .studio-title>div{min-width:0}.studio-title strong,.studio-title small{white-space:normal;max-width:min(48ch,100%)}
  .studio-controls{min-width:0;display:flex;gap:10px;align-items:end;justify-content:flex-start;flex-wrap:wrap}
  .studio-controls label{display:grid;gap:4px;color:var(--muted);font-size:.75rem;min-width:0}
  .studio-controls select,.preview-notes summary{min-height:40px;border-radius:var(--radius-inner);padding:4px 9px;border:1px solid var(--line);background:var(--surface);color:var(--text);max-width:100%;font:inherit}
  .studio-controls select{min-width:7rem;width:100%;font-size:.875rem}
  .studio-body{min-width:0;display:flex;align-items:flex-start}
  .page-rail{width:clamp(136px,15vw,210px);flex:none;min-width:0}
  .rail-item strong,.rail-item small{white-space:normal;overflow-wrap:anywhere;min-width:0}
  .stage{min-width:0;padding:clamp(10px,2.2vw,32px);display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;align-items:start;overflow:visible;gap:16px}
  .preview-notes{color:var(--muted);min-width:0;width:min(100%,52rem);font-size:.8125rem;line-height:1.55}
  .preview-notes summary{cursor:pointer;display:list-item;padding:10px 12px;width:fit-content}
  .preview-notes p{margin:10px 0}.preview-notes ul{padding-inline-start:22px}
  .device-frame{zoom:1;width:min(100%,var(--frame-w));height:min(var(--frame-h),max(560px,calc(100dvh - 135px)));border:1px solid var(--line);container-type:inline-size;isolation:isolate}
  .device-status{height:30px;padding:0 20px}.device-screen{flex-direction:column!important;min-width:0}
  .page{min-width:0}.page-area{min-width:0;overflow:hidden}.page-scroll{padding:20px clamp(16px,4cqw,40px) 30px}
  .device-content{max-width:72ch;margin:0 auto;min-width:0}
  .nav-bar{min-height:48px;justify-content:space-between;border:0;background:var(--bg)}
  .nav-title{white-space:normal;font-size:1rem}.nav-actions{min-width:0;flex-wrap:wrap}
  .icon-button{min-width:40px;min-height:40px}
  .page-intro{padding:4px 0 2px}.page-intro h1{font-size:clamp(1.625rem,5.4cqw,2rem);line-height:1.2;margin:0 0 8px;letter-spacing:-.015em}
  .page-intro h1:focus{outline:0}.page-intro p{font-size:.9375rem;line-height:1.55;margin:0;color:var(--muted)}
  .hero-block{padding:18px;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--surface)}
  .hero-block .eyebrow{font-size:.75rem;margin-bottom:8px;color:var(--muted)}
  .page[data-page-type=form] .device-content,.page[data-page-type=onboarding] .device-content{max-width:29rem}
  .page[data-page-type=form] .page-scroll{background:var(--surface)}
  .page[data-page-type=form] .section{margin-top:24px}
  .page[data-page-type=settings] .list-icon{display:none}
  .page[data-page-type=settings] .section{margin-top:16px}
  .page[data-page-type=dashboard] .section:first-child{margin-top:14px}
  .section{margin-top:20px}.section-head{align-items:baseline;flex-wrap:wrap}
  .section h2,.modal h2{font-size:1rem;line-height:1.35}.section p,.modal p{font-size:.875rem;line-height:1.45}
  .section-actions,.hero-actions,.modal-actions,.form-actions,.onboard-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .form-panel{padding:0;border:0;background:transparent;gap:15px}.field{min-width:0;gap:5px;font-size:.875rem;line-height:1.4}
  .field input{height:auto;min-height:48px;padding:8px 12px;border-radius:var(--radius-inner)}
  .field input[aria-invalid=true]{border-color:var(--danger)}.field-error{color:var(--danger);font-size:.8125rem}.field-error:empty,.form-feedback:empty{display:none}
  .form-actions .action-primary{min-width:min(100%,9rem)}.form-feedback,.page-state{font-size:.875rem;line-height:1.5;border-radius:var(--radius-inner);padding:10px 12px;background:var(--accent-soft);color:var(--text)}
  .identity-mark{display:grid;place-items:center;width:40px;height:40px;border-radius:var(--radius-inner);background:var(--button-fill);color:var(--button-text);margin-bottom:10px}
  .neighborhood-art{margin-top:15px;min-height:94px;background:var(--button-fill);color:var(--button-text);display:grid;place-items:center;border-radius:var(--radius-card);overflow:hidden}
  .neighborhood-art svg{display:block;width:100%;height:auto;max-height:138px}
  [data-sign-in] .page-scroll{padding-top:22px}
  [data-sign-in] .page-intro h1{font-size:1.875rem}
  [data-sign-in] .section{margin-top:15px!important}
  [data-sign-in] .form-panel{gap:11px}
  [data-sign-in] .form-actions{justify-content:space-between}
  [data-sign-in] .form-actions .action-primary,[data-sign-in] .extra-actions .action{width:100%}
  [data-sign-in] .form-actions .action-quiet{border:0;background:transparent;color:var(--text);min-height:40px;padding-inline:0}
  .extra-actions{margin-top:12px}
  .demo-separator{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:10px;color:var(--muted);font-size:.8125rem}
  .demo-separator::before,.demo-separator::after{content:"";flex:1;height:1px;background:var(--line)}
  .form-feedback[data-tone=failure],.form-feedback[data-tone=invalid]{color:var(--danger);background:var(--surface-raised)}
  .form-feedback[data-tone=success]{color:var(--success);background:var(--surface-raised)}.demo-caption{color:var(--muted)}
  .page-state{margin-top:16px}.page[data-preview-state=empty] .page-sections,.page[data-preview-state=loading] .page-sections,.page:not([data-page-type=form])[data-preview-state=failure] .page-sections{display:none}
  .search-field{margin-bottom:12px}
  .list-row{cursor:default;min-width:0}.list-row:is(button,label){cursor:pointer}
  .list-copy small{font-size:.8125rem;line-height:1.4;white-space:normal;overflow-wrap:anywhere}
  .list-row:is([aria-current=page],:focus-visible,:hover) .list-copy small{color:var(--text)}
  .list-copy strong,.content-card h3,.timeline h3{font-size:.9375rem}.content-card p,.timeline p{font-size:.875rem}.list-value,.status-pill{font-size:.75rem}
  .metric-card strong{font-size:1.375rem;line-height:1.2}.metric-card span,.metric-card small{font-size:.8125rem;line-height:1.4}
  .toggle{appearance:none;flex:none;width:46px;height:40px;position:relative;margin:0;cursor:pointer;color:var(--muted)}
  .toggle::before,.toggle::after{content:"";position:absolute;top:50%;transform:translateY(-50%);border-radius:999px}
  .toggle::before{inset-inline:0;height:24px;background:var(--line);border:1px solid var(--muted)}
  .toggle::after{width:16px;height:16px;inset-inline-start:4px;background:currentColor}.toggle:checked::before{background:var(--accent-strong);border-color:transparent}
  .toggle:checked::after{inset-inline-start:26px;background:var(--on-accent)}.toggle:disabled{opacity:.6}
  .device-related{display:none}.tab-bar{display:grid!important}.tab-bar button{font-size:.75rem;min-height:48px;line-height:1.3;overflow-wrap:anywhere}
  .action{min-height:48px;max-width:100%;padding:8px 13px;font-size:.875rem;line-height:1.35;text-align:center}
  .action-primary{background:var(--button-fill);color:var(--button-text)}.action-primary:hover{background:color-mix(in srgb,var(--button-fill) 88%,var(--button-text))}
  .action:disabled{opacity:.55;cursor:default}.onboard-actions{margin-top:20px}.onboard-actions span{color:var(--muted);font-size:.8125rem}
  .modal{margin:auto;border-radius:var(--radius-sheet);max-width:calc(100% - 28px);color:var(--text);padding:20px;max-height:80vh}
  .modal::backdrop{background:rgba(0,0,0,.42)}.modal .field{margin:12px 0}
  .toast{position:absolute;max-width:calc(100% - 16px);width:max-content;text-align:center;line-height:1.4;font-size:.8125rem}
  @container (min-width: 550px){
    .device-related{display:block;min-width:0;flex:0 0 34%;max-width:18rem;overflow:auto;padding:18px 12px;border-inline-end:1px solid var(--line)}
    .device-related>strong{display:block;margin-bottom:10px}.device-related .list-row[aria-current=page]{background:var(--accent-soft)}
    .card-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.metric-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
  }
  @container (max-width: 549px){body[data-device] .metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}body[data-device] .card-grid{grid-template-columns:minmax(0,1fr)}}
  @media(max-width:760px){.studio-bar{align-items:flex-start}.studio-controls{width:100%}.stage{width:100%}.device-frame{zoom:1;border-radius:24px}}
  @media(min-width:1140px){.stage:has(.preview-notes[open]){grid-template-columns:minmax(0,1fr) minmax(170px,230px)}}
`;

// 此脚本为本地常量。输入值只存在于当前 DOM，不通过网络、URL 或存储传递。
export const PREVIEW_INTERACTIONS = String.raw`
(() => {
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const find = (selector, root = document) => root.querySelector(selector);
  const body = document.body, en = document.documentElement.lang === 'en';
  const word = (zh, english) => en ? english : zh;
  const frame = find('.device-frame'), pages = all('[data-page-id]');
  const statePicker = find('[data-state-select]'), pagePicker = find('[data-page-select]');
  const toast = find('[role=status].toast'), trail = [], owners = new WeakMap();
  const formRuns = new WeakMap(), onboard = new WeakMap();
  let active = pages[0], toastTimer;
  const labels = {
    default: word('默认', 'Default'), invalid: word('输入错误', 'Invalid input'),
    submitting: word('提交中', 'Submitting'), failure: word('失败重试', 'Failure and retry'),
    success: word('演示成功', 'Demo success'), loading: word('加载中', 'Loading'),
    empty: word('空白', 'Empty'), permission: word('权限受限', 'Permission restricted'),
    stale: word('数据过期', 'Stale data')
  };
  const status = {
    loading: word('正在加载示例内容…', 'Loading sample content…'),
    empty: word('当前没有可显示的内容。', 'There is no content to show.'),
    failure: word('模拟加载失败。', 'Simulated loading failure.'),
    permission: word('权限受限。此预览不会发起设备授权。', 'Permission restricted. This preview does not request device access.'),
    stale: word('当前展示上一次的示例数据。', 'Showing the last sample data.'),
    success: word('已完成引导演示。', 'Onboarding demo completed.')
  };
  const demoMessage = {
    invalid: word('请检查标出的输入。', 'Check the marked fields.'),
    submitting: word('正在模拟提交…', 'Simulating submission…'),
    failure: word('模拟提交失败；可再次提交。', 'Simulated submission failed. Try again.'),
    success: word('演示提交成功。', 'Demo submission succeeded.')
  };
  function show(message) {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  }
  function syncState() {
    const value = active.dataset.previewState;
    statePicker.replaceChildren(...active.dataset.states.split(' ').map(key => new Option(labels[key], key, false, value === key)));
  }
  function selectPage(id, focus = true) {
    const next = pages.find(page => page.dataset.pageId === id);
    if (!next) return false;
    all('dialog[open]').forEach(dialog => dialog.close());
    active = next;
    pages.forEach(page => page.classList.toggle('active', page === next));
    all('.rail-item').forEach(button => {
      const selected = button.dataset.page === id;
      button.classList.toggle('active', selected);
      if (selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    all('.device-related [data-go]', next).forEach(button => {
      if (button.dataset.go === id) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    if (pagePicker) pagePicker.value = id;
    if (focus) find('h1', active).focus({ preventScroll: true });
    syncState();
    return true;
  }
  function navigate(id, focus = true) {
    if (id === active.dataset.pageId) return;
    const from = active.dataset.pageId;
    if (selectPage(id, focus)) { trail.push(from); if (trail.length > 24) trail.shift(); }
    else show(word('此目标页不在当前设计稿中。', 'The target page is outside this design.'));
  }
  function returnPage() {
    const previous = trail.pop();
    if (previous) selectPage(previous);
    else if (pages[0] !== active) selectPage(pages[0].dataset.pageId);
    else show(word('当前已在起始页。', 'You are already on the first page.'));
  }
  function setForm(form, state, preserve = false) {
    if (!preserve) clearTimeout(formRuns.get(form)?.timer);
    const busy = state === 'submitting';
    const submit = find('[type=submit]', form);
    submit.disabled = busy;
    submit.setAttribute('aria-busy', String(busy));
    find('[data-fill-example]', form).disabled = busy;
    const report = find('[data-form-feedback]', form);
    report.dataset.tone = state;
    report.textContent = demoMessage[state] || '';
    const page = form.closest('[data-page-id]');
    page.dataset.previewState = state;
    if (page === active) statePicker.value = state;
  }
  function flag(field, message) {
    find('.field-error', field.closest('.field')).textContent = message;
    if (message) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
  }
  function validate(form, forceInvalid = false) {
    return all('input', form).filter((field, index) => {
      const value = field.value.trim();
      const invalid = (forceInvalid && index === 0) || (!value && field.required) ||
        (value && (field.minLength > 0 && value.length < field.minLength ||
          field.type === 'tel' && !/^\+?[0-9 ()-]{7,20}$/.test(value) || !field.validity.valid));
      flag(field, invalid ? field.dataset.fieldMessage ||
        (value ? word('请检查输入的格式或长度。', 'Check the format or length.') : word('请填写这一项。', 'Fill in this field.')) : '');
      return invalid;
    });
  }
  function setState(state, page = active) {
    page.dataset.previewState = state;
    const forms = all('[data-demo-form]', page);
    if (forms.length) {
      forms.forEach(form => {
        all('input', form).forEach(field => flag(field, ''));
        if (state === 'invalid') validate(form, true);
        setForm(form, state);
        formRuns.set(form, { attempt: state === 'failure' || state === 'success' ? 1 : 0 });
      });
    } else {
      const banner = find('[data-page-state]', page);
      banner.textContent = status[state] || '';
      if (state === 'failure') {
        const retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'action action-quiet';
        retry.dataset.restore = ''; retry.textContent = word('重试', 'Retry');
        banner.append(' ', retry);
      }
      banner.hidden = !banner.textContent;
      all('[data-demo-switch]', page).forEach(toggle => { toggle.disabled = state === 'permission'; });
    }
    if (page === active) statePicker.value = state;
  }
  function onboarding(page, move) {
    const steps = all('[data-onboard-step]', page);
    const current = onboard.get(page) || 0;
    if (move === 'skip' || move === 'next' && current >= steps.length - 1) {
      const next = find('.hero-actions [data-go]', page);
      if (next && pages.some(target => target.dataset.pageId === next.dataset.go)) navigate(next.dataset.go);
      else setState('success', page);
      return;
    }
    const index = Math.max(0, current + (move === 'next' ? 1 : -1));
    onboard.set(page, index);
    steps.forEach((step, key) => { step.hidden = key !== index; });
    find('[data-onboard-position]', page).textContent = (index + 1) + ' / ' + steps.length;
    find('[data-onboard-back]', page).disabled = index === 0;
    find('[data-onboard-next]', page).textContent = index === steps.length - 1 ? word('开始', 'Start') : word('下一步', 'Next');
    setState('default', page);
  }
  function submitForm(form) {
    if (!form?.matches('[data-demo-form]') || find('[type=submit]', form).disabled) return;
    const invalid = validate(form);
    if (invalid.length) { setForm(form, 'invalid'); invalid[0].focus(); return; }
    const runs = formRuns.get(form) || { attempt: 0 };
    runs.attempt++;
    setForm(form, 'submitting');
    runs.timer = setTimeout(() => {
      setForm(form, runs.attempt === 1 ? 'failure' : 'success');
      if (runs.attempt > 1) all('input[type=password]', form).forEach(field => { field.value = ''; });
    }, 520);
    formRuns.set(form, runs);
  }
  document.addEventListener('submit', event => {
    event.preventDefault();
    submitForm(event.target);
  });
  document.addEventListener('keydown', event => {
    const input = event.target;
    if (event.key !== 'Enter' || event.isComposing || !input.matches('[data-demo-form] input')) return;
    event.preventDefault();
    submitForm(input.form);
  });
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.matches('[data-filter]')) {
      const list = input.closest('[data-list]');
      const needle = input.value.trim().toLocaleLowerCase();
      const rows = all('[data-list-row]', list);
      rows.forEach(row => { row.hidden = !row.textContent.toLocaleLowerCase().includes(needle); });
      find('[data-list-empty]', list).hidden = rows.some(row => !row.hidden);
    } else if (input.matches('[data-field-message][aria-invalid]')) flag(input, '');
  });
  document.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (!control || control.disabled) return;
    const data = control.dataset;
    if ('submit' in data && control.form) { event.preventDefault(); submitForm(control.form); }
    else if (data.page) navigate(data.page, false);
    else if (data.go) navigate(data.go);
    else if ('back' in data) returnPage();
    else if ('restore' in data) setState('default');
    else if ('openModal' in data) {
      const dialog = all('dialog[data-modal]').find(item => item.dataset.modal === active.dataset.pageId);
      if (dialog && !dialog.open) { owners.set(dialog, control); dialog.showModal(); }
      else show(word('此操作仅为演示入口。', 'This is a demonstration entry.'));
    } else if ('closeModal' in data) control.closest('dialog')?.close();
    else if ('fillExample' in data) {
      const form = control.closest('form');
      all('input', form).forEach(field => {
        const sample = { password: 'demo-only', tel: '01000000000', email: 'demo@example.invalid', number: '1' }[field.type] || word('示例内容', 'Sample value');
        field.value = field.type !== 'number' && field.minLength > sample.length ? sample.padEnd(field.minLength, '0') : sample;
        flag(field, '');
      });
      setForm(form, 'default');
    } else if ('onboardBack' in data) onboarding(active, 'back');
    else if ('onboardNext' in data) onboarding(active, 'next');
    else if ('onboardSkip' in data) onboarding(active, 'skip');
    else if ('feedback' in data || 'submit' in data && !control.form) show(word('演示入口，未连接服务：', 'Demo only, no service is connected: ') + (data.feedback || control.textContent.trim()));
  });
  all('dialog[data-modal]').forEach(dialog => dialog.addEventListener('close', () => {
    all('input[type=password]', dialog).forEach(field => { field.value = ''; });
    owners.get(dialog)?.focus();
  }));
  function viewport() {
    const choice = find('[data-viewport-select]').selectedOptions[0];
    body.dataset.device = choice.dataset.device;
    body.dataset.viewport = choice.value;
    frame.style.setProperty('--frame-w', choice.dataset.width + 'px');
    frame.style.setProperty('--frame-h', choice.dataset.height + 'px');
  }
  find('[data-viewport-select]').addEventListener('change', viewport);
  find('[data-theme-select]').addEventListener('change', event => { body.dataset.theme = event.target.value; });
  pagePicker?.addEventListener('change', event => navigate(event.target.value, false));
  statePicker.addEventListener('change', event => setState(event.target.value));
  viewport();
  selectPage(active.dataset.pageId, false);
})();
`;
