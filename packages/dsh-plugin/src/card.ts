/**
 * Compact, persisted card payload for the DSH client tool views and panel.
 *
 * `presentationMeta` is stored on the durable `tool/result` event, so this
 * projection stays small: at most five findings, five gaps and three artifacts,
 * plus the few structured rows the right-sidebar panel draws. The full
 * normalized result remains in `.quallens/dsh/results/`.
 *
 * Everything here is derived from the normalized result, whose `details` are
 * already bounded JSON; the extractors below still re-check every field because
 * that JSON came from a CLI payload this plugin does not own.
 */
import type { DshResult } from './normalize.js';
import { posterValidation, type PosterReceipt } from './poster-validation.js';
import { readReportFacts } from './report-facts.js';

export interface DesignBlock {
  pages: { title: string; route?: string }[];
  components: string[];
  /** Totals the CLI reports even when it omits the lists themselves. */
  pageCount?: number;
  componentCount?: number;
  unmatchedPages?: string[];
  colors: { role: string; value?: string; dark?: string; status?: string }[];
  rawFindingCount?: number;
  actionCount?: number;
  groups: { id: string; title: string; severity: string; count: number; dimension?: string; actionCount?: number; basisText?: string }[];
  dimensions: { id: string; label: string; status: string }[];
  hardcoded?: number;
  missingDark: string[];
}

export interface AssetsBlock {
  variants: { device?: string; theme?: string; path?: string; html?: string }[];
  validation: PosterReceipt;
  root?: string;
  exported: number;
}

export interface ExcludedBlock {
  test: number;
  configured: number;
  reasons: { pattern: string; reason: string; count: number }[];
}

export interface UiBlock {
  designId: string;
  version: number;
  devices: string[];
  pageCount: number;
  pages: { title: string; pageType: string }[];
  assumptions: string[];
  /** Compliance items the design system flagged as gaps. */
  gaps: number;
  pendingDevice?: number;
  html?: string;
  doc?: string;
  markdown?: string;
}

export interface DeviceBlock {
  action: string;
  name?: string;
  statusAfter?: string;
  faultlog?: string;
  lines?: number;
  threads?: number;
  hilogLines?: number;
  hilogBundleLines?: number;
  hilogWindowSeconds?: number;
  hilogTruncated?: boolean;
  items: { id: string; title: string; source?: string }[];
}

/** One step of the reading path with its evidence badges. */
export interface TimelineRefView { id: string; source: string; kind: 'file' | 'sdk' | 'input' | 'other' }
export interface TimelineStepView {
  id: string;
  kind: string;
  status: 'done' | 'warn' | 'missing';
  count: number;
  total?: number;
  refs: TimelineRefView[];
}

export type CardIntent = 'findings' | 'timeline' | 'diff' | 'tree' | 'preview' | 'metrics' | 'empty' | 'text';

export interface CardRow { label: string; value?: string; status?: string }

export interface CardMeta {
  v: 2;
  resultId?: string;
  /** 呈现意图：客户端按 intent 注册渲染器，未知值回退 text。 */
  intent: CardIntent;
  title?: string;
  rows?: CardRow[];
  op: string;
  status: string;
  code: string;
  summary: string;
  project?: { root: string; product?: string };
  facts?: DshResult['facts'];
  counts: Record<string, number>;
  coverage: { id: string; label: string; status: string; checked?: number; total?: number; missing?: number }[];
  findings: {
    ruleId: string; severity: string; file: string; line?: number; semanticAnchor?: string;
    message: string; fixCapability?: string; diffFragment?: string;
  }[];
  gaps: string[];
  artifacts: { path: string; role: string }[];
  details: Record<string, unknown>;
  truncated: boolean;
  design?: DesignBlock;
  ui?: UiBlock;
  assets?: AssetsBlock;
  device?: DeviceBlock;
  excluded?: ExcludedBlock;
  timeline?: TimelineStepView[];
}

const text = (value: string, max: number): string => value.length <= max ? value : `${value.slice(0, max - 1)}…`;
const str = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;
const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const rec = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const arr = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** Read one nested record without trusting the shape. */
function at(root: unknown, ...path: string[]): Record<string, unknown> | undefined {
  let cursor: unknown = root;
  for (const key of path) {
    cursor = rec(cursor)?.[key];
  }
  return rec(cursor);
}

