/**
 * Shared shape of a device functional-verification result.
 *
 * The conclusion is deliberately wider than pass/fail: an unsupported step or
 * insufficient evidence must stay distinguishable from a real failure.
 */
export type VerifyConclusion = 'passed' | 'failed' | 'unsupported' | 'invalid-plan' | 'incomplete';

export interface VerifyStep {
  index: number;
  text: string;
  result: 'success' | 'fail';
}

export interface VerifyDevice {
  name: string;
  serial: string | null;
  kind: 'device' | 'emulator';
}

export interface VerifyData {
  schemaVersion: 'quallens.verify/1.0';
  conclusion: VerifyConclusion;
  taskId?: string;
  failType?: string;
  reason?: string;
  device: VerifyDevice;
  bundleName: string;
  testPlanHash: string;
  steps: VerifyStep[];
  log?: { file: string; bytes: number };
  screenshots: { file: string; bytes: number }[];
  missing: string[];
  artifactsRoot?: string;
  /** Device-wide environment applied for this plan (weak network, mocked location). */
  preconditions?: string[];
}
