/**
 * Overview: the one place that answers "is this product healthy, and what do I
 * run next?" without opening the transcript.
 *
 * Every number here comes from a tool result the model already produced; the
 * section never derives a health claim of its own beyond ranking the recorded
 * counts, and the suggested next step names the reason it was chosen.
 */
import { createElement, type ReactNode } from 'react';
import { actionPrompt, fixApplyPrompt, fixPreviewPrompt } from '../dispatch.js';
import { diffCards } from '../diff.js';
import { Block, Button, Card, CardHead, Chip, Dot, Empty, KV, Line, Note, PathLink, StatusPill } from '../ui.js';
import type { PanelApi } from './context.js';
import type { CardMeta } from '../store.js';

/** Operations that describe the whole product and therefore feed the health line. */
const HEALTH_OPS = ['diagnose', 'scan', 'status', 'check'] as const;

function healthSource(cards: PanelApi['cards']): CardMeta | undefined {
  for (const op of HEALTH_OPS) {
    const meta = cards.byOp.get(op);
    if (meta) return meta;
  }
  return undefined;
}

const coverageTone = (status: string): 'ok' | 'warn' | 'idle' =>
  status === 'checked' ? 'ok' : status === 'partial' ? 'warn' : 'idle';

/** Suggested next step, chosen from the recorded facts and labelled with its reason. */
function suggestion(meta: CardMeta | undefined, api: PanelApi): { text: string; action: 'scan' | 'diagnose' } {
  if (!meta) return { text: api.t('overview.suggestScan'), action: 'scan' };
  const counts = meta.counts ?? {};
  if ((counts.gaps ?? 0) > 0 || (meta.gaps ?? []).length > 0) return { text: api.t('overview.suggestGaps'), action: 'diagnose' };
  if (meta.findings?.some(finding => finding.fixCapability === 'safe-local')) {
    return { text: api.t('overview.suggestFix'), action: 'diagnose' };
  }
  return { text: api.t('overview.suggestClean'), action: 'diagnose' };
}

/** A signed delta, so a zero still reads as "unchanged" rather than "missing". */
const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