/** The design review's pages, components, colours and issue groups. */
function designBlock(details: Record<string, unknown>): DesignBlock | undefined {
  const profile = at(details, 'profile');
  const theme = at(details, 'theme');
  const audit = at(details, 'audit');
  const summary = rec(audit?.summary);
  if (!profile && !theme && !audit) return undefined;
  const pages = arr(profile?.pages).flatMap(value => {
    const item = rec(value);
    const title = str(item?.title) ?? str(item?.route) ?? str(item?.id);
    if (!title) return [];
    const route = str(item?.route);
    return [{ title: text(title, 80), ...(route ? { route: text(route, 80) } : {}) }];
  }).slice(0, 6);
  const components = arr(profile?.components).flatMap(value => {
    const name = str(value) ?? str(rec(value)?.name);
    return name ? [text(name, 60)] : [];
  }).slice(0, 10);
  // The CLI's profile is a summary: `pages` and `components` may be counts
  // rather than lists, so both shapes are read.
  const pageCount = Array.isArray(profile?.pages) ? pages.length : num(profile?.pages);
  const componentCount = Array.isArray(profile?.components) ? components.length : num(profile?.components);
  const unmatchedPages = arr(rec(profile?.pageSelection)?.unmatched).flatMap(value =>
    typeof value === 'string' ? [text(value, 200)] : []).slice(0, 6);
  const colors = arr(theme?.semanticRoles).flatMap(value => {
    const item = rec(value);
    const role = str(item?.role);
    if (!role) return [];
    const color = str(item?.value);
    const dark = str(item?.dark);
    const status = str(item?.status);
    return [{
      role: text(role, 40), ...(typeof item?.resourceName === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,127}$/.test(item.resourceName) ? { resourceName: item.resourceName } : {}),
      ...(color ? { value: text(color, 40) } : {}),
      ...(dark ? { dark: text(dark, 40) } : {}),
      ...(status ? { status } : {}),
    }];
  }).slice(0, 10);
  const groups = arr(audit?.groups).flatMap(value => {
    const item = rec(value);
    const id = str(item?.id) ?? str(item?.ruleId);
    const title = str(item?.title) ?? str(item?.ruleId);
    if (!id || !title) return [];
    const dimension = str(item?.dimension);
    return [{
      id: text(id, 60), title: text(title, 120),
      severity: str(item?.severity) ?? 'medium',
      count: num(item?.count) ?? 1,
      ...(typeof item?.actionCount === 'number' ? { actionCount: item.actionCount } : {}),
      ...(typeof item?.basisText === 'string' ? { basisText: text(item.basisText, 480) } : {}),
      ...(dimension ? { dimension: text(dimension, 40) } : {}),
    }];
  }).slice(0, 6);
  const dimensions = arr(audit?.dimensions).flatMap(value => {
    const item = rec(value);
    const id = str(item?.id);
    if (!id) return [];
    return [{ id: text(id, 40), label: text(str(item?.label) ?? str(item?.title) ?? id, 60), status: str(item?.status) ?? 'unknown' }];
  }).slice(0, 6);
  const missingDark = arr(theme?.missingDark).flatMap(value => str(value) ? [text(str(value) as string, 60)] : []).slice(0, 6);
  const hardcoded = num(theme?.hardcodedColorCount);
  if (pageCount === undefined && componentCount === undefined && !unmatchedPages.length &&
    !colors.length && !groups.length && !dimensions.length && !missingDark.length) {
    return undefined;
  }
  return {
    pages, components, colors, groups, dimensions, missingDark,
    ...(typeof summary?.rawFindingCount === 'number' ? { rawFindingCount: summary.rawFindingCount } : {}),
    ...(typeof summary?.actionCount === 'number' ? { actionCount: summary.actionCount } : {}),
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(componentCount !== undefined ? { componentCount } : {}),
    ...(unmatchedPages.length ? { unmatchedPages } : {}),
    ...(hardcoded !== undefined ? { hardcoded } : {}),
  };
}

/** The poster run's variants, validation and output root. */
function assetsBlock(result: DshResult): AssetsBlock {
  const details = result.details ?? {};
  const variants = arr(details.variants).flatMap(value => {
    const item = rec(value);
    if (!item) return [];
    const device = str(item.device);
    const theme = str(item.theme);
    // The poster writes `artifact`/`htmlArtifact` records; older payloads carry
    // a bare `path`/`file`. The panel needs the render itself, not the id.
    const artifact = rec(item.artifact);
    const html = rec(item.htmlArtifact);
    const path = str(item.path) ?? str(item.file) ?? str(artifact?.path) ?? str(item.fileName);
    const htmlPath = str(html?.path);
    if (!device && !theme && !path) return [];
    return [{
      ...(device ? { device: text(device, 24) } : {}),
      ...(theme ? { theme: text(theme, 24) } : {}),
      ...(path ? { path: text(path, 160) } : {}),
      ...(htmlPath ? { html: text(htmlPath, 160) } : {}),
    }];
  }).slice(0, 8);
  const validation = posterValidation(details.validation, result.status, result.gaps);
  const root = str(details.artifactsRoot);
  return {
    variants,
    validation: { ...validation, missing: validation.missing.slice(0, 5).map(gap => text(gap, 200)) },
    ...(root ? { root: text(root, 200) } : {}),
    exported: result.counts.exported ?? 0,
  };
}

