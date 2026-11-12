export interface FaultRule {
  id: string; title: string; domain: 'performance' | 'crash' | 'quality';
  classification: 'mechanism' | 'signal' | 'fault-classification' | 'static-risk' | 'procedure';
  detector: string | null; tags: string[];
  phenomenon: string; triggerConditions: string[]; rootCause: string; locate: string[]; fix: string[];
  /** Official reproduction/construction steps. Empty means the official source does not provide them. */
  reproduce: string[];
  /** Official impact scope, e.g. process, memory, latency. Empty means the source does not state it. */
  impactScope: string[];
  codeFeatures: { kind: 'ast' | 'log' | 'text' | 'manual'; pattern: string }[];
  osVersions: string; severity: 'high' | 'medium' | 'low';
  references: { source: string; section: string; contentHash: string }[];
  examples: { kind: 'synthetic' | 'observed-log' | 'official-case'; text: string; source: string; sourceHash: string }[];
}
