import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeManagedArtifacts } from '../artifacts.js';
import { normalizeUiDesignSpec, renderUiDesignHtml, renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions } from './render.js';
import type { UiDesignData, UiDesignInput, UiDesignSpec } from './types.js';

const DESIGN_ID = /^[A-Za-z0-9-]{8,128}$/;

async function parentDesign(root: string, id: string | undefined): Promise<{ version: number; spec: UiDesignSpec } | undefined> {
  if (!id) return undefined;
  if (!DESIGN_ID.test(id)) throw Error('UI_DESIGN_PARENT');
  const file = path.join(root, '.quallens', 'artifacts', 'ui-design', id, 'ui-design-spec.json');
  let raw: string;
  try { raw = await fs.readFile(file, 'utf8'); } catch { throw Error('UI_DESIGN_PARENT'); }
  const value = JSON.parse(raw) as Record<string, unknown>;
  if (value.schema !== 'quallens.ui-design/1.0' || !value.spec || typeof value.spec !== 'object') throw Error('UI_DESIGN_PARENT');
  return { version: Number.isSafeInteger(value.version) && Number(value.version) > 0 ? Number(value.version) : 1, spec: value.spec as UiDesignSpec };
}

/** Deterministic renderer for a model-authored UI spec. Model text never becomes raw HTML. */
export async function uiDesign(input: UiDesignInput): Promise<UiDesignData> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const root = await fs.realpath(input.projectRoot);
  input.signal?.throwIfAborted();
  const options = validateUiDesignOptions(input.options);
  const spec = normalizeUiDesignSpec(input.spec, options);
  const parent = await parentDesign(root, input.parentDesignId);
  const designId = randomUUID();
  const version = (parent?.version ?? 0) + 1;
  const tokens = uiDesignTokens(options);
  const html = renderUiDesignHtml(spec, options, tokens);
  const markdown = renderUiDesignMarkdown(spec, options, tokens);
  const assumptions = [...new Set(spec.assumptions ?? [])].slice(0, 4);
  const json = JSON.stringify({ schema: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), spec, options, tokens, assumptions }, null, 2);
  const written = await writeManagedArtifacts(root, 'ui-design', designId, [
    { name: 'ui-design.html', role: 'html', contentType: 'text/html', content: html },
    { name: 'ui-design-spec.json', role: 'json', contentType: 'application/json', content: json },
    { name: 'ui-design.md', role: 'markdown', contentType: 'text/markdown', content: markdown }
  ], input.signal);
  return { schemaVersion: 'quallens.ui-design/1.0', designId, version,
    ...(input.parentDesignId ? { parentDesignId: input.parentDesignId } : {}), title: spec.title,
    summary: `${spec.title} · 第 ${version} 版 · ${options.theme} · ${options.style} · ${options.device}`,
    spec, options, tokens, assumptions, html, markdown, json, artifactsRoot: written.root, artifacts: written.artifacts };
}

export { assessUiDesignBrief, normalizeUiDesignSpec, renderUiDesignHtml, renderUiDesignMarkdown, uiDesignTokens,
  validateUiDesignOptions } from './render.js';
export type * from './types.js';
