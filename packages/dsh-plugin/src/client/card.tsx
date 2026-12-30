/**
 * One compact card per QualLens tool call, drawn in DSH's own card language.
 *
 * The card reads the bounded `presentationMeta` payload persisted with the tool
 * result and records it in the session store so the right-sidebar panel can show
 * the same facts. When a deployment has no payload it falls back to the rendered
 * text, so a row never renders empty.
 */
import { createElement, useEffect, useMemo, useState, type ReactNode } from 'react';
import { recordResult, type CardMeta, type TimelineStepView } from './store.js';
import { ensureStyles } from './styles.js';
import { getPluginContext, resolveSessionId, useTranslate } from './runtime.js';
import { Block, Card, CardHead, Chip, Dot, Line, Note, PathLink, ROOT, StatusPill } from './ui.js';
import type { LocaleKey } from './locale.js';
import { CodeBlock, CopyButton, MarkdownReading } from './reading.js';
import { copyText } from './receipt.js';
import { isRiskReport, nextStepKey } from './diff.js';
import { PosterValidationView } from './poster-receipt.js';
import { ScanCoverage } from './scan-coverage.js';
import { posterValidation } from '../poster-validation.js';
import { readReportFacts } from '../report-facts.js';

type CardIntent = NonNullable<CardMeta['intent']>;

function isCard(value: unknown): value is CardMeta {
  const card = value as CardMeta | undefined;
  return typeof card === 'object' && card !== null && (card.v === 1 || card.v === 2) && typeof card.op === 'string';
}

function textOf(block: any): string {
  const content = Array.isArray(block?.content) ? block.content : [];
  return content.filter((item: any) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item: any) => item.text).join('\n').trim();
}

const severityTone = (severity: string): 'ok' | 'warn' | 'err' =>
  severity === 'high' ? 'err' : severity === 'medium' ? 'warn' : 'ok';

function countChips(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const counts = meta.counts ?? {};
  const rows: ReactNode[] = [];
  const add = (key: string, label: string) => {
    const value = counts[key];
    if (typeof value === 'number' && value > 0) rows.push(createElement(Chip, { key }, `${label} ${value}`));
  };
  if (isRiskReport(meta)) {
    for (const level of ['high', 'medium', 'low'] as const) {
      if (meta.facts?.[level] !== undefined) rows.push(createElement(Chip, { key: level }, `${t(`severity.${level}`)} ${meta.facts[level]}`));
    }
  } else {
    add('findings', t('card.findings'));
    add('high', t('severity.high'));
    add('medium', t('severity.medium'));
    add('low', t('severity.low'));
  }
  add('gaps', t('card.gaps'));
  add('excludedTest', t('card.excludedTest'));
  add('excludedConfigured', t('card.excludedConfigured'));
  add('missing', t('assets.missing'));
  add('threads', t('device.threads'));
  add('variants', t('assets.variants'));
  add('outputs', t('assets.exported'));
  if (!rows.length) return null;
  return createElement('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, ...rows);
}

function findings(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const rows = meta.findings ?? [];
  if (!rows.length) return null;
  return createElement(Block, { title: t('card.findings'), aside: rows.length },
    ...rows.map((finding, index) => {
      const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
      return createElement(Line, { key: `${finding.ruleId}-${index}`, mark: createElement(Dot, { tone: severityTone(finding.severity) }) },
        createElement('div', { style: { display: 'flex', gap: 6, alignItems: 'baseline', minWidth: 0 } },
          createElement('span', { className: 'ql-mono ql-truncate', title: location }, location),
          createElement('span', { className: 'ql-sub ql-mono ql-truncate' }, finding.ruleId),
          finding.fixCapability === 'safe-local'
            ? createElement('span', { className: 'ql-chip ql-chip-on' }, t('card.safeLocal')) : null),
        createElement('div', { className: 'ql-meta ql-wrap' }, finding.message),
        finding.diffFragment ? createElement('details', { className: 'ql-advanced' },
          createElement('summary', null, t('reading.diffFragment')),
          createElement(CodeBlock, { source: finding.diffFragment, language: 'diff', closed: true, t })) : null);
    }));
}

function designExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const design = meta.design;
  if (!design) return null;
  const rows: ReactNode[] = [];
  if (design.rawFindingCount !== undefined && design.actionCount !== undefined)
    rows.push(createElement('div', { key: 'totals', className: 'ql-sub' },
      `${t('report.rawFindings')} ${design.rawFindingCount} · ${t('report.actionCount')} ${design.actionCount}`));
  if (design.colors.length) {
    rows.push(createElement('div', { key: 'colors', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      ...design.colors.slice(0, 8).map((color, index) => createElement('span', {
        key: index, className: 'ql-swatch', title: color.value ?? color.role,
      },
      createElement('span', {
        className: 'ql-swatch-dot',
        style: color.value ? { background: color.value } : { background: 'transparent', opacity: 0.4 },
      }),
      color.role))));
  }
  if (design.groups.length) {
    rows.push(createElement(Block, { key: 'groups', title: t('design.groups'), aside: design.groups.length },
      ...design.groups.slice(0, 5).map(group => createElement(Line, {
        key: group.id, mark: createElement(Dot, { tone: severityTone(group.severity) }),
      },
      createElement('div', { className: 'ql-meta ql-truncate' }, group.title),
      createElement('div', { className: 'ql-sub' }, `${group.severity} · ${t('report.rawFindings')} ${group.count}` +
        (group.actionCount === undefined ? '' : ` · ${t('report.actionCount')} ${group.actionCount}`)),
      group.basisText ? createElement('div', { className: 'ql-sub ql-wrap' }, group.basisText) : null))));
  }
  return rows.length ? createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, ...rows) : null;
}

function assetExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const block = meta.assets;
  if (meta.op !== 'assets') return null;
  const rows: ReactNode[] = [createElement(PosterValidationView, { key: 'checks', meta, t })];
  if (block?.variants.length) {
    rows.push(createElement('div', { key: 'v', style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
      ...block.variants.slice(0, 8).map((variant, index) =>
        createElement(Chip, { key: index, title: variant.path ?? '' }, `${variant.device ?? '?'} · ${variant.theme ?? '?'}`))));
  }
  return rows.length ? createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, ...rows) : null;
}

function deviceExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const block = meta.device;
  if (!block) return null;
  const facts: string[] = [];
  if (block.action) facts.push(`${t('op.device')} ${block.action}`);
  if (block.name) facts.push(block.name);
  if (block.statusAfter) facts.push(`${t('device.statusAfter')} ${block.statusAfter}`);
  if (typeof block.lines === 'number' && block.lines > 0) facts.push(`${t('device.logLines')} ${block.lines}`);
  if (typeof block.threads === 'number' && block.threads > 0) facts.push(`${t('device.threads')} ${block.threads}`);
  if (typeof block.hilogLines === 'number') facts.push(`${t('device.hilogLines')} ${block.hilogLines}`);
  if (typeof block.hilogBundleLines === 'number') facts.push(`${t('device.hilogBundleLines')} ${block.hilogBundleLines}`);
  if (typeof block.hilogWindowSeconds === 'number') facts.push(`${t('device.hilogWindow')} ${block.hilogWindowSeconds}s`);
  if (block.hilogTruncated) facts.push(t('device.hilogTruncated'));
  if (typeof block.hilogLines === 'number' && block.hilogLines > 0 && typeof block.hilogBundleLines === 'number') {
    facts.push(block.hilogLines === block.hilogBundleLines ? t('device.hilogOnlyApp') : t('device.hilogMixed'));
  }
  if (!facts.length && !block.items.length && !block.faultlog) return null;
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    facts.length ? createElement('div', { className: 'ql-sub' }, facts.join(' · ')) : null,
    block.faultlog ? createElement('span', { className: 'ql-mono ql-wrap' }, block.faultlog) : null,
    block.items.length
      ? createElement(Block, { title: block.action === 'capture' ? t('device.captures') : t('device.devices'), aside: block.items.length },
        ...block.items.slice(0, 6).map(item => createElement(Line, { key: item.id },
          createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 } },
            createElement('span', { className: 'ql-mono ql-truncate' }, item.id),
            createElement('span', { className: 'ql-meta ql-truncate' }, item.title)))))
      : null);
}

function uiExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const ui = meta.ui;
  if (!ui) return null;
  return createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    createElement('div', { className: 'ql-sub' },
      `${t('ui.version')} ${ui.version} · ${ui.devices.join('+') || 'phone'} · ${t('ui.pages')} ${ui.pageCount}`),
    ui.pages.length
      ? createElement(Block, { title: t('ui.pages'), aside: ui.pageCount },
        ...ui.pages.slice(0, 5).map(page => createElement(Line, { key: page.title },
          createElement('span', { className: 'ql-meta ql-truncate' }, page.title),
          createElement('span', { className: 'ql-sub ql-mono' }, page.pageType))))
      : null,
    ui.assumptions.length
      ? createElement(Block, { title: t('ui.assumptions') },
        ...ui.assumptions.slice(0, 3).map((item, index) =>
          createElement('div', { key: `assumption-${index}`, className: 'ql-meta ql-wrap' }, item)))
      : null);
}

