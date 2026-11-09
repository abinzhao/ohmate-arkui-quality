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
    inputHash: stableHash({ prompt: input.prompt, history: input.history,
      snapshots: input.snapshots.map(s => [s.file, s.revision, s.contentHash]), context: input.userContext,
      product: input.product, knowledgeHash, model, memory: input.memorySnapshot ?? null }),
    scope: [], environment: { coreVersion: CORE_VERSION, knowledgeHash, ...(model ? { modelIdentity: model.identity } : {}) },
    status: 'running', startedAt, finishedAt: startedAt, findings: [], evidence: [], missing: [], errors: [] };
}
export function projectAgentReport(run: QualityRun, input: PreparedInput, model: ModelSnapshot | null,
  ledger: EvidenceLedger, sources: SourceReader, answer: string, turns: number, toolsHash: string): QualityRun {
  run.evidence = ledger.evidence;
  run.missing = [...new Set([...run.missing, ...ledger.missing])];
  if (run.status === 'completed' && run.missing.length) run.status = 'incomplete';
  run.scope = [...sources.hashes.keys()];
  run.finishedAt = new Date().toISOString();
  run.data = { prompt: limited(input.prompt, 16000), answer, turns, steps: ledger.steps, model, toolsHash,
    memory: input.memorySnapshot ?? null,
    history: input.history.map(m => ({ ...m, content: limited(m.content, 8000) })),
    sourceHashes: Object.fromEntries(sources.hashes),
    markdown: answer + (run.missing.length ? `\n\n待核对：\n${run.missing.map(m => `- ${m}`).join('\n')}` : '') };
  return run;
}
