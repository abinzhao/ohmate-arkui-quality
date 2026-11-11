import { escapeHtml } from '../reports.js';
import type { UiDesignAction, UiDesignItem, UiDesignOptions, UiDesignSection, UiDesignSectionType, UiDesignSpec,
  UiDesignTokens, UiDesignBriefAssessment } from './types.js';

const PALETTES: Record<Exclude<UiDesignOptions['palette'], 'custom'>, { accent: string; strong: string; soft: string }> = {
  'sea-blue': { accent: '#2F6BFF', strong: '#1F4FCC', soft: '#EAF0FF' },
  teal: { accent: '#187F78', strong: '#0F5F5A', soft: '#E4F5F1' },
  amber: { accent: '#B96816', strong: '#8D4A08', soft: '#FFF0DD' },
  coral: { accent: '#C74B4B', strong: '#9E3333', soft: '#FDE8E8' },
  jade: { accent: '#2F7D4D', strong: '#1E5E37', soft: '#E5F4EA' }
};

const HEX = /^#[0-9a-fA-F]{6}$/;

function palette(options: UiDesignOptions): { accent: string; strong: string; soft: string } {
  if (options.palette === 'custom') {
    const accent = options.accent && HEX.test(options.accent) ? options.accent : '#2F6BFF';
    return { accent, strong: accent, soft: `${accent}18` };
  }
  return PALETTES[options.palette];
}

export function uiDesignTokens(options: UiDesignOptions): UiDesignTokens {
  const value = palette(options);
  return {
    accent: value.accent,
    accentStrong: value.strong,
    accentSoft: value.soft,
    background: '#F3F5F9',
    surface: '#FFFFFF',
    surfaceRaised: '#FBFCFE',
    text: '#172033',
    muted: '#667085',
    line: '#E1E6EF',
    success: '#26734D',
    warning: '#9A5B00',
    danger: '#B42318'
  };
}

function darkTokens(tokens: UiDesignTokens): UiDesignTokens {
  return {
    ...tokens,
    background: '#0E131B',
    surface: '#171E29',
    surfaceRaised: '#202837',
    text: '#F3F6FB',
    muted: '#A5B0C2',
    line: '#303A4B',
    success: '#58C28A',
    warning: '#F0B35A',
    danger: '#FF8A80'
  };
}

