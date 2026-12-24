import { randomUUID } from 'node:crypto';
import { contentHash, stableHash, CORE_VERSION, SCHEMA_VERSION, type QualityRun, type ModelSnapshot, type ToolResult } from '@quallens/contracts';
import { readManagedArtifact } from '@quallens/core';
import type { PreparedInput } from './input.js';
import type { EvidenceLedger } from '../context/evidence.js';
import type { SourceReader } from '../tools/source.js';
import { limited } from '../context/bounds.js';
import { redactValue } from '../providers/decision.js';

const DESIGN_FILES = {
  'ui-design.html': 'html', 'ui-design-doc.html': 'html', 'ui-design.md': 'markdown',
  'ui-design-spec.json': 'json', 'design-contract.json': 'json', 'ui-design-before.html': 'html'
} as const;

/** 预览结果只取本轮登记的文件，模型文字与截断或落盘后的观察摘要都不参与投影。 */
export async function verifyDesignResult(input: PreparedInput, result: ToolResult, signal: AbortSignal) {
  const data = redactValue(result.data) as Record<string, unknown>;
  const designId = data?.designId;
  if (typeof designId !== 'string' || !/^[A-Za-z0-9-]{8,128}$/.test(designId) ||
      typeof data.title !== 'string' || !Number.isSafeInteger(data.version) || !Array.isArray(data.pages))
    throw Error('UI_DESIGN_IDENTITY');
  const directory = `.quallens/artifacts/ui-design/${designId}/`;
  const names = (Object.keys(DESIGN_FILES) as (keyof typeof DESIGN_FILES)[])
    .filter(name => name !== 'ui-design-before.html' || Boolean(input.design?.targetPageId));
  const files = await Promise.all(names.map(async name => {
    const matches = result.artifacts.filter(artifact => artifact.path === directory + name);
    if (matches.length !== 1) throw Error('UI_DESIGN_ARTIFACT');
    const reference = matches[0];
    const role = DESIGN_FILES[name];
    if (reference.id !== `artifact-${contentHash(`${role}\0${name}\0${reference.contentHash}`).slice(0, 24)}`)
      throw Error('UI_DESIGN_IDENTITY');
    const content = await readManagedArtifact(input.projectRoot,
      { ...reference, role, name, contentType: reference.mediaType }, 4 * 1024 * 1024, signal);
    return { name, reference, content };
  }));
  const spec = JSON.parse(files.find(file => file.name === 'ui-design-spec.json')!.content.toString('utf8'));
  if (spec.schema !== 'quallens.ui-design/1.0' || spec.designId !== designId || spec.version !== data.version ||
      spec.parentDesignId !== data.parentDesignId || spec.targetPageId !== input.design?.targetPageId ||
      (input.design?.parentDesignId && spec.parentDesignId !== input.design.parentDesignId) ||
      !Array.isArray(spec.document?.pages) ||
      stableHash(spec.document.pages.map((page: { id: string }) => page.id)) !== stableHash(data.pages.map(page => page.id)))
    throw Error('UI_DESIGN_IDENTITY');
  signal.throwIfAborted();
  const artifact = (name: keyof typeof DESIGN_FILES) => files.find(file => file.name === name)?.reference;
  return { designId, version: data.version, parentDesignId: data.parentDesignId ?? null, title: data.title,
    summary: data.summary, options: data.options, assumptions: data.assumptions ?? [], spec: data.spec,
    pages: data.pages, compliance: data.compliance ?? [], evidenceId: result.callId,
    htmlArtifact: artifact('ui-design.html'), docArtifact: artifact('ui-design-doc.html'),
    markdownArtifact: artifact('ui-design.md'), specArtifact: artifact('ui-design-spec.json'), contractArtifact: artifact('design-contract.json'),
    previousPreview: artifact('ui-design-before.html') };
}

export type VerifiedDesign = Awaited<ReturnType<typeof verifyDesignResult>>;

export function createAgentReport(input: PreparedInput, knowledgeHash: string, model: ModelSnapshot | null): QualityRun {
  const startedAt = new Date().toISOString();
  return { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'agent', producer: `agent@${CORE_VERSION}`,
    projectId: contentHash(input.projectRoot),
    inputHash: stableHash({ prompt: input.prompt, history: input.history, design: input.design ?? null,
      snapshots: input.snapshots.map(s => [s.file, s.revision, s.contentHash]), context: input.userContext,
      product: input.product, knowledgeHash, model, memory: input.memorySnapshot ?? null,
      images: input.images?.map(image => [image.mediaType, contentHash(image.base64)]) ?? [],
      skills: input.skillSelections?.map(skill => skill.id) ?? [], knowledge: input.knowledgeContext?.hits.map(hit => hit.id) ?? [] }),
    scope: [], environment: { coreVersion: CORE_VERSION, knowledgeHash, ...(model ? { modelIdentity: model.identity } : {}) },
    status: 'running', startedAt, finishedAt: startedAt, findings: [], evidence: [], missing: [], errors: [], attempts: [] };
}
export function projectAgentReport(run: QualityRun, input: PreparedInput, model: ModelSnapshot | null,
  ledger: EvidenceLedger, sources: SourceReader, answer: string, turns: number, toolsHash: string,
  design?: VerifiedDesign): QualityRun {
  run.evidence = ledger.evidence;
  run.missing = [...new Set([...run.missing, ...ledger.missing])];
  run.attempts = [...new Set(run.attempts ?? [])];
  if (run.status === 'completed' && run.missing.length) run.status = 'incomplete';
  run.scope = [...sources.hashes.keys()];
  run.finishedAt = new Date().toISOString();
  const designs = design && run.status !== 'cancelled' ? [design] : [];
  run.data = { prompt: limited(input.prompt, 16000), answer, turns, steps: ledger.steps, model, toolsHash,
    ...(input.design ? { design: input.design, designStatus: run.status === 'cancelled' ? 'cancelled'
      : designs.length ? run.status === 'completed' ? 'preview' : 'draft'
      : run.status === 'completed' ? 'needs-input' : 'failed' } : {}), designs,
    memory: input.memorySnapshot ?? null,
    history: input.history.map(m => ({ ...m, content: limited(m.content, 8000) })),
    images: input.images?.map(image => ({ name: image.name ?? '', mediaType: image.mediaType,
      bytes: Math.floor(image.base64.length * 3 / 4), hash: contentHash(image.base64) })) ?? [],
    sourceHashes: Object.fromEntries(sources.hashes),
    markdown: answer + (run.missing.length ? `\n\n待核对：\n${run.missing.map(m => `- ${m}`).join('\n')}` : '') };
  return run;
}