/** The overview tab. */
export function OverviewSection({ api }: { api: PanelApi }): ReactNode {
  const { cards, t } = api;
  const meta = healthSource(cards);
  const counts = meta?.counts ?? {};
  const diff = meta ? diffCards(cards.previous.get(meta.op), meta) : undefined;
  // Official checks report one total and carry a capped sample; say both.
  const total = typeof counts.total === 'number' ? counts.total : undefined;
  const returned = typeof counts.findings === 'number' ? counts.findings : undefined;
  const truncated = total !== undefined && returned !== undefined && total > returned;
  // The card carries at most five findings; the count is the real size.
  const fixable = Math.max(counts.findings ?? 0, (meta?.findings ?? []).length);
  // Bars are scaled to the largest count in the window; the current result is
  // the leftmost bar, so the row reads newest-to-oldest like the rest of the panel.
  const runs = meta ? [meta, ...(cards.history.get(meta.op) ?? [])].slice(0, 5) : [];
  const peak = Math.max(1, ...runs.map(run => run.counts?.findings ?? run.counts?.total ?? 0));
  const trend = runs.map(run => {
    const count = run.counts?.findings ?? run.counts?.total ?? 0;
    return { count, status: run.status, height: 6 + (count / peak) * 26 };
  });
  const safeLocal = (meta?.findings ?? []).filter(finding => finding.fixCapability === 'safe-local').length;
  const next = suggestion(meta, api);
  const artifacts: { path: string }[] = [];
  for (const op of cards.order) {
    for (const artifact of cards.byOp.get(op)?.artifacts ?? []) {
      if (!artifacts.some(row => row.path === artifact.path)) artifacts.push({ path: artifact.path });
      if (artifacts.length >= 6) break;
    }
    if (artifacts.length >= 6) break;
  }
  const send = (action: 'status' | 'scan' | 'diagnose' | 'check' | 'deep' | 'govern') => async () => {
    api.note(await api.send(actionPrompt(api.lang, action)));
  };
  // The empty state doubles as the capability list: one line, one button.
  const catalog: { key: string; detail: string; label: string; run: () => Promise<void> }[] = [
    { key: 'scan', detail: t('catalog.scan'), label: t('actions.scan'), run: send('scan') },
    { key: 'diagnose', detail: t('catalog.diagnose'), label: t('actions.diagnose'), run: send('diagnose') },
    { key: 'check', detail: t('catalog.check'), label: t('actions.check'), run: send('check') },
    { key: 'design', detail: t('catalog.design'), label: t('actions.diagnose'), run: send('diagnose') },
  ];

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
          typeof counts.high === 'number' && counts.high > 0
            ? createElement(Chip, { title: t('severity.high') }, `${t('severity.high')} ${counts.high}`) : null,
          typeof counts.medium === 'number' && counts.medium > 0
            ? createElement(Chip, { title: t('severity.medium') }, `${t('severity.medium')} ${counts.medium}`) : null,
          typeof counts.low === 'number' && counts.low > 0
            ? createElement(Chip, { title: t('severity.low') }, `${t('severity.low')} ${counts.low}`) : null,
          typeof counts.findings === 'number' && counts.findings > 0
            ? createElement(Chip, null, truncated
              ? `${t('card.findings')} ${counts.findings}/${total}`
              : `${t('card.findings')} ${counts.findings}`) : null),
        meta.project?.root ? createElement(KV, { label: t('overview.project'), value: meta.project.root }) : null)
      : createElement(Card, null,
        // No result yet: name what the plugin can do instead of an empty box.
        createElement(CardHead, { title: t('catalog.title') }),
        createElement('div', { className: 'ql-meta ql-wrap' },
          artifacts.length ? t('overview.noResultButArtifacts') : t('overview.noResult')),
        ...catalog.map(item => createElement('div', {
          key: item.key, style: { display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 },
        },
        createElement('span', { className: 'ql-meta ql-truncate', style: { flex: '1 1 auto' } }, item.detail),
        createElement(Button, { label: item.label, small: true, onClick: item.run })))),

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
          ...trend.map((row, index) => createElement('span', {
            key: `trend-${index}`, className: `ql-trend-bar${index === 0 ? ' ql-trend-now' : ''}`,
            title: `${row.count} · ${row.status}`,
            style: { height: `${Math.max(6, Math.round(row.height))}px` },
          }))),
        createElement('div', { className: 'ql-sub' },
          `${t('trend.latest')} ${trend[0].count} · ${t('trend.oldest')} ${trend[trend.length - 1].count}`))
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
          createElement(Chip, null, `${t('diff.added')} ${diff.added}`),
          createElement(Chip, null, `${t('diff.removed')} ${diff.removed}`),
          diff.statusChanged
            ? createElement(Chip, null, `${t('diff.status')} ${t(`status.${diff.statusChanged.from}` as any)} → ${t(`status.${diff.statusChanged.to}` as any)}`)
            : null),
        diff.findings === 0 && diff.added === 0 && diff.removed === 0
          ? createElement('div', { className: 'ql-sub' }, t('diff.same')) : null)
      : null,

    // The fix loop: preview the minimal diff, then apply and re-check. Both
    // steps only compose an instruction; the model's own approval gate writes.
    meta && fixable > 0
      ? createElement(Card, null,
        createElement(CardHead, { title: t('fix.title'), meta: safeLocal > 0 ? `${safeLocal}/${fixable}` : `${fixable}` }),
        createElement('div', { className: 'ql-meta ql-wrap' }, t('fix.body')),
        createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
          createElement(Button, {
            label: t('fix.preview'), primary: true,
            onClick: async () => { api.note(await api.send(fixPreviewPrompt(api.lang, Math.min(fixable, 10)))); },
          }),
          createElement(Button, {
            label: t('fix.apply'),
            onClick: async () => { api.note(await api.send(fixApplyPrompt(api.lang))); },
          })),
        createElement(Note, null, t('fix.boundary')))
      : null,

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
      createElement('div', { className: 'ql-meta ql-wrap' }, next.text),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 } },
        createElement(Button, { label: t('actions.scan'), primary: next.action === 'scan', onClick: send('scan') }),
        createElement(Button, { label: t('actions.diagnose'), onClick: send('diagnose') }),
        createElement(Button, { label: t('actions.check'), onClick: send('check') })),
      createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        createElement(Button, { label: t('actions.status'), small: true, ghost: true, onClick: send('status') }),
        createElement(Button, { label: t('actions.govern'), small: true, ghost: true, onClick: send('govern') }))),

    createElement(Card, null,
      createElement(CardHead, { title: t('overview.recent'), meta: artifacts.length || undefined }),
      artifacts.length
        ? createElement(Block, null, ...artifacts.map(row =>
          createElement(PathLink, { key: row.path, path: row.path, mono: true, onOpen: api.openPath })))
        : createElement('div', { className: 'ql-sub' }, t('common.empty'))),
  );
}
