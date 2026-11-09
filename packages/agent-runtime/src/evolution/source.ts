import fs from 'node:fs/promises';
import { contentHash, stableHash, type ArtifactReference, type QualityRun } from '@quallens/contracts';
import { ArtifactStore } from '../storage/artifacts.js';
import { ThreadJournal } from '../storage/journal.js';
import { storageId } from '../storage/files.js';
import type { AgentObservation } from '../context/evidence.js';
import { privateContext } from '../memory/metadata.js';
import { REPLAY_TOOLS, type CandidateSource } from './types.js';

export async function candidateSource(root: string, threadId: string, turnId: string) {
  storageId(threadId); storageId(turnId);
  const recovery = await ThreadJournal.recover(root, threadId);
  if (recovery.partialTail || !recovery.checkpointValid) throw Error('EVOLUTION_SOURCE');
  const terminal = recovery.records.find(r => r.identity.turnId === turnId && r.type === 'turn-end');
  if (!terminal || terminal.payload.status !== 'completed' || !terminal.payload.report) throw Error('EVOLUTION_SOURCE');
  const artifacts = new ArtifactStore(root, threadId), reference = terminal.payload.report as ArtifactReference;
  const report = JSON.parse(await artifacts.read(reference)) as QualityRun;
  if (report.taskType !== 'agent' || report.runId !== terminal.payload.runId ||
    report.inputHash !== terminal.payload.inputHash || report.projectId !== contentHash(await fs.realpath(root)) ||
    report.status !== 'completed') throw Error('EVOLUTION_SOURCE');
  const data = report.data as { prompt: string; answer: string; sourceHashes: Record<string, string>; steps: AgentObservation[] };
  if (!data || typeof data.answer !== 'string' || typeof data.prompt !== 'string' || !data.sourceHashes ||
    !Array.isArray(data.steps) || !data.steps.length || data.steps.length > 10) throw Error('EVOLUTION_SOURCE');
  const hashes = [report.inputHash, terminal.identity.inputHash, reference.contentHash, contentHash(data.prompt),
    ...Object.values(data.sourceHashes)];
  const steps: { tool: string; args: Record<string, unknown>; expectedHash: string }[] = [];
  for (const step of data.steps) {
    if (!REPLAY_TOOLS.has(step.tool) || step.status !== 'completed' || !step.artifacts[0] ||
      privateContext(JSON.stringify(step.arguments))) throw Error('EVOLUTION_REPLAY_TOOL');
    const intent = recovery.records.find(r => r.identity.turnId === turnId && r.type === 'intent' && r.payload.callId === step.id);
    const result = recovery.records.find(r => r.identity.turnId === turnId && r.type === 'result' && r.payload.callId === step.id);
    if (intent?.payload.effect !== 'read' || intent.payload.toolId !== step.tool ||
      intent.payload.argumentsHash !== stableHash(step.arguments) || result?.payload.status !== 'completed' ||
      result.payload.settled !== true || stableHash(result.payload.artifacts) !== stableHash(step.artifacts))
      throw Error('EVOLUTION_SOURCE');
    const output = JSON.parse(await artifacts.read(step.artifacts[0]));
    const expectedHash = stableHash(output);
    if (expectedHash !== result.payload.contentHash) throw Error('EVOLUTION_SOURCE');
    if (typeof step.arguments.text === 'string') hashes.push(contentHash(step.arguments.text));
    if (typeof step.arguments.sourceHash === 'string') hashes.push(step.arguments.sourceHash);
    steps.push({ tool: step.tool, args: step.arguments, expectedHash });
  }
  const source: CandidateSource = { threadId, turnId, runId: report.runId, inputHash: report.inputHash,
    reportHash: reference.contentHash, report: reference, sourceHashes: data.sourceHashes };
  return { source, steps, hashes, prompt: data.prompt, answer: data.answer };
}
