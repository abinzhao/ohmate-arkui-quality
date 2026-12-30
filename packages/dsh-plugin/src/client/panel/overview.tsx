/**
 * Overview: the one place that answers "is this product healthy, and what do I
 * run next?" without opening the transcript.
 *
 * Every number here comes from a tool result the model already produced; the
 * section never derives a health claim of its own beyond ranking the recorded
 * counts, and the suggested next step names the reason it was chosen.
 */
import { createElement, useState, type ReactNode } from 'react';
import { actionPrompt, fixPreviewPrompt, governPrompt } from '../dispatch.js';
import { GOVERN_OPERATIONS, isGovernOperation, type GovernOperation } from '../../operations.js';
import { comparableTrend, diffCards, isRiskReport, nextStepKey, previewCount } from '../diff.js';
import { Block, Button, Card, CardHead, Chip, Dot, Empty, KV, Line, PathLink, Select, StatusPill } from '../ui.js';
import type { PanelApi } from './context.js';
import type { CardMeta } from '../store.js';
import { ScanCoverage } from '../scan-coverage.js';

/** Operations that describe the whole product and therefore feed the health line. */
const HEALTH_OPS = ['diagnose', 'scan', 'status', 'check'] as const;

function healthSource(cards: PanelApi['cards']): CardMeta | undefined {
  for (const op of cards.order) {
    if (!(HEALTH_OPS as readonly string[]).includes(op)) continue;
    const meta = cards.byOp.get(op);
    if (meta) return meta;
  }
  return undefined;
}

const coverageTone = (status: string): 'ok' | 'warn' | 'idle' =>
  status === 'checked' ? 'ok' : status === 'partial' ? 'warn' : 'idle';

/** A signed delta, so a zero still reads as "unchanged" rather than "missing". */
const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

