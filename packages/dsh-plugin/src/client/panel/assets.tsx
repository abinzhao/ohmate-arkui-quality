/**
 * Assets tab: capture-first poster generation plus the last run's variants.
 *
 * The primary action launches the app on a connected device or emulator,
 * captures screenshots through `quallens_device`, and feeds those files to
 * `quallens_assets`. Manual screenshot paths stay behind an advanced toggle for
 * reusing old images; they are not the default path anymore.
 */
import { createElement, useState, type ReactNode } from 'react';
import { assetsCapturePosterPrompt, assetsPosterPrompt, assetsValidatePrompt, type AssetsForm } from '../dispatch.js';
import { Block, Button, Card, CardHead, Chip, Empty, Field, Note, PathLink, Select, ToggleChip } from '../ui.js';
import type { PanelApi } from './context.js';

const DEVICES = ['phone', 'tablet', 'pc'] as const;

/** The assets tab. */
export function AssetsSection({ api, form, setForm }: {
  api: PanelApi; form: AssetsForm; setForm: (next: AssetsForm) => void;
}): ReactNode {
  const { cards, t } = api;
  const [advanced, setAdvanced] = useState(false);
  const meta = cards.byOp.get('assets');
  const block = meta?.assets;
  const capture = cards.byOp.get('device')?.device;
  const patch = (next: Partial<AssetsForm>): void => { setForm({ ...form, ...next }); };
  // Posters are PNGs or SVGs the host serves; either renders in an <img>.
  const thumbnails = (block?.variants ?? [])
    .filter(variant => variant.path && /\.(png|svg)$/i.test(variant.path) && api.thumb(variant.path))
    .slice(0, 3);
  const toggleDevice = (value: string): void => {
    const next = form.devices.includes(value) ? form.devices.filter(item => item !== value) : [...form.devices, value];
    // The tool treats an omitted list as "all devices"; keeping one selected
    // makes the visible choice and the sent choice agree.
    if (next.length) patch({ devices: next });
  };
  const validation = block?.validation;
  const validationLabel = validation
    ? validation.missing.length ? t('assets.validationFailed') : t('assets.validationPassed')
    : undefined;
  const generate = async (): Promise<void> => {
    const existing = form.shots.trim() || form.darkShots.trim();
    const text = existing ? assetsPosterPrompt(api.lang, form) : assetsCapturePosterPrompt(api.lang, form);
    api.note(await api.send(text));
  };
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta
      ? createElement(Card, null,
        createElement(CardHead, {
          title: t('op.assets'),
          children: createElement('span', { className: 'ql-pill ql-pill-idle' }, t(`status.${meta.status}` as any)),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          block?.variants.length ? createElement(Chip, null, `${t('assets.variants')} ${block.variants.length}`) : null,
          block?.exported ? createElement(Chip, null, `${t('assets.exported')} ${block.exported}`) : null,
          validationLabel ? createElement(Chip, null, `${t('assets.validation')} ${validationLabel}`) : null,
          validation?.missing.length ? createElement(Chip, null, `${t('assets.missing')} ${validation.missing.length}`) : null),
        block?.variants.length
          ? createElement(Block, { title: t('assets.variants') },
            thumbnails.length
              ? createElement('div', { className: 'ql-thumbs' },
                ...thumbnails.map((variant, index) => createElement('button', {
                  key: `thumb-${index}`, type: 'button', className: 'ql-thumb', title: variant.path,
                  onClick: () => { if (variant.path) api.openReport(variant.path); },
                }, createElement('img', {
                  src: api.thumb(variant.path!),
                  alt: `${variant.device ?? ''} ${variant.theme ?? ''}`.trim() || (variant.path ?? ''),
                  loading: 'lazy',
                }))))
              : null,
            createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              ...block.variants.slice(0, 10).map((variant, index) => createElement(Chip, {
                key: `variant-${index}`, title: variant.path ?? '',
              }, `${variant.device ?? '?'} · ${variant.theme ?? '?'}`))))
          : null,
        validation?.missing.length
          ? createElement(Block, { title: t('assets.missing') },
            ...validation.missing.slice(0, 5).map((item, index) =>
              createElement('div', { key: `m-${index}`, className: 'ql-meta ql-wrap' }, item)))
          : null,
        block?.root ? createElement(PathLink, { path: block.root, mono: true, onOpen: api.openPath }) : null)
      : createElement(Empty, { text: t('assets.empty') }),

    capture?.action === 'capture' && capture.items.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('assets.lastCapture'), meta: `${capture.items.length}` }),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...capture.items.slice(0, 6).map((item, index) => createElement(Chip, {
            key: `capture-${index}`, title: item.id,
          }, item.title))),
        createElement(Note, null, t('assets.lastCaptureHint')))
      : null,

    createElement(Card, null,
      createElement(CardHead, { title: t('assets.generate') }),
      createElement('div', { className: 'ql-form-grid' },
        createElement(Field, { label: t('assets.title'), value: form.title, onChange: value => { patch({ title: value }); } }),
        createElement(Field, { label: t('assets.subtitle'), value: form.subtitle, onChange: value => { patch({ subtitle: value }); } }),
        createElement(Field, { label: t('assets.cta'), value: form.cta, onChange: value => { patch({ cta: value }); } }),
        createElement(Select, {
          label: t('assets.theme'), value: form.theme,
          options: [
            { value: 'both', label: t('assets.themeBoth') },
            { value: 'light', label: t('assets.themeLight') },
            { value: 'dark', label: t('assets.themeDark') },
          ],
          onChange: value => { patch({ theme: value as AssetsForm['theme'] }); },
        }),
        createElement(Select, {
          label: t('assets.locale'), value: form.locale || (api.lang === 'zh' ? 'zh-CN' : 'en'),
          options: [{ value: 'zh-CN', label: '中文' }, { value: 'en', label: 'English' }],
          onChange: value => { patch({ locale: value }); },
        }),
        createElement(Field, {
          label: t('assets.device'), value: form.device, onChange: value => { patch({ device: value }); },
          placeholder: t('assets.devicePlaceholder'),
        }),
        createElement(Field, {
          label: t('assets.labels'), value: form.labels, onChange: value => { patch({ labels: value }); },
          placeholder: t('assets.labelsPlaceholder'),
        }),
        createElement(Field, {
          label: `${t('assets.output')} · ${t('common.optional')}`, value: form.output,
          onChange: value => { patch({ output: value }); }, placeholder: '.quallens/dsh/assets',
        })),
      createElement('div', { className: 'ql-field' },
        createElement('span', { className: 'ql-field-label' }, t('assets.devices')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...DEVICES.map(value => createElement(ToggleChip, {
            key: value, label: value === 'phone' ? t('assets.devicePhone')
              : value === 'tablet' ? t('assets.deviceTablet') : t('assets.devicePC'),
            on: form.devices.includes(value), onClick: () => { toggleDevice(value); },
          })))),
      createElement('div', { className: 'ql-field' },
        createElement('span', { className: 'ql-field-label' }, t('assets.captureOptions')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          createElement(ToggleChip, {
            label: t('assets.launch'), on: form.launch, onClick: () => { patch({ launch: !form.launch }); },
          }),
          createElement(ToggleChip, {
            label: t('assets.reinstall'), on: form.reinstall, onClick: () => { patch({ reinstall: !form.reinstall }); },
          }),
          createElement(ToggleChip, {
            label: t('assets.advanced'), on: advanced, onClick: () => { setAdvanced(!advanced); },
          }))),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
        createElement(Button, { label: t('assets.captureGenerate'), primary: true, onClick: generate }),
        createElement(Button, {
          label: t('assets.validate'),
          onClick: async () => { api.note(await api.send(assetsValidatePrompt(api.lang, form))); },
        })),
      advanced
        ? createElement(Block, { title: t('assets.existingShots') },
          createElement(Field, {
            label: t('assets.shots'), value: form.shots, multiline: true, onChange: value => { patch({ shots: value }); },
          }),
          createElement(Field, {
            label: `${t('assets.darkShots')} · ${t('common.optional')}`, value: form.darkShots, multiline: true,
            onChange: value => { patch({ darkShots: value }); },
          }))
        : null,
      createElement(Note, null, t('assets.captureHint'))),

    createElement(Note, null, t('assets.boundary')),
  );
}
