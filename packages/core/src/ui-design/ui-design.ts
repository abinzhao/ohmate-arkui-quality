import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stableHash } from '@quallens/contracts';
import { normalizeDesignContract, normalizeDesignEvidence } from '../design/design.js';
import { writeManagedArtifacts } from '../artifacts.js';
import { assessUiDesignCompliance, normalizeUiDesignDocument, renderUiDesignDocHtml, renderUiDesignHtml,
  renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions } from './render.js';
import type { DesignContract } from '../design/design-types.js';
import type { UiDesignComplianceItem, UiDesignData, UiDesignDocumentSpec, UiDesignInput, UiDesignOptions, UiDesignTokens } from './types.js';

const PALETTE_MAX_FILES = 24;
const PALETTE_MAX_BYTES = 512 * 1024;

/** Reads the project's own semantic colors so a preview can reuse the real palette. */
async function projectPalette(root: string): Promise<{ accent?: string; surface?: string; text?: string; missing: string[] } | undefined> {
  const modules = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of modules) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    for (const dir of ['base', 'dark']) {
      const file = path.join(root, entry.name, 'src/main/resources', dir, 'element/color.json');
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat?.isFile()) files.push(file);
    }
  }
  if (!files.length) return undefined;
  const colors = new Map<string, { value: string; dark?: string }>();
  for (const file of files.slice(0, PALETTE_MAX_FILES)) {
    const stat = await fs.stat(file).catch(() => undefined);
    if (!stat || stat.size > PALETTE_MAX_BYTES) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    const list = parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).color)
      ? (parsed as Record<string, unknown>).color as unknown[] : [];
    for (const raw of list) {
      const entry = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
      const name = typeof entry.name === 'string' ? entry.name : '';
      const color = typeof entry.value === 'string' ? entry.value : '';
      if (!name || !/^#[0-9a-fA-F]{6,8}$/.test(color)) continue;
      const existing = colors.get(name) ?? { value: color };
      if (/[\\/]dark[\\/]/.test(file)) existing.dark = color; else existing.value = color;
      colors.set(name, existing);
    }
  }
  if (!colors.size) return undefined;
  const pick = (pattern: RegExp) => [...colors.entries()].find(([name]) => pattern.test(name))?.[1].value;
  const accent = pick(/brand|accent|emphasize/i), surface = pick(/page_background|background_primary|surface|canvas/i);
  const text = pick(/font_primary|text_primary|ink/i);
  return { ...(accent ? { accent } : {}), ...(surface ? { surface } : {}), ...(text ? { text } : {}),
    missing: [accent ? '' : 'accent', surface ? '' : 'surface', text ? '' : 'text'].filter(Boolean) };
}

const EVIDENCE_CHECK_IDS: Record<string, string[]> = {
  'DS-CONTRAST': ['VERIFY-CONTRAST'],
  'DS-SAFE-AREA': ['VERIFY-SAFE-AREA']
};
const EVIDENCE_NOTE_IDS: Record<string, string[]> = {
  'DS-ACCESSIBILITY': ['VERIFY-SCREEN-READER', 'VERIFY-TOUCH']
};

const DESIGN_ID = /^[A-Za-z0-9-]{8,128}$/;
const PAGE_ID = /^[A-Za-z0-9_-]{1,80}$/;

