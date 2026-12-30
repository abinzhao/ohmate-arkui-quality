import { createElement, type ReactNode } from 'react';
import { POSTER_CHECKS, posterValidation } from '../poster-validation.js';
import type { CardMeta } from './store.js';
import type { Translate } from './locale.js';
import { Block, KV } from './ui.js';

/** Same five checks in the sidebar, transcript, and restored legacy cards. */
export function PosterValidationView({ meta, t }: { meta: CardMeta; t: Translate }): ReactNode {
  const receipt = posterValidation(meta.assets?.validation, meta.status, meta.gaps);
  return createElement(Block, { title: t('assets.validation'), aside: t(`assets.state.${receipt.status}`) },
    ...POSTER_CHECKS.map(key => createElement(KV, { key, label: t(`assets.check.${key}`), value: t(`assets.state.${receipt.checks[key]}`) })),
    ...receipt.missing.slice(0, 5).map((gap, index) => createElement('div', { key: index, className: 'ql-meta ql-wrap' }, gap)));
}
