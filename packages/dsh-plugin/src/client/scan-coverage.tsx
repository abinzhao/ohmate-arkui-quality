import { createElement, Fragment, type ReactNode } from 'react';
import type { ReportFacts } from '../report-facts.js';
import type { Translate } from './locale.js';
import { KV } from './ui.js';

export function ScanCoverage({ facts, t }: { facts?: ReportFacts; t: Translate }): ReactNode {
  const notes = facts?.evidenceGaps;
  return createElement(Fragment, null,
    createElement(KV, { label: t('report.staticScope'), value: t(facts?.coverage === 'complete' ? 'report.scopeComplete' :
      facts?.coverage === 'partial' ? 'report.scopePartial' : 'common.unknown') }),
    notes?.length ? createElement('details', { className: 'ql-advanced' },
      createElement('summary', null, t('report.evidenceGaps')),
      ...notes.map((note, i) => createElement('div', { key: i, className: 'ql-meta ql-wrap' }, note))) : null);
}