/** The overview tab. */
export function OverviewSection({ api }: { api: PanelApi }): ReactNode {
  const { cards, t } = api;
  const [domain, setDomain] = useState<GovernOperation | ''>('');
  const meta = healthSource(cards);
  const facts = meta?.facts;
  const previous = meta && cards.previous.get(meta.op);
  const diff = meta && diffCards(previous, meta);
  const trend = meta ? comparableTrend(meta, cards.history.get(meta.op) ?? []) : [];
  const peak = Math.max(1, ...trend);
  const safeLocal = previewCount(meta);
  const support = cards.byOp.get('status')?.details?.debugKitSupport;
  const next = nextStepKey(meta);
  const artifacts: { path: string }[] = [];
  for (const op of cards.order) {
    for (const artifact of cards.byOp.get(op)?.artifacts ?? []) {
      if (!artifacts.some(row => row.path === artifact.path)) artifacts.push({ path: artifact.path });
      if (artifacts.length >= 6) break;
    }
    if (artifacts.length >= 6) break;
  }
  const send = (action: 'status' | 'scan' | 'diagnose' | 'check') => async () => {
    api.note(await api.send(actionPrompt(api.lang, action), action === 'scan' || action === 'status' ? action : undefined));
  };
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    meta
      ? createElement(Card, null,
        createElement(CardHead, {
          title: t(`op.${meta.op}` as any),
          meta: meta.project?.product,
          children: createElement(StatusPill, { status: meta.status, label: t(`status.${meta.status}` as any) }),
        }),
        createElement('div', { className: 'ql-meta ql-wrap' }, meta.summary),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          ...(['high', 'medium', 'low'] as const).map(level => facts?.[level] !== undefined
            ? createElement(Chip, { key: level }, `${t(`severity.${level}`)} ${facts[level]}`) : null),
          isRiskReport(meta) ? createElement(Chip, null, `${t(meta.op === 'scan' ? 'report.rawFindings' : 'card.findings')} ${facts?.total ?? t('common.unknown')}`) : null,
          meta.op === 'scan' ? createElement(Chip, null, `${t('report.actionCount')} ${facts?.actionCount ?? t('common.unknown')}`) : null,
          isRiskReport(meta) ? createElement(Chip, null, `${t('report.sample')} ${meta.findings?.length ?? 0}`) : null),
        meta.op === 'scan' ? createElement(ScanCoverage, { facts, t }) : null,
        isRiskReport(meta) ? createElement(KV, { label: t('report.verification'),
          value: facts?.verification ? t(`verify.${facts.verification}`) : t('common.unknown') }) : null,
        meta.project?.root ? createElement(KV, { label: t('overview.project'), value: meta.project.root }) : null)
      : createElement(Empty, { text: artifacts.length ? t('overview.noResultButArtifacts') : t('overview.noResult') }),

    Array.isArray(support) && support.length ? createElement('details', null,
      createElement('summary', null, t('overview.support')), ...support.flatMap(row =>
        typeof row?.range === 'string' && typeof row[api.lang] === 'string'
          ? [createElement(KV, { key: row.range, label: row.range, value: row[api.lang] })] : [])) : null,

    // The reading path: how this result was reached, with the evidence badges a
    // reader can inspect in the transcript card.
    (meta?.timeline ?? []).length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('timeline.title'), meta: (meta?.timeline ?? []).length }),
        ...(meta?.timeline ?? []).slice(0, 6).map(step => createElement(Line, {
          key: step.id,
          mark: createElement(Dot, { tone: step.status === 'done' ? 'ok' : step.status === 'warn' ? 'warn' : 'err' }),
        },
        createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' } },
          createElement('span', { className: 'ql-meta' },
            `${t(`timeline.${step.kind}` as any)} · ${step.total !== undefined ? `${step.count}/${step.total}` : step.count}`),
          step.refs.length
            ? createElement(Chip, { title: step.refs.map(ref => `${ref.kind} · ${ref.source}`).join('\n') },
              `${t('timeline.evidence')} ${step.refs.length}`)
            : null))))
      : null,

    // E6: the last five runs of the same tool as a tiny bar row; the newest bar
    // is the current result, so a rising run of problems is visible at a glance.
    trend.length > 1
      ? createElement(Card, null,
        createElement(CardHead, { title: t('trend.title'), meta: t('trend.runs') }),
        createElement('div', { className: 'ql-trend' },
          ...trend.map((count, index) => createElement('span', {
            key: `trend-${index}`, className: `ql-trend-bar${index === 0 ? ' ql-trend-now' : ''}`,
            title: String(count),
            style: { height: `${Math.round(6 + count / peak * 26)}px` },
          }))),
        createElement('div', { className: 'ql-sub' },
          `${t('trend.latest')} ${trend[0]} · ${t('trend.oldest')} ${trend[trend.length - 1]}`))
      : null,

    // What changed since the result this one replaced: the panel recorded the
    // previous card, so the delta is evidence rather than a guess.
    diff
      ? createElement(Card, null,
        createElement(CardHead, { title: t('diff.title'), meta: t('diff.since') }),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          createElement(Chip, null, `${t('diff.findings')} ${signed(diff.findings)}`),
          diff.high ? createElement(Chip, null, `${t('severity.high')} ${signed(diff.high)}`) : null,
          diff.medium ? createElement(Chip, null, `${t('severity.medium')} ${signed(diff.medium)}`) : null,
          diff.low ? createElement(Chip, null, `${t('severity.low')} ${signed(diff.low)}`) : null,
          diff.sample.moved ? createElement(Chip, null,
            `${t(diff.sample.locationOnly ? 'diff.locationOnly' : 'diff.moved')} ${diff.sample.moved}`) : null,
          createElement(Chip, null, `${t('diff.added')} ${diff.sample.added}`),
          createElement(Chip, null, `${t('diff.removed')} ${diff.sample.removed}`)),
        createElement('div', { className: 'ql-sub' },
          `${t('report.sample')} ${diff.sample.before} → ${diff.sample.after} · ${t('diff.sampleOnly')}`))
      : previous && meta && isRiskReport(meta) ? createElement('div', { className: 'ql-sub' }, t('diff.unavailable')) : null,

    // The sidebar can request a preview; it does not own an approved write.
    safeLocal !== undefined && safeLocal > 0
      ? createElement(Card, null,
        createElement(CardHead, { title: t('fix.title'), meta: safeLocal }),
        createElement('div', { className: 'ql-meta ql-wrap' }, t('fix.previewOnly')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
          createElement(Button, {
            label: t('fix.preview'), primary: true,
            onClick: async () => { api.note(await api.send(fixPreviewPrompt(api.lang, Math.min(safeLocal, 10)))); },
          })))
      : meta && isRiskReport(meta) && meta.status === 'completed' && facts?.safeLocal === undefined
        ? createElement('div', { className: 'ql-meta' }, t('fix.unknown'),
          meta.artifacts?.[0] ? createElement(PathLink, { path: meta.artifacts[0].path, onOpen: api.openPath }) : null) : null,

    (meta?.coverage ?? []).length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('overview.coverage') }),
        ...(meta?.coverage ?? []).slice(0, 8).map(item => createElement(Line, {
          key: item.id, mark: createElement(Dot, { tone: coverageTone(item.status) }),
        },
        createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline' } },
          createElement('span', { className: 'ql-meta ql-truncate', style: { flex: '1 1 auto' } }, item.label),
          typeof item.checked === 'number'
            ? createElement('span', { className: 'ql-sub ql-mono' }, `${item.checked}/${item.total ?? item.checked}`) : null,
          item.missing
            ? createElement('span', { className: 'ql-sub' }, `${t('assets.missing')} ${item.missing}`) : null))))
      : null,

    (meta?.gaps ?? []).length
      ? createElement(Card, null,
        createElement(CardHead, { title: t('overview.gaps'), meta: (meta?.gaps ?? []).length }),
        ...(meta?.gaps ?? []).slice(0, 5).map((gap, index) =>
          createElement('div', { key: `gap-${index}`, className: 'ql-meta ql-wrap' }, gap)))
      : null,

    createElement(Card, null,
      createElement(CardHead, { title: t('overview.next') }),
      createElement('div', { className: 'ql-meta ql-wrap' }, t(next)),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
        createElement(Button, { label: t('actions.scan'), primary: next === 'overview.suggestScan', onClick: send('scan') }),
        createElement(Button, { label: t('actions.diagnose'), onClick: send('diagnose') }),
        createElement(Button, { label: t('actions.check'), onClick: send('check') })),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        createElement(Button, { label: t('actions.status'), small: true, ghost: true, onClick: send('status') })),
      createElement('details', { className: 'ql-advanced' },
        createElement('summary', null, t('actions.govern')),
        createElement('p', { className: 'ql-meta ql-wrap' }, t('govern.scope')),
        createElement(Select, { label: t('govern.domain'), value: domain,
          options: [{ value: '', label: t('govern.choose') }, ...GOVERN_OPERATIONS.map(value => ({
            value, label: `${t(`govern.${value}`)} (${value})` }))],
          onChange: value => setDomain(isGovernOperation(value) ? value : '') }),
        createElement(Button, { label: t('govern.send'), disabled: !domain, onClick: async () => {
          if (domain) api.note(await api.send(governPrompt(api.lang, domain)));
        } }))),

    createElement(Card, null,
      createElement(CardHead, { title: t('overview.recent'), meta: artifacts.length || undefined }),
      artifacts.length
        ? createElement(Block, null, ...artifacts.map(row =>
          createElement(PathLink, { key: row.path, path: row.path, mono: true, onOpen: api.openPath })))
        : createElement('div', { className: 'ql-sub' }, t('common.empty'))),
  );
}