function excludedLine(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const block = meta.excluded;
  if (!block || (!block.test && !block.configured)) return null;
  return createElement('div', { className: 'ql-sub ql-wrap' },
    fill(t('card.excludedSummary'), { n: block.test + block.configured, test: block.test, configured: block.configured }));
}

function excludedExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const block = meta.excluded;
  if (!block || (!block.test && !block.configured)) return null;
  return createElement(Block, { title: t('card.excluded'), aside: block.test + block.configured },
    createElement('div', { className: 'ql-meta ql-wrap' },
      `${t('card.excludedTest')} ${block.test} · ${t('card.excludedConfigured')} ${block.configured}`),
    ...block.reasons.slice(0, 6).map((item, index) => createElement('div', {
      key: `${item.pattern}-${index}`, className: 'ql-meta ql-wrap',
    }, `${item.reason} · ${item.pattern} · ${item.count}`)));
}

function extras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const details = meta.details ?? {};
  const parts: string[] = [];
  if (typeof details.limitation === 'string' && details.limitation.trim()) parts.push(details.limitation);
  if (typeof details.review === 'string' && details.review.trim()) parts.push(`${t('appgallery.review')} ${details.review}`);
  if (typeof details.logType === 'string' && details.logType.trim()) parts.push(`${t('device.faultlog')} ${details.logType}`);
  if (!parts.length) return null;
  return createElement(Note, null, parts.join(' · '));
}

/** Fill `{name}` placeholders in one localized line. */
function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}

/** `规则检查 8/12` — the count the step actually reports. */
function stepCount(step: TimelineStepView, t: (key: LocaleKey) => string): string {
  return step.total !== undefined ? fill(t('timeline.ofTotal'), { n: step.count, total: step.total })
    : fill(t('timeline.count'), { n: step.count });
}

/**
 * Intent renderers: a card declares what kind of result it is, instead of the
 * client inferring it from `op`. Unknown or missing intents fall back to the
 * legacy extra blocks, so an older payload still renders.
 */
const INTENT_RENDERERS: Record<CardIntent, (meta: CardMeta, t: (key: LocaleKey) => string) => ReactNode> = {
  findings: (meta, t) => createElement('div', { style: { display: 'contents' } }, findings(meta, t), designExtras(meta, t)),
  timeline: (meta, t) => timelineBlock(meta, t),
  diff: (meta, t) => findings(meta, t),
  tree: (meta, t) => createElement('div', { style: { display: 'contents' } }, deviceExtras(meta, t), uiExtras(meta, t)),
  preview: (meta, t) => createElement('div', { style: { display: 'contents' } }, assetExtras(meta, t), uiExtras(meta, t), deviceExtras(meta, t)),
  metrics: (meta, t) => countChips(meta, t),
  empty: () => null,
  text: () => null,
};

function intentExtras(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const intent = meta.intent;
  if (!intent) {
    return createElement('div', { style: { display: 'contents' } }, findings(meta, t), designExtras(meta, t),
      uiExtras(meta, t), assetExtras(meta, t), deviceExtras(meta, t));
  }
  if (intent === 'empty') return null;
  return INTENT_RENDERERS[intent]?.(meta, t) ?? null;
}

/**
 * The reading path in one line: scope → rules → findings → evidence → gaps.
 * It is the card's "how", kept outside the details toggle so a reader sees the
 * shape of the run before opening anything.
 */
function timelineSummary(meta: CardMeta, t: (key: LocaleKey) => string): string | null {
  const steps = meta.timeline ?? [];
  if (!steps.length) return null;
  return steps.map(step => `${t(`timeline.${step.kind}` as LocaleKey)} ${stepCount(step, t)}`).join(' → ');
}

/** The same path with evidence badges, shown when the card is expanded. */
function timelineBlock(meta: CardMeta, t: (key: LocaleKey) => string): ReactNode {
  const steps = meta.timeline ?? [];
  if (!steps.length) return null;
  return createElement(Block, { title: t('timeline.title'), aside: steps.length },
    ...steps.map(step => createElement(Line, {
      key: step.id,
      mark: createElement(Dot, { tone: step.status === 'done' ? 'ok' : step.status === 'warn' ? 'warn' : 'err' }),
    },
    createElement('div', { style: { display: 'flex', gap: 6, alignItems: 'baseline', minWidth: 0, flexWrap: 'wrap' } },
      createElement('span', { className: 'ql-meta' }, `${t(`timeline.${step.kind}` as LocaleKey)} · ${stepCount(step, t)}`),
      step.refs.length
        ? createElement(Chip, { title: step.refs.map(ref => `${ref.kind} · ${ref.source}`).join('\n') },
          fill(t('timeline.refs'), { n: step.refs.length }))
        : null))));
}

