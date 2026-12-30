/**
 * Operations whose last result is persisted under `.quallens/dsh/results/`.
 *
 * Both halves read this one list: the host's route and the client's cold-start
 * hydration, so a renamed file cannot make the panel miss an operation.
 */
export const RESULT_OPERATIONS = [
  'status', 'scan', 'diagnose', 'govern', 'deep', 'design_review', 'ui_design', 'appgallery', 'assets', 'device',
  'heavy', 'check', 'preflight', 'design_evidence', 'skill_preflight', 'fault_preflight', 'task', 'crash_compare',
] as const;

export type ResultOperation = (typeof RESULT_OPERATIONS)[number];

/** DSH exposes one read-only tool with these operations, not the full CLI/MCP catalog. */
export const GOVERN_OPERATIONS = ['impact', 'tests', 'privacy', 'size', 'dependencies', 'accessibility',
  'lifecycle', 'power', 'release-config', 'multidevice', 'app-config', 'migration', 'architecture', 'web-security'] as const;
export type GovernOperation = typeof GOVERN_OPERATIONS[number];
export const isGovernOperation = (value: unknown): value is GovernOperation =>
  GOVERN_OPERATIONS.some(operation => operation === value);
