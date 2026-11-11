import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeManagedArtifacts } from '../artifacts.js';
import { assessUiDesignCompliance, normalizeUiDesignDocument, renderUiDesignDocHtml, renderUiDesignHtml,
  renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions } from './render.js';
import type { UiDesignData, UiDesignDocumentSpec, UiDesignInput, UiDesignSpec } from './types.js';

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
  const compliance = assessUiDesignCompliance(document, options, tokens);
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
    { name: 'ui-design.md', role: 'markdown', contentType: 'text/markdown', content: markdown }
  ], input.signal);
  return { schemaVersion: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), title: document.title,
    summary: `${document.title} · 第 ${version} 版 · ${options.devices.join('+')} · ${document.pages.length > 1 ? `${document.pages.length} 页` : '单页'}`,
    spec: document.pages[0], document, pages: document.pages, options, tokens, assumptions, compliance,
    html, markdown, docHtml, json, artifactsRoot: written.root, artifacts: written.artifacts };
}

export { assessUiDesignBrief, normalizeUiDesignSpec, normalizeUiDesignDocument, renderUiDesignHtml,
  renderUiDesignDocHtml, renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions,
  assessUiDesignCompliance } from './render.js';
export type * from './types.js';