/**
 * The one sentence a reader needs: what happened, with the number that matters.
 * It is derived from the recorded facts, never from a claim of its own.
 */
function headline(meta: CardMeta, t: (key: LocaleKey) => string): string {
  const counts = meta.counts ?? {};
  const gaps = (meta.gaps ?? []).length;
  if (meta.status === 'requiresApproval') return t('card.headlinePending');
  if (meta.status === 'failed') return t('card.headlineFailed');
  if (meta.status === 'cancelled') return t('overview.suggestCancelled');
  if (isRiskReport(meta)) {
    const next = nextStepKey(meta);
    if (next === 'overview.suggestGaps' || next === 'overview.suggestUnknown') return t(next);
    if (meta.facts?.total && meta.facts.high !== undefined)
      return fill(t(meta.facts.high ? 'card.headlineFindings' : 'card.headlineFindingsHigh'),
        { n: meta.facts.total, high: meta.facts.high });
    return t(next);
  }
  // A capability that produces something says what it produced; only the
  // checking capabilities talk about problems.
  if (meta.ui) {
    return fill(t('card.headlineDesign'), { v: meta.ui.version, pages: meta.ui.pageCount, devices: meta.ui.devices.length });
  }
  if (meta.op === 'device' && meta.device?.action === 'capture')
    return fill(t('card.headlineCapture'), { n: counts.images ?? counts.total ?? 0 });
  if (meta.op === 'device' && (counts.total ?? 0) > 0) return fill(t('card.headlineDevices'), { n: counts.total ?? 0 });
  if (meta.op === 'assets') {
    const validation = posterValidation(meta.assets?.validation, meta.status, meta.gaps);
    const variants = meta.details?.action === 'poster' && (counts.variants ?? 0) > 0
      ? fill(t('card.headlineAssets'), { n: counts.variants }) + ' · ' : '';
    return `${variants}${t('assets.validation')}: ${t(`assets.state.${validation.status}`)}`;
  }
  if (meta.op === 'status') return t('card.headlineStatus');
  if (meta.op === 'query') return fill(t('card.headlineDocs'), { n: counts.total ?? counts.returned ?? 0 });
  const issues = counts.findings ?? counts.total ?? 0;
  if (issues > 0) {
    const high = counts.high ?? 0;
    return high > 0
      ? fill(t('card.headlineFindings'), { n: issues, high })
      : fill(t('card.headlineFindingsHigh'), { n: issues });
  }
  if (gaps > 0) return fill(t('card.headlineGaps'), { n: gaps });
  return meta.summary || t('card.noResult');
}

/** Two to three tiles: the numbers this capability is actually about. */
function metrics(meta: CardMeta, t: (key: LocaleKey) => string): { label: string; value: string }[] {
  const counts = meta.counts ?? {};
  const ui = meta.ui;
  if (ui) {
    return [
      { label: t('card.metricPages'), value: String(ui.pageCount) },
      { label: t('card.metricDevices'), value: String(ui.devices.length) },
      { label: t('card.metricGaps'), value: String(ui.gaps) },
    ];
  }
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, value: number | undefined): void => {
    if (typeof value === 'number' && value > 0) rows.push({ label, value: String(value) });
  };
  if (meta.op === 'scan') {
    rows.push({ label: t('report.rawFindings'), value: String(meta.facts?.total ?? t('common.unknown')) },
      { label: t('report.actionCount'), value: String(meta.facts?.actionCount ?? t('common.unknown')) });
  } else add(t('card.metricIssues'), isRiskReport(meta) ? meta.facts?.total : counts.findings);
  add(t('card.metricHigh'), isRiskReport(meta) ? meta.facts?.high : counts.high);
  add(t('card.metricGaps'), (meta.gaps ?? []).length);
  add(t('card.metricChecks'), counts.checks);
  add(t('card.metricLines'), counts.lines);
  add(t('card.metricScreenshots'), counts.images);
  add(t('card.metricVariants'), counts.variants);
  add(t('card.metricArtifacts'), (meta.artifacts ?? []).length);
  return rows.slice(0, 3);
}

