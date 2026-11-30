import { createHash } from 'node:crypto';
import { AnalysisInputs, analysisInputName, type AnalysisInputIdentity } from './deep/input.js';

/** A caller-supplied static fix-verification receipt, bound to the candidate file's current bytes. */
export interface StaticRescan {
  status: 'attached' | 'rejected';
  reason?: 'unsupported' | 'incomplete' | 'identity-mismatch' | 'stale';
  ruleId?: string;
  file?: string;
  outcome?: 'reported-cleared' | 'reported-remaining';
  receiptStatus?: 'verified' | 'not-fixed' | 'regressed';
  beforeRuleCount?: number;
  afterRuleCount?: number;
  inputs: AnalysisInputIdentity[];
}

const digest = /^[a-f0-9]{64}$/;
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/**
 * Bind an existing `quallens.fix-verification/1` receipt to a fault repair candidate.
 * It proves only that a static rescan produced these counts for the current bytes;
 * it does not prove runtime behaviour or that the rule caused the crash.
 */
export async function staticRescan(root: string, receipt: string, planFile: string | undefined,
  signal?: AbortSignal): Promise<StaticRescan> {
  if (!planFile) return { status: 'rejected', reason: 'unsupported', inputs: [] };
  const files = new AnalysisInputs(root, signal);
  try {
    const value = JSON.parse(await files.text(receipt, 16 * 1024)) as Record<string, unknown> | null;
    if (!value || value.schemaVersion !== 'quallens.fix-verification/1' || typeof value.file !== 'string' ||
      typeof value.ruleId !== 'string' || !value.ruleId.trim() || value.ruleId.length > 200 ||
      !['verified', 'not-fixed', 'regressed', 'stale'].includes(String(value.status)) ||
      !digest.test(String(value.beforeHash)) || !digest.test(String(value.planHash)) ||
      !digest.test(String(value.afterHash)) ||
      !Number.isSafeInteger(value.beforeRuleCount) || (value.beforeRuleCount as number) < 0 ||
      !Number.isSafeInteger(value.afterRuleCount) || (value.afterRuleCount as number) < 0)
      return { status: 'rejected', reason: 'incomplete', inputs: files.identities };
    analysisInputName(value.file);
    if (value.file !== planFile || value.status === 'stale')
      return { status: 'rejected', reason: value.file !== planFile ? 'identity-mismatch' : 'stale', inputs: files.identities };
    const source = await files.read(value.file, 2 * 1024 * 1024);
    if (sha256(source) !== value.afterHash) return { status: 'rejected', reason: 'stale', inputs: files.identities };
    await files.verify();
    return { status: 'attached', outcome: value.status === 'verified' ? 'reported-cleared' : 'reported-remaining',
      receiptStatus: value.status as StaticRescan['receiptStatus'], ruleId: value.ruleId, file: value.file,
      beforeRuleCount: value.beforeRuleCount as number, afterRuleCount: value.afterRuleCount as number,
      inputs: files.identities };
  } catch {
    signal?.throwIfAborted();
    return { status: 'rejected', reason: 'incomplete', inputs: files.identities };
  }
}
