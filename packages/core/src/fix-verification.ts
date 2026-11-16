import { createHash } from 'node:crypto';
import { stableHash, type FixPlan } from '@quallens/contracts';

export interface FindingRef { id: string; ruleId: string; file: string; message: string }
export interface FixVerificationInput {
  file: string;
  ruleId: string;
  findingId?: string;
  plan: FixPlan;
  beforeText: string;
  afterText: string;
  beforeFindings: FindingRef[];
  /** Findings and the exact content hash the verification scan read. */
  afterRun: { findings: FindingRef[]; contentHash: string };
}
export interface FixVerificationReceipt {
  schemaVersion: 'quallens.fix-verification/1';
  file: string;
  ruleId: string;
  findingId: string | null;
  status: 'verified' | 'not-fixed' | 'regressed' | 'stale';
  beforeHash: string;
  planHash: string;
  afterHash: string;
  beforeRuleCount: number;
  afterRuleCount: number;
  disappeared: { ruleId: string; message: string; count: number }[];
  appeared: { ruleId: string; message: string; count: number }[];
  boundary: string;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const fixPlanHash = (plan: FixPlan) => stableHash({ file: plan.file, revision: plan.revision,
  contentHash: plan.contentHash, edits: plan.edits });

/**
 * Deterministic remediation evidence for one applied local fix.
 *
 * It proves only what a re-scan can prove: the planned edit produced the current
 * bytes, the target rule no longer reports at that finding, and the re-scan did
 * not introduce new findings in the same file. Runtime behaviour stays unproven.
 */
export function verifyFix(input: FixVerificationInput): FixVerificationReceipt {
  const beforeHash = sha256(input.beforeText), afterHash = sha256(input.afterText);
  const planHash = fixPlanHash(input.plan);
  const receipt = (status: FixVerificationReceipt['status'], extra: Partial<FixVerificationReceipt> = {}): FixVerificationReceipt => ({
    schemaVersion: 'quallens.fix-verification/1', file: input.file, ruleId: input.ruleId,
    findingId: input.findingId ?? null, status, beforeHash, planHash, afterHash,
    beforeRuleCount: input.beforeFindings.filter(finding => finding.ruleId === input.ruleId).length,
    afterRuleCount: input.afterRun.findings.filter(finding => finding.ruleId === input.ruleId).length,
    disappeared: [], appeared: [],
    boundary: 'Proves the deterministic local edit, target finding removal and absence of new static findings in this file; it does not prove runtime behaviour or other files.',
    ...extra
  });
  // A re-scan that does not describe the current bytes cannot verify anything.
  if (input.afterRun.contentHash !== afterHash) return receipt('stale');
  if (input.plan.contentHash !== beforeHash) return receipt('stale');
  // Compare by (ruleId, message) counts: an edit shifts later ranges, so raw
  // finding ids of untouched findings legitimately change.
  const key = (finding: FindingRef) => `${finding.ruleId}\u0000${finding.message}`;
  const count = (findings: FindingRef[]) => {
    const result = new Map<string, { ruleId: string; message: string; count: number }>();
    for (const finding of findings) {
      const previous = result.get(key(finding));
      result.set(key(finding), { ruleId: finding.ruleId, message: finding.message, count: (previous?.count ?? 0) + 1 });
    }
    return result;
  };
  const before = count(input.beforeFindings), after = count(input.afterRun.findings);
  const disappeared: FixVerificationReceipt['disappeared'] = [], appeared: FixVerificationReceipt['appeared'] = [];
  for (const [entryKey, entry] of before) {
    const remaining = after.get(entryKey)?.count ?? 0;
    if (remaining < entry.count) disappeared.push({ ...entry, count: entry.count - remaining });
  }
  for (const [entryKey, entry] of after) {
    const previous = before.get(entryKey)?.count ?? 0;
    if (entry.count > previous) appeared.push({ ...entry, count: entry.count - previous });
  }
  const target = input.findingId ? input.beforeFindings.find(finding => finding.id === input.findingId) : undefined;
  const targetKey = target ? key(target) : undefined;
  const targetFixed = targetKey ? (after.get(targetKey)?.count ?? 0) < (before.get(targetKey)?.count ?? 0) :
    disappeared.some(entry => entry.ruleId === input.ruleId);
  const status: FixVerificationReceipt['status'] = !targetFixed ? 'not-fixed' : appeared.length ? 'regressed' : 'verified';
  return receipt(status, { disappeared, appeared });
}