async function parentDesign(root: string, id: string | undefined): Promise<(Record<string, unknown> & { version: number }) | undefined> {
  if (!id) return undefined;
  if (!DESIGN_ID.test(id)) throw Error('UI_DESIGN_PARENT');
  const file = path.join(root, '.quallens', 'artifacts', 'ui-design', id, 'ui-design-spec.json');
  try {
    const actual = await fs.realpath(file);
    const stat = await fs.lstat(actual);
    if (actual !== file || !stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Invalid parent file');
    const value = JSON.parse(await fs.readFile(actual, 'utf8')) as Record<string, unknown>;
    if (value.schema !== 'quallens.ui-design/1.0' || (!value.spec && !value.document) ||
      (value.designId !== undefined && value.designId !== id)) throw Error('Invalid parent design');
    return { ...value, version: Number.isSafeInteger(value.version) && Number(value.version) > 0 ? Number(value.version) : 1 };
  } catch { throw Error('UI_DESIGN_PARENT'); }
}

function revisionPage(parent: Awaited<ReturnType<typeof parentDesign>>, pageId: string) {
  if (!PAGE_ID.test(pageId)) throw Error('UI_DESIGN_PAGE_TARGET');
  if (!parent?.document || !parent.options) throw Error('UI_DESIGN_PAGE_TARGET');
  const options = validateUiDesignOptions(parent.options);
  const document = normalizeUiDesignDocument(parent.document, { ...options, pageType: 'auto' });
  const pages = document.pages.filter(page => page.id === pageId);
  if (pages.length !== 1) throw Error('UI_DESIGN_PAGE_TARGET');
  return { document, page: pages[0], options };
}

/** Supplies only the selected page and its saved settings to a revision turn. */
export async function readUiDesignRevision(root: string, parentId: string, pageId: string) {
  const { page, options } = revisionPage(await parentDesign(root, parentId), pageId);
  return { page, options };
}

/** Declared pages, states and rules that `design preview --contract` can re-check against code. */
function designContract(document: UiDesignDocumentSpec, options: UiDesignOptions,
  compliance: UiDesignComplianceItem[]): DesignContract {
  return {
    schema: 'quallens.design-contract/1.0',
    title: document.title,
    devices: options.devices,
    pages: document.pages.map(page => ({
      title: page.title,
      ...(page.pageType ? { pageType: page.pageType } : {}),
      ...(page.states?.length ? { states: page.states } : {}),
      ...(page.componentHints?.length ? { components: page.componentHints } : {})
    })),
    selectedRules: compliance.map(item => item.id)
  };
}

async function readEvidence(root: string, requested: string) {
  if (typeof requested !== 'string' || !requested.trim() || path.isAbsolute(requested) ||
    requested.split(/[\\/]/).includes('..') || requested.includes('\0')) throw Error('UI_DESIGN_EVIDENCE_PATH');
  const file = path.resolve(root, requested);
  const stat = await fs.lstat(file).catch(() => undefined);
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) throw Error('UI_DESIGN_EVIDENCE_PATH');
  const actual = await fs.realpath(file);
  if (actual !== root && !actual.startsWith(root + path.sep)) throw Error('UI_DESIGN_EVIDENCE_PATH');
  try { return normalizeDesignEvidence(JSON.parse(await fs.readFile(actual, 'utf8'))); }
  catch (error) { if (String(error).includes('DESIGN_EVIDENCE')) throw error; throw Error('UI_DESIGN_EVIDENCE_JSON'); }
}

