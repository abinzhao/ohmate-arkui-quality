import { createHash } from 'node:crypto';
import { escapeHtml } from '../reports.js';
import { HARMONY_DESIGN_SYSTEM, harmonyDevice, harmonyPagePattern, type HarmonyPageType } from '../design-system/index.js';
import { assessUiDesignBrief } from './brief.js';
import { PREVIEW_INTERACTIONS, PREVIEW_STYLE, demoStates, viewportOptions } from './preview.js';
import type {
  UiDesignAction, UiDesignComplianceItem, UiDesignData, UiDesignDocumentSpec, UiDesignField, UiDesignFlowStep, UiDesignItem,
  UiDesignOptions, UiDesignPageSpec, UiDesignPageType, UiDesignSection, UiDesignSectionType, UiDesignSpec,
  UiDesignTokens
} from './types.js';

const PALETTES: Record<Exclude<UiDesignOptions['palette'], 'custom' | 'project'>, { accent: string; strong: string; soft: string }> = {
  harmony: { accent: '#0A59F7', strong: '#0847C4', soft: '#E8F0FF' },
  'sea-blue': { accent: '#2F6BFF', strong: '#1F4FCC', soft: '#EAF0FF' },
  teal: { accent: '#187F78', strong: '#0F5F5A', soft: '#E4F5F1' },
  amber: { accent: '#B96816', strong: '#8D4A08', soft: '#FFF0DD' },
  coral: { accent: '#C74B4B', strong: '#9E3333', soft: '#FDE8E8' },
  jade: { accent: '#2F7D4D', strong: '#1E5E37', soft: '#E5F4EA' }
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function t(locale: UiDesignOptions['locale'], zh: string, en: string): string { return locale === 'en' ? en : zh; }
const PAGE_TYPES: UiDesignPageType[] = ['home', 'list', 'detail', 'form', 'dashboard', 'settings', 'onboarding'];
const DEVICES = ['phone', 'foldable', 'tablet', 'pc'] as const;
const STYLE_LABELS: Record<UiDesignOptions['style'], string> = { native: '原生简洁', spatial: '空间层次', professional: '专业工具', immersive: '沉浸深色' };
const THEME_LABELS: Record<UiDesignOptions['theme'], string> = { system: '跟随系统', light: '浅色', dark: '深色' };
const PALETTE_LABELS: Record<UiDesignOptions['palette'], string> = { harmony: '鸿蒙蓝', 'sea-blue': '海盐蓝', teal: '青黛', amber: '琥珀', coral: '珊瑚', jade: '翡翠', custom: '自定义', project: '工程配色' };

function palette(options: UiDesignOptions): { accent: string; strong: string; soft: string } {
  if (options.palette === 'project') return PALETTES.harmony;
  if (options.palette === 'custom') {
    const accent = options.accent && HEX.test(options.accent) ? options.accent : '#0A59F7';
    return { accent, strong: accent, soft: `${accent}18` };
  }
  return PALETTES[options.palette];
}

function role(roleName: string): { light: string; dark: string } {
  const value = HARMONY_DESIGN_SYSTEM.colors.roles.find(item => item.role === roleName);
  if (!value) throw Error(`UI_DESIGN_ROLE: ${roleName}`);
  return { light: value.light, dark: value.dark };
}

export function uiDesignTokens(options: UiDesignOptions): UiDesignTokens {
  const value = palette(options);
  return {
    accent: value.accent,
    accentStrong: value.strong,
    accentSoft: value.soft,
    background: role('background').light,
    surface: role('surface').light,
    surfaceRaised: role('surface_raised').light,
    text: role('text_primary').light,
    muted: role('text_secondary').light,
    line: role('line').light,
    success: role('success').light,
    warning: role('warning').light,
    danger: role('danger').light,
    onAccent: role('on_accent').light
  };
}

function darkTokens(tokens: UiDesignTokens): UiDesignTokens {
  return {
    ...tokens,
    accent: role('accent').dark,
    accentStrong: role('accent').dark,
    accentSoft: role('accent_soft').dark,
    background: role('background').dark,
    surface: role('surface').dark,
    surfaceRaised: role('surface_raised').dark,
    text: role('text_primary').dark,
    muted: role('text_secondary').dark,
    line: role('line').dark,
    success: role('success').dark,
    warning: role('warning').dark,
    danger: role('danger').dark,
    onAccent: role('on_accent').dark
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
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    wifi: '<path d="M2 8.5a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8.5 15.5a6 6 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>',
    signal: '<path d="M4 20v-3M9 20v-7M14 20V9M19 20V5"/>',
    battery: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4M6 10v4"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',
    fold: '<path d="M4 4h7v16H4zM13 4h7v16h-7z"/>',
    tablet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M10 18h4"/>',
    laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/>'
  };
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.arrow}</svg>`;
}

function actionButton(action: UiDesignAction | undefined, fallbackKind: UiDesignAction['kind'] = 'primary'): string {
  if (!action?.label?.trim()) return '';
  const kind = action.kind ?? fallbackKind;
  return `<button class="action action-${kind}" type="${action.intent === 'submit' ? 'submit' : 'button'}" ${actionAttributes(action)}>${action.icon ? icon(action.icon, 16) : ''}<span>${escapeHtml(action.label)}</span></button>`;
}

function actionAttributes(action: UiDesignAction): string {
  if (action.targetPageId && (!action.intent || action.intent === 'navigate')) return `data-go="${escapeHtml(action.targetPageId)}"`;
  if (action.intent === 'back') return 'data-back';
  if (action.intent === 'open-modal') return 'data-open-modal';
  if (action.intent === 'submit') return 'data-submit';
  return `data-feedback="${escapeHtml(action.feedback || action.label)}"`;
}

function inputField(field: UiDesignField, id: string, locale: UiDesignOptions['locale']): string {
  const kind = field.type ?? (/密码|password|passcode/i.test(field.label) ? 'password'
    : /手机|电话|phone|mobile/i.test(field.label) ? 'tel' : /邮箱|email/i.test(field.label) ? 'email' : 'text');
  return `<div class="field"><label for="${id}">${escapeHtml(field.label)}${field.required ? '<span aria-hidden="true"> *</span>' : ''}</label>
    <input id="${id}" type="${kind}" autocomplete="off" spellcheck="false" maxlength="160" aria-describedby="${id}-error"
      placeholder="${escapeHtml(field.placeholder || t(locale, '请输入', 'Enter a value'))}"
      ${kind !== 'password' && field.value ? `value="${escapeHtml(field.value)}"` : ''}
      ${field.required ? 'required' : ''}${field.minLength ? ` minlength="${field.minLength}"` : ''}
      data-field-message="${escapeHtml(field.errorMessage || '')}"><span class="field-error" id="${id}-error" aria-live="polite"></span></div>`;
}

function renderForm(section: UiDesignSection, id: string, locale: UiDesignOptions['locale'], primary?: UiDesignAction,
  inline?: UiDesignAction): string {
  const fallback = (section.items ?? []).map(item => ({ label: item.title, placeholder: item.description, value: item.value, required: true }));
  const fields = section.fields?.length ? section.fields : fallback;
  if (!fields.length) return renderItems([], 'empty', locale);
  const submit = actionButton({ ...primary, label: primary?.label || t(locale, '提交', 'Submit'), intent: 'submit' });
  return `<form class="form-panel" autocomplete="off" data-demo-form novalidate>${fields.map((field, index) => inputField(field, `${id}-${index}`, locale)).join('')}
    <div class="form-actions"><button class="action action-quiet" type="button" data-fill-example>${t(locale, '填入示例', 'Fill sample')}</button>
      ${inline ? actionButton(inline, 'quiet') : ''}${submit}</div>
    <div class="form-feedback" role="status" aria-live="polite" data-form-feedback></div>
    <p class="demo-caption">${t(locale, '仅供原型演示，输入不会上传或保存。', 'Prototype only. Input is neither sent nor saved.')}</p></form>`;
}

function itemIcon(item: UiDesignItem, index: number): string {
  const status = (item.status ?? '').toLowerCase();
  if (/warn|alert|告警|风险|离线|失败/.test(status)) return icon('bell', 18);
  if (/ok|pass|正常|成功|在线/.test(status)) return icon('check', 18);
  return `<span class="item-index">${index + 1}</span>`;
}

function renderItems(items: UiDesignItem[] | undefined, kind: UiDesignSectionType, locale: UiDesignOptions['locale'], searchable = false): string {
  const values = (items ?? []).slice(0, 12);
  if (kind === 'metrics') return `<div class="metric-grid">${values.map(item => `<article class="metric-card"><strong>${escapeHtml(item.value || item.title)}</strong><span>${escapeHtml(item.title)}</span>${item.meta ? `<small>${escapeHtml(item.meta)}</small>` : ''}</article>`).join('')}</div>`;
  if (kind === 'cards') return `<div class="card-grid">${values.map(item => `<article class="content-card">
    <div class="card-top"><span class="card-mark">${escapeHtml(item.badge || item.value || '•')}</span>${item.status ? `<span class="status-pill">${escapeHtml(item.status)}</span>` : ''}</div>
    <h3>${escapeHtml(item.title)}</h3>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}
    ${item.meta ? `<div class="item-meta">${escapeHtml(item.meta)}</div>` : ''}</article>`).join('')}</div>`;
  if (kind === 'list') return `<div class="list-block" data-list>
    ${searchable ? `<label class="field search-field"><span>${t(locale, '查找内容', 'Find items')}</span><input type="search" data-filter autocomplete="off"></label>` : ''}
    <div class="list-panel">${values.map((item, index) => {
      const copy = `<span class="list-icon">${itemIcon(item, index)}</span><span class="list-copy"><strong>${escapeHtml(item.title)}</strong>${item.description ? `<small>${escapeHtml(item.description)}</small>` : ''}</span>
        ${item.value || item.badge ? `<span class="list-value">${escapeHtml(item.value || item.badge || '')}</span>` : ''}`;
      if (typeof item.toggle === 'boolean') return `<label class="list-row" data-list-row>${copy}<input class="toggle" type="checkbox" role="switch" data-demo-switch ${item.toggle ? 'checked' : ''}></label>`;
      if (item.targetPageId) return `<button class="list-row" type="button" data-list-row data-go="${escapeHtml(item.targetPageId)}">${copy}${icon('chevron', 16)}</button>`;
      return `<div class="list-row" data-list-row>${copy}</div>`;
    }).join('')}</div><p class="empty-state" role="status" data-list-empty ${values.length ? 'hidden' : ''}>${t(locale, '没有符合条件的内容。', 'No matching items.')}</p></div>`;
  if (kind === 'timeline') return `<div class="timeline">${values.map((item, index) => `<article class="timeline-item">
    <span class="timeline-dot ${index === 0 ? 'active' : ''}"></span><div><h3>${escapeHtml(item.title)}</h3>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}${item.meta ? `<small>${escapeHtml(item.meta)}</small>` : ''}</div></article>`).join('')}</div>`;
  if (kind === 'notice') return `<div class="notice">${icon('bell', 20)}<div><strong>${escapeHtml(values[0]?.title || '提示')}</strong>${values[0]?.description ? `<p>${escapeHtml(values[0].description)}</p>` : ''}</div></div>`;
  return `<div class="empty-state">${icon('search', 28)}<h3>${escapeHtml(values[0]?.title || t(locale, '暂无内容', 'No content'))}</h3><p>${escapeHtml(values[0]?.description || t(locale, '完成第一个操作后，这里会显示结果。', 'Results will appear here after the first action.'))}</p></div>`;
}

function renderSection(section: UiDesignSection, index: number, locale: UiDesignOptions['locale'], page: UiDesignPageSpec, primary?: UiDesignAction,
  inline?: UiDesignAction): string {
  const id = `section-${page.id}-${index}`;
  const actions = (section.actions ?? []).filter(action => action.intent !== 'submit').map(value => actionButton(value, 'quiet')).join('');
  const body = section.type === 'form' ? renderForm(section, id, locale, section.actions?.find(action => action.intent === 'submit') ?? primary, inline)
    : renderItems(section.items, section.type, locale, page.pageType === 'list');
  return `<section class="section"${section.title ? ` aria-labelledby="${id}"` : ''}${page.pageType === 'onboarding' ? ` data-onboard-step${index ? ' hidden' : ''}` : ''}>
    ${section.title || section.description || actions ? `<div class="section-head"><div>${section.title ? `<h2 id="${id}">${escapeHtml(section.title)}</h2>` : ''}${section.description ? `<p>${escapeHtml(section.description)}</p>` : ''}</div>${actions ? `<div class="section-actions">${actions}</div>` : ''}</div>` : ''}
    ${body}</section>`;
}

function renderModal(page: UiDesignPageSpec, locale: UiDesignOptions['locale']): string {
  if (!page.modal) return '';
  const fields = (page.modal.fields ?? []).slice(0, 8).map((field, index) => inputField(field, `modal-field-${page.id}-${index}`, locale)).join('');
  return `<dialog class="modal" data-modal="${escapeHtml(page.id)}" aria-labelledby="modal-title-${escapeHtml(page.id)}">
    <div class="modal-head"><h2 id="modal-title-${escapeHtml(page.id)}">${escapeHtml(page.modal.title)}</h2><button class="icon-button" type="button" data-close-modal aria-label="${t(locale, '关闭', 'Close')}">${icon('close', 18)}</button></div>
    ${page.modal.description ? `<p>${escapeHtml(page.modal.description)}</p>` : ''}${fields}
    <div class="modal-actions">${(page.modal.actions ?? []).filter(action => action.intent !== 'submit' && action.intent !== 'open-modal').map(value => actionButton(value, 'secondary')).join('')}<button class="action action-primary" type="button" data-close-modal>${t(locale, '完成', 'Done')}</button></div>
  </dialog>`;
}

function navActions(page: UiDesignPageSpec): string {
  return (page.navigation?.actions ?? []).map(value =>
    `<button class="icon-button" type="button" aria-label="${escapeHtml(value.label)}" ${actionAttributes(value)}>${icon(value.icon ?? 'more', 18)}</button>`).join('');
}

function renderStatusBar(): string {
  return `<div class="device-status" aria-hidden="true"><span>9:41</span><span class="status-icons">${icon('signal', 13)}${icon('wifi', 13)}${icon('battery', 15)}</span></div>`;
}

function renderTabBar(page: UiDesignPageSpec, locale: UiDesignOptions['locale']): string {
  const items = page.navigation?.tabs?.filter(action => action.intent === 'navigate' && action.targetPageId) ?? [];
  if (items.length < 2 || page.pageType === 'form' || page.pageType === 'onboarding') return '';
  return `<nav class="tab-bar" aria-label="${t(locale, '主导航', 'Main navigation')}">${items.map(item =>
    `<button class="${item.targetPageId === page.id ? 'active' : ''}" type="button" ${actionAttributes(item)}${item.targetPageId === page.id ? ' aria-current="page"' : ''}>${icon(item.icon || 'list', 20)}<span>${escapeHtml(item.label)}</span></button>`).join('')}</nav>`;
}

function detailRail(page: UiDesignPageSpec, document: UiDesignDocumentSpec, locale: UiDesignOptions['locale']): string {
  if (page.pageType !== 'detail') return '';
  const source = document.pages.find(candidate => candidate.pageType === 'list' && (
    candidate.sections.some(section => section.items?.some(item => item.targetPageId === page.id)) ||
    document.flow?.some(step => step.from === candidate.id && step.to === page.id)));
  if (!source) return '';
  const targets = new Set(document.pages.filter(candidate => candidate.pageType === 'detail').map(candidate => candidate.id));
  const items = source.sections.flatMap(section => section.items ?? []).filter(item => item.targetPageId && targets.has(item.targetPageId));
  return `<aside class="device-related" aria-label="${t(locale, '相关条目', 'Related items')}"><strong>${escapeHtml(source.title)}</strong>
    ${items.length ? renderItems(items, 'list', locale) : actionButton({ label: source.title, targetPageId: source.id, intent: 'navigate' }, 'quiet')}</aside>`;
}

function neighborhoodIllustration(): string {
  return `<div class="neighborhood-art" aria-hidden="true">
    <svg viewBox="0 0 320 108" width="320" height="108" fill="none">
      <path opacity=".35" d="M12 22H306M12 42H306M12 62H306M12 82H306M12 100H306M44 9V100M84 9V100M124 9V100M164 9V100M204 9V100M244 9V100M284 9V100" stroke="currentColor"/>
      <circle cx="245" cy="30" r="16" fill="currentColor" opacity=".48"/>
      <path d="M29 94h260M46 102h223M57 87V66l24-20 26 20v21m14 0V56l38-36 39 36v31m13 0V65l24-19 23 19v22" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M57 87V66l24-20 26 20v21zm64 0V56l38-36 39 36v31zm90 0V65l24-19 23 19v22z" fill="currentColor" opacity=".45"/>
      <path d="M70 78V68h11v10m8 0V68h8v10m45-2V61h11v15m15 0V61h11v15m44 2V68h10v10m9 0V68h8v10" stroke="currentColor" stroke-width="3"/>
      <circle cx="159" cy="48" r="4" fill="currentColor"/>
    </svg></div>`;
}

function renderPage(page: UiDesignPageSpec, index: number, document: UiDesignDocumentSpec, locale: UiDesignOptions['locale']): string {
  const hero = page.hero;
  const heroLayout = page.pageType === 'home' || page.pageType === 'onboarding';
  const hasForm = page.sections.some(section => section.type === 'form');
  const primary = page.primaryAction ?? hero?.actions?.find(action => (action.kind ?? 'primary') === 'primary');
  const signIn = page.pageType === 'form' && hasForm && /登录|登入|sign[ -]?in|log[ -]?in/i.test(page.title);
  const inline = signIn && page.secondaryAction?.intent !== 'submit' ? page.secondaryAction : undefined;
  const introActions = [...(hero?.actions ?? []).filter(action => action !== primary), inline ? undefined : page.secondaryAction]
    .filter((action): action is UiDesignAction => Boolean(action) && action?.intent !== 'submit');
  if (primary && !hasForm && primary.intent !== 'submit') introActions.unshift(primary);
  const actions = introActions.map((value, idx) => actionButton(value, idx === 0 && !hasForm ? 'primary' : 'quiet')).join('');
  const sections = page.sections.map((section, sectionIndex) => renderSection(section, sectionIndex, locale, page,
    primary, sectionIndex === page.sections.findIndex(value => value.type === 'form') ? inline : undefined)).join('');
  const flow = document.flow?.filter(step => step.from === page.id && step.to !== page.id &&
    document.pages.some(candidate => candidate.id === step.to) &&
    ![...introActions, ...(page.navigation?.actions ?? []), ...(page.navigation?.tabs ?? []), ...page.sections.flatMap(section => section.actions ?? [])]
      .some(action => action.targetPageId === step.to) &&
    !page.sections.some(section => section.items?.some(item => item.targetPageId === step.to))) ?? [];
  const title = heroLayout ? hero?.title || page.title : page.title;
  const description = hero?.description || page.subtitle || page.primaryTask;
  const states = demoStates(page);
  const back = page.navigation?.back || document.flow?.some(step => step.to === page.id && step.from !== page.id);
  return `<section class="page ${index === 0 ? 'active' : ''}" data-page-id="${escapeHtml(page.id)}" data-page-type="${escapeHtml(page.pageType)}" data-states="${states.join(' ')}" data-preview-state="default"${signIn ? ' data-sign-in' : ''}>
    ${back || page.navigation?.title || page.navigation?.actions?.length ? `<header class="nav-bar">${back ? `<button class="icon-button" type="button" data-back aria-label="${t(locale, '返回', 'Back')}">${icon('chevron-left', 18)}</button>` : ''}
      <strong class="nav-title">${escapeHtml(page.navigation?.title === title ? '' : page.navigation?.title || '')}</strong>
      ${page.navigation?.actions?.length ? `<span class="nav-actions">${navActions(page)}</span>` : ''}</header>` : ''}
    <div class="page-area">${detailRail(page, document, locale)}<div class="page-scroll"><div class="device-content">
      <header class="page-intro${heroLayout ? ' hero-block' : ''}">
        ${heroLayout && (hero?.eyebrow || page.eyebrow) ? `<div class="eyebrow">${escapeHtml(hero?.eyebrow || page.eyebrow || '')}</div>` : ''}
        ${signIn ? `<span class="identity-mark">${icon(/社区|邻里/.test(title) ? 'home' : 'user', 20)}</span>` : ''}
        <h1 tabindex="-1">${escapeHtml(title)}</h1>${description && description !== title ? `<p>${escapeHtml(description)}</p>` : ''}
        ${heroLayout && hero?.badge ? `<div class="hero-badge">${icon('check', 13)}${escapeHtml(hero.badge)}</div>` : ''}
        ${!hasForm && actions ? `<div class="hero-actions">${actions}</div>` : ''}</header>
      ${signIn && /社区|邻里/.test(title) ? neighborhoodIllustration() : ''}
      <div class="page-state" data-page-state hidden role="status"></div>
      <div class="page-sections">${sections || renderItems([], 'empty', locale)}</div>
      ${hasForm && actions ? `<div class="hero-actions">${actions}</div>` : ''}
      ${page.modal ? `<div class="extra-actions">${signIn ? `<span class="demo-separator">${t(locale, '其他方式 · 演示', 'Other options · demo')}</span>` : ''}
        ${actionButton({ label: page.modal.title, intent: 'open-modal' }, 'secondary')}</div>` : ''}
      ${flow.length ? `<nav class="hero-actions" aria-label="${t(locale, '后续页面', 'Next pages')}">${flow.map(step =>
        actionButton({ label: step.trigger || document.pages.find(candidate => candidate.id === step.to)?.title || '', targetPageId: step.to, intent: 'navigate' }, 'secondary')).join('')}</nav>` : ''}
      ${page.pageType === 'onboarding' && page.sections.length ? `<div class="onboard-actions"><span data-onboard-position aria-live="polite">1 / ${page.sections.length}</span>
        <button class="action action-quiet" type="button" data-onboard-back disabled>${t(locale, '上一步', 'Previous')}</button>
        <button class="action action-quiet" type="button" data-onboard-skip>${t(locale, '跳过', 'Skip')}</button>
        <button class="action action-primary" type="button" data-onboard-next>${page.sections.length > 1 ? t(locale, '下一步', 'Next') : t(locale, '开始', 'Start')}</button></div>` : ''}
    </div></div></div>${renderTabBar(page, locale)}</section>${renderModal(page, locale)}`;
}

function renderPageRail(document: UiDesignDocumentSpec, locale: UiDesignOptions['locale']): string {
  if (document.pages.length <= 1) return '';
  return `<aside class="page-rail" aria-label="${t(locale, '页面清单', 'Page list')}"><div class="rail-title">${t(locale, '页面', 'Pages')}</div>${document.pages.map((page, index) =>
    `<button class="rail-item ${index === 0 ? 'active' : ''}" type="button" data-page="${escapeHtml(page.id)}">
      <span>${index + 1}</span><strong>${escapeHtml(page.title)}</strong><small>${escapeHtml(harmonyPagePattern(page.pageType).template)}</small></button>`).join('')}
    ${document.flow?.length ? `<div class="rail-flow"><div class="rail-title">${t(locale, '流程', 'Flow')}</div>${document.flow.map(step => {
      const from = document.pages.find(page => page.id === step.from)?.title ?? step.from;
      const to = document.pages.find(page => page.id === step.to)?.title ?? step.to;
      return `<div class="flow-step"><strong>${escapeHtml(from)}</strong><span>→ ${escapeHtml(to)}</span><small>${escapeHtml(step.trigger)}</small></div>`;
    }).join('')}</div>` : ''}
  </aside>`;
}

function renderDeviceSwitch(options: UiDesignOptions): string {
  return `<label><span>${t(options.locale, '设备与窗口', 'Device and window')}</span><select data-viewport-select>${viewportOptions(options).map(view =>
    `<option value="${view.id}" data-device="${view.device}" data-width="${view.width}" data-height="${view.height}">${escapeHtml(view.label)}</option>`).join('')}</select></label>`;
}

function renderThemeSwitch(options: UiDesignOptions): string {
  return `<label><span>${t(options.locale, '主题', 'Theme')}</span><select data-theme-select>${['system', 'light', 'dark'].map((theme, index) =>
    `<option value="${theme}"${theme === options.theme ? ' selected' : ''}>${t(options.locale, ['跟随系统', '浅色', '深色'][index], ['System', 'Light', 'Dark'][index])}</option>`).join('')}</select></label>`;
}

function renderPageSelect(document: UiDesignDocumentSpec, locale: UiDesignOptions['locale']): string {
  if (document.pages.length <= 1) return '';
  return `<label><span>${t(locale, '页面', 'Page')}</span><select class="page-select" data-page-select>${document.pages.map((page, index) =>
    `<option value="${escapeHtml(page.id)}">${index + 1}. ${escapeHtml(page.title)}</option>`).join('')}</select></label>`;
}

export function renderUiDesignHtml(document: UiDesignDocumentSpec, options: UiDesignOptions, tokens: UiDesignTokens, version = 1): string {
  const dark = darkTokens(tokens);
  const locale = options.locale;
  const pages = document.pages.map((page, index) => renderPage(page, index, document, locale)).join('');
  const scopeLabel = t(locale, `${document.pages.length} 页`, `${document.pages.length} page(s)`);
  const buttonColors = (base: UiDesignTokens) => contrastRatio(base.onAccent, base.accent) >= 4.5 ?
    [base.accent, base.onAccent] : [base.text, base.surface];
  const [fill, ink] = buttonColors(tokens), [darkFill, darkInk] = buttonColors(dark);
  const scriptHash = createHash('sha256').update(PREVIEW_INTERACTIONS).digest('base64');
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><meta name="color-scheme" content="light dark"><meta name="quallens-design-system" content="${HARMONY_DESIGN_SYSTEM.version}"><title>${escapeHtml(document.title)}</title><style>
  :root{color-scheme:light dark;--accent:light-dark(${tokens.accent},${dark.accent});--accent-strong:light-dark(${tokens.accentStrong},${dark.accentStrong});--accent-soft:light-dark(${tokens.accentSoft},${dark.accentSoft});--bg:light-dark(${tokens.background},${dark.background});--surface:light-dark(${tokens.surface},${dark.surface});--surface-raised:light-dark(${tokens.surfaceRaised},${dark.surfaceRaised});--text:light-dark(${tokens.text},${dark.text});--muted:light-dark(${tokens.muted},${dark.muted});--line:light-dark(${tokens.line},${dark.line});--success:light-dark(${tokens.success},${dark.success});--warning:light-dark(${tokens.warning},${dark.warning});--danger:light-dark(${tokens.danger},${dark.danger});--on-accent:light-dark(${tokens.onAccent},${dark.onAccent});--radius-card:${HARMONY_DESIGN_SYSTEM.radius.tokens.find(item => item.name === 'radius_lg')!.value}px;--radius-button:${HARMONY_DESIGN_SYSTEM.radius.tokens.find(item => item.name === 'radius_xl')!.value}px;--radius-sheet:${HARMONY_DESIGN_SYSTEM.radius.tokens.find(item => item.name === 'radius_sheet')!.value}px;--radius-inner:max(0px,calc(var(--radius-card) - 8px));--hairline:0.5px;--touch:${HARMONY_DESIGN_SYSTEM.touch.recommended}px;--motion:${HARMONY_DESIGN_SYSTEM.motion.tokens.find(item => item.name === 'motion_transition')!.duration}ms;--page-margin:16px;--frame-w:360px;--frame-h:780px;--frame-radius:36px;--shadow:light-dark(0 18px 44px rgba(24,36,49,.12),0 18px 44px rgba(0,0,0,.32));--button-fill:light-dark(${fill},${darkFill});--button-text:light-dark(${ink},${darkInk})}
  body[data-theme="light"]{color-scheme:light}body[data-theme="dark"]{color-scheme:dark}body[data-theme="system"]{color-scheme:light dark}
  *{box-sizing:border-box}html,body{min-height:100%}body{margin:0;background:var(--bg);color:var(--text);font-family:${HARMONY_DESIGN_SYSTEM.typography.fontFamily};font-size:${HARMONY_DESIGN_SYSTEM.typography.roles.find(item => item.role === 'body_m')!.size}px;line-height:${HARMONY_DESIGN_SYSTEM.typography.roles.find(item => item.role === 'body_m')!.lineHeight}px;-webkit-font-smoothing:antialiased}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  .icon{flex:none;display:block}.studio{min-height:100vh;display:flex;flex-direction:column}.studio-bar{min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 20px;background:var(--surface);border-bottom:var(--hairline) solid var(--line);position:sticky;top:0;z-index:30;flex-wrap:wrap}.studio-title{display:flex;align-items:center;gap:10px;min-width:0}.studio-title .mark{width:32px;height:32px;border-radius:10px;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;font-weight:700}.studio-title strong{display:block;font-size:14px}.studio-title small{display:block;color:var(--muted);font-size:11px;max-width:48vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.studio-controls{display:flex;gap:8px;flex-wrap:wrap}.segmented{display:inline-flex;gap:2px;padding:3px;background:var(--surface-raised);border:var(--hairline) solid var(--line);border-radius:12px}.segmented button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:11px;display:inline-flex;align-items:center;gap:4px;padding:6px 8px;border-radius:9px;cursor:pointer;min-height:30px}.segmented button.active{background:var(--surface);color:var(--accent);box-shadow:0 1px 3px rgba(0,0,0,.08)}.page-select{height:36px;max-width:180px;border:var(--hairline) solid var(--line);border-radius:10px;background:var(--surface-raised);color:var(--text);font:inherit;font-size:11px;padding:0 8px}.studio-body{display:flex;flex:1;min-height:0}.page-rail{width:220px;flex:none;border-right:var(--hairline) solid var(--line);background:var(--surface);padding:16px;overflow:auto}.rail-title{font-size:11px;font-weight:700;color:var(--muted);margin:0 0 8px}.rail-item{width:100%;display:grid;grid-template-columns:20px 1fr;gap:2px 8px;text-align:left;border:1px solid transparent;background:transparent;color:var(--text);padding:10px;border-radius:12px;cursor:pointer;margin-bottom:4px}.rail-item span{grid-row:1/3;width:20px;height:20px;border-radius:7px;background:var(--surface-raised);display:grid;place-items:center;font-size:10px;color:var(--muted)}.rail-item strong{font-size:12px}.rail-item small{font-size:10px;color:var(--muted);line-height:1.35}.rail-item.active{background:var(--accent-soft);border-color:color-mix(in srgb,var(--accent) 22%,var(--line))}.rail-item.active span{background:var(--accent);color:var(--on-accent)}.rail-flow{margin-top:16px}.flow-step{display:grid;gap:1px;padding:8px 0;border-top:var(--hairline) solid var(--line);font-size:11px}.flow-step span{color:var(--accent)}.flow-step small{color:var(--muted)}.stage{flex:1;min-width:0;display:flex;justify-content:center;align-items:flex-start;padding:24px;overflow:auto;background:color-mix(in srgb,var(--bg) 92%,var(--surface))}
  .device-frame{width:var(--frame-w);height:var(--frame-h);flex:none;background:var(--surface);border:0;border-radius:var(--frame-radius);box-shadow:var(--shadow);overflow:hidden;display:flex;flex-direction:column;position:relative}.device-status{height:24px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 16px;font-size:10px;color:var(--text);background:var(--surface)}.status-icons{display:flex;align-items:center;gap:4px}.device-screen{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--bg)}.nav-bar{min-height:56px;flex:none;display:flex;align-items:center;gap:8px;padding:0 12px;background:var(--surface);border-bottom:var(--hairline) solid var(--line)}.nav-spacer{width:38px}.nav-title{flex:1;text-align:center;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.nav-actions{display:flex;align-items:center;gap:2px;min-width:38px;justify-content:flex-end}.icon-button{width:38px;height:38px;border:0;border-radius:50%;background:transparent;color:var(--muted);display:grid;place-items:center;cursor:pointer}.icon-button:hover,.icon-button:focus-visible{background:var(--accent-soft);color:var(--accent)}.page{display:none;flex:1;min-height:0;flex-direction:column}.page.active{display:flex}.page-area{flex:1;min-height:0;display:flex}.page-scroll{flex:1;min-width:0;overflow:auto;padding:16px var(--page-margin) 28px}.side-nav{display:none;width:180px;flex:none;border-right:var(--hairline) solid var(--line);background:var(--surface);padding:12px 8px;flex-direction:column;gap:2px}.side-nav button{display:flex;align-items:center;gap:8px;border:0;background:transparent;color:var(--muted);padding:10px;border-radius:10px;font:inherit;font-size:12px;cursor:pointer;text-align:left}.side-nav button.active{background:var(--accent-soft);color:var(--accent)}.tab-bar{min-height:56px;flex:none;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border-top:var(--hairline) solid var(--line);background:color-mix(in srgb,var(--surface) 94%,transparent);padding-bottom:env(safe-area-inset-bottom)}.tab-bar button{border:0;background:transparent;color:var(--muted);font:inherit;font-size:10px;display:grid;justify-items:center;gap:2px;padding:7px 2px;cursor:pointer}.tab-bar button.active{color:var(--accent)}
  .hero-block{padding:16px 0 8px}.eyebrow{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent);font-weight:700}.hero-block h1{font-size:24px;line-height:32px;margin:8px 0 6px;font-weight:700;letter-spacing:-.01em}.hero-block p{font-size:13px;line-height:20px;color:var(--muted);margin:0;max-width:62ch}.hero-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.hero-badge{display:inline-flex;align-items:center;gap:5px;border:var(--hairline) solid var(--line);border-radius:999px;padding:4px 8px;color:var(--muted);font-size:10px;margin-top:10px}.section{margin-top:20px}.section-head{display:flex;align-items:end;justify-content:space-between;gap:10px;margin-bottom:8px}.section h2{font-size:15px;line-height:22px;margin:0}.section p{font-size:11px;color:var(--muted);margin:3px 0 0}.section-actions{display:flex;gap:4px;flex-wrap:wrap}.metric-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.metric-card,.content-card,.list-panel,.form-panel,.notice,.empty-state,.timeline{background:var(--surface);border:var(--hairline) solid var(--line);border-radius:var(--radius-card)}.metric-card{padding:12px}.metric-card strong{display:block;font-size:22px;line-height:26px}.metric-card span{display:block;color:var(--muted);font-size:10px;margin-top:3px}.metric-card small{display:block;color:var(--muted);font-size:9px;margin-top:2px}.card-grid{display:grid;grid-template-columns:1fr;gap:8px}.content-card{padding:14px;min-height:92px;display:flex;flex-direction:column}.card-top{display:flex;align-items:center;justify-content:space-between;gap:8px}.card-mark{min-width:28px;height:28px;border-radius:var(--radius-inner);background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-size:11px;font-weight:700;padding:0 7px}.status-pill,.item-meta{font-size:9px;color:var(--muted)}.status-pill{border:var(--hairline) solid var(--line);border-radius:999px;padding:2px 6px}.content-card h3{font-size:13px;margin:10px 0 3px}.content-card p{font-size:11px;color:var(--muted);margin:0;line-height:1.45}.item-meta{margin-top:auto;padding-top:8px}.list-panel{overflow:hidden}.list-row{width:100%;display:flex;align-items:center;gap:10px;padding:12px;background:transparent;border:0;border-bottom:var(--hairline) solid var(--line);color:var(--text);text-align:left;cursor:pointer;min-height:var(--touch)}.list-row:last-child{border-bottom:0}.list-row:hover,.list-row:focus-visible{background:var(--accent-soft)}.list-icon{width:30px;height:30px;border-radius:var(--radius-inner);display:grid;place-items:center;background:var(--accent-soft);color:var(--accent);flex:none}.item-index{font-size:10px;font-weight:700}.list-copy{min-width:0;display:flex;flex-direction:column;gap:2px;flex:1}.list-copy strong{font-size:12px}.list-copy small{font-size:10px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.list-value{font-size:10px;color:var(--muted)}.timeline{padding:4px 14px}.timeline-item{display:grid;grid-template-columns:10px 1fr;gap:10px;padding:10px 0;border-bottom:var(--hairline) solid var(--line)}.timeline-item:last-child{border-bottom:0}.timeline-dot{width:7px;height:7px;border-radius:50%;background:var(--line);margin-top:5px}.timeline-dot.active{background:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}.timeline h3{font-size:12px;margin:0}.timeline p{font-size:10px;color:var(--muted);margin:3px 0}.timeline small{font-size:9px;color:var(--muted)}.form-panel{padding:14px;display:grid;gap:10px}.field{display:grid;gap:5px;font-size:11px;font-weight:600}.field input{width:100%;height:44px;border:var(--hairline) solid var(--line);border-radius:10px;background:var(--surface-raised);color:var(--text);padding:0 11px;font:inherit;font-weight:400}.field input:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}.notice{display:flex;gap:10px;align-items:flex-start;padding:12px;border-color:color-mix(in srgb,var(--warning) 35%,var(--line));background:color-mix(in srgb,var(--warning) 7%,var(--surface))}.notice .icon{color:var(--warning);margin-top:2px}.notice strong{font-size:12px}.notice p{font-size:10px;color:var(--muted);margin:3px 0 0}.empty-state{padding:28px 16px;text-align:center;color:var(--muted)}.empty-state .icon{margin:0 auto 8px}.empty-state h3{font-size:12px;color:var(--text);margin:0 0 4px}.empty-state p{font-size:10px;margin:0}.action{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--touch);padding:0 14px;border-radius:var(--radius-button);border:1px solid transparent;font:inherit;font-size:12px;font-weight:600;cursor:pointer}.action-primary{background:var(--accent);color:var(--on-accent)}.action-primary:hover{background:var(--accent-strong)}.action-secondary{background:var(--surface-raised);border-color:var(--line);color:var(--text)}.action-quiet{min-height:34px;padding:0 9px;background:transparent;border-color:var(--line);color:var(--muted)}.page-foot{margin-top:16px;font-size:9px;color:var(--muted);text-align:center}.modal-backdrop{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.38);display:none;align-items:flex-end;justify-content:center;padding:14px}.modal-backdrop.open{display:flex}.modal{width:min(520px,100%);background:var(--surface);border:0;border-radius:var(--radius-sheet) var(--radius-sheet) 0 0;padding:18px;box-shadow:0 24px 70px rgba(0,0,0,.24);max-height:85vh;overflow:auto}.modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px}.modal h2{font-size:17px;margin:0}.modal p{font-size:11px;color:var(--muted)}.modal-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:14px}.toast{position:fixed;left:50%;bottom:20px;z-index:60;transform:translate(-50%,12px);opacity:0;pointer-events:none;background:var(--text);color:var(--bg);border-radius:999px;padding:8px 12px;font-size:11px;transition:opacity .18s ease,transform .18s ease}.toast.show{opacity:1;transform:translate(-50%,0)}
  body[data-style="spatial"] .device-frame{box-shadow:0 28px 70px rgba(30,52,92,.22)}body[data-style="spatial"] .hero-block,body[data-style="spatial"] .content-card{box-shadow:0 14px 30px rgba(30,52,92,.10)}body[data-style="professional"]{--radius-card:12px;--radius-button:14px}body[data-style="professional"] .page-scroll{padding-top:12px}body[data-style="professional"] .hero-block h1{font-size:22px;line-height:30px}body[data-style="immersive"] .hero-block{margin-top:8px;padding:16px;border-radius:var(--radius-card);background:color-mix(in srgb,var(--accent) 10%,var(--surface));border:1px solid color-mix(in srgb,var(--accent) 24%,var(--line))}body[data-device="phone"]{--frame-w:360px;--frame-h:780px;--frame-radius:36px;--page-margin:16px}body[data-device="foldable"]{--frame-w:688px;--frame-h:882px;--frame-radius:24px;--page-margin:24px}body[data-device="tablet"]{--frame-w:800px;--frame-h:1280px;--frame-radius:24px;--page-margin:32px}body[data-device="pc"]{--frame-w:1280px;--frame-h:800px;--frame-radius:12px;--page-margin:40px}body[data-device="pc"] .tab-bar{display:none}body[data-device="pc"] .side-nav{display:flex}body[data-device="pc"] .device-screen{flex-direction:row}body[data-device="pc"] .page-area{flex-direction:row}body[data-device="pc"] .metric-grid{grid-template-columns:repeat(4,minmax(0,1fr))}body[data-device="pc"] .card-grid{grid-template-columns:repeat(2,minmax(0,1fr))}body[data-device="tablet"] .card-grid{grid-template-columns:repeat(2,minmax(0,1fr))}body[data-device="tablet"] .metric-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
  @media(max-height:900px){.device-frame{zoom:.82}}@media(max-height:760px){.device-frame{zoom:.68}}@media(max-width:1180px){.device-frame{zoom:.82}}@media(max-width:980px){.device-frame{zoom:.68}}@media(max-width:760px){.device-frame{zoom:.52}.page-rail{display:none}.studio-bar{padding:8px 12px}.studio-title small{max-width:62vw}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important;animation:none!important}}
  ${PREVIEW_STYLE}
  </style></head><body data-theme="${options.theme}" data-style="${options.style}" data-device="${options.devices[0]}" data-scope="${document.pages.length > 1 ? 'suite' : 'single'}">
  <div class="studio"><header class="studio-bar"><div class="studio-title"><div><small>${t(locale, '设计预览', 'Design preview')} · v${version} · ${scopeLabel}</small><strong>${escapeHtml(document.title)}</strong></div></div>
  <div class="studio-controls">${renderPageSelect(document, locale)}${renderDeviceSwitch(options)}${renderThemeSwitch(options)}<label><span>${t(locale, '状态', 'State')}</span><select data-state-select><option value="default">${t(locale, '默认', 'Default')}</option></select></label></div></header>
  <div class="studio-body">${renderPageRail(document, locale)}<main class="stage"><div class="device-frame">${renderStatusBar()}
  <div class="device-screen">${pages}</div><div class="toast" role="status" aria-live="polite"></div></div>
  <details class="preview-notes"><summary>${t(locale, '设计说明与验证边界', 'Design notes and verification')}</summary>
  ${document.summary ? `<p>${escapeHtml(document.summary)}</p>` : ''}
  <p>${t(locale, '这是可离线操作的 HTML 原型。画布按可用窗口宽度排版；折痕、挖孔、系统键盘、读屏与权限仍需在目标设备验收。', 'This interactive HTML prototype works offline and adapts to available width. Test hinges, cutouts, keyboard, screen reader and permissions on the target device.')}</p>
  ${allAssumptions(document).length ? `<ul>${allAssumptions(document).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
  </details></main></div></div><script>${PREVIEW_INTERACTIONS}</script></body></html>`;
}

function md(value: string | undefined): string {
  return (value ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
}

function pageComponents(page: UiDesignPageSpec): string[] {
  const pattern = harmonyPagePattern(page.pageType);
  return [...new Set([...(page.componentHints ?? []), ...pattern.components])];
}

function pageStates(page: UiDesignPageSpec): string[] {
  return page.states?.length ? page.states : harmonyPagePattern(page.pageType).states;
}

function allAssumptions(document: UiDesignDocumentSpec): string[] {
  return [...new Set([...(document.assumptions ?? []), ...document.pages.flatMap(page => page.assumptions ?? [])])];
}

function allConstraints(document: UiDesignDocumentSpec): string[] {
  return [...new Set(document.constraints ?? [])];
}

function complianceStatus(status: UiDesignComplianceItem['status']): string {
  return status === 'covered' ? '设计检查通过' : status === 'gap' ? '有缺口' : status === 'not-applicable' ? '不适用' : '待设备验证';
}

const STATE_NAMES: Record<string, string> = { default: '默认', invalid: '输入错误', submitting: '提交中', failure: '失败重试',
  success: '演示成功', loading: '加载中', empty: '空白', permission: '权限受限', stale: '数据过期' };

function demoStateNames(page: UiDesignPageSpec): string {
  return demoStates(page).map(state => STATE_NAMES[state]).join('、');
}

export function renderUiDesignMarkdown(document: UiDesignDocumentSpec, options: UiDesignOptions, tokens: UiDesignTokens,
  compliance?: UiDesignComplianceItem[]): string {
  const checks = compliance ?? assessUiDesignCompliance(document, options, tokens);
  const lines: string[] = [];
  lines.push(`# ${document.title}`, '');
  if (document.summary) lines.push(document.summary, '');
  lines.push('## 1. 概述', '');
  lines.push(`- 产品/场景：${md(document.title)}`);
  lines.push(`- 目标用户：${md(document.targetUsers || '待确认')}`);
  lines.push(`- 核心任务：${(document.coreTasks ?? []).length ? document.coreTasks!.map(md).join('、') : '待确认'}`);
  lines.push(`- 页面范围：${document.pages.length > 1 ? `整套 · ${document.pages.length} 页` : '单页'}`);
  lines.push(`- 支持设备：${options.devices.map(id => harmonyDevice(id).label.zh).join('、')}`);
  lines.push(`- 视觉风格：${STYLE_LABELS[options.style]} · ${THEME_LABELS[options.theme]} · ${PALETTE_LABELS[options.palette]}`, '');
  lines.push('- 结构检查：生成时检查样式、导航、状态声明。HTML 运行：打开预览试用可演示状态。设备验证：系统行为与原生组件需单独验收。');
  if (allAssumptions(document).length) lines.push(`- 主要假设：${allAssumptions(document).map(md).join('；')}`);
  if (checks.some(check => check.status === 'gap')) lines.push(`- 待处理：${checks.filter(check => check.status === 'gap').map(check => md(check.title)).join('、')}`);
  lines.push('');
  lines.push('## 2. 设备与窗口矩阵', '');
  lines.push('| 设备 | 预览尺寸 | 页面边距 | 栅格 | 导航 | 输入 | 关键约束 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const id of options.devices) {
    const device = harmonyDevice(id);
    lines.push(`| ${device.label.zh} | ${device.frame.width}×${device.frame.height} | ${device.content.margin}vp | ${device.content.columns} 栏 | ${device.navigation} | ${device.input.join(' / ')} | ${md(device.notes)} |`);
  }
  lines.push('', '## 3. 设计基线', '');
  lines.push('### 3.1 语义色', '', '| 角色 | 浅色 | 深色 | 用途 |', '| --- | --- | --- | --- |');
  for (const color of HARMONY_DESIGN_SYSTEM.colors.roles) lines.push(`| ${color.role} | ${color.light} | ${color.dark} | ${md(color.usage)} |`);
  lines.push('', '### 3.2 字阶', '', '| 角色 | 字号 | 行高 | 字重 | 用途 |', '| --- | --- | --- | --- | --- |');
  for (const type of HARMONY_DESIGN_SYSTEM.typography.roles) lines.push(`| ${type.role} | ${type.size} | ${type.lineHeight} | ${type.weight} | ${md(type.usage)} |`);
  lines.push('', `- 间距：${HARMONY_DESIGN_SYSTEM.spacing.scale.join(' / ')}`);
  lines.push(`- 圆角：${HARMONY_DESIGN_SYSTEM.radius.tokens.map(item => `${item.name}=${item.value}`).join('、')}`);
  lines.push(`- 触控：推荐 ${HARMONY_DESIGN_SYSTEM.touch.recommended}vp，底线 ${HARMONY_DESIGN_SYSTEM.touch.minimum}vp`);
  lines.push(`- 动效：${HARMONY_DESIGN_SYSTEM.motion.tokens.map(item => `${item.name}=${item.duration}ms`).join('、')}；${HARMONY_DESIGN_SYSTEM.motion.reducedMotion}`, '');
  lines.push('## 4. 页面清单与导航', '', '| 页面 | 类型 | 主任务 | 状态 |', '| --- | --- | --- | --- |');
  for (const page of document.pages) lines.push(`| ${md(page.title)} | ${page.pageType} | ${md(page.primaryTask || '待确认')} | ${pageStates(page).map(md).join('、')} |`);
  if (document.flow?.length) {
    lines.push('', '### 页面流程', '');
    for (const step of document.flow) {
      const from = document.pages.find(page => page.id === step.from)?.title ?? step.from;
      const to = document.pages.find(page => page.id === step.to)?.title ?? step.to;
      lines.push(`- ${md(from)} → ${md(to)}：${md(step.trigger)}`);
    }
  }
  lines.push('', '## 5. 逐页说明', '');
  document.pages.forEach((page, index) => {
    const pattern = harmonyPagePattern(page.pageType);
    lines.push(`### 5.${index + 1} ${md(page.title)}`, '');
    lines.push(`- 页面类型：${page.pageType}（${pattern.template}）`);
    lines.push(`- 主任务：${md(page.primaryTask || page.subtitle || '待确认')}`);
    lines.push(`- 页面结构：${page.sections.map(section => `${md(section.title || section.type)}（${section.type}）`).join('、') || '待补充'}`);
    lines.push(`- 组件映射：${pageComponents(page).map(md).join('、')}`);
    lines.push(`- 设计声明状态：${pageStates(page).map(md).join('、')}`);
    lines.push(`- HTML 可演示状态：${demoStateNames(page)}`);
    lines.push(`- 导航：${navigationDescription(page, document)}${page.navigation?.title ? ` · ${md(page.navigation.title)}` : ''}`);
    const actions = [page.primaryAction, page.secondaryAction, ...(page.sections.flatMap(section => section.actions ?? []))].filter(Boolean) as UiDesignAction[];
    if (actions.length) lines.push(`- 关键操作：${actions.map(action => md(action.label)).join('、')}`);
    if (page.assumptions?.length) lines.push(`- 页面假设：${page.assumptions.map(md).join('；')}`);
    lines.push('');
  });
  lines.push('## 6. 组件与状态清单', '');
  const components = [...new Set(document.pages.flatMap(pageComponents))];
  const states = [...new Set(document.pages.flatMap(pageStates))];
  lines.push(`- 组件：${components.map(md).join('、')}`);
  lines.push(`- 状态：${states.map(md).join('、')}`, '');
  lines.push('## 7. 无障碍与本地化', '');
  lines.push('- 交互节点提供可读名称、角色、状态和可见焦点；组合控件使用分组语义。');
  lines.push('- 触控热区至少 40vp，推荐 48vp；文字支持系统字体缩放。');
  lines.push('- 文案走本地化资源，占位符保持一致；用 en-XA / ar-XB 检查膨胀和 RTL。', '');
  lines.push('## 8. HarmonyOS 规范对照', '', '| 检查项 | 状态 | H7 | 证据/说明 |', '| --- | --- | --- | --- |');
  for (const check of checks) lines.push(`| ${check.id} ${md(check.title)} | ${complianceStatus(check.status)} | ${check.h7Rules.join('、') || '项目基线'} | ${md(check.evidence)} |`);
  lines.push('', '## 9. 假设与待确认', '');
  const assumptions = allAssumptions(document);
  if (assumptions.length) for (const item of assumptions) lines.push(`- ${md(item)}`);
  else lines.push('- 无额外假设');
  const constraints = allConstraints(document);
  if (constraints.length) { lines.push('', '### 约束', ''); for (const item of constraints) lines.push(`- ${md(item)}`); }
  lines.push('', '## 10. 验收清单', '');
  for (const check of HARMONY_DESIGN_SYSTEM.checks.filter(item => item.detector === 'runtime')) {
    lines.push(`- [ ] ${check.title}：${check.verification}`);
  }
  lines.push('', '> 静态设计与 HTML 预览不等于真机、读屏、实际对比度、字体缩放或性能验收；以上运行项需在目标设备单独验证。');
  return `${lines.join('\n')}\n`;
}

function docTable(headers: string[], rows: string[][]): string {
  return `<table><thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function statusLabel(status: UiDesignComplianceItem['status']): string {
  return complianceStatus(status);
}

function navigationDescription(page: UiDesignPageSpec, document: UiDesignDocumentSpec): string {
  return page.navigation?.back || document.flow?.some(step => step.to === page.id && step.from !== page.id) ? '页面返回'
    : (page.navigation?.tabs?.length ?? 0) > 1 ? '同级页面切换' : '无额外导航';
}

export function renderUiDesignDocHtml(document: UiDesignDocumentSpec, options: UiDesignOptions, tokens: UiDesignTokens,
  compliance?: UiDesignComplianceItem[]): string {
  const checks = compliance ?? assessUiDesignCompliance(document, options, tokens);
  const dark = darkTokens(tokens);
  const colorRows = HARMONY_DESIGN_SYSTEM.colors.roles.map(color =>
    [`<span class="swatch" style="background:${escapeHtml(color.light)}"></span>${escapeHtml(color.role)}`,
      `<code>${escapeHtml(color.light)}</code>`, `<code>${escapeHtml(color.dark)}</code>`, escapeHtml(color.usage)]);
  const typeRows = HARMONY_DESIGN_SYSTEM.typography.roles.map(type =>
    [escapeHtml(type.role), `${type.size}`, `${type.lineHeight}`, `${type.weight}`, escapeHtml(type.usage)]);
  const deviceRows = options.devices.map(id => {
    const device = harmonyDevice(id);
    return [escapeHtml(device.label.zh), `${device.frame.width}×${device.frame.height}`, `${device.content.margin}vp`,
      `${device.content.columns} 栏`, escapeHtml(device.navigation), escapeHtml(device.input.join(' / ')), escapeHtml(device.notes)];
  });
  const pageRows = document.pages.map(page =>
    [escapeHtml(page.title), escapeHtml(page.pageType), escapeHtml(page.primaryTask || '待确认'),
      escapeHtml(pageStates(page).join('、'))]);
  const complianceRows = checks.map(check =>
    [escapeHtml(check.title), `<span class="badge ${escapeHtml(check.status)}">${escapeHtml(statusLabel(check.status))}</span>`,
      escapeHtml(check.h7Rules.join('、') || '项目基线'), escapeHtml(check.evidence)]);
  const pageCards = document.pages.map((page, index) => `<article class="doc-card"><h3>${index + 1}. ${escapeHtml(page.title)}</h3>
    <p><b>类型：</b>${escapeHtml(page.pageType)} · <b>主任务：</b>${escapeHtml(page.primaryTask || page.subtitle || '待确认')}</p>
    <p><b>结构：</b>${escapeHtml(page.sections.map(section => `${section.title || section.type}（${section.type}）`).join('、') || '待补充')}</p>
    <p><b>组件：</b>${escapeHtml(pageComponents(page).join('、'))}</p>
    <p><b>设计声明状态：</b>${escapeHtml(pageStates(page).join('、'))}</p>
    <p><b>HTML 可演示状态：</b>${escapeHtml(demoStateNames(page))}</p>
    <p><b>导航：</b>${escapeHtml(navigationDescription(page, document))}${page.navigation?.title ? ` · ${escapeHtml(page.navigation.title)}` : ''}</p>
  </article>`).join('');
  const assumptions = allAssumptions(document);
  const constraints = allConstraints(document);
  return `<!doctype html><html lang="${options.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(document.title)} · UI 设计说明</title><style>
  :root{color-scheme:light dark;--accent:light-dark(${tokens.accent},${dark.accent});--bg:light-dark(${tokens.background},${dark.background});--surface:light-dark(${tokens.surface},${dark.surface});--surface-raised:light-dark(${tokens.surfaceRaised},${dark.surfaceRaised});--text:light-dark(${tokens.text},${dark.text});--muted:light-dark(${tokens.muted},${dark.muted});--line:light-dark(${tokens.line},${dark.line});--danger:light-dark(${tokens.danger},${dark.danger});--warning:light-dark(${tokens.warning},${dark.warning});--success:light-dark(${tokens.success},${dark.success});--hairline:0.5px}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:${HARMONY_DESIGN_SYSTEM.typography.fontFamily};line-height:1.6}.doc{max-width:1080px;margin:0 auto;padding:40px 24px 80px}.doc-hero{background:var(--surface);border:var(--hairline) solid var(--line);border-radius:20px;padding:28px;margin-bottom:24px}.doc-hero h1{margin:0 0 8px;font-size:30px;line-height:1.2}.doc-hero p{margin:0;color:var(--muted)}.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:16px}.chip{border:var(--hairline) solid var(--line);border-radius:999px;padding:4px 10px;font-size:11px;color:var(--muted)}.doc-section{background:var(--surface);border:var(--hairline) solid var(--line);border-radius:18px;padding:22px;margin-top:16px}.doc-section h2{margin:0 0 12px;font-size:20px}.doc-section h3{margin:18px 0 8px;font-size:14px}.doc-section p,.doc-section li{font-size:12px;color:var(--muted)}table{width:100%;border-collapse:collapse;font-size:11px}th,td{text-align:left;vertical-align:top;padding:8px;border-bottom:var(--hairline) solid var(--line)}th{color:var(--muted);font-weight:600}code{font-size:10px;background:var(--surface-raised);padding:1px 4px;border-radius:4px}.swatch{display:inline-block;width:12px;height:12px;border-radius:4px;border:var(--hairline) solid var(--line);vertical-align:-2px;margin-right:5px}.doc-card{border:var(--hairline) solid var(--line);border-radius:14px;padding:14px;margin-top:10px}.doc-card h3{margin:0 0 6px;font-size:13px}.doc-card p{margin:3px 0}.badge{display:inline-block;border-radius:999px;padding:2px 8px;font-size:10px;border:var(--hairline) solid var(--line)}.badge.covered{color:var(--success)}.badge.gap{color:var(--danger)}.badge.needs-device-verification{color:var(--warning)}.badge.not-applicable{color:var(--muted)}.note{border-left:3px solid var(--accent);padding:8px 12px;background:var(--surface-raised);border-radius:8px;font-size:11px;color:var(--muted)}@media print{body{background:var(--bg)}.doc{max-width:none;padding:0}.doc-section,.doc-hero{break-inside:avoid;box-shadow:none}}
  .doc{overflow-wrap:anywhere}.doc-section{overflow-x:auto}.doc-hero .scope-note{margin-top:12px;font-size:.875rem}
  @media(max-width:520px){.doc{padding:18px 12px 40px}.doc-section,.doc-hero{padding:16px}th,td{padding:5px}}
  </style></head><body><main class="doc"><header class="doc-hero"><h1>${escapeHtml(document.title)}</h1><p>${escapeHtml(document.summary || '项目 UI 设计说明')}</p><div class="chips"><span class="chip">${document.pages.length > 1 ? `整套 · ${document.pages.length} 页` : '单页'}</span>${options.devices.map(id => `<span class="chip">${escapeHtml(harmonyDevice(id).label.zh)}</span>`).join('')}<span class="chip">${escapeHtml(STYLE_LABELS[options.style])} · ${escapeHtml(THEME_LABELS[options.theme])}</span><span class="chip">${HARMONY_DESIGN_SYSTEM.version}</span></div>
  <p class="scope-note">结构检查随生成完成；HTML 状态需在预览中试用；系统行为与原生组件以设备实测为准。</p>
  ${assumptions.length ? `<p class="scope-note"><b>主要假设：</b>${escapeHtml(assumptions.join('；'))}</p>` : ''}
  ${checks.some(check => check.status === 'gap') ? `<p class="scope-note"><b>待处理：</b>${escapeHtml(checks.filter(check => check.status === 'gap').map(check => check.title).join('、'))}</p>` : ''}
  </header>
  <section class="doc-section"><h2>1. 概述</h2><p><b>产品/场景：</b>${escapeHtml(document.title)}</p><p><b>目标用户：</b>${escapeHtml(document.targetUsers || '待确认')}</p><p><b>核心任务：</b>${escapeHtml((document.coreTasks ?? []).join('、') || '待确认')}</p></section>
  <section class="doc-section"><h2>2. 设备与窗口矩阵</h2>${docTable(['设备', '预览尺寸', '页面边距', '栅格', '导航', '输入', '关键约束'], deviceRows)}</section>
  <section class="doc-section"><h2>3. 设计基线</h2><h3>3.1 语义色</h3>${docTable(['角色', '浅色', '深色', '用途'], colorRows)}<h3>3.2 字阶</h3>${docTable(['角色', '字号', '行高', '字重', '用途'], typeRows)}<h3>3.3 间距、圆角与动效</h3><p>间距：${HARMONY_DESIGN_SYSTEM.spacing.scale.join(' / ')}；圆角：${HARMONY_DESIGN_SYSTEM.radius.tokens.map(item => `${item.name}=${item.value}`).join('、')}；触控：推荐 ${HARMONY_DESIGN_SYSTEM.touch.recommended}vp / 底线 ${HARMONY_DESIGN_SYSTEM.touch.minimum}vp。</p><p>动效：${HARMONY_DESIGN_SYSTEM.motion.tokens.map(item => `${item.name}=${item.duration}ms`).join('、')}；${HARMONY_DESIGN_SYSTEM.motion.reducedMotion}。</p></section>
  <section class="doc-section"><h2>4. 页面清单与导航</h2>${docTable(['页面', '类型', '主任务', '状态'], pageRows)}${document.flow?.length ? `<h3>页面流程</h3><ul>${document.flow.map(step => { const from = document.pages.find(page => page.id === step.from)?.title ?? step.from; const to = document.pages.find(page => page.id === step.to)?.title ?? step.to; return `<li>${escapeHtml(from)} → ${escapeHtml(to)}：${escapeHtml(step.trigger)}</li>`; }).join('')}</ul>` : ''}</section>
  <section class="doc-section"><h2>5. 逐页说明</h2>${pageCards}</section>
  <section class="doc-section"><h2>6. 组件与状态清单</h2><p><b>组件：</b>${escapeHtml([...new Set(document.pages.flatMap(pageComponents))].join('、'))}</p><p><b>状态：</b>${escapeHtml([...new Set(document.pages.flatMap(pageStates))].join('、'))}</p></section>
  <section class="doc-section"><h2>7. 无障碍与本地化</h2><ul><li>交互节点提供可读名称、角色、状态和可见焦点；组合控件使用分组语义。</li><li>触控热区至少 40vp，推荐 48vp；文字支持系统字体缩放。</li><li>文案走本地化资源，占位符保持一致；用 en-XA / ar-XB 检查膨胀和 RTL。</li></ul></section>
  <section class="doc-section"><h2>8. HarmonyOS 规范对照</h2>${docTable(['检查项', '状态', 'H7', '证据/说明'], complianceRows)}</section>
  <section class="doc-section"><h2>9. 假设与待确认</h2>${assumptions.length ? `<ul>${assumptions.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '<p>无额外假设。</p>'}${constraints.length ? `<h3>约束</h3><ul>${constraints.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}</section>
  <section class="doc-section"><h2>10. 验收清单</h2><ul>${HARMONY_DESIGN_SYSTEM.checks.filter(check => check.detector === 'runtime').map(check => `<li>${escapeHtml(check.title)}：${escapeHtml(check.verification)}</li>`).join('')}</ul><p class="note">静态设计与 HTML 预览不等于真机、读屏、实际对比度、字体缩放或性能验收；以上运行项需在目标设备单独验证。</p></section>
  </main></body></html>`;
}

function parseColor(value: string): [number, number, number] | undefined {
  const hex = value.replace('#', '');
  if (hex.length !== 6) return undefined;
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16)];
}

function luminance(color: [number, number, number]): number {
  const values = color.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}

function contrastRatio(foreground: string, background: string): number {
  const a = parseColor(foreground), b = parseColor(background);
  if (!a || !b) return 0;
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function assessUiDesignCompliance(document: UiDesignDocumentSpec, options: UiDesignOptions,
  tokens: UiDesignTokens): UiDesignComplianceItem[] {
  const result: UiDesignComplianceItem[] = [];
  const minFont = Math.min(...options.devices.map(id => harmonyDevice(id).minFontSize));
  const bodySize = HARMONY_DESIGN_SYSTEM.typography.roles.find(item => item.role === 'body_m')!.size;
  const textContrast = contrastRatio(tokens.text, tokens.background);
  const secondaryContrast = contrastRatio(tokens.muted, tokens.background);
  const accentContrast = contrastRatio(tokens.onAccent, tokens.accent);
  // 页面模板自带推荐状态；显式声明优先，缺省时渲染与文档仍使用模板状态。
  const pagesWithStates = document.pages.filter(page => pageStates(page).length > 0).length;
  const explicitStates = document.pages.filter(page => (page.states?.length ?? 0) > 0).length;
  // 单页没有返回目标；多页时入口页也不需要返回，后续非一级页面才要求声明。
  const nonRoot = document.pages.length > 1
    ? document.pages.slice(1).filter(page => page.pageType !== 'home' && page.pageType !== 'onboarding')
    : [];
  const backPages = nonRoot.filter(page => navigationDescription(page, document) !== '无额外导航').length;
  for (const check of HARMONY_DESIGN_SYSTEM.checks.filter(item => item.appliesTo.includes('ui-design'))) {
    let status: UiDesignComplianceItem['status'] = 'covered';
    let evidence = '';
    if (check.id === 'DS-TOKENS') evidence = `渲染器使用 ${HARMONY_DESIGN_SYSTEM.colors.roles.length} 个语义颜色角色与统一 Token。`;
    else if (check.id === 'DS-TYPOGRAPHY') {
      status = bodySize >= minFont ? 'covered' : 'gap';
      evidence = `正文字号 ${bodySize}，目标设备最小字号 ${minFont}。`;
    } else if (check.id === 'DS-TOUCH') evidence = `HTML 按钮和行使用 ${HARMONY_DESIGN_SYSTEM.touch.recommended}px 目标高度，图标控件底线 ${HARMONY_DESIGN_SYSTEM.touch.minimum}px；原生 vp 与触控需另验。`;
    else if (check.id === 'DS-CONTRAST') {
      status = textContrast >= 4.5 && secondaryContrast >= 4.5 && accentContrast >= 3 ? 'covered' : 'gap';
      evidence = `正文 ${textContrast.toFixed(2)}:1，次级文字 ${secondaryContrast.toFixed(2)}:1，强调色文字 ${accentContrast.toFixed(2)}:1。`;
    } else if (check.id === 'DS-DARK-MODE') evidence = '语义色同时提供浅色与深色值，预览支持 system/light/dark 切换。';
    else if (check.id === 'DS-SAFE-AREA') { status = 'needs-device-verification'; evidence = '设备框、状态栏、底部页签与页面滚动区预留安全区；真实窗口、键盘、折叠与挖孔避让待验证。'; }
    else if (check.id === 'DS-STATES') {
      status = pagesWithStates === document.pages.length ? 'covered' : 'gap';
      evidence = `${explicitStates}/${document.pages.length} 页声明业务状态；${pagesWithStates}/${document.pages.length} 页有结构定义。HTML 可演示状态单列，未演示的声明不视为运行覆盖。`;
    } else if (check.id === 'DS-NAVIGATION') {
      status = nonRoot.length === 0 || backPages === nonRoot.length ? 'covered' : 'gap';
      evidence = `${backPages}/${nonRoot.length} 个非入口页面有返回或同级导航声明；HTML 只渲染已定义的目的地，原生导航需另验。`;
    } else if (check.id === 'DS-ACCESSIBILITY') { status = 'needs-device-verification'; evidence = '渲染器已提供 aria 名称、焦点样式和语义结构；读屏、焦点顺序和大字体待验证。'; }
    else if (check.id === 'DS-LOCALIZATION') { status = 'needs-device-verification'; evidence = `当前语言 ${options.locale}；文案已转义并支持长文本换行；实际翻译、膨胀和 RTL 待验证。`; }
    else if (check.id === 'DS-MOTION') { status = 'needs-device-verification'; evidence = '转场与按压时长来自项目基线；减弱动效与可中断性待运行验证。'; }
    else if (check.id === 'DS-IMMERSIVE') {
      const immersive = options.style === 'immersive' || document.pages.some(page =>
        (page.componentHints ?? []).some(hint => /material/i.test(hint)));
      status = immersive ? 'needs-device-verification' : 'not-applicable';
      evidence = immersive ? '设计包含沉浸风格或材质线索；需按设备能力、支持区域和降级验证。' : '当前设计未使用系统材质或沉浸光感。';
    }
    else if (check.id === 'DS-HDS-PRIORITY') evidence = '页面骨架使用 HDS 风格导航、列表卡片、操作条和页签；具体 ArkTS 组件映射见逐页说明。';
    else if (check.id === 'DS-MULTIDEVICE') { status = 'needs-device-verification'; evidence = `已生成 ${options.devices.map(id => harmonyDevice(id).label.zh).join('、')} 预览；真实窗口、折叠、分屏和输入待验证。`; }
    else if (check.id === 'DS-LIST') {
      const hasList = document.pages.some(page => page.sections.some(section => section.type === 'list'));
      status = hasList ? 'needs-device-verification' : 'not-applicable';
      evidence = hasList ? '列表使用统一 list-panel/list-row 结构与 48vp 行高；大数据量滚动性能待验证。' : '当前页面未包含列表区块。';
    } else if (check.id === 'DS-PRIVACY') {
      const sensitive = /通知|锁屏|实况窗|投屏|共享|订单|位置|身份|支付|消息/.test(JSON.stringify(document));
      status = sensitive ? 'needs-device-verification' : 'not-applicable';
      evidence = sensitive ? '页面包含通知、锁屏、投屏、共享或敏感业务内容；需在真实环境验证展示边界。' : '当前页面未包含锁屏、通知、投屏或共享敏感内容。';
    }
    else evidence = check.description;
    result.push({ id: check.id, title: check.title, dimension: check.dimension, status, h7Rules: check.h7Rules, evidence,
      suggestion: status === 'gap' ? check.suggestion : undefined });
  }
  return result;
}

function text(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function listOfText(value: unknown, max = 160, limit = 12): string[] {
  return Array.isArray(value) ? value.map(item => text(item, max)).filter(Boolean).slice(0, limit) : [];
}

function normalizeAction(input: unknown): UiDesignAction | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const item = input as Record<string, unknown>, label = text(item.label, 80);
  return label ? { label, ...(['plus', 'filter', 'search', 'more', 'arrow', 'bell', 'check'].includes(String(item.icon)) ?
    { icon: item.icon as UiDesignAction['icon'] } : {}),
    ...(['primary', 'secondary', 'quiet'].includes(String(item.kind)) ? { kind: item.kind as UiDesignAction['kind'] } : {}),
    ...(['navigate', 'back', 'submit', 'open-modal', 'feedback'].includes(String(item.intent)) ? { intent: item.intent as UiDesignAction['intent'] } : {}),
    ...(pageId(item.targetPageId) ? { targetPageId: pageId(item.targetPageId) } : {}),
    ...(text(item.feedback, 160) ? { feedback: text(item.feedback, 160) } : {}) } : undefined;
}

function pageId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : undefined;
}

function normalizeField(input: unknown): UiDesignField | undefined {
  const field = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const label = text(field.label, 80);
  if (!label) return undefined;
  const type = ['text', 'tel', 'email', 'password', 'number'].includes(String(field.type)) ? field.type as UiDesignField['type'] : undefined;
  return { label, ...(type ? { type } : {}), ...(typeof field.required === 'boolean' ? { required: field.required } : {}),
    ...(Number.isSafeInteger(field.minLength) && Number(field.minLength) >= 1 && Number(field.minLength) <= 64 ?
      { minLength: Number(field.minLength) } : {}),
    ...(text(field.errorMessage, 160) ? { errorMessage: text(field.errorMessage, 160) } : {}),
    ...(text(field.placeholder, 160) ? { placeholder: text(field.placeholder, 160) } : {}),
    ...(type !== 'password' && !/密码|password|passcode/i.test(label) && text(field.value, 160) ? { value: text(field.value, 160) } : {}) };
}

function normalizeFields(value: unknown): UiDesignField[] {
  return Array.isArray(value) ? value.slice(0, 8).map(normalizeField).filter((field): field is UiDesignField => Boolean(field)) : [];
}

function normalizeSection(section: unknown): UiDesignSection {
  const item = section && typeof section === 'object' ? section as Record<string, unknown> : {};
  const type = ['metrics', 'cards', 'list', 'timeline', 'form', 'notice', 'empty'].includes(String(item.type))
    ? item.type as UiDesignSection['type'] : 'cards';
  return { type, ...(text(item.title, 120) ? { title: text(item.title, 120) } : {}),
    ...(text(item.description, 500) ? { description: text(item.description, 500) } : {}),
    items: Array.isArray(item.items) ? item.items.slice(0, 12).map(value => {
      const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
      return { title: text(row.title, 160) || '未命名内容', ...(text(row.description, 500) ? { description: text(row.description, 500) } : {}),
        ...(text(row.value, 80) ? { value: text(row.value, 80) } : {}), ...(text(row.status, 80) ? { status: text(row.status, 80) } : {}),
        ...(text(row.meta, 160) ? { meta: text(row.meta, 160) } : {}), ...(text(row.badge, 80) ? { badge: text(row.badge, 80) } : {}),
        ...(pageId(row.targetPageId) ? { targetPageId: pageId(row.targetPageId) } : {}),
        ...(typeof row.toggle === 'boolean' ? { toggle: row.toggle } : {}) };
    }) : [],
    ...(Array.isArray(item.fields) ? { fields: normalizeFields(item.fields) } : {}),
    actions: Array.isArray(item.actions) ? item.actions.slice(0, 4).map(normalizeAction).filter(Boolean) as UiDesignAction[] : [] };
}

function inferPageType(title: string): HarmonyPageType {
  if (/首页|工作台|概览/.test(title)) return 'home';
  if (/列表|搜索|结果/.test(title)) return 'list';
  if (/详情|内容/.test(title)) return 'detail';
  if (/表单|编辑|创建|新增|登录|注册/.test(title)) return 'form';
  if (/仪表盘|统计|分析|看板|报表/.test(title)) return 'dashboard';
  if (/设置|配置|偏好/.test(title)) return 'settings';
  if (/引导|欢迎|启动/.test(title)) return 'onboarding';
  return 'home';
}

function normalizePage(value: unknown, options: UiDesignOptions, index: number): UiDesignPageSpec {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('UI_DESIGN_SPEC');
  const raw = value as Record<string, unknown>;
  const title = text(raw.title, 120);
  if (!title) throw Error('UI_DESIGN_TITLE');
  const rawType = typeof raw.pageType === 'string' && PAGE_TYPES.includes(raw.pageType as UiDesignPageType)
    ? raw.pageType as UiDesignPageType : undefined;
  const pageType = options.pageType !== 'auto' && index === 0 ? options.pageType : rawType ?? inferPageType(title);
  const hero = raw.hero && typeof raw.hero === 'object' ? raw.hero as Record<string, unknown> : {};
  const navigation = raw.navigation && typeof raw.navigation === 'object' ? raw.navigation as Record<string, unknown> : undefined;
  const modal = raw.modal && typeof raw.modal === 'object' ? raw.modal as Record<string, unknown> : undefined;
  const id = text(raw.id, 80).replace(/[^A-Za-z0-9_-]/g, '-') || `page-${index + 1}`;
  return { id, title, ...(text(raw.subtitle, 500) ? { subtitle: text(raw.subtitle, 500) } : {}),
    ...(text(raw.eyebrow, 80) ? { eyebrow: text(raw.eyebrow, 80) } : {}), pageType,
    ...(navigation ? { navigation: { ...(text(navigation.title, 120) ? { title: text(navigation.title, 120) } : {}),
      ...(navigation.back === true ? { back: true } : {}),
      actions: Array.isArray(navigation.actions) ? navigation.actions.slice(0, 3).map(normalizeAction).filter(Boolean) as UiDesignAction[] : [],
      ...(Array.isArray(navigation.tabs) ? { tabs: navigation.tabs.slice(0, 4).map(normalizeAction).filter(Boolean) as UiDesignAction[] } : {}) } } : {}),
    sections: Array.isArray(raw.sections) ? raw.sections.slice(0, 6).map(normalizeSection) : [],
    ...(text(hero.title, 120) ? { hero: { title: text(hero.title, 120), ...(text(hero.description, 500) ? { description: text(hero.description, 500) } : {}),
      ...(text(hero.eyebrow, 80) ? { eyebrow: text(hero.eyebrow, 80) } : {}), ...(text(hero.badge, 80) ? { badge: text(hero.badge, 80) } : {}),
      actions: Array.isArray(hero.actions) ? hero.actions.map(normalizeAction).filter(Boolean) as UiDesignAction[] : [] } } : {}),
    ...(normalizeAction(raw.primaryAction) ? { primaryAction: normalizeAction(raw.primaryAction) } : {}),
    ...(normalizeAction(raw.secondaryAction) ? { secondaryAction: normalizeAction(raw.secondaryAction) } : {}),
    ...(Array.isArray(raw.assumptions) ? { assumptions: raw.assumptions.slice(0, 4).map(item => text(item, 300)).filter(Boolean) } : {}),
    ...(modal ? { modal: { title: text(modal.title, 120) || '操作', ...(text(modal.description, 500) ? { description: text(modal.description, 500) } : {}),
      fields: normalizeFields(modal.fields), actions: Array.isArray(modal.actions) ? modal.actions.slice(0, 4).map(normalizeAction).filter(Boolean) as UiDesignAction[] : [] } } : {}),
    ...(text(raw.primaryTask, 300) ? { primaryTask: text(raw.primaryTask, 300) } : {}),
    ...(listOfText(raw.states, 80, 12).length ? { states: listOfText(raw.states, 80, 12) } : {}),
    ...(listOfText(raw.componentHints, 80, 20).length ? { componentHints: listOfText(raw.componentHints, 80, 20) } : {})
  };
}

export function normalizeUiDesignSpec(value: unknown, options: UiDesignOptions): UiDesignSpec {
  return normalizePage(value, options, 0);
}

export function normalizeUiDesignDocument(value: unknown, options: UiDesignOptions): UiDesignDocumentSpec {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('UI_DESIGN_SPEC');
  const raw = value as Record<string, unknown>;
  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  const pages = rawPages.slice(0, 6).map((page, index) => normalizePage(page, options, index));
  if (!pages.length && raw.title && Array.isArray(raw.sections)) pages.push(normalizePage(raw, options, 0));
  if (!pages.length) throw Error('UI_DESIGN_PAGES');
  if (new Set(pages.map(page => page.id)).size !== pages.length) throw Error('UI_DESIGN_PAGE_ID');
  if (options.scope === 'single' && pages.length !== 1) throw Error('UI_DESIGN_SCOPE');
  if (options.scope === 'suite' && pages.length < 2) throw Error('UI_DESIGN_SCOPE');
  const flow = Array.isArray(raw.flow) ? raw.flow.slice(0, 12).map(value => {
    const step = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return { from: text(step.from, 80), to: text(step.to, 80), trigger: text(step.trigger, 160) };
  }).filter(step => step.from && step.to) : [];
  return { title: text(raw.title, 120) || pages[0].title, ...(text(raw.summary, 500) ? { summary: text(raw.summary, 500) } : {}),
    ...(text(raw.targetUsers, 300) ? { targetUsers: text(raw.targetUsers, 300) } : {}),
    coreTasks: listOfText(raw.coreTasks, 160, 8), constraints: listOfText(raw.constraints, 300, 8),
    pages, flow,
    assumptions: listOfText(raw.assumptions, 300, 8) };
}

export function validateUiDesignOptions(value: unknown): UiDesignOptions {
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const palette = typeof record.palette === 'string' ? record.palette : 'harmony';
  const theme = typeof record.theme === 'string' ? record.theme : 'system';
  const style = typeof record.style === 'string' ? record.style : 'native';
  const scope = typeof record.scope === 'string' ? record.scope : 'auto';
  const pageType = typeof record.pageType === 'string' ? record.pageType : 'auto';
  const locale = typeof record.locale === 'string' ? record.locale : 'zh-CN';
  const rawDevices = Array.isArray(record.devices) ? record.devices :
    typeof record.device === 'string' ? [record.device] : ['phone'];
  const devices = [...new Set(rawDevices.map(item => item === 'desktop' ? 'pc' : item))];
  if (!devices.length || devices.length > 4 || devices.some(item => !DEVICES.includes(item as typeof DEVICES[number])))
    throw Error('UI_DESIGN_DEVICES');
  if (!['harmony', 'sea-blue', 'teal', 'amber', 'coral', 'jade', 'custom', 'project'].includes(palette)) throw Error('UI_DESIGN_PALETTE');
  if (!['system', 'light', 'dark'].includes(theme)) throw Error('UI_DESIGN_THEME');
  if (!['native', 'spatial', 'professional', 'immersive'].includes(style)) throw Error('UI_DESIGN_STYLE');
  if (!['auto', 'single', 'suite'].includes(scope)) throw Error('UI_DESIGN_SCOPE');
  if (!['auto', ...PAGE_TYPES].includes(pageType)) throw Error('UI_DESIGN_PAGE_TYPE');
  if (!['zh-CN', 'en'].includes(locale)) throw Error('UI_DESIGN_LOCALE');
  if (record.accent !== undefined && (typeof record.accent !== 'string' || !HEX.test(record.accent))) throw Error('UI_DESIGN_ACCENT');
  return { palette: palette as UiDesignOptions['palette'], ...(typeof record.accent === 'string' ? { accent: record.accent } : {}),
    theme: theme as UiDesignOptions['theme'], style: style as UiDesignOptions['style'],
    devices: devices as UiDesignOptions['devices'], scope: scope as UiDesignOptions['scope'],
    pageType: pageType as UiDesignOptions['pageType'], locale: locale as UiDesignOptions['locale'],
    device: devices[0] as UiDesignOptions['device'] };
}

export { assessUiDesignBrief };
