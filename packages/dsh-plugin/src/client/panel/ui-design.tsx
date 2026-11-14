/**
 * UI design tab: a requirement in, a HarmonyOS-style design out.
 *
 * The form only collects the requirement and the design-system choices; the
 * model turns that into pages and sections, and the project's own renderer
 * produces the preview. Nothing here draws UI on its own.
 */
import { createElement, useState, type ReactNode } from 'react';
import { uiDesignPrompt, uiDesignRevisePrompt, type UiDesignForm } from '../dispatch.js';
import { Block, Button, Card, CardHead, Chip, Empty, Field, KV, Note, PathLink, Select, ToggleChip } from '../ui.js';
import type { PanelApi } from './context.js';

const DEVICES = ['phone', 'foldable', 'tablet', 'pc'] as const;

/** A tiny device frame so the result reads as a design, not a table row. */
function DeviceFrame({ label, page, device }: { label: string; page: string; device: string }): ReactNode {
  return createElement('div', { className: `ql-frame ql-frame-${device}`, title: label },
    createElement('div', { className: 'ql-frame-bar' }, createElement('span', null, label)),
    createElement('div', { className: 'ql-frame-body' },
      createElement('div', { className: 'ql-frame-title' }, page),
      createElement('div', { className: 'ql-frame-line' }),
      createElement('div', { className: 'ql-frame-line ql-frame-line-short' }),
      createElement('div', { className: 'ql-frame-block' }),
      createElement('div', { className: 'ql-frame-line' })));
}

/** The UI design tab. */
export function UiDesignSection({ api, form, setForm }: {
  api: PanelApi; form: UiDesignForm; setForm: (next: UiDesignForm) => void;
}): ReactNode {
  const { cards, t } = api;
  const meta = cards.byOp.get('ui_design');
  const block = meta?.ui;
  const [note, setNote] = useState('');
  const patch = (next: Partial<UiDesignForm>): void => { setForm({ ...form, ...next }); };
  const toggleDevice = (value: string): void => {
    patch({ devices: form.devices.includes(value) ? form.devices.filter(item => item !== value) : [...form.devices, value] });
  };

  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta && block
      ? createElement(Card, null,
        createElement(CardHead, {
          title: t('op.ui_design'),
          meta: `${t('ui.version')} ${block.version}`,
          children: createElement('span', { className: 'ql-pill ql-pill-ok' }, meta.status === 'completed' ? t('status.completed') : t(`status.${meta.status}` as any)),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        // Device frames: the design's shape at a glance, without an iframe.
        block.pages.length
          ? createElement('div', { className: 'ql-frames' },
            // One page across devices: that is the matrix a design is judged on.
            ...block.devices.slice(0, 3).map(device => createElement(DeviceFrame, {
              key: `frame-${device}`,
              device,
              label: device,
              page: block.pages[0]?.title ?? '',
            })))
          : null,
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          block.devices.map(device => createElement(Chip, { key: device }, device)),
          createElement(Chip, null, `${t('ui.pages')} ${block.pageCount}`),
          block.gaps ? createElement(Chip, null, `${t('ui.compliance')} · ${block.gaps}`) : null),
        block.pages.length
          ? createElement(Block, { title: t('ui.pages'), aside: block.pageCount },
            ...block.pages.slice(0, 6).map(page => createElement('div', {
              key: page.title, style: { display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 },
            },
            createElement('span', { className: 'ql-meta ql-truncate' }, page.title),
            createElement('span', { className: 'ql-sub ql-mono ql-truncate' }, page.pageType))))
          : null,
        block.assumptions.length
          ? createElement(Block, { title: t('ui.assumptions') },
            ...block.assumptions.map((item, index) =>
              createElement('div', { key: `assumption-${index}`, className: 'ql-meta ql-wrap' }, item)))
          : null,
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
          block.html ? createElement(Button, { label: t('ui.preview'), primary: true, onClick: () => { api.openReport(block.html!); } }) : null,
          block.doc ? createElement(Button, { label: t('ui.doc'), onClick: () => { api.openReport(block.doc!); } }) : null,
          block.markdown ? createElement(Button, { label: t('ui.markdown'), ghost: true, onClick: () => { api.openPath(block.markdown!); } }) : null),
        block.html ? createElement(PathLink, { path: block.html, mono: true, onOpen: api.openReport }) : null,
        createElement(Field, {
          label: `${t('ui.revise')} · ${t('common.optional')}`, value: note, onChange: setNote,
          placeholder: api.lang === 'zh' ? '例如：首页再加一个告警趋势' : 'e.g. add an alert trend to the home page',
        }),
        createElement(Button, {
          label: t('ui.revise'), small: true,
          onClick: async () => {
            api.note(await api.send(uiDesignRevisePrompt(api.lang, block.designId, note)));
          },
        }))
      : createElement(Empty, { text: t('ui.empty') }),

    createElement(Card, null,
      createElement(CardHead, { title: t('ui.generate'), meta: t('ui.intro') }),
      createElement(Field, {
        label: t('ui.requirement'), value: form.requirement, multiline: true,
        placeholder: t('ui.requirementPlaceholder'), onChange: value => { patch({ requirement: value }); },
      }),
      createElement(Select, {
        label: t('ui.scope'), value: form.scope,
        options: [
          { value: 'auto', label: t('ui.scopeAuto') },
          { value: 'single', label: t('ui.scopeSingle') },
          { value: 'suite', label: t('ui.scopeSuite') },
        ],
        onChange: value => { patch({ scope: value as UiDesignForm['scope'] }); },
      }),
      createElement('div', { className: 'ql-field' },
        createElement('span', { className: 'ql-field-label' }, t('ui.devices')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...DEVICES.map(value => createElement(ToggleChip, {
            key: value, label: value, on: form.devices.includes(value), onClick: () => { toggleDevice(value); },
          })))),
      createElement(Select, {
        label: t('ui.theme'), value: form.theme,
        options: [
          { value: 'system', label: t('ui.themeSystem') },
          { value: 'light', label: t('ui.themeLight') },
          { value: 'dark', label: t('ui.themeDark') },
        ],
        onChange: value => { patch({ theme: value as UiDesignForm['theme'] }); },
      }),
      createElement(Select, {
        label: t('ui.style'), value: form.style,
        options: [
          { value: 'native', label: t('ui.styleNative') },
          { value: 'spatial', label: t('ui.styleSpatial') },
          { value: 'professional', label: t('ui.styleProfessional') },
          { value: 'immersive', label: t('ui.styleImmersive') },
        ],
        onChange: value => { patch({ style: value as UiDesignForm['style'] }); },
      }),
      createElement(Select, {
        label: t('ui.palette'), value: form.palette,
        options: [
          { value: 'harmony', label: t('ui.paletteHarmony') },
          { value: 'sea-blue', label: t('ui.paletteSea') },
          { value: 'teal', label: t('ui.paletteTeal') },
          { value: 'amber', label: t('ui.paletteAmber') },
          { value: 'coral', label: t('ui.paletteCoral') },
          { value: 'jade', label: t('ui.paletteJade') },
        ],
        onChange: value => { patch({ palette: value }); },
      }),
      createElement(Button, {
        label: t('ui.generate'), primary: true,
        onClick: async () => { api.note(await api.send(uiDesignPrompt(api.lang, form))); },
      })),

    createElement(Note, null, t('ui.boundary')),
  );
}