/** 设备证据必须绑定归一化合同指纹与目标设备；失败优先，部分设备不伪装全通过。 */
function applyDeviceEvidence(compliance: UiDesignComplianceItem[], entries: ReturnType<typeof normalizeDesignEvidence>['entries'],
  devices: UiDesignOptions['devices'], contractHash: string) {
  const scoped = entries.filter(entry => entry.contractHash === contractHash && entry.deviceType && (devices as readonly string[]).includes(entry.deviceType) &&
    entry.device && entry.recordedAt && ['runtime', 'device', 'cross-device'].includes(entry.level));
  const anyFor = (ids: string[]) => entries.filter(entry => ids.includes(entry.id));
  for (const item of compliance) {
    const ids = EVIDENCE_CHECK_IDS[item.id];
    if (ids && item.status === 'needs-device-verification') {
      const matching = scoped.filter(entry => ids.includes(entry.id));
      const latest = new Map<string, typeof matching[number]>();
      for (const entry of matching.sort((a, b) => Date.parse(b.recordedAt!) - Date.parse(a.recordedAt!) ||
        Number(b.conclusion === 'failed') - Number(a.conclusion === 'failed'))) {
        const key = entry.id + ':' + entry.deviceType!;
        if (!latest.has(key)) latest.set(key, entry);
      }
      const required = ids.flatMap(id => devices.map(device => id + ':' + device));
      const failed = [...latest.values()].find(entry => entry.conclusion === 'failed');
      if (failed) {
        item.status = 'gap';
        item.evidence += `；设备证据未通过：${failed.id} · ${failed.deviceType} · ${failed.device}${failed.note ? ` · ${failed.note}` : ''}`;
      } else if (required.length && required.every(key => latest.get(key)?.conclusion === 'passed')) {
        const rows = required.map(key => latest.get(key)!);
        item.status = 'covered';
        item.evidence += `；设备证据已通过：${rows.map(entry => `${entry.id}@${entry.deviceType}/${entry.device}`).join('、')}（合同指纹已绑定）`;
      } else {
        const seen = [...latest.values()].map(entry => `${entry.id}@${entry.deviceType}`).join('、');
        item.evidence += `；设备证据覆盖不完整${seen ? `：已有 ${seen}` : ''}，其余目标设备或验证项待补`;
      }
    }
    const noteIds = EVIDENCE_NOTE_IDS[item.id];
    if (noteIds) {
      const matching = scoped.filter(entry => noteIds.includes(entry.id));
      if (matching.length) {
        item.evidence += `；设备布局证据：${matching.map(entry => `${entry.id}=${entry.conclusion}@${entry.deviceType}/${entry.device}`).join('、')}；` +
          '仅证明布局转储中的标签与热区事实，不替代读屏、焦点顺序和真机操作验证';
      }
    }
    if (item.status === 'needs-device-verification' && (ids || noteIds)) {
      const linked = anyFor(ids ?? noteIds ?? []);
      if (linked.length && !linked.some(entry => scoped.includes(entry)))
        item.evidence += '；已有设备证据未绑定当前设计合同或目标设备，未采用';
    }
  }
}

function savedTokens(value: unknown, defaults: UiDesignTokens): UiDesignTokens {
  if (!value || typeof value !== 'object') throw Error('UI_DESIGN_PARENT');
  const raw = value as Record<string, unknown>;
  const tokens = { ...defaults };
  for (const key of Object.keys(tokens) as (keyof UiDesignTokens)[]) {
    const color = raw[key];
    if (typeof color !== 'string' || !/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) throw Error('UI_DESIGN_PARENT');
    tokens[key] = color;
  }
  return tokens;
}