function icon(name: string, size = 20): string {
  const paths: Record<string, string> = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    home: '<path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    chart: '<path d="M4 19V9m5 10V5m5 14v-7m5 7V3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.16.37.38.7.68.98.3.28.66.47 1.06.56H21v4h-.1a1.7 1.7 0 0 0-1.5 1.46Z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>'
  };
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.arrow}</svg>`;
}

function action(action: UiDesignAction | undefined, fallbackKind: UiDesignAction['kind'] = 'primary'): string {
  if (!action?.label?.trim()) return '';
  const kind = action.kind ?? fallbackKind;
  const attributes = action.icon === 'plus' || kind === 'primary'
    ? 'data-toast="操作已触发"'
    : 'data-toast="已更新"';
  return `<button class="action action-${kind}" type="button" ${attributes}>${action.icon ? icon(action.icon, 16) : ''}<span>${escapeHtml(action.label)}</span></button>`;
}

function itemIcon(item: UiDesignItem, index: number): string {
  const status = (item.status ?? '').toLowerCase();
  if (/warn|alert|告警|风险/.test(status)) return icon('bell', 18);
  if (/ok|pass|正常|成功/.test(status)) return icon('check', 18);
  return `<span class="item-index">${index + 1}</span>`;
}

function renderItems(items: UiDesignItem[] | undefined, kind: UiDesignSectionType): string {
  const values = (items ?? []).slice(0, 12);
  if (kind === 'metrics') return `<div class="metric-grid">${values.map(item => `<article class="metric-card"><strong>${escapeHtml(item.value || item.title)}</strong><span>${escapeHtml(item.title)}</span>${item.meta ? `<small>${escapeHtml(item.meta)}</small>` : ''}</article>`).join('')}</div>`;
  if (kind === 'cards') return `<div class="card-grid">${values.map(item => `<article class="content-card" tabindex="0">
    <div class="card-top"><span class="card-mark">${escapeHtml(item.badge || item.value || '•')}</span>${item.status ? `<span class="status-pill">${escapeHtml(item.status)}</span>` : ''}</div>
    <h3>${escapeHtml(item.title)}</h3>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}
    ${item.meta ? `<div class="item-meta">${escapeHtml(item.meta)}</div>` : ''}</article>`).join('')}</div>`;
  if (kind === 'list') return `<div class="list-panel">${values.map((item, index) => `<button class="list-row" type="button" data-toast="${escapeHtml(item.title)}">
    <span class="list-icon">${itemIcon(item, index)}</span><span class="list-copy"><strong>${escapeHtml(item.title)}</strong>${item.description ? `<small>${escapeHtml(item.description)}</small>` : ''}</span>
    ${item.value || item.badge ? `<span class="list-value">${escapeHtml(item.value || item.badge || '')}</span>` : ''}${icon('chevron', 16)}</button>`).join('')}</div>`;
  if (kind === 'timeline') return `<div class="timeline">${values.map((item, index) => `<article class="timeline-item">
    <span class="timeline-dot ${index === 0 ? 'active' : ''}"></span><div><h3>${escapeHtml(item.title)}</h3>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}${item.meta ? `<small>${escapeHtml(item.meta)}</small>` : ''}</div></article>`).join('')}</div>`;
  if (kind === 'form') return `<form class="form-panel" data-demo-form>${values.map((item, index) => `<label class="field"><span>${escapeHtml(item.title)}</span><input name="field-${index}" placeholder="${escapeHtml(item.description || '请输入')}" value="${escapeHtml(item.value || '')}" ${index === 0 ? 'autofocus' : ''}></label>`).join('')}<button class="action action-primary" type="submit">${icon('check', 16)}<span>提交</span></button></form>`;
  if (kind === 'notice') return `<div class="notice">${icon('bell', 20)}<div><strong>${escapeHtml(values[0]?.title || '提示')}</strong>${values[0]?.description ? `<p>${escapeHtml(values[0].description)}</p>` : ''}</div></div>`;
  return `<div class="empty-state">${icon('search', 28)}<h3>${escapeHtml(values[0]?.title || '暂无内容')}</h3><p>${escapeHtml(values[0]?.description || '完成第一个操作后，这里会显示结果。')}</p></div>`;
}

function renderSection(section: UiDesignSection, index: number): string {
  const actions = (section.actions ?? []).map(value => action(value, 'quiet')).join('');
  const body = renderItems(section.items, section.type);
  return `<section class="section" aria-labelledby="section-${index}">
    <div class="section-head"><div>${section.title ? `<h2 id="section-${index}">${escapeHtml(section.title)}</h2>` : ''}${section.description ? `<p>${escapeHtml(section.description)}</p>` : ''}</div>${actions ? `<div class="section-actions">${actions}</div>` : ''}</div>
    ${body}</section>`;
}

function renderModal(spec: UiDesignSpec): string {
  if (!spec.modal) return '';
  const fields = (spec.modal.fields ?? []).slice(0, 8).map(field => `<label class="field"><span>${escapeHtml(field.label)}</span><input placeholder="${escapeHtml(field.placeholder || '')}" value="${escapeHtml(field.value || '')}"></label>`).join('');
  return `<div class="modal-backdrop" id="design-modal" aria-hidden="true"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal-head"><h2 id="modal-title">${escapeHtml(spec.modal.title)}</h2><button class="icon-button" type="button" data-close-modal aria-label="关闭">${icon('close', 18)}</button></div>
    ${spec.modal.description ? `<p>${escapeHtml(spec.modal.description)}</p>` : ''}${fields}
    <div class="modal-actions">${(spec.modal.actions ?? []).map(value => action(value, 'secondary')).join('')}<button class="action action-primary" type="button" data-close-modal>完成</button></div>
  </section></div>`;
}

export function renderUiDesignHtml(spec: UiDesignSpec, options: UiDesignOptions, tokens: UiDesignTokens): string {
  const dark = darkTokens(tokens);
  const navActions = (spec.navigation?.actions ?? []).map(value => `<button class="icon-button" type="button" aria-label="${escapeHtml(value.label)}" data-toast="${escapeHtml(value.label)}">${icon(value.icon ?? 'more', 18)}</button>`).join('');
  const hero = spec.hero ?? { title: spec.title, description: spec.subtitle, eyebrow: spec.eyebrow, actions: [spec.primaryAction, spec.secondaryAction].filter(Boolean) as UiDesignAction[] };
  const heroActions = (hero.actions ?? []).filter(Boolean).map(value => action(value, 'primary')).join('');
  const sections = spec.sections.map(renderSection).join('');
  const bottomItems = spec.pageType === 'settings' ? ['settings', 'user'] : spec.pageType === 'dashboard' ? ['home', 'chart', 'user'] : ['home', 'list', 'user'];
  const bottomNav = `<nav class="bottom-nav" aria-label="主导航">${bottomItems.map((name, index) => `<button class="${index === 0 ? 'active' : ''}" type="button" data-toast="${name}">${icon(name as 'home', 20)}<span>${name === 'home' ? '首页' : name === 'list' ? '内容' : name === 'chart' ? '趋势' : name === 'settings' ? '设置' : '我的'}</span></button>`).join('')}</nav>`;
  return `<!doctype html><html lang="${options.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>${escapeHtml(spec.title)}</title><style>
  :root{--accent:${tokens.accent};--accent-strong:${tokens.accentStrong};--accent-soft:${tokens.accentSoft};--bg:${tokens.background};--surface:${tokens.surface};--surface-raised:${tokens.surfaceRaised};--text:${tokens.text};--muted:${tokens.muted};--line:${tokens.line};--success:${tokens.success};--warning:${tokens.warning};--danger:${tokens.danger};--shadow:0 18px 46px rgba(24,37,63,.10);--radius:18px}
  body[data-theme="dark"]{--bg:${dark.background};--surface:${dark.surface};--surface-raised:${dark.surfaceRaised};--text:${dark.text};--muted:${dark.muted};--line:${dark.line};--success:${dark.success};--warning:${dark.warning};--danger:${dark.danger};--shadow:0 20px 50px rgba(0,0,0,.30)}
  @media(prefers-color-scheme:dark){body[data-theme="system"]{--bg:${dark.background};--surface:${dark.surface};--surface-raised:${dark.surfaceRaised};--text:${dark.text};--muted:${dark.muted};--line:${dark.line};--success:${dark.success};--warning:${dark.warning};--danger:${dark.danger};--shadow:0 20px 50px rgba(0,0,0,.30)}}
  *{box-sizing:border-box}html,body{min-height:100%}body{margin:0;background:var(--bg);color:var(--text);font-family:"HarmonyOS Sans","HarmonyOS Sans SC",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.45;-webkit-font-smoothing:antialiased}.icon{flex:none;display:block}.app-shell{width:min(1180px,100%);margin:0 auto;min-height:100vh;background:var(--bg);padding-bottom:90px}.topbar{position:sticky;top:0;z-index:20;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;min-height:60px;padding:10px clamp(16px,3vw,32px);background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(18px);border-bottom:1px solid color-mix(in srgb,var(--line) 68%,transparent)}.topbar-title{font-size:15px;font-weight:650;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.topbar-leading,.topbar-actions{display:flex;align-items:center;gap:8px;min-width:0}.topbar-actions{justify-content:flex-end}.icon-button{border:0;background:transparent;color:var(--muted);width:38px;height:38px;display:grid;place-items:center;border-radius:50%;cursor:pointer}.icon-button:hover,.icon-button:focus-visible{background:var(--accent-soft);color:var(--accent);outline:none}.brand{display:flex;align-items:center;gap:8px;font-weight:750;font-size:13px;letter-spacing:.01em}.brand-mark{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;background:var(--accent);color:#fff;font-size:14px}.main{padding:clamp(18px,4vw,42px) clamp(16px,4vw,48px) 48px}.hero{padding:clamp(22px,4vw,42px);border:1px solid var(--line);border-radius:calc(var(--radius) + 6px);background:var(--surface);box-shadow:var(--shadow);position:relative;overflow:hidden}.hero:before{content:"";position:absolute;inset:0 0 auto;height:5px;background:var(--accent)}.eyebrow{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);font-weight:750}.hero h1{font-size:clamp(26px,4.6vw,44px);line-height:1.12;letter-spacing:-.02em;margin:10px 0 10px;max-width:16ch}.hero p{color:var(--muted);font-size:14px;max-width:62ch;margin:0}.hero-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:24px}.hero-badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:999px;padding:5px 9px;color:var(--muted);font-size:11px;margin-top:16px}.section{margin-top:30px}.section-head{display:flex;align-items:end;justify-content:space-between;gap:16px;margin-bottom:12px}.section h2{font-size:17px;margin:0}.section p{font-size:12px;color:var(--muted);margin:4px 0 0}.section-actions{display:flex;gap:6px;flex-wrap:wrap}.metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.metric-card,.content-card,.list-panel,.form-panel,.notice,.empty-state,.timeline{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}.metric-card{padding:16px}.metric-card strong{display:block;font-size:24px;line-height:1.1}.metric-card span{display:block;color:var(--muted);font-size:11px;margin-top:6px}.card-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.content-card{padding:18px;min-height:150px;display:flex;flex-direction:column;transition:transform .18s ease,border-color .18s ease}.content-card:hover,.content-card:focus-visible{transform:translateY(-2px);border-color:var(--accent);outline:none}.card-top{display:flex;align-items:center;justify-content:space-between;gap:8px}.card-mark{min-width:32px;height:32px;border-radius:10px;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-size:12px;font-weight:750;padding:0 8px}.status-pill,.item-meta{font-size:10px;color:var(--muted)}.status-pill{border:1px solid var(--line);border-radius:999px;padding:3px 7px}.content-card h3{font-size:15px;margin:18px 0 5px}.content-card p{font-size:12px;color:var(--muted);margin:0;line-height:1.5}.item-meta{margin-top:auto;padding-top:14px}.list-panel{overflow:hidden}.list-row{width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;background:transparent;border:0;border-bottom:1px solid var(--line);color:var(--text);text-align:left;cursor:pointer}.list-row:last-child{border-bottom:0}.list-row:hover,.list-row:focus-visible{background:var(--accent-soft);outline:none}.list-icon{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent);flex:none}.item-index{font-size:11px;font-weight:750}.list-copy{min-width:0;display:flex;flex-direction:column;gap:2px;flex:1}.list-copy strong{font-size:13px}.list-copy small{font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.list-value{font-size:11px;color:var(--muted)}.timeline{padding:8px 18px}.timeline-item{display:grid;grid-template-columns:12px 1fr;gap:12px;padding:14px 0;border-bottom:1px solid var(--line)}.timeline-item:last-child{border-bottom:0}.timeline-dot{width:8px;height:8px;border-radius:50%;background:var(--line);margin-top:6px}.timeline-dot.active{background:var(--accent);box-shadow:0 0 0 4px var(--accent-soft)}.timeline h3{font-size:13px;margin:0}.timeline p{font-size:12px;color:var(--muted);margin:4px 0}.timeline small{font-size:10px;color:var(--muted)}.form-panel{padding:18px;display:grid;gap:14px}.field{display:grid;gap:6px;font-size:12px;font-weight:650}.field input{width:100%;height:44px;border:1px solid var(--line);border-radius:11px;background:var(--surface-raised);color:var(--text);padding:0 12px;font:inherit;font-weight:400}.field input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}.notice{display:flex;gap:12px;align-items:flex-start;padding:16px;border-color:color-mix(in srgb,var(--warning) 35%,var(--line));background:color-mix(in srgb,var(--warning) 7%,var(--surface))}.notice .icon{color:var(--warning);margin-top:2px}.notice strong{font-size:13px}.notice p{font-size:12px;color:var(--muted);margin:4px 0 0}.empty-state{padding:40px 20px;text-align:center;color:var(--muted)}.empty-state .icon{margin:0 auto 12px}.empty-state h3{font-size:14px;color:var(--text);margin:0 0 5px}.empty-state p{font-size:12px;margin:0}.action{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:0 15px;border-radius:11px;border:1px solid transparent;font:inherit;font-size:12px;font-weight:700;cursor:pointer;transition:background .18s ease,transform .18s ease}.action:active{transform:scale(.98)}.action-primary{background:var(--accent);color:#fff}.action-primary:hover{background:var(--accent-strong)}.action-secondary{background:var(--surface-raised);border-color:var(--line);color:var(--text)}.action-quiet{min-height:32px;padding:0 10px;background:transparent;border-color:var(--line);color:var(--muted)}.bottom-nav{position:fixed;z-index:18;left:50%;bottom:14px;transform:translateX(-50%);width:min(420px,calc(100% - 28px));display:none;grid-template-columns:repeat(3,1fr);gap:4px;padding:6px;background:color-mix(in srgb,var(--surface) 90%,transparent);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);backdrop-filter:blur(18px)}.bottom-nav button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:10px;display:grid;justify-items:center;gap:3px;padding:7px;border-radius:14px;cursor:pointer}.bottom-nav button.active{background:var(--accent-soft);color:var(--accent)}.modal-backdrop{position:fixed;inset:0;z-index:50;background:rgba(10,18,30,.42);display:none;align-items:flex-end;justify-content:center;padding:18px}.modal-backdrop.open{display:flex}.modal{width:min(520px,100%);background:var(--surface);border:1px solid var(--line);border-radius:24px;padding:20px;box-shadow:0 24px 70px rgba(0,0,0,.24);max-height:85vh;overflow:auto}.modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.modal h2{font-size:18px;margin:0}.modal p{font-size:12px;color:var(--muted)}.modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}.toast{position:fixed;left:50%;bottom:84px;z-index:60;transform:translate(-50%,12px);opacity:0;pointer-events:none;background:#101828;color:#fff;border-radius:999px;padding:9px 14px;font-size:12px;transition:opacity .18s ease,transform .18s ease}.toast.show{opacity:1;transform:translate(-50%,0)}body[data-style="spatial"] .hero,body[data-style="spatial"] .content-card{box-shadow:0 22px 55px rgba(30,52,92,.14)}body[data-style="professional"]{--radius:12px}body[data-style="professional"] .main{padding-top:24px}body[data-style="professional"] .hero{box-shadow:none;padding:24px}body[data-style="professional"] .hero h1{font-size:clamp(24px,3.5vw,34px)}body[data-style="immersive"] .hero{background:color-mix(in srgb,var(--surface) 82%,var(--accent) 18%);border-color:color-mix(in srgb,var(--accent) 40%,var(--line))}body[data-style="immersive"] .metric-card,body[data-style="immersive"] .content-card{border-color:color-mix(in srgb,var(--accent) 26%,var(--line))}@media(max-width:760px){.app-shell{padding-bottom:100px}.main{padding:18px 14px 44px}.topbar{padding:8px 12px}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.card-grid{grid-template-columns:1fr}.hero{padding:22px 18px;border-radius:18px}.hero h1{font-size:30px}.hero-actions{display:grid;grid-template-columns:1fr 1fr}.hero-actions .action{width:100%}.bottom-nav{display:grid}.modal-backdrop{align-items:flex-end;padding:0}.modal{border-radius:24px 24px 0 0;max-height:88vh}.section{margin-top:24px}.topbar-title{display:none}}@media(min-width:761px){.bottom-nav{display:none}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
  </style></head><body data-theme="${options.theme}" data-style="${options.style}" data-device="${options.device}" data-page-type="${spec.pageType}"><div class="app-shell"><header class="topbar"><div class="topbar-leading">${spec.navigation?.back ? `<button class="icon-button" type="button" data-toast="返回" aria-label="返回">${icon('chevron', 18)}</button>` : `<div class="brand"><span class="brand-mark">Q</span><span>${escapeHtml(spec.navigation?.title || spec.title)}</span></div>`}</div><div class="topbar-title">${escapeHtml(spec.navigation?.title || spec.title)}</div><div class="topbar-actions"><button class="icon-button" type="button" data-theme-toggle aria-label="切换主题">${icon('theme', 18)}</button>${navActions}</div></header><main class="main"><section class="hero"><div class="eyebrow">${escapeHtml(hero.eyebrow || spec.eyebrow || 'HARMONYOS DESIGN')}</div><h1>${escapeHtml(hero.title)}</h1>${hero.description ? `<p>${escapeHtml(hero.description)}</p>` : ''}${hero.badge ? `<div class="hero-badge">${icon('check', 13)}${escapeHtml(hero.badge)}</div>` : ''}${heroActions ? `<div class="hero-actions">${heroActions}</div>` : ''}</section>${sections || `<section class="section"><div class="empty-state">${icon('list', 28)}<h3>页面内容待补充</h3><p>继续描述核心内容后重新生成。</p></div></section>`}</main>${bottomNav}</div>${renderModal(spec)}<div class="toast" id="design-toast" role="status" aria-live="polite"></div><script>(()=>{const toast=document.getElementById('design-toast');let timer;const show=(text)=>{toast.textContent=text;toast.classList.add('show');clearTimeout(timer);timer=setTimeout(()=>toast.classList.remove('show'),1600)};document.querySelectorAll('[data-toast]').forEach(el=>el.addEventListener('click',()=>show(el.getAttribute('data-toast')||'已完成')));document.querySelectorAll('[data-theme-toggle]').forEach(el=>el.addEventListener('click',()=>{const body=document.body;body.dataset.theme=body.dataset.theme==='dark'?'light':'dark'}));const modal=document.getElementById('design-modal');document.querySelectorAll('[data-open-modal]').forEach(el=>el.addEventListener('click',()=>{modal?.classList.add('open');modal?.setAttribute('aria-hidden','false')}));document.querySelectorAll('[data-close-modal]').forEach(el=>el.addEventListener('click',()=>{modal?.classList.remove('open');modal?.setAttribute('aria-hidden','true')}));document.querySelectorAll('[data-demo-form]').forEach(form=>form.addEventListener('submit',event=>{event.preventDefault();show('已提交演示表单')}));})();</script></body></html>`;
}

export function renderUiDesignMarkdown(spec: UiDesignSpec, options: UiDesignOptions, tokens: UiDesignTokens): string {
  return `# ${spec.title}\n\n${spec.subtitle || spec.hero?.description || ''}\n\n- 页面类型：${spec.pageType}\n- 配色：${options.palette}${options.accent ? ` (${options.accent})` : ''}\n- 主题：${options.theme}\n- 风格：${options.style}\n- 设备：${options.device}\n- 强调色：${tokens.accent}\n\n## 页面结构\n\n${spec.sections.map((section, index) => `${index + 1}. ${section.title || section.type} · ${section.type}`).join('\n')}\n\n## 假设\n\n${(spec.assumptions ?? []).length ? spec.assumptions!.map(value => `- ${value}`).join('\n') : '无'}\n`;
}

export function assessUiDesignBrief(brief: string, options: UiDesignOptions): UiDesignBriefAssessment {
  const text = brief.trim();
  const missing: UiDesignBriefAssessment['missing'] = [];
  if (!/用户|面向|场景|目标|店长|员工|客户|开发者|学生|管理员|人群|为.{0,12}(设计|打造)/i.test(text)) missing.push('target');
  if (options.pageType === 'auto' && !/首页|列表|详情|表单|仪表盘|设置|引导|工作台|个人中心|概览/i.test(text)) missing.push('pageType');
  if (!/管理|查看|创建|编辑|筛选|搜索|下单|预约|记录|处理|监控|配置|设置|提交|浏览|选择|完成|追踪|分析/i.test(text)) missing.push('task');
  if (!/列表|卡片|详情|表单|图表|状态|数据|告警|订单|设备|消息|任务|内容|入口|按钮|导航|页|指标|时间线/i.test(text)) missing.push('content');
  const complete = text.length >= 16 && missing.length === 0;
  const labels: Record<UiDesignBriefAssessment['missing'][number], string> = {
    target: '目标用户或使用场景', pageType: '页面类型', task: '核心任务或操作', content: '关键内容或数据'
  };
  return { complete, missing, guidance: complete ? '' : `还需要补充：${missing.map(value => labels[value]).join('、')}。例如：为门店店长设计一个设备管理首页，展示在线状态、告警和处理入口。` };
}

export function validateUiDesignOptions(value: unknown): UiDesignOptions {
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const palette = typeof record.palette === 'string' ? record.palette : 'sea-blue';
  const theme = typeof record.theme === 'string' ? record.theme : 'system';
  const style = typeof record.style === 'string' ? record.style : 'native';
  const device = typeof record.device === 'string' ? record.device : 'phone';
  const pageType = typeof record.pageType === 'string' ? record.pageType : 'auto';
  const locale = typeof record.locale === 'string' ? record.locale : 'zh-CN';
  if (!['sea-blue', 'teal', 'amber', 'coral', 'jade', 'custom'].includes(palette)) throw Error('UI_DESIGN_PALETTE');
  if (!['system', 'light', 'dark'].includes(theme)) throw Error('UI_DESIGN_THEME');
  if (!['native', 'spatial', 'professional', 'immersive'].includes(style)) throw Error('UI_DESIGN_STYLE');
  if (!['phone', 'tablet', 'desktop'].includes(device)) throw Error('UI_DESIGN_DEVICE');
  if (!['auto', 'home', 'list', 'detail', 'form', 'dashboard', 'settings', 'onboarding'].includes(pageType)) throw Error('UI_DESIGN_PAGE_TYPE');
  if (!['zh-CN', 'en'].includes(locale)) throw Error('UI_DESIGN_LOCALE');
  if (record.accent !== undefined && (typeof record.accent !== 'string' || !HEX.test(record.accent))) throw Error('UI_DESIGN_ACCENT');
  return { palette: palette as UiDesignOptions['palette'], ...(typeof record.accent === 'string' ? { accent: record.accent } : {}),
    theme: theme as UiDesignOptions['theme'], style: style as UiDesignOptions['style'],
    device: device as UiDesignOptions['device'], pageType: pageType as UiDesignOptions['pageType'], locale: locale as UiDesignOptions['locale'] };
}

export function normalizeUiDesignSpec(value: unknown, options: UiDesignOptions): UiDesignSpec {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('UI_DESIGN_SPEC');
  const raw = value as Record<string, unknown>;
  const text = (input: unknown, max = 500) => typeof input === 'string' ? input.trim().slice(0, max) : '';
  const title = text(raw.title, 120);
  if (!title) throw Error('UI_DESIGN_TITLE');
  const pageTypes = ['home', 'list', 'detail', 'form', 'dashboard', 'settings', 'onboarding'];
  const inferred = options.pageType !== 'auto' ? options.pageType : (typeof raw.pageType === 'string' && pageTypes.includes(raw.pageType) ? raw.pageType : 'home');
  const sections = Array.isArray(raw.sections) ? raw.sections.slice(0, 8).map(section => {
    const item = section && typeof section === 'object' ? section as Record<string, unknown> : {};
    const type = ['metrics', 'cards', 'list', 'timeline', 'form', 'notice', 'empty'].includes(String(item.type)) ? item.type as UiDesignSection['type'] : 'cards';
    return { type, ...(text(item.title, 120) ? { title: text(item.title, 120) } : {}),
      ...(text(item.description, 500) ? { description: text(item.description, 500) } : {}),
      items: Array.isArray(item.items) ? item.items.slice(0, 12).map(value => {
        const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
        return { title: text(row.title, 160) || '未命名内容', ...(text(row.description, 500) ? { description: text(row.description, 500) } : {}),
          ...(text(row.value, 80) ? { value: text(row.value, 80) } : {}), ...(text(row.status, 80) ? { status: text(row.status, 80) } : {}),
          ...(text(row.meta, 160) ? { meta: text(row.meta, 160) } : {}), ...(text(row.badge, 80) ? { badge: text(row.badge, 80) } : {}) };
      }) : [],
      actions: Array.isArray(item.actions) ? item.actions.slice(0, 4).map(actionValue => {
        const action = actionValue && typeof actionValue === 'object' ? actionValue as Record<string, unknown> : {};
        return { label: text(action.label, 80) || '操作', ...(typeof action.icon === 'string' ? { icon: action.icon as UiDesignAction['icon'] } : {}),
          ...(typeof action.kind === 'string' ? { kind: action.kind as UiDesignAction['kind'] } : {}) };
      }) : [] } as UiDesignSection;
  }) : [];
  const action = (input: unknown): UiDesignAction | undefined => {
    if (!input || typeof input !== 'object') return undefined;
    const item = input as Record<string, unknown>, label = text(item.label, 80);
    return label ? { label, ...(typeof item.icon === 'string' ? { icon: item.icon as UiDesignAction['icon'] } : {}),
      ...(typeof item.kind === 'string' ? { kind: item.kind as UiDesignAction['kind'] } : {}) } : undefined;
  };
  const hero = raw.hero && typeof raw.hero === 'object' ? raw.hero as Record<string, unknown> : {};
  const modal = raw.modal && typeof raw.modal === 'object' ? raw.modal as Record<string, unknown> : undefined;
  return { title, ...(text(raw.subtitle, 500) ? { subtitle: text(raw.subtitle, 500) } : {}), ...(text(raw.eyebrow, 80) ? { eyebrow: text(raw.eyebrow, 80) } : {}),
    pageType: inferred as UiDesignSpec['pageType'], sections,
    ...(text(hero.title, 120) ? { hero: { title: text(hero.title, 120), ...(text(hero.description, 500) ? { description: text(hero.description, 500) } : {}),
      ...(text(hero.eyebrow, 80) ? { eyebrow: text(hero.eyebrow, 80) } : {}), ...(text(hero.badge, 80) ? { badge: text(hero.badge, 80) } : {}),
      actions: Array.isArray(hero.actions) ? hero.actions.map(action).filter(Boolean) as UiDesignAction[] : [] } } : {}),
    ...(action(raw.primaryAction) ? { primaryAction: action(raw.primaryAction) } : {}),
    ...(action(raw.secondaryAction) ? { secondaryAction: action(raw.secondaryAction) } : {}),
    ...(Array.isArray(raw.assumptions) ? { assumptions: raw.assumptions.slice(0, 4).map(value => text(value, 300)).filter(Boolean) } : {}),
    ...(modal ? { modal: { title: text(modal.title, 120) || '操作', ...(text(modal.description, 500) ? { description: text(modal.description, 500) } : {}),
      fields: Array.isArray(modal.fields) ? modal.fields.slice(0, 8).map(value => {
        const field = value && typeof value === 'object' ? value as Record<string, unknown> : {};
        return { label: text(field.label, 80) || '字段', ...(text(field.placeholder, 160) ? { placeholder: text(field.placeholder, 160) } : {}),
          ...(text(field.value, 160) ? { value: text(field.value, 160) } : {}) };
      }) : [], actions: Array.isArray(modal.actions) ? modal.actions.map(action).filter(Boolean) as UiDesignAction[] : [] } } : {}) };
}
