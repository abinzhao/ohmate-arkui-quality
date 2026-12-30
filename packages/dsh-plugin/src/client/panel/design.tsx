/**
 * Design tab: what the H7 review found, plus the two actions that turn it into work.
 *
 * The colour swatches and page list come from the review's own evidence; the
 * brief button asks the model to write prose over that evidence rather than
 * inventing a design opinion in the panel.
 */
import { createElement, type ReactNode } from 'react';
import { designBriefPrompt, designReviewPrompt, reviewPages, validReviewPages, type ReviewForm } from '../dispatch.js';
import { Block, Button, Card, CardHead, Chip, Dot, Empty, Field, Line, Note, PathLink, Swatch, ToggleChip } from '../ui.js';
import type { PanelApi } from './context.js';

const DEVICES = ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] as const;

const severityTone = (severity: string): 'ok' | 'warn' | 'err' =>
  severity === 'high' ? 'err' : severity === 'medium' ? 'warn' : 'ok';

/** The design tab. */
export function DesignSection({ api, form, setForm }: {
  api: PanelApi; form: ReviewForm; setForm: (value: ReviewForm) => void;
}): ReactNode {
  const { cards, t } = api;
  const meta = cards.byOp.get('design_review');
  const design = meta?.design;
  const { pages, devices } = form;
  const list = reviewPages(pages);
  const valid = validReviewPages(pages);
  const toggle = (value: string): void => {
    setForm({ ...form, devices: devices.includes(value) ? devices.filter(item => item !== value) : [...devices, value] });
  };
  const report = meta?.artifacts?.find(artifact => artifact.role === 'report') ?? meta?.artifacts?.[0];
  const pageTotal = design?.pageCount ?? design?.pages.length ?? 0;
  const componentTotal = design?.componentCount ?? design?.components.length ?? 0;

  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta
      ? createElement(Card, null,
        createElement(CardHead, {
          title: t('op.design_review'),
          meta: meta.project?.product,
          children: createElement('span', { className: 'ql-pill ql-pill-idle' }, t(`status.${meta.status}` as any)),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        design?.unmatchedPages?.length ? createElement(Note, null,
          `${t('design.unmatched')}: ${design.unmatchedPages.join(', ')}`) : null,
        ...(meta.gaps ?? []).slice(0, 5).map((gap, index) => createElement(Note, { key: index }, gap)),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          pageTotal ? createElement(Chip, null, `${t('design.pages')} ${pageTotal}`) : null,
          componentTotal ? createElement(Chip, null, `${t('design.components')} ${componentTotal}`) : null,
          design?.rawFindingCount !== undefined ? createElement(Chip, null, `${t('report.rawFindings')} ${design.rawFindingCount}`) : null,
          design?.actionCount !== undefined ? createElement(Chip, null, `${t('report.actionCount')} ${design.actionCount}`) : null,
          typeof design?.hardcoded === 'number' && design.hardcoded > 0
            ? createElement(Chip, null, `${t('design.hardcoded')} ${design.hardcoded}`) : null,
          design?.missingDark.length
            ? createElement(Chip, null, `${t('design.missingDark')} ${design.missingDark.length}`) : null),
        report ? createElement(PathLink, { path: report.path, mono: true, onOpen: api.openPath }) : null)
      : createElement(Empty, { text: t('design.empty') }),

    design?.colors.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('design.colors'), meta: design.colors.length }),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...design.colors.slice(0, 12).map((color, index) => createElement(Swatch, {
            key: `color-${index}`, role: color.resourceName ? color.role + ' · ' + color.resourceName : color.role, value: color.value, dark: color.dark,
            missing: color.status === 'missing' || color.status === 'partial',
          }))))
      : null,

    design?.groups.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('design.groups'), meta: design.groups.length }),
        ...design.groups.slice(0, 8).map(group => createElement(Line, {
          key: group.id, mark: createElement(Dot, { tone: severityTone(group.severity) }),
        },
        createElement('div', { className: 'ql-meta ql-wrap' }, group.title),
        createElement('div', { className: 'ql-sub' },
          `${group.severity} · ${t('report.rawFindings')} ${group.count}${group.actionCount === undefined ? '' : ' · ' + t('report.actionCount') + ' ' + group.actionCount}`),
        group.basisText ? createElement('div', { className: 'ql-sub ql-wrap' }, group.basisText) : null)))
      : null,

    design?.dimensions.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('design.dimensions'), meta: design.dimensions.length }),
        ...design.dimensions.map(item => createElement(Line, {
          key: item.id, mark: createElement(Dot, { tone: item.status === 'checked' ? 'ok' : item.status === 'partial' ? 'warn' : 'idle' }),
        },
        createElement('div', { className: 'ql-meta ql-truncate' }, item.label),
        createElement('div', { className: 'ql-sub' }, item.status))))
      : null,

    design?.pages.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('design.pages'), meta: design.pages.length }),
        createElement(Block, null, ...design.pages.slice(0, 8).map((page, index) =>
          createElement('div', { key: `page-${index}`, style: { display: 'flex', gap: 6, alignItems: 'baseline', minWidth: 0 } },
            createElement('span', { className: 'ql-meta ql-truncate' }, page.title),
            page.route ? createElement('span', { className: 'ql-sub ql-mono ql-truncate' }, page.route) : null))))
      : null,

    design?.components.length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('design.components'), meta: design.components.length }),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...design.components.slice(0, 12).map((name, index) => createElement(Chip, { key: `c-${index}`, title: name }, name))))
      : null,

    createElement(Card, null,
      createElement(CardHead, { title: t('design.rerun') }),
      createElement(Field, {
        label: t('design.pagesFilter'), value: pages, onChange: value => setForm({ ...form, pages: value }),
        placeholder: 'pages/Index, pages/Detail', multiline: true,
      }),
      createElement('div', { className: 'ql-sub', role: 'status' }, !valid ? t('design.invalidPages') :
        list.length ? `${t('design.parsedPages')}: ${list.length}` : t('design.allPages')),
      createElement('div', { className: 'ql-field' },
        createElement('span', { className: 'ql-field-label' }, t('design.devices')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...DEVICES.map(value => createElement(ToggleChip, {
            key: value, label: value, on: devices.includes(value), onClick: () => { toggle(value); },
          })))),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
        createElement(Button, {
          label: t('design.rerun'), primary: true, disabled: !valid,
          onClick: async () => {
            api.note(await api.send(designReviewPrompt(api.lang, list, devices)));
          },
        }),
        createElement(Button, {
          label: t('design.brief'), disabled: !valid,
          onClick: async () => { api.note(await api.send(designBriefPrompt(api.lang, list, devices))); },
        }),
        report ? createElement(Button, { label: t('design.report'), ghost: true, onClick: () => { api.openReport(report.path); } }) : null)),

    createElement(Note, null, t('design.boundary')),
  );
}