/** The device result's action, terminal status and inventory rows. */
function uiBlock(details: Record<string, unknown>): UiBlock | undefined {
  const designId = str(details.designId);
  if (!designId) return undefined;
  const pages = arr(details.pages).flatMap(value => {
    const page = rec(value);
    const title = page ? str(page.title) : undefined;
    if (!title) return [];
    return [{ title: text(title, 60), pageType: str(page?.pageType) ?? 'home' }];
  }).slice(0, 8);
  const compliance = rec(details.compliance) ?? {};
  return {
    designId: text(designId, 64),
    version: typeof details.version === 'number' ? details.version : 1,
    devices: arr(details.devices).flatMap(value => typeof value === 'string' ? [value] : []).slice(0, 4),
    pageCount: pages.length,
    pages,
    assumptions: arr(details.assumptions).flatMap(value => typeof value === 'string' ? [text(value, 160)] : []).slice(0, 4),
    gaps: typeof compliance.gaps === 'number' ? compliance.gaps : 0,
    ...(typeof compliance.pendingDevice === 'number' ? { pendingDevice: compliance.pendingDevice } : {}),
    ...(str(details.html) ? { html: str(details.html)! } : {}),
    ...(str(details.doc) ? { doc: str(details.doc)! } : {}),
    ...(str(details.markdown) ? { markdown: str(details.markdown)! } : {}),
  };
}

function excludedBlock(details: Record<string, unknown>): ExcludedBlock | undefined {
  const value = rec(details.excluded);
  if (!value) return undefined;
  const test = num(value.test) ?? 0;
  const configured = num(value.configured) ?? 0;
  const reasons = arr(value.reasons).flatMap(item => {
    const row = rec(item);
    const pattern = str(row?.pattern);
    const reason = str(row?.reason);
    const count = num(row?.count);
    if (!pattern || !reason || count === undefined) return [];
    return [{ pattern: text(pattern, 160), reason: text(reason, 200), count }];
  }).slice(0, 10);
  if (!test && !configured && !reasons.length) return undefined;
  return { test, configured, reasons };
}

function deviceBlock(result: DshResult): DeviceBlock | undefined {
  if (result.operation !== 'device') return undefined;
  const details = result.details ?? {};
  const action = str(details.action) ?? 'device';
  const hilog = rec(details.hilog);
  const hilogLines = num(hilog?.lines);
  const hilogBundleLines = num(hilog?.bundleLines);
  const hilogWindowSeconds = num(hilog?.windowSeconds);
  const items = result.items.slice(0, 8).map(item => ({
    id: text(item.id, 60), title: text(item.title, 80),
    ...(item.source ? { source: text(item.source, 40) } : {}),
  }));
  const block: DeviceBlock = {
    action,
    ...(str(details.name) ? { name: text(str(details.name) as string, 60) } : {}),
    ...(str(details.statusAfter) ? { statusAfter: str(details.statusAfter) as string } : {}),
    ...(str(details.path) ? { faultlog: text(str(details.path) as string, 160) } : {}),
    ...(result.counts.lines !== undefined ? { lines: result.counts.lines } : {}),
    ...(result.counts.threads !== undefined ? { threads: result.counts.threads } : {}),
    ...(hilogLines !== undefined ? { hilogLines } : {}),
    ...(hilogBundleLines !== undefined ? { hilogBundleLines } : {}),
    ...(hilogWindowSeconds !== undefined ? { hilogWindowSeconds } : {}),
    ...(hilog?.truncated === true ? { hilogTruncated: true } : {}),
    items,
  };
  return block;
}