/** Deterministic renderer for a model-authored UI document. Model text never becomes raw HTML. */
export async function uiDesign(input: UiDesignInput): Promise<UiDesignData> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const root = await fs.realpath(input.projectRoot);
  input.signal?.throwIfAborted();
  const parent = await parentDesign(root, input.parentDesignId);
  const target = input.targetPageId;
  if (target !== undefined && (typeof target !== 'string' || !PAGE_ID.test(target) ||
    !parent?.document || !parent.options || !input.spec || typeof input.spec !== 'object' ||
    input.document || !('id' in input.spec) || input.spec.id !== target))
    throw Error('UI_DESIGN_PAGE_TARGET');
  const revision = target ? revisionPage(parent, target) : undefined;
  const options = revision?.options ?? validateUiDesignOptions(input.options);
  let document: UiDesignDocumentSpec;
  if (revision) {
    const original = revision.document;
    const replacement = normalizeUiDesignDocument({ pages: [{ ...input.spec, pageType: input.spec?.pageType ?? revision.page.pageType }] },
      { ...options, scope: 'single', pageType: 'auto' }).pages[0];
    document = { ...original, pages: original.pages.map(page => page.id === target ? replacement : page) };
  } else {
    const source = input.document ?? input.spec;
    if (!source) throw Error('UI_DESIGN_SPEC');
    document = normalizeUiDesignDocument(source, options);
  }
  const designId = randomUUID();
  const version = (parent?.version ?? 0) + 1;
  const defaults = uiDesignTokens(options);
  const tokens = target ? savedTokens(parent!.tokens, defaults) : defaults;
  let paletteEvidence: string | undefined;
  if (options.palette === 'project' && target) {
    paletteEvidence = `accent=${tokens.accent} · surface=${tokens.surface} · text=${tokens.text} · 沿用父版本`;
  } else if (options.palette === 'project') {
    const project = await projectPalette(root);
    if (!project) throw Error('UI_DESIGN_PALETTE: 未在工程内找到 base/element/color.json');
    if (project.accent) {
      tokens.accent = project.accent;
      tokens.accentStrong = project.accent;
      tokens.accentSoft = `${project.accent.slice(0, 7)}18`;
    }
    if (project.surface) tokens.surface = project.surface;
    if (project.text) tokens.text = project.text;
    paletteEvidence = `accent=${project.accent ?? '内置'} · surface=${project.surface ?? '内置'} · text=${project.text ?? '内置'}` +
      (project.missing.length ? ` · 缺少 ${project.missing.join('/')}` : '');
  }
  const compliance = assessUiDesignCompliance(document, options, tokens);
  if (paletteEvidence) compliance.unshift({ id: 'DS-PROJECT-TOKENS', title: '预览使用工程真实配色', dimension: 'tokens',
    status: 'covered', h7Rules: ['H7-D02'], evidence: paletteEvidence });
  const contract = designContract(document, options, compliance);
  const contractHash = stableHash(normalizeDesignContract(JSON.parse(JSON.stringify(contract))));
  if (input.evidence !== undefined) applyDeviceEvidence(compliance, (await readEvidence(root, input.evidence)).entries, options.devices, contractHash);
  const html = renderUiDesignHtml(document, options, tokens, version);
  const docHtml = renderUiDesignDocHtml(document, options, tokens, compliance);
  const markdown = renderUiDesignMarkdown(document, options, tokens, compliance);
  const assumptions = [...new Set([...(document.assumptions ?? []),
    ...document.pages.flatMap(page => page.assumptions ?? [])])].slice(0, 8);
  const json = JSON.stringify({ schema: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), ...(target ? { targetPageId: target } : {}),
    document, options, tokens, assumptions, compliance, contractHash }, null, 2);
  const written = await writeManagedArtifacts(root, 'ui-design', designId, [
    { name: 'ui-design.html', role: 'html', contentType: 'text/html', content: html },
    { name: 'ui-design-doc.html', role: 'html', contentType: 'text/html', content: docHtml },
    { name: 'ui-design-spec.json', role: 'json', contentType: 'application/json', content: json },
    { name: 'ui-design.md', role: 'markdown', contentType: 'text/markdown', content: markdown },
    { name: 'design-contract.json', role: 'json', contentType: 'application/json', content: JSON.stringify(contract, null, 2) },
    ...(revision ? [{ name: 'ui-design-before.html', role: 'html' as const, contentType: 'text/html',
      content: renderUiDesignHtml(revision.document, options, tokens, parent!.version) }] : [])
  ], input.signal);
  const previous = written.artifacts.find(item => item.name === 'ui-design-before.html');
  return { schemaVersion: 'quallens.ui-design/1.0', designId, version,
    ...(previous ? { previousPreview: { path: previous.path, bytes: previous.bytes, contentHash: previous.contentHash } } : {}),
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), title: document.title,
    summary: `${document.title} · 第 ${version} 版 · ${options.devices.join('+')} · ${document.pages.length > 1 ? `${document.pages.length} 页` : '单页'}`,
    spec: document.pages[0], document, pages: document.pages, options, tokens, assumptions, compliance, contract, contractHash,
    html, markdown, docHtml, json, artifactsRoot: written.root, artifacts: written.artifacts };
}

export { assessUiDesignBrief, normalizeUiDesignSpec, normalizeUiDesignDocument, renderUiDesignHtml,
  renderUiDesignDocHtml, renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions,
  assessUiDesignCompliance } from './render.js';
export type * from './types.js';
