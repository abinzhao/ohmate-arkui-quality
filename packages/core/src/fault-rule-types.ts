export interface FaultRule {
  id: string; title: string; domain: 'performance' | 'crash' | 'quality';
  classification: 'mechanism' | 'signal' | 'static-risk' | 'procedure';
  detector: string | null; tags: string[];
  phenomenon: string; triggerConditions: string[]; rootCause: string; locate: string[]; fix: string[];
  codeFeatures: { kind: 'ast' | 'log' | 'text' | 'manual'; pattern: string }[];
  osVersions: string; severity: 'high' | 'medium' | 'low';
  references: { source: string; section: string; contentHash: string }[];
  examples: { kind: 'synthetic' | 'observed-log' | 'official-case'; text: string; source: string; sourceHash: string }[];
}