/** Derives the card intent from the normalized result; unknown shapes fall back to text. */
export function cardIntent(result: DshResult): CardIntent {
  if (result.status === 'failed' || result.status === 'cancelled') return 'text';
  const findings = result.findings.length, gaps = result.gaps.length, artifacts = result.artifacts.length;
  if (result.operation === 'device') {
    if (result.details?.action === 'capture') return 'preview';
    if (result.details?.action === 'logs') return 'timeline';
    return 'tree';
  }
  if (result.operation === 'assets' || result.operation === 'ui_design') return 'preview';
  if (result.operation === 'deep' || result.operation === 'heavy') return 'tree';
  if (result.operation === 'design_review' || result.operation === 'design_evidence' ||
    result.operation === 'appgallery' || result.operation === 'scan' || result.operation === 'preflight' ||
    result.operation === 'skill_preflight' || result.operation === 'fault_preflight' ||
    result.operation === 'diagnose' || result.operation === 'govern' || result.operation === 'check')
    return findings || gaps ? 'findings' : 'empty';
  if (result.operation === 'query' || result.operation === 'task' || result.operation === 'crash_compare') return 'text';
  if (result.operation === 'status') return findings || gaps || artifacts ? 'metrics' : 'text';
  if (findings || gaps) return 'findings';
  if (result.timeline?.length) return 'timeline';
  if (result.status === 'completed' && !artifacts) return 'empty';
  return 'text';
}

/** At most five one-line rows for the compact card; full findings remain in expanded details. */
function cardRows(result: DshResult): CardRow[] {
  const rows: CardRow[] = result.findings.slice(0, 5).map(finding => ({
    label: finding.line ? `${finding.file}:${finding.line}` : finding.file,
    value: finding.ruleId,
    status: finding.severity,
  }));
  if (!rows.length) for (const gap of result.gaps.slice(0, 5)) rows.push({ label: text(gap, 160) });
  return rows;
}

/** Build one bounded card payload; never throws so a card can't fail the tool result. */
export function cardMeta(result: DshResult, resultId = result.artifacts[0]?.contentHash): CardMeta {
  const facts = readReportFacts(result.facts);
  const details: Record<string, unknown> = {};
  for (const key of ['action', 'operation', 'statusAfter', 'faultlog', 'logType', 'preview', 'limitation', 'review', 'ai', 'lint', 'arkts', 'debugKitSupport']) {
    const value = result.details?.[key];
    if (value !== undefined && value !== null) details[key] = value;
  }
  if (typeof details.preview === 'string') details.preview = text(details.preview, 600);
  let design: DesignBlock | undefined;
  let assets: AssetsBlock | undefined;
  let ui: UiBlock | undefined;
  let device: DeviceBlock | undefined;
  let excluded: ExcludedBlock | undefined;
  try {
    if (result.operation === 'design_review' || result.operation === 'design_evidence') design = designBlock(result.details ?? {});
    if (result.operation === 'assets') assets = assetsBlock(result);
    if (result.operation === 'ui_design') ui = uiBlock(result.details ?? {});
    excluded = excludedBlock(result.details ?? {});
    device = deviceBlock(result);
  } catch { /* a surprising payload only costs the extra block, never the card */ }
  return {
    v: 2,
    ...(resultId && /^[a-f0-9]{64}$/u.test(resultId) ? { resultId } : {}),
    intent: cardIntent(result),
    title: result.operation,
    rows: cardRows(result),
    op: result.operation,
    status: result.status,
    code: result.code,
    summary: text(result.summary, 300),
    ...(result.project ? { project: { root: result.project.root, ...(result.project.product ? { product: result.project.product } : {}) } } : {}),
    counts: result.counts,
    ...(facts ? { facts } : {}),
    coverage: result.coverage.slice(0, 6).map(item => ({
      id: item.id, label: item.label, status: item.status,
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(item.total !== undefined ? { total: item.total } : {}),
      ...(item.missing !== undefined ? { missing: item.missing } : {}),
    })),
    findings: result.findings.slice(0, 5).map(finding => ({
      ruleId: finding.ruleId, severity: finding.severity, file: finding.file,
      ...(finding.line !== undefined ? { line: finding.line } : {}),
      ...(finding.semanticAnchor ? { semanticAnchor: finding.semanticAnchor } : {}),
      message: text(finding.message, 180),
      ...(finding.fixCapability ? { fixCapability: finding.fixCapability } : {}),
      ...(finding.fixPlan?.diffFragment ? { diffFragment: finding.fixPlan.diffFragment } : {}),
    })),
    gaps: result.gaps.slice(0, 5).map(gap => text(gap, 200)),
    artifacts: result.artifacts.slice(0, 3).map(artifact => ({ path: artifact.path, role: artifact.role })),
    details,
    truncated: result.truncated,
    ...(design ? { design } : {}),
    ...(assets ? { assets } : {}),
    ...(ui ? { ui } : {}),
    ...(device ? { device } : {}),
    ...(excluded ? { excluded } : {}),
    ...(result.timeline?.length ? { timeline: result.timeline.slice(0, 6).map(step => ({
      ...step, refs: step.refs.slice(0, 4),
    })) } : {}),
  };
}
