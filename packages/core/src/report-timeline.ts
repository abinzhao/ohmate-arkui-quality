import type { QualityRun, ReportTimeline, TimelineRef, TimelineStep } from '@quallens/contracts';

/**
 * Project one run into the reading path its hosts render: what was read, which
 * rules ran, what was found, which evidence backs it, and what stays open.
 *
 * The projection is deliberately small and localizable: steps carry a `kind`
 * and counts, never prose, so the DSH cards and the IDE panel can show the same
 * path in their own language. Evidence ids stay report-local so selecting a
 * badge is a lookup, not a guess.
 */
const MAX_REFS = 6;
const MAX_SOURCE = 120;

function sourceKind(source: string): TimelineRef['kind'] {
  if (source.startsWith('SDK/')) return 'sdk';
  if (source === 'external-input' || source.startsWith('user-')) return 'input';
  if (/\.(ets|ts|tsx|js|json5?|md|kt|java)$/.test(source)) return 'file';
  return 'other';
}

function label(source: string): string {
  const clean = source.replace(/\s+/g, ' ').trim();
  return clean.length <= MAX_SOURCE ? clean : `${clean.slice(0, MAX_SOURCE - 1)}…`;
}

interface VerificationLike { status?: unknown; disappeared?: unknown; appeared?: unknown }

function verificationStep(data: Record<string, unknown>): TimelineStep | undefined {
  const value = data.verification as VerificationLike | undefined;
  if (!value || typeof value !== 'object' || typeof value.status !== 'string') return undefined;
  const status = value.status === 'verified' ? 'done' : value.status === 'unverified' ? 'missing' : 'warn';
  const disappeared = Array.isArray(value.disappeared) ? value.disappeared.length : 0;
  return { id: 'verification', kind: 'verification', status, count: disappeared, refs: [] };
}

export function buildReportTimeline(run: QualityRun): ReportTimeline {
  const data = (run.data ?? {}) as Record<string, unknown>;
  const evidence = new Map<string, TimelineRef>();
  for (const item of run.evidence) {
    if (!item?.id || evidence.has(item.id)) continue;
    evidence.set(item.id, { id: item.id, source: label(String(item.source ?? '')), kind: sourceKind(String(item.source ?? '')) });
  }
  const refsOf = (ids: Iterable<string>): TimelineRef[] => {
    const refs: TimelineRef[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const ref = evidence.get(id);
      if (!ref) continue;
      seen.add(id);
      refs.push(ref);
      if (refs.length >= MAX_REFS) break;
    }
    return refs;
  };

  const steps: TimelineStep[] = [];
  steps.push({ id: 'scope', kind: 'scope', status: 'done', count: new Set(run.scope).size, refs: [] });

  const dimensions = Array.isArray(data.qualityDimensions)
    ? data.qualityDimensions as { status?: string }[] : [];
  if (dimensions.length) {
    const checked = dimensions.filter(item => item.status === 'checked' || item.status === 'risk').length;
    const status: TimelineStep['status'] = !checked ? 'missing' : checked < dimensions.length ? 'warn' : 'done';
    steps.push({ id: 'dimensions', kind: 'dimensions', status, count: checked, total: dimensions.length, refs: [] });
  }

  const findingRefs: string[] = [];
  for (const finding of run.findings) for (const id of finding.evidence ?? []) findingRefs.push(id);
  steps.push({ id: 'findings', kind: 'findings',
    status: run.findings.length ? 'warn' : 'done',
    count: run.findings.length, refs: refsOf(findingRefs) });

  // Prefer source/SDK references over caller text: they are the ones a reader
  // can open. Caller input stays visible in the evidence tab.
  const ordered = [...evidence.values()].sort((left, right) => {
    const rank = (ref: TimelineRef) => ref.kind === 'file' ? 0 : ref.kind === 'sdk' ? 1 : ref.kind === 'input' ? 3 : 2;
    return rank(left) - rank(right);
  });
  steps.push({ id: 'evidence', kind: 'evidence', status: evidence.size ? 'done' : 'missing',
    count: evidence.size, refs: ordered.slice(0, MAX_REFS) });

  const gaps = run.missing.length + run.errors.length;
  steps.push({ id: 'gaps', kind: 'gaps', status: gaps ? 'missing' : 'done', count: gaps, refs: [] });

  const verification = verificationStep(data);
  if (verification) steps.push(verification);
  return { schemaVersion: 'quallens.report-timeline/1', steps };
}
