import { randomUUID } from 'node:crypto';
import { contentHash, stableHash, CORE_VERSION, SCHEMA_VERSION, type QualityRun, type ModelSnapshot } from '@quallens/contracts';
import type { PreparedInput } from './input.js';
import type { EvidenceLedger } from '../context/evidence.js';
import type { SourceReader } from '../tools/source.js';
import { limited } from '../context/bounds.js';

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
  ledger: EvidenceLedger, sources: SourceReader, answer: string, turns: number, toolsHash: string): QualityRun {
  run.evidence = ledger.evidence;
  run.missing = [...new Set([...run.missing, ...ledger.missing])];
  run.attempts = [...new Set(run.attempts ?? [])];
  if (run.status === 'completed' && run.missing.length) run.status = 'incomplete';
  run.scope = [...sources.hashes.keys()];
  run.finishedAt = new Date().toISOString();
  const designs = ledger.steps.flatMap(step => {
    if (step.tool !== 'ui-design.generate' || step.status !== 'completed') return [];
    try {
      const data = JSON.parse(step.observation) as Record<string, unknown>;
      const htmlArtifact = step.artifacts.find(artifact => artifact.path.endsWith('/ui-design.html')) ??
        step.artifacts.find(artifact => artifact.mediaType.startsWith('text/html'));
      if (!htmlArtifact || typeof data.designId !== 'string') return [];
      const docArtifact = step.artifacts.find(artifact => artifact.path.endsWith('/ui-design-doc.html'));
      const markdownArtifact = step.artifacts.find(artifact => artifact.path.endsWith('/ui-design.md'));
      const contractArtifact = step.artifacts.find(artifact => artifact.path.endsWith('/design-contract.json'));
      const previousPreview = step.artifacts.find(artifact => artifact.path.endsWith('/ui-design-before.html'));
      return [{ designId: data.designId, version: data.version, parentDesignId: data.parentDesignId ?? null,
        title: data.title, summary: data.summary, options: data.options, assumptions: data.assumptions ?? [],
        spec: data.spec, pages: data.pages ?? [], compliance: data.compliance ?? [],
        htmlArtifact, docArtifact, markdownArtifact, contractArtifact, previousPreview }];
    } catch { return []; }
  }).slice(-12);
  run.data = { prompt: limited(input.prompt, 16000), answer, turns, steps: ledger.steps, model, toolsHash,
    ...(input.design ? { design: input.design } : {}), designs,
    memory: input.memorySnapshot ?? null,
    history: input.history.map(m => ({ ...m, content: limited(m.content, 8000) })),
    images: input.images?.map(image => ({ name: image.name ?? '', mediaType: image.mediaType,
      bytes: Math.floor(image.base64.length * 3 / 4), hash: contentHash(image.base64) })) ?? [],
    sourceHashes: Object.fromEntries(sources.hashes),
    markdown: answer + (run.missing.length ? `\n\n待核对：\n${run.missing.map(m => `- ${m}`).join('\n')}` : '') };
  return run;
}
