import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeManagedArtifacts } from '../artifacts.js';
import { assessUiDesignCompliance, normalizeUiDesignDocument, renderUiDesignDocHtml, renderUiDesignHtml,
  renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions } from './render.js';
import type { DesignContract } from '../design/design-types.js';
import type { UiDesignComplianceItem, UiDesignData, UiDesignDocumentSpec, UiDesignInput, UiDesignOptions, UiDesignSpec } from './types.js';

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

const DESIGN_ID = /^[A-Za-z0-9-]{8,128}$/;

async function parentDesign(root: string, id: string | undefined): Promise<{ version: number } | undefined> {
  if (!id) return undefined;
  if (!DESIGN_ID.test(id)) throw Error('UI_DESIGN_PARENT');
  const file = path.join(root, '.quallens', 'artifacts', 'ui-design', id, 'ui-design-spec.json');
  let raw: string;
  try { raw = await fs.readFile(file, 'utf8'); } catch { throw Error('UI_DESIGN_PARENT'); }
  const value = JSON.parse(raw) as Record<string, unknown>;
  if (value.schema !== 'quallens.ui-design/1.0' || (!value.spec && !value.document))
    throw Error('UI_DESIGN_PARENT');
  return { version: Number.isSafeInteger(value.version) && Number(value.version) > 0 ? Number(value.version) : 1 };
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

/** Deterministic renderer for a model-authored UI document. Model text never becomes raw HTML. */
export async function uiDesign(input: UiDesignInput): Promise<UiDesignData> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const root = await fs.realpath(input.projectRoot);
  input.signal?.throwIfAborted();
  const options = validateUiDesignOptions(input.options);
  const source = input.document ?? input.spec;
  if (!source) throw Error('UI_DESIGN_SPEC');
  const document = normalizeUiDesignDocument(source, options);
  const parent = await parentDesign(root, input.parentDesignId);
  const designId = randomUUID();
  const version = (parent?.version ?? 0) + 1;
  const tokens = uiDesignTokens(options);
  let paletteEvidence: string | undefined;
  if (options.palette === 'project') {
    const project = await projectPalette(root);
    if (!project) throw Error('UI_DESIGN_PALETTE: 未在工程内找到 base/element/color.json');
    if (project.accent) {
      tokens.accent = project.accent;
      tokens.accentStrong = project.accent;
      tokens.accentSoft = `${project.accent}18`;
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
  const html = renderUiDesignHtml(document, options, tokens);
  const docHtml = renderUiDesignDocHtml(document, options, tokens, compliance);
  const markdown = renderUiDesignMarkdown(document, options, tokens, compliance);
  const assumptions = [...new Set([...(document.assumptions ?? []),
    ...document.pages.flatMap(page => page.assumptions ?? [])])].slice(0, 8);
  const json = JSON.stringify({ schema: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), document, options, tokens, assumptions, compliance }, null, 2);
  const written = await writeManagedArtifacts(root, 'ui-design', designId, [
    { name: 'ui-design.html', role: 'html', contentType: 'text/html', content: html },
    { name: 'ui-design-doc.html', role: 'html', contentType: 'text/html', content: docHtml },
    { name: 'ui-design-spec.json', role: 'json', contentType: 'application/json', content: json },
    { name: 'ui-design.md', role: 'markdown', contentType: 'text/markdown', content: markdown },
    { name: 'design-contract.json', role: 'json', contentType: 'application/json', content: JSON.stringify(contract, null, 2) }
  ], input.signal);
  return { schemaVersion: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), title: document.title,
    summary: `${document.title} · 第 ${version} 版 · ${options.devices.join('+')} · ${document.pages.length > 1 ? `${document.pages.length} 页` : '单页'}`,
    spec: document.pages[0], document, pages: document.pages, options, tokens, assumptions, compliance, contract,
    html, markdown, docHtml, json, artifactsRoot: written.root, artifacts: written.artifacts };
}

export { assessUiDesignBrief, normalizeUiDesignSpec, normalizeUiDesignDocument, renderUiDesignHtml,
  renderUiDesignDocHtml, renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions,
  assessUiDesignCompliance } from './render.js';
export type * from './types.js';
