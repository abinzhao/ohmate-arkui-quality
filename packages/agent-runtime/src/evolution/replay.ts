import { CORE_VERSION, stableHash } from '@quallens/contracts';
import type { KnowledgeIndex } from '@quallens/core';
import { prepareInput } from '../session/input.js';
import { ConfigStore } from '../storage/config.js';
import { memoryEnvironment } from '../memory/environment.js';
import { EvidenceLedger } from '../context/evidence.js';
import { SourceReader } from '../tools/source.js';
import { createBuiltinTools } from '../tools/builtin.js';
import { markDevelopmentExposure } from './exposure.js';
import { candidateSource } from './source.js';
import type { Candidate, ReplayReceipt } from './types.js';

/** Re-execute deterministic observations, not a model judge or a schema-only "test". No effectful tools exist here. */
export async function replayCandidate(root: string, candidate: Candidate, knowledge: KnowledgeIndex,
  signal: AbortSignal): Promise<ReplayReceipt> {
  const original = await candidateSource(root, candidate.source.threadId, candidate.source.turnId);
  if (stableHash(original.source) !== stableHash(candidate.source)) throw Error('EVOLUTION_SOURCE');
  const config = await new ConfigStore(root).read();
  const environment = await memoryEnvironment(root, config, Object.keys(candidate.source.sourceHashes));
  const receipt: ReplayReceipt = { status: 'failed', createdAt: new Date().toISOString(), runtimeVersion: CORE_VERSION,
    environmentHash: stableHash(environment), knowledgeHash: knowledge.identity, results: [], missing: [] };
  // This write precedes execution and survives cancellation/crash.
  await markDevelopmentExposure(root, [...original.hashes, ...Object.values(environment.sourceHashes)]);
  const input = await prepareInput({ projectRoot: root, prompt: original.prompt });
  const reader = new SourceReader(input.projectRoot, []), ledger = new EvidenceLedger(candidate.source.inputHash, [original.prompt]);
  const registry = createBuiltinTools(input, knowledge, reader, ledger);
  try {
    for (let n = 0; n < original.steps.length; n++) {
      signal.throwIfAborted();
      const step = original.steps[n], output = await registry.execute(`replay-${n}`, step.tool, step.args, signal);
      await ledger.record(output.result, step.args, output.citationIds);
      const actualHash = stableHash(output.result.data);
      receipt.results.push({ tool: step.tool, expectedHash: step.expectedHash, actualHash, status: output.result.status,
        matched: output.result.status === 'completed' && actualHash === step.expectedHash });
    }
    receipt.missing.push(...await reader.verify());
    if (stableHash(await memoryEnvironment(root, await new ConfigStore(root).read(), Object.keys(candidate.source.sourceHashes))) !==
      stableHash(environment)) receipt.missing.push('回放期间工程适用条件发生变化');
    if (stableHash(environment) !== stableHash(candidate.environment)) receipt.missing.push('来源文件、SDK或规则已改变');
    if (!receipt.missing.length && receipt.results.length && receipt.results.every(r => r.matched)) receipt.status = 'passed';
    return receipt;
  } finally { await registry.drain(); }
}
