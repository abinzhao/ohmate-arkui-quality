/**
 * AppGallery tab: the last precheck's numbers and the form that runs another.
 *
 * The precheck is deterministic on the host, so this tab never claims a store
 * decision: it reports what the rules said and keeps the "completed is not
 * approved" boundary in view.
 */
import { createElement, type ReactNode } from 'react';
import { appGalleryCapturePrompt, appGalleryPrompt, appGalleryRulesPrompt, type AppGalleryForm } from '../dispatch.js';
import { Block, Button, Card, CardHead, Chip, Empty, Field, Note, PathLink, ToggleChip } from '../ui.js';
import type { PanelApi } from './context.js';

/** The AppGallery tab. */
export function AppGallerySection({ api, form, setForm }: {
  api: PanelApi; form: AppGalleryForm; setForm: (next: AppGalleryForm) => void;
}): ReactNode {
  const { cards, t } = api;
  const meta = cards.byOp.get('appgallery');
  const counts = meta?.counts ?? {};
  const patch = (next: Partial<AppGalleryForm>): void => { setForm({ ...form, ...next }); };
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta
      ? createElement(Card, null,
        createElement(CardHead, {
          title: t('op.appgallery'),
          children: createElement('span', { className: 'ql-pill ql-pill-idle' }, t(`status.${meta.status}` as any)),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          typeof counts.high === 'number' && counts.high > 0 ? createElement(Chip, null, `${t('appgallery.high')} ${counts.high}`) : null,
          typeof counts.manual === 'number' && counts.manual > 0 ? createElement(Chip, null, `${t('appgallery.manual')} ${counts.manual}`) : null,
          typeof counts.missing === 'number' && counts.missing > 0 ? createElement(Chip, null, `${t('appgallery.missing')} ${counts.missing}`) : null,
          typeof counts.triggeredRules === 'number' ? createElement(Chip, null, `${t('card.findings')} ${counts.triggeredRules}`) : null,
          typeof counts.compliant === 'number' ? createElement(Chip, null, `OK ${counts.compliant}`) : null),
        meta.artifacts?.length
          ? createElement(Block, { title: t('card.artifacts') },
            ...meta.artifacts.slice(0, 3).map(artifact =>
              createElement(PathLink, { key: artifact.path, path: artifact.path, mono: true, onOpen: api.openPath })))
          : null)
      : createElement(Empty, { text: t('appgallery.empty') }),

    createElement(Card, null,
      createElement(CardHead, { title: t('appgallery.recheck') }),
      createElement(Field, {
        label: `${t('appgallery.metadata')} · ${t('common.optional')}`, value: form.metadata,
        onChange: value => { patch({ metadata: value }); }, placeholder: 'AppScope/app.json5',
      }),
      createElement(Field, {
        label: `${t('appgallery.privacyPolicy')} · ${t('common.optional')}`, value: form.privacyPolicy,
        onChange: value => { patch({ privacyPolicy: value }); },
      }),
      createElement(Field, {
        label: `${t('appgallery.screenshots')} · ${t('common.optional')}`, value: form.screenshots, multiline: true,
        onChange: value => { patch({ screenshots: value }); },
      }),
      createElement(Field, {
        label: `${t('appgallery.artifact')} · ${t('common.optional')}`, value: form.artifact,
        onChange: value => { patch({ artifact: value }); },
        placeholder: 'entry/build/default/outputs/default/entry-default-signed.hap',
      }),
      createElement('div', { className: 'ql-form-grid' },
        createElement(Field, {
          label: t('appgallery.device'), value: form.device, onChange: value => { patch({ device: value }); },
          placeholder: t('assets.devicePlaceholder'),
        }),
        createElement(Field, {
          label: t('appgallery.labels'), value: form.labels, onChange: value => { patch({ labels: value }); },
          placeholder: t('assets.labelsPlaceholder'),
        })),
      createElement('div', { className: 'ql-field' },
        createElement('span', { className: 'ql-field-label' }, t('assets.captureOptions')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          createElement(ToggleChip, {
            label: t('assets.launch'), on: form.launch, onClick: () => { patch({ launch: !form.launch }); },
          }),
          createElement(ToggleChip, {
            label: t('assets.reinstall'), on: form.reinstall, onClick: () => { patch({ reinstall: !form.reinstall }); },
          }))),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
        createElement(Button, {
          label: t('appgallery.captureGenerate'), primary: true,
          onClick: async () => {
            const existing = form.screenshots.trim();
            const text = existing ? appGalleryPrompt(api.lang, form) : appGalleryCapturePrompt(api.lang, form);
            api.note(await api.send(text));
          },
        }),
        createElement(Button, {
          label: t('appgallery.rules'),
          onClick: async () => { api.note(await api.send(appGalleryRulesPrompt(api.lang))); },
        })),
      createElement(Note, null, t('appgallery.captureHint'))),

    createElement(Note, null, t('appgallery.boundary')),
  );
}