/** Up to three short points: the findings or gaps a reader should see first. */
/** The tool-call card registered for every QualLens tool. */
export function QualLensCard(props: any): ReactNode {
  const t = useTranslate();
  const phase = props?.phase;
  const block = props?.block ?? {};
  const raw = block.meta;
  const meta = useMemo(() => isCard(raw) ? { ...raw, facts: readReportFacts(raw.facts) } : undefined, [raw]);
  const sessionId = resolveSessionId(props, getPluginContext());
  const [expanded, setExpanded] = useState(false);
  const [receipt, setReceipt] = useState('');

  useEffect(() => { ensureStyles(); }, []);
  useEffect(() => { if (meta) recordResult(sessionId, meta); }, [meta, sessionId]);

  if (phase === 'preparing' || phase === 'start') {
    const label = meta ? t(`op.${meta.op}` as LocaleKey) : 'QualLens';
    return createElement('div', { className: ROOT, style: { padding: '2px 0' } },
      createElement(Card, null,
        createElement(CardHead, {
          title: `QualLens · ${label}`,
          children: createElement('span', { className: 'ql-pill ql-pill-info' },
            phase === 'preparing' ? t('status.preparing') : t('status.running')),
        })));
  }
  if (!meta) {
    const text = textOf(block);
    return createElement('div', { className: ROOT, style: { padding: '2px 0' } },
      createElement(Card, null,
        createElement(CardHead, { title: 'QualLens' }),
        text ? createElement(MarkdownReading, { text, t }) : createElement('div', { className: 'ql-meta' }, t('card.noResult'))));
  }
  // v2: the conclusion and its numbers are always visible; the evidence stays
  // one click away, so five QualLens calls still read as five short rows.
  const tiles = metrics(meta, t);
  const firstArtifact = meta.artifacts?.[0];
  const artifact = (path: string): ReactNode => createElement('div', { key: path, className: 'ql-code-head ql-wrap' },
    createElement(PathLink, { path, mono: true, onOpen: async value => {
      try {
        if (typeof props?.openFile === 'function' && await props.openFile(value) !== false) {
          setReceipt(t('common.opened'));
          return;
        }
      } catch { /* follow with a clipboard receipt */ }
      setReceipt(t(await copyText(value)));
    } }),
    createElement(CopyButton, { text: path, t }));
  return createElement('div', { className: ROOT, style: { padding: '2px 0' } },
    createElement(Card, null,
      createElement('div', { className: 'ql-card-hd' },
        createElement('span', { className: 'ql-card-title' }, `QualLens · ${t(`op.${meta.op}` as LocaleKey)}`),
        createElement(StatusPill, { status: meta.status, label: t(`status.${meta.status}` as LocaleKey) }),
        createElement('span', { className: 'ql-card-meta ql-truncate' },
          [meta.project?.product, meta.truncated ? t('card.truncated') : undefined].filter(Boolean).join(' · '))),
      createElement('div', { className: 'ql-card-headline' }, headline(meta, t)),
      excludedLine(meta, t),
      (() => {
        const path = timelineSummary(meta, t);
        return path ? createElement('div', { className: 'ql-card-meta ql-truncate', title: path }, path) : null;
      })(),
      tiles.length
        ? createElement('div', { className: 'ql-metrics' },
          ...tiles.map(tile => createElement('div', { key: tile.label, className: 'ql-metric' },
            createElement('span', { className: 'ql-metric-value' }, tile.value),
            createElement('span', { className: 'ql-metric-label' }, tile.label))))
        : null,
      firstArtifact ? artifact(firstArtifact.path) : null,
      createElement('div', { className: 'ql-meta ql-wrap', role: 'status' }, receipt),
      createElement('button', {
        type: 'button', className: 'ql-card-toggle ql-details-toggle',
        'aria-expanded': expanded,
        title: expanded ? t('card.collapse') : t('card.details'),
        onClick: () => { setExpanded(value => !value); },
      },
      createElement('span', { className: `ql-chevron${expanded ? ' ql-chevron-open' : ''}` }, '›'),
      createElement('span', null, expanded ? t('card.collapse') : t('card.details'))),
      expanded ? createElement('div', { style: { display: 'contents' } },
      meta.op === 'scan' ? createElement(ScanCoverage, { facts: meta.facts, t }) : null,
      countChips(meta, t),
      timelineBlock(meta, t),
      excludedExtras(meta, t),
      intentExtras(meta, t),
      (meta.gaps ?? []).length
        ? createElement(Block, { title: t('card.gaps'), aside: (meta.gaps ?? []).length },
          ...(meta.gaps ?? []).slice(0, 4).map((gap, index) => createElement('div', { key: index, className: 'ql-meta ql-wrap' }, gap)))
        : null,
      extras(meta, t),
      (meta.artifacts ?? []).length > 1
        ? createElement(Block, { title: t('card.artifacts') },
          ...(meta.artifacts ?? []).slice(1).map(item => artifact(item.path)))
        : null) : null));
}
